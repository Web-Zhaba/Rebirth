import type { VectorTile, VectorTileLayer } from "@mapbox/vector-tile";
import { makeFrame } from "./frame";
import { regionalSurveyCrossings } from "./regionalSurveyCrossings";
export type { CrossProbe } from "./regionalCrossing";
import { lngLatToTile, metersPerPixel, locate, tileToLngLat } from "./mercator";
import { landAt, pointInRings } from "./landcover";
import { NATURE_MAXZOOM, isNatureWater, isNatureWaterway, localizedMapName } from "./nature";
import { getLandTile, loadVector } from "./tiles";

export type Point = [number, number];
export type PlaceClass = "city" | "town" | "village" | "hamlet";
export interface MapSettlement {
  name: [string, string];
  at: Point;
  kind: PlaceClass;
}
export interface MapRoad {
  from: Point;
  to: Point;
  bridge: boolean;
}
type Coord = Pick<Tile, "x" | "y">;
interface Tile { x: number; y: number; data: VectorTile }
type Origin = { lng: number; lat: number };

const PLACE_ZOOM = 10;
const ROAD_ZOOM = 12;
export const REGION_RADIUS_M = 65_000;
const PLACE_TILES = 25;
const ROAD_TILES = 128;
const CAP_TIME = 6_000;

// Visit nearest tiles first. At very high latitudes the tile budget, not the absolute radius, limits coverage.
function area(origin: Origin, z: number, limit: number): Coord[] {
  const center = lngLatToTile(origin.lng, origin.lat, z);
  const n = 2 ** z;
  const ring = Math.min(8, Math.ceil(REGION_RADIUS_M / (metersPerPixel(origin.lat, z) * 256)));
  const out: (Coord & { d: number })[] = [];
  for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
    const x = Math.floor(center.x) + dx, y = Math.floor(center.y) + dy;
    if (y < 0 || y >= n) continue;
    const d = Math.hypot(x + 0.5 - center.x, y + 0.5 - center.y);
    out.push({ x: ((x % n) + n) % n, y, d });
  }
  return out.sort((a, b) => a.d - b.d || a.x - b.x || a.y - b.y).slice(0, limit);
}

// A failed/absent tile is always unknown, not ocean and not dry. The survey runs after the game opens.
async function tiles(origin: Origin, z: number, limit: number): Promise<{ tiles: Tile[]; complete: boolean }> {
  const pts = area(origin, z, limit);
  let queue = 0, expired = false, fetched = 0;
  const data = new Array<Tile | undefined>(pts.length);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cutoff = new Promise<void>((resolve) => {
    timer = setTimeout(() => { expired = true; resolve(); }, CAP_TIME);
  });
  const lane = async () => {
    while (!expired && queue < pts.length) {
      const k = queue++;
      const p = pts[k];
      try {
        const vt = await loadVector(z, p.x, p.y);
        if (!expired) {
          if (vt) data[k] = { ...p, data: vt };
          fetched++;
        }
      } catch { /* no proof in this tile */ }
    }
  };
  try { await Promise.race([Promise.all(Array.from({ length: 8 }, lane)), cutoff]); }
  finally { clearTimeout(timer); }
  return { tiles: data.filter((t): t is Tile => !!t), complete: fetched === pts.length && data.some(Boolean) };
}

const ROAD_CLASSES = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service", "track", "path"]);
const PLACE_CLASSES = new Set(["city", "town", "village", "hamlet"]);
const core = ([x, y]: Point, size: number) => x >= 0 && x <= size && y >= 0 && y <= size;
const toGeo = (z: number, t: Tile, size: number, p: Point): Point => tileToLngLat(z, t.x + p[0] / size, t.y + p[1] / size);

// One feature may be present in adjacent tile buffers. Only take labels in the tile's own core.
function places(t: Tile): MapSettlement[] {
  const layer = t.data.layers.place;
  if (!layer) return [];
  const out: MapSettlement[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const kind = f.properties.class;
    if (f.type !== 1 || typeof kind !== "string" || !PLACE_CLASSES.has(kind)) continue;
    const ru = localizedMapName(f.properties, "ru")?.slice(0, 64);
    const en = localizedMapName(f.properties, "en")?.slice(0, 64);
    if (!ru || !en) continue;
    const pt = f.loadGeometry()[0]?.[0];
    const p: Point | undefined = pt && [pt.x, pt.y];
    if (!p || !core(p, layer.extent)) continue;
    out.push({ name: [ru, en], at: toGeo(PLACE_ZOOM, t, layer.extent, p), kind: kind as PlaceClass });
  }
  return out;
}

