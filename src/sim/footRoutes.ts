import { ROAD_KINDS } from "./roads";
import { shelterRing, temporaryShelters } from "./shelters";
import type { SimState } from "./types";
import { MinHeap, polyLength, type Spot } from "./walkNet";
import { isWildBarren, isWildForest, isWildOpen } from "./wildland";
import { pointInPolygon, segmentsIntersect, TERRAIN_GRID } from "./zones";

type Pt = [number, number];
type Town = Pick<SimState, "buildings" | "wildland" | "zones"> & Partial<Pick<SimState, "households">>;
type RoadTown = Pick<SimState, "roads">;
interface FootPath { pts: Pt[]; metres: number }

const STEP = TERRAIN_GRID;
const BUCKET = 32;
const MAX_ROUTE = 240;
const SEARCH_BUDGET = 850;
const CACHE_LIMIT = 1024;
const MAX_OFF_SLOPE = 26;
const EPS = 1e-6;
export const OFFROAD_SPEED = 0.72;

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const k = (x: number, y: number) => `${x}:${y}`;
const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

function makeFootRoutes(s: Town) {
  const { terrain } = s.zones;
  const { wildland } = s;
  const surveyed = !!wildland || Object.keys(terrain).length > 0;
  const bare = new Map<string, boolean>();
  const obstacles = new Map<string, Pt[][]>();
  const addObstacle = (poly: Pt[]) => {
    if (poly.length < 3) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of poly) {
      x0 = Math.min(x, x0); x1 = Math.max(x, x1);
      y0 = Math.min(y, y0); y1 = Math.max(y, y1);
    }
    for (let x = Math.floor(x0 / BUCKET); x <= Math.floor(x1 / BUCKET); x++)
      for (let y = Math.floor(y0 / BUCKET); y <= Math.floor(y1 / BUCKET); y++) {
        const key = k(x, y);
        const list = obstacles.get(key);
        if (list) list.push(poly); else obstacles.set(key, [poly]);
      }
  };
  for (const b of Object.values(s.buildings)) if (b.state !== "planned") addObstacle(b.footprint);
  for (const h of temporaryShelters(s.households ?? {})) addObstacle(shelterRing(h));

  const clearTerrainCell = (gx: number, gy: number, unknown: boolean): boolean => {
    const key = k(gx, gy);
    const t = terrain[key];
    if (t) return t.land !== "water" && t.slope <= MAX_OFF_SLOPE;
    if (unknown && !wildland) return true;
    const found = bare.get(key);
    if (found !== undefined) return found;
    const x = gx * STEP, y = gy * STEP;
    const dry = isWildOpen(wildland, x, y) || isWildForest(wildland, x, y) || isWildBarren(wildland, x, y);
    if (bare.size < 24_000) bare.set(key, dry);
    return dry;
  };

  // Grid traversal, including both neighbours at a corner (no stepping diagonally across water).
  const clearGround = (a: Pt, b: Pt, unknown: boolean): boolean => {
    let x = Math.round(a[0] / STEP), y = Math.round(a[1] / STEP);
    const endX = Math.round(b[0] / STEP), endY = Math.round(b[1] / STEP);
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const sx = Math.sign(dx), sy = Math.sign(dy);
    const tx = dx ? STEP / Math.abs(dx) : Infinity;
    const ty = dy ? STEP / Math.abs(dy) : Infinity;
    let nextX = sx ? ((x + sx / 2) * STEP - a[0]) / dx : Infinity;
    let nextY = sy ? ((y + sy / 2) * STEP - a[1]) / dy : Infinity;
    while (true) {
      if (!clearTerrainCell(x, y, unknown)) return false;
      if (x === endX && y === endY) return true;
      const nx = x === endX ? Infinity : nextX, ny = y === endY ? Infinity : nextY;
      if (Math.abs(nx - ny) < EPS) {
        if (!clearTerrainCell(x + sx, y, unknown) || !clearTerrainCell(x, y + sy, unknown)) return false;
        x += sx; y += sy; nextX += tx; nextY += ty;
      } else if (nx < ny) {
        x += sx; nextX += tx;
      } else {
        y += sy; nextY += ty;
      }
    }
  };

  const clearSolid = (a: Pt, b: Pt) => {
    if (!obstacles.size) return true;
    // Allow contact at a doorway, but test every interior point of the segment.
    const inset = Math.min(0.001 / Math.max(dist(a, b), EPS), 0.25);
    const from: Pt = [a[0] + (b[0] - a[0]) * inset, a[1] + (b[1] - a[1]) * inset];
    const to: Pt = [b[0] + (a[0] - b[0]) * inset, b[1] + (a[1] - b[1]) * inset];
    const seen = new Set<Pt[]>();
    for (let x = Math.floor(Math.min(a[0], b[0]) / BUCKET); x <= Math.floor(Math.max(a[0], b[0]) / BUCKET); x++)
      for (let y = Math.floor(Math.min(a[1], b[1]) / BUCKET); y <= Math.floor(Math.max(a[1], b[1]) / BUCKET); y++)
        for (const p of obstacles.get(k(x, y)) ?? []) {
          if (seen.has(p)) continue;
          seen.add(p);
          if (pointInPolygon(from[0], from[1], p) || pointInPolygon(to[0], to[1], p)) return false;
          for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
            if (segmentsIntersect(from, to, p[j], p[i])) return false;
          }
        }
    return true;
  };
  const clear = (a: Pt, b: Pt, frontage = false) => clearGround(a, b, frontage) && clearSolid(a, b);

  function find(a: Pt, b: Pt): FootPath | null {
    if (!surveyed) return null;
    const metres = dist(a, b);
    if (metres > MAX_ROUTE) return null;
    if (clear(a, b)) return { pts: [a, b], metres };
    const x0 = Math.round(a[0] / STEP), y0 = Math.round(a[1] / STEP);
    const radius = Math.ceil(MAX_ROUTE / STEP), side = radius * 2 + 1;
    const id = (x: number, y: number) => (y - y0 + radius) * side + x - x0 + radius;
    const at = (n: number): Pt => [(n % side + x0 - radius) * STEP, (Math.floor(n / side) + y0 - radius) * STEP];
    const open = new MinHeap();
    const best = new Map<number, number>();
    const prev = new Map<number, number>();
    const closed = new Set<number>();
    for (let x = x0 - 1; x <= x0 + 1; x++)
      for (let y = y0 - 1; y <= y0 + 1; y++) {
        const n = id(x, y), p = at(n), len = dist(a, p);
        if (!clear(a, p)) continue;
        best.set(n, len);
        open.push(len + dist(p, b), n);
      }
    if (!open.size) return null;
    // A* can finish only from a grid centre within this radius, with a clear last segment.
    // If even one end is sealed, don't exhaust the search budget exploring the other end.
    const bx = Math.round(b[0] / STEP), by = Math.round(b[1] / STEP);
    let entrance = false;
    for (let x = bx - 1; x <= bx + 1 && !entrance; x++)
      for (let y = by - 1; y <= by + 1; y++) {
        const q: Pt = [x * STEP, y * STEP];
        if (dist(q, b) <= STEP * Math.SQRT2 && clear(q, b)) { entrance = true; break; }
      }
    if (!entrance) return null;
    for (let attempts = 0; open.size && attempts < SEARCH_BUDGET; ) {
      const [, n] = open.pop();
      if (closed.has(n)) continue;
      closed.add(n);
      attempts++;
      const p = at(n), walked = best.get(n)!;
      if (dist(p, b) <= STEP * Math.SQRT2 && walked + dist(p, b) <= MAX_ROUTE && clear(p, b)) {
        const route = [b, p];
        for (let last = prev.get(n); last !== undefined; last = prev.get(last)) route.push(at(last));
        route.push(a);
        route.reverse();
        // Keep only necessary bends, using the same collision routine before shortcutting a corner.
        const pts = [a];
        for (let i = 0; i < route.length - 1;) {
          let next = Math.min(i + 8, route.length - 1);
          while (next > i + 1 && !clear(route[i], route[next])) next--;
          if (dist(pts.at(-1)!, route[next]) > EPS) pts.push(route[next]);
          i = next;
        }
        return { pts, metres: polyLength(pts) };
      }
      for (const [dx, dy] of dirs) {
        const q: Pt = [p[0] + dx * STEP, p[1] + dy * STEP];
        const n2 = n + dy * side + dx, len = walked + STEP, guess = len + dist(q, b);
        if (guess > MAX_ROUTE || len >= (best.get(n2) ?? Infinity) || !clear(p, q)) continue;
        best.set(n2, len);
        prev.set(n2, n);
        open.push(guess, n2);
      }
    }
    return null;
  }

  const cache = new Map<string, FootPath | null>();
  return {
    surveyed,
    clear: (a: Pt, b: Pt) => dist(a, b) <= MAX_ROUTE && clear(a, b),
    roadAccess(roads: RoadTown["roads"], from: Pt, spot: Spot | null): Spot | null {
      if (!spot) return null;
      const width = ROAD_KINDS[roads.edges[spot.edge.id].kind].width;
      const frontage = spot.off <= width / 2 + 10;
      if (spot.off > MAX_ROUTE && surveyed) return null;
      // Preserve the established short road entrances and unsurveyed legacy towns, never a known flooded approach.
      if ((frontage || !surveyed ? clear(from, spot.at, true) : clear(from, spot.at))) return spot;
      return null;
    },
    between(from: Pt, to: Pt, limit: number): FootPath | null {
      if (!surveyed || dist(from, to) > Math.min(limit, MAX_ROUTE)) return null;
      const flip = from[0] > to[0] || (from[0] === to[0] && from[1] > to[1]);
      const a = flip ? to : from, b = flip ? from : to;
      const key = `${k(...a)}|${k(...b)}`;
      let path = cache.get(key);
      if (path === undefined) {
        path = find(a, b);
        if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
        cache.set(key, path);
      }
      if (!path || path.metres > limit) return null;
      return flip ? { pts: [...path.pts].reverse(), metres: path.metres } : path;
    },
  };
}

let last: { terrain: Town["zones"]["terrain"]; buildings: Town["buildings"]; wildland: Town["wildland"]; households: Town["households"]; value: ReturnType<typeof makeFootRoutes> } | undefined;

export function footRoutes(s: Town): ReturnType<typeof makeFootRoutes> {
  const { terrain } = s.zones;
  if (last?.terrain === terrain && last.buildings === s.buildings && last.wildland === s.wildland && last.households === s.households) return last.value;
  const value = makeFootRoutes(s);
  last = { terrain, buildings: s.buildings, wildland: s.wildland, households: s.households, value };
  return value;
}
