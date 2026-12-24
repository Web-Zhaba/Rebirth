import { locate, metersPerPixel } from "./mercator";
import { NATURE_MAXZOOM, WATERWAY_HALF_M, WATERWAY_ZOOM } from "./nature";
import { getLandTile, getWaterwayTile, type Line, type Poly } from "./tiles";
import type { Frame } from "./frame";

export const LANDS = ["water", "forest", "meadow", "wetland", "sand", "rock", "ice"] as const;
export type Land = (typeof LANDS)[number];

export const RIVER_DIST_M = 30;

const CLASS_TO_LAND: Record<string, Land> = { wood: "forest", wetland: "wetland", sand: "sand", rock: "rock", ice: "ice" };

// Even-odd rule across all rings, so holes carve out of their outer ring.
export function pointInRings(x: number, y: number, rings: number[][]): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i];
      const yi = r[i + 1];
      const xj = r[j];
      const yj = r[j + 1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export async function landAt(lng: number, lat: number, strict = false): Promise<Land> {
  const t = locate(lng, lat, NATURE_MAXZOOM);
  const tile = await getLandTile(t.x, t.y);
  if (strict && !tile.known) throw new Error("Missing land survey");
  const x = t.u * tile.extent;
  const y = t.v * tile.extent;
  const hit = (p: { bbox: number[]; rings: number[][] }) =>
    x >= p.bbox[0] && x <= p.bbox[2] && y >= p.bbox[1] && y <= p.bbox[3] && pointInRings(x, y, p.rings);
  if (tile.water.some(hit)) return "water";
  if (await riverNearby(lng, lat, WATERWAY_HALF_M, strict)) return "water";
  const lc = tile.land.find(hit);
  return (lc && CLASS_TO_LAND[lc.cls]) || "meadow";
}

// A regular local grid needs just two 1D Mercator transforms. Each axis is
// split at tile boundaries so a polygon's buffered overhang cannot affect its neighbour.
interface Axis {
  tile: number;
  first: number;
  coord: number[]; // ascending fractions of one tile, west to east or north to south
}

function forestAxes(frame: Frame, side: number, step: number, z: number, limit: number) {
  const columns: Axis[] = [], rows: Axis[] = [];
  function add(groups: Axis[], tile: number, i: number, value: number) {
    if (groups.at(-1)?.tile !== tile) groups.push({ tile, first: i, coord: [] });
    groups[groups.length - 1].coord.push(value);
  }
  for (let i = 0; i < side; i++) {
    const d = (i - (side - 1) / 2) * step;
    if (Math.abs(d) > limit) continue;
    const [lng, lat] = frame.toLngLat(d, -d);
    const t = locate(lng, lat, z);
    add(columns, t.x, i, t.u);
    if (Math.abs(lat) < 85.051128) add(rows, t.y, i, t.v);
  }
  return { columns, rows };
}

// Index of the first grid point to the right of, or on, the edge.
function lower(axis: number[], edge: number): number {
  let lo = 0, hi = axis.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (axis[mid] < edge) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// The same even-odd rule as pointInRings, amortised across an entire row.
function rasterPolygon(grid: Uint8Array, side: number, xs: Axis, ys: Axis, extent: number, p: Poly, value: number): void {
  if (p.bbox[0] > xs.coord[xs.coord.length - 1] * extent || p.bbox[2] < xs.coord[0] * extent) return;
  const cuts: number[] = [];
  for (let j = lower(ys.coord, p.bbox[1] / extent); j < ys.coord.length; j++) {
    const y = ys.coord[j] * extent;
    if (y >= p.bbox[3]) break;
    cuts.length = 0;
    for (const ring of p.rings) {
      for (let i = 0, prev = ring.length - 2; i < ring.length; prev = i, i += 2) {
        const a = ring[i + 1], b = ring[prev + 1];
        if ((a > y) !== (b > y)) cuts.push(ring[i] + (ring[prev] - ring[i]) * (y - a) / (b - a));
      }
    }
    cuts.sort((a, b) => a - b);
    const start = (side - 1 - ys.first - j) * side + xs.first;
    for (let i = 1; i < cuts.length; i += 2)
      grid.fill(value, start + lower(xs.coord, cuts[i - 1] / extent), start + lower(xs.coord, cuts[i] / extent));
  }
}

// One background survey for fire and optional wildlife/forage habitats. No DEM reads or per-cell
// promises. At very high latitudes cap the footprint to at most 4 × 4 river tiles.
export async function forestGrid(frame: Frame, side: number, step: number, forageHabitat = false, strict = false): Promise<Uint8Array> {
  const grid = new Uint8Array(side * side);
  const [, lat] = frame.toLngLat(0, 0);
  if (Math.abs(lat) >= 85.051128) return grid;
  const limit = 1.45 * 256 * metersPerPixel(lat, WATERWAY_ZOOM);
  const land = forestAxes(frame, side, step, NATURE_MAXZOOM, limit);
  await Promise.all(land.rows.flatMap(ys => land.columns.map(async xs => {
    const tile = await getLandTile(xs.tile, ys.tile);
    if (forageHabitat) for (let j = 0; j < ys.coord.length; j++) {
      const row = (side - 1 - ys.first - j) * side + xs.first;
      grid.fill(2, row, row + xs.coord.length); // meadow or wetland, distinct from water/rock/ice
    }
    // landAt chooses the first matching polygon, water always takes precedence.
    for (let i = tile.land.length - 1; i >= 0; i--) {
      const p = tile.land[i];
      rasterPolygon(grid, side, xs, ys, tile.extent, p, p.cls === "wood" ? 1 : !forageHabitat ? 0 : ["sand", "rock", "ice"].includes(p.cls) ? 3 : 2);
    }
    for (const p of tile.water) rasterPolygon(grid, side, xs, ys, tile.extent, p, 0);
  })));
  const rivers = forestAxes(frame, side, step, WATERWAY_ZOOM, limit);
  await Promise.all(rivers.rows.flatMap(ys => rivers.columns.map(async xs => {
    let wooded = false;
    for (let j = 0; !wooded && j < ys.coord.length; j++) {
      const start = (side - 1 - ys.first - j) * side + xs.first;
      const row = grid.subarray(start, start + xs.coord.length);
      wooded = row.includes(1) || (forageHabitat && (row.includes(2) || row.includes(3)));
    }
    if (!wooded) return;
    const { extent, lines } = await getWaterwayTile(xs.tile, ys.tile);
    if (!lines.length) return;
    for (let j = 0; j < ys.coord.length; j++) {
      const y = ys.coord[j] * extent;
      const start = (side - 1 - ys.first - j) * side + xs.first;
      const [, rowLat] = frame.toLngLat(0, ((side - 1) / 2 - ys.first - j) * step);
      const r = WATERWAY_HALF_M * extent / (metersPerPixel(rowLat, WATERWAY_ZOOM) * 256);
      for (const line of lines) {
        if (y < line.bbox[1] - r || y > line.bbox[3] + r) continue;
        const p = line.pts;
        for (let k = 0; k + 3 < p.length; k += 2) {
          const ax = p[k], ay = p[k + 1], bx = p[k + 2], by = p[k + 3];
          if (y < Math.min(ay, by) - r || y > Math.max(ay, by) + r) continue;
          for (let i = lower(xs.coord, (Math.min(ax, bx) - r) / extent); i < xs.coord.length; i++) {
            const x = xs.coord[i] * extent;
            if (x > Math.max(ax, bx) + r) break;
            if (grid[start + i] && distToSegment(x, y, ax, ay, bx, by) <= r) grid[start + i] = 0;
          }
        }
      }
    }
  })));
  return grid;
}

export async function nearRiver(lng: number, lat: number, meters = RIVER_DIST_M): Promise<boolean> {
  return (await riverNearby(lng, lat, meters)) !== null;
}

export async function riverNearby(lng: number, lat: number, meters = RIVER_DIST_M, strict = false): Promise<Line | null> {
  const t = locate(lng, lat, WATERWAY_ZOOM);
  const tile = await getWaterwayTile(t.x, t.y);
  if (strict && !tile.known) throw new Error("Missing waterway survey");
  const x = t.u * tile.extent;
  const y = t.v * tile.extent;
  const r = meters / ((metersPerPixel(lat, WATERWAY_ZOOM) * 256) / tile.extent); // in tile units
  return closestRiver(tile.lines, x, y, r);
}

export function closestRiver(lines: readonly Line[], x: number, y: number, r: number): Line | null {
  let best: Line | null = null;
  let distance = r;
  for (const l of lines) {
    if (x < l.bbox[0] - r || x > l.bbox[2] + r || y < l.bbox[1] - r || y > l.bbox[3] + r) continue;
    const p = l.pts;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const d = distToSegment(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]);
      if (d < distance || (d === distance && best === null)) {
        best = l;
        distance = d;
      }
    }
  }
  return best;
}