type Line = Point[];
interface Water { kind: string; rings: Line[]; flat: number[][]; box: [number, number, number, number] }
type RiverPart = [Point, Point];
interface Hydro { areas: Water[]; rivers: RiverPart[] }
type Hit = { along: number; across: number; parallel?: true };

function crossing(a: Point, b: Point, c: Point, d: Point): Hit | null {
  if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
    Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) return null;
  const ax = b[0] - a[0], ay = b[1] - a[1], bx = d[0] - c[0], by = d[1] - c[1];
  const div = ax * by - ay * bx;
  const dx = c[0] - a[0], dy = c[1] - a[1];
  if (Math.abs(div) < 1e-9) {
    const len = ax * ax + ay * ay;
    if (len < 1e-9 || Math.abs(dx * ay - dy * ax) > 1e-9) return null;
    const v = (dx * ax + dy * ay) / len;
    const w = v + (bx * ax + by * ay) / len;
    const lo = Math.max(0, Math.min(v, w)), hi = Math.min(1, Math.max(v, w));
    return hi >= lo ? { along: (lo + hi) / 2, across: 0, parallel: true } : null;
  }
  const along = (dx * by - dy * bx) / div;
  const across = (dx * ay - dy * ax) / div;
  return along >= 0 && along <= 1 && across >= 0 && across <= 1 ? { along, across } : null;
}

function intersects(a: Point, b: Point, poly: Water): boolean {
  const [x0, y0, x1, y1] = poly.box;
  if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1) return false;
  if (pointInRings(...a, poly.flat) || pointInRings(...b, poly.flat)) return true;
  return poly.rings.some((r) => r.some((p, i) => crossing(a, b, p, r[(i + 1) % r.length])));
}

export function drySegment(a: Point, b: Point, hydro: Hydro): boolean {
  return !hydro.areas.some((poly) => intersects(a, b, poly)) && !hydro.rivers.some(([c, d]) => crossing(a, b, c, d));
}

// An OSM bridge is necessary but not sufficient. The full crossing has to end on both dry banks,
// cross a river in its interior, and not touch a lake/ocean/reservoir. Unknown patches stay disconnected.
export function riverBridge(line: Line, hydro: Hydro, metresPerUnit: number): boolean {
  const start = line[0], end = line.at(-1)!;
  let length = 0, river = false;
  if (line.length < 2 || hydro.areas.some((p) => pointInRings(...start, p.flat) || pointInRings(...end, p.flat))) return false;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]) * metresPerUnit;
    for (const p of hydro.areas) {
      if (!intersects(a, b, p)) continue;
      if (p.kind !== "river") return false;
      const marks = [0, 1, ...p.rings.flatMap((r) => r.flatMap((q, j) => {
        const hit = crossing(a, b, q, r[(j + 1) % r.length]);
        return hit ? [hit.along] : [];
      }))].sort((x, y) => x - y);
      if (marks.some((x, j) => {
        if (!j || x <= marks[j - 1]) return false;
        const f = (x + marks[j - 1]) / 2;
        return pointInRings(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, p.flat);
      })) river = true;
    }
    for (const [c, d] of hydro.rivers) {
      const hit = crossing(a, b, c, d);
      if (hit && !hit.parallel && (i > 1 || hit.along > 0) && (i < line.length - 1 || hit.along < 1)) river = true;
    }
  }
  return river && length <= 180 && length >= 4;
}

function geometry(layer: VectorTileLayer, i: number, extent: number): Line[] {
  const scale = extent / layer.extent;
  return layer.feature(i).loadGeometry().map((l) => l.map((p): Point => [p.x * scale, p.y * scale]));
}

function riverData(tile: Tile, extent: number): Hydro {
  const areas: Water[] = [], rivers: RiverPart[] = [];
  const water = tile.data.layers.water;
  if (water) for (let i = 0; i < water.length; i++) {
    const f = water.feature(i);
    if (f.type !== 3 || !isNatureWater(f.properties)) continue;
    const rings = geometry(water, i, extent);
    const box: Water["box"] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings) for (const [x, y] of ring) {
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
    areas.push({ kind: String(f.properties.class), rings, flat: rings.map((p) => p.flat()), box });
  }
  const waterways = tile.data.layers.waterway;
  if (waterways) for (let i = 0; i < waterways.length; i++) {
    const f = waterways.feature(i);
    if (f.type !== 2 || !isNatureWaterway(f.properties)) continue;
    for (const line of geometry(waterways, i, extent)) for (let j = 1; j < line.length; j++) rivers.push([line[j - 1], line[j]]);
  }
  return { areas, rivers };
}

// A tile's feature buffer cannot pass for a loaded neighboring tile.
function clip(a: Point, b: Point, size: number): [Point, Point] | undefined {
  let lo = 0, hi = 1;
  for (const k of [0, 1]) {
    const delta = b[k] - a[k];
    if (!delta) { if (a[k] < 0 || a[k] > size) return; continue; }
    const p = -a[k] / delta, q = (size - a[k]) / delta;
    lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q));
  }
  if (hi <= lo) return;
  const at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return [at(lo), at(hi)];
}

const SCALE = 4096;
function roads(tile: Tile, hydro: Hydro): MapRoad[] {
  const layer = tile.data.layers.transportation;
  if (!layer) return [];
  const out: MapRoad[] = [];
  const [, lat] = toGeo(ROAD_ZOOM, tile, SCALE, [SCALE / 2, SCALE / 2]);
  const unit = metersPerPixel(lat, ROAD_ZOOM) * 256 / SCALE;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 2 || !ROAD_CLASSES.has(String(f.properties.class)) || f.properties.brunnel === "tunnel" || f.properties.subclass === "ferry") continue;
    const bridge = f.properties.brunnel === "bridge";
    for (const line of geometry(layer, i, SCALE)) {
      if (bridge && (!line.every((p) => core(p, SCALE)) || !riverBridge(line, hydro, unit))) continue;
      for (let j = 1; j < line.length; j++) {
        const segment = clip(line[j - 1], line[j], SCALE);
        if (segment && (bridge || drySegment(...segment, hydro))) {
          out.push({ from: toGeo(ROAD_ZOOM, tile, SCALE, segment[0]), to: toGeo(ROAD_ZOOM, tile, SCALE, segment[1]), bridge });
        }
      }
    }
  }
  return out;
}

export async function knownSettlementLand(lng: number, lat: number): Promise<boolean> {
  const t = locate(lng, lat, NATURE_MAXZOOM);
  if (!(await getLandTile(t.x, t.y)).known) return false;
  const land = await landAt(lng, lat);
  return land !== "water" && land !== "ice";
}

export async function surveyMapRegion(origin: Origin) {
  const [named, transport] = await Promise.all([tiles(origin, PLACE_ZOOM, PLACE_TILES), tiles(origin, ROAD_ZOOM, ROAD_TILES)]);
  const frame = makeFrame(origin.lat, origin.lng);
  const hydros = new Map<string, Hydro>();
  const ways = transport.tiles.flatMap((t) => {
    const h = riverData(t, SCALE);
    hydros.set(`${t.x}:${t.y}`, h);
    return roads(t, h);
  });
  const dry = (a: Point, b: Point): boolean => {
    const p = lngLatToTile(...frame.toLngLat(...a), ROAD_ZOOM);
    const q = lngLatToTile(...frame.toLngLat(...b), ROAD_ZOOM);
    const count = 2 ** ROAD_ZOOM;
    let checked = false;
    for (let x = Math.floor(Math.min(p.x, q.x)); x <= Math.floor(Math.max(p.x, q.x)); x++) {
      for (let y = Math.floor(Math.min(p.y, q.y)); y <= Math.floor(Math.max(p.y, q.y)); y++) {
        const leg = clip([(p.x - x) * SCALE, (p.y - y) * SCALE], [(q.x - x) * SCALE, (q.y - y) * SCALE], SCALE);
        if (!leg) continue;
        const h = hydros.get(`${((x % count) + count) % count}:${y}`);
        if (!h || !drySegment(...leg, h)) return false;
        checked = true;
      }
    }
    return checked;
  };
  return { places: named.tiles.flatMap(places), ways, dry, complete: named.complete && transport.complete,
    ...regionalSurveyCrossings(frame, ROAD_ZOOM, transport.tiles) };
}
