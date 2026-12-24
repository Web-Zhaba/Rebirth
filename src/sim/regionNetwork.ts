import { makeFrame } from "../world/frame";
import type { MapRoad, MapSettlement, Point } from "../world/regionalTiles";
import { REGION_RADIUS_M } from "../world/regionalTiles";
import { SPECIALTIES, startNeighborEconomy } from "./neighborEconomy";
import type { Neighbor, RegionalLink, RegionOrigin } from "./region";
import { nodePath, treeFrom, type Net } from "./walkNet";

const LIMIT = 10;
const ROAD_GATE_M = 350;
const GAP_M = 28;
const GRID = 40;
const POINTS_PER_SECTION = 300;
const between = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const normalLon = (lng: number) => ((lng + 540) % 360) - 180;
const POP = { city: 400, town: 220, village: 86, hamlet: 36 };
const PRIORITY_M = { city: 26_000, town: 22_000, village: 0, hamlet: -5_000 };
const PLACE_GAP_M = 7_000;
const locId = (p: MapSettlement) => {
  let h = 2166136261;
  const text = p.at.map((v) => v.toFixed(4)).join(",");
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `map-${(h >>> 0).toString(36)}`;
};

export async function selectPlaces(origin: RegionOrigin, places: MapSettlement[], old: readonly Neighbor[], isDry: (lng: number, lat: number) => Promise<boolean>): Promise<Neighbor[]> {
  const frame = makeFrame(origin.lat, origin.lng);
  const out = [...old];
  const seen = new Set(out.map((n) => n.id));
  const spots = out.map((n) => frame.toLocal(n.lng, n.lat));
  const pool = places.filter((p) => Math.abs(p.at[1]) < 85).map((p) => {
    const xy = frame.toLocal(...p.at);
    return { p, xy, metres: Math.hypot(...xy), id: locId(p) };
  }).filter(({ metres }) => metres >= 4_000 && metres <= REGION_RADIUS_M);
  pool.sort((a, b) => (a.metres - PRIORITY_M[a.p.kind]) - (b.metres - PRIORITY_M[b.p.kind]) || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1));
  const candidates: typeof pool = [];
  for (const choice of pool) {
    if (candidates.length >= LIMIT * 2) break;
    if (seen.has(choice.id) || spots.some((q) => between(q, choice.xy) < PLACE_GAP_M) ||
        candidates.some((q) => between(q.xy, choice.xy) < 3_000)) continue;
    seen.add(choice.id);
    candidates.push(choice);
  }
  const usable = await Promise.all(candidates.map(({ p }) => isDry(...p.at).catch(() => false)));
  for (const [{ p, xy, id }, ok] of candidates.map((c, i) => [c, usable[i]] as const)) {
    if (out.length >= LIMIT) break;
    if (!ok || spots.some((q) => between(q, xy) < PLACE_GAP_M)) continue;
    const [lng, lat] = p.at;
    const n: Neighbor = { id, lng: normalLon(lng), lat, name: p.name, population: POP[p.kind], form: p.kind === "city" || p.kind === "town" ? "republic" : "monarchy", mapped: true };
    n.economy = startNeighborEconomy(n, SPECIALTIES[out.length % SPECIALTIES.length]);
    spots.push(xy);
    out.push(n);
  }
  return out;
}

export function buildRegionLinks(origin: RegionOrigin, neighbors: readonly Neighbor[], ways: readonly MapRoad[], dry: (a: Point, b: Point) => boolean): RegionalLink[] {
  const frame = makeFrame(origin.lat, origin.lng);
  const net: Net = { adj: new Map(), edges: [] };
  const points: Point[] = [];
  const coords = new Map<string, number>();
  const bridges = new Set<string>();
  const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
  const parent: number[] = [];
  const ground: [number, number][] = [];
  const node = (at: Point): number => {
    // Half-metre quantization reunites duplicate points across a tile seam, not separate riverbanks.
    const key = `${Math.round(at[0] * 2)}:${Math.round(at[1] * 2)}`;
    const found = coords.get(key);
    if (found !== undefined) return found;
    const id = points.push(at) - 1;
    coords.set(key, id);
    parent[id] = id;
    return id;
  };
  const root = (i: number): number => {
    while (i !== parent[i]) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const edge = (a: number, b: number): void => {
    if (a === b) return;
    const aa = net.adj.get(a) ?? [];
    if (aa.some(([id]) => id === b)) return;
    const distance = between(points[a], points[b]);
    const bb = net.adj.get(b) ?? [];
    aa.push([b, distance]); bb.push([a, distance]);
    net.adj.set(a, aa); net.adj.set(b, bb);
    parent[root(a)] = root(b);
  };
  const bridgeNodes = new Set<number>();
  for (const w of ways) {
    const a = node(frame.toLocal(...w.from)), b = node(frame.toLocal(...w.to));
    if (a === b) continue;
    if (w.bridge) {
      bridges.add(edgeKey(a, b)); bridgeNodes.add(a); bridgeNodes.add(b);
    } else ground.push([a, b]);
    edge(a, b);
  }
  const grid = new Map<string, Set<number>>();
  const cell = (p: Point) => `${Math.floor(p[0] / GRID)}:${Math.floor(p[1] / GRID)}`;
  for (const [id, [a, b]] of ground.entries()) {
    const p = points[a], q = points[b], count = Math.max(1, Math.ceil(between(p, q) / (GRID / 2)));
    for (let i = 0; i <= count; i++) {
      const key = cell([p[0] + (q[0] - p[0]) * i / count, p[1] + (q[1] - p[1]) * i / count]);
      const edges = grid.get(key) ?? new Set();
      edges.add(id);
      grid.set(key, edges);
    }
  }
  const nearby = (at: Point, limit: number) => {
    const found = new Set<number>();
    for (let x = Math.floor((at[0] - limit) / GRID) - 1; x <= Math.floor((at[0] + limit) / GRID) + 1; x++)
      for (let y = Math.floor((at[1] - limit) / GRID) - 1; y <= Math.floor((at[1] + limit) / GRID) + 1; y++)
        for (const g of grid.get(`${x}:${y}`) ?? []) found.add(g);
    return [...found].flatMap((i) => {
      const [a, b] = ground[i], p = points[a], q = points[b];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const t = Math.max(0, Math.min(1, ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / (dx * dx + dy * dy)));
      const foot: Point = [p[0] + t * dx, p[1] + t * dy], d = between(at, foot);
      return d <= limit ? [{ a, b, foot, d }] : [];
    }).sort((a, b) => a.d - b.d);
  };
  const connect = (from: number, on: ReturnType<typeof nearby>[number]): void => {
    const to = node(on.foot);
    edge(on.a, to); edge(to, on.b); edge(from, to);
  };
  // Vector simplification can leave short gaps in a mapped junction. Rejoin only
  // dry, known pieces; never attach to the interior of a bridge or invent a river crossing.
  const originalNodes = points.length;
  for (let i = 0; i < originalNodes; i++) {
    if (bridgeNodes.has(i) || net.adj.get(i)?.length !== 1) continue;
    const at = points[i];
    const nearest = nearby(at, GAP_M).find((p) => root(p.a) !== root(i) && dry(at, p.foot));
    if (nearest) connect(i, nearest);
  }

  const terminals = neighbors.flatMap((n) => {
    const at = frame.toLocal(n.lng, n.lat), gate = node(at);
    let joined = 0;
    for (const nearest of nearby(at, ROAD_GATE_M)) {
      if (root(nearest.a) === root(gate)) { if (!joined) joined++; continue; }
      if (nearest.d >= 0.05 && !dry(at, nearest.foot)) continue;
      connect(gate, nearest);
      if (++joined >= 3) break;
    }
    return joined ? [{ n, node: gate }] : [];
  });
  const junctions=new Set(points.filter((_,id)=>(net.adj.get(id)?.length??0)>2));
  const out: RegionalLink[] = [];
  const roots: typeof terminals = [];
  for (const target of terminals) {
    // Connect to the nearest already surveyed road settlement; leave disconnected components separate.
    const tree = treeFrom(net, [[target.node, 0]], 2 * REGION_RADIUS_M);
    const closest = roots.filter((r) => !!tree.dist.get(r.node)).sort((a, b) => tree.dist.get(a.node)! - tree.dist.get(b.node)!)[0];
    if (closest) {
      const path = nodePath(tree, closest.node);
      if (path && path.length > 1) {
        const runs: { bridge: boolean; xy: Point[] }[] = [];
        for (let i = 1; i < path.length; i++) {
          const bridge = bridges.has(edgeKey(path[i - 1], path[i]));
          const last = runs.at(-1);
          if (!last || last.bridge !== bridge || last.xy.length >= POINTS_PER_SECTION) runs.push({ bridge, xy: [points[path[i - 1]], points[path[i]]] });
          else last.xy.push(points[path[i]]);
        }
        const geo = (p: Point): Point => {
          const [lng, lat] = frame.toLngLat(...p);
          return [normalLon(lng), lat];
        };
        const development = Math.min(target.n.population, closest.n.population);
        const hub = Math.max(target.n.population, closest.n.population);
        out.push({
          from: target.n.id, to: closest.n.id, level: development >= 200 ? "stone" : hub >= 200 || development >= 100 ? "dirt" : "path",
          sections: runs.map(({ bridge, xy }) => ({ bridge, points: (bridge ? xy : roundRoad(xy, dry, junctions)).map(geo) })),
        });
      }
    }
    roots.push(target);
  }
  return out;
}

// Keep each curve inside a small dry corner, checking the swept chord. Never round a bridge or a wet turn.
function roundRoad(line: Point[], dry: (a: Point, b: Point) => boolean, junctions: ReadonlySet<Point>): Point[] {
  if (line.length < 3) return line;
  const out = [line[0]];
  for (let i = 1; i + 1 < line.length; i++) {
    const a = line[i - 1], b = line[i], c = line[i + 1];
    const p = between(a, b), q = between(b, c);
    if (junctions.has(b) || Math.min(p, q) < 2) { out.push(b); continue; }
    const bite = Math.min(35, p / 4, q / 4);
    const start: Point = [b[0] + (a[0] - b[0]) * bite / p, b[1] + (a[1] - b[1]) * bite / p];
    const end: Point = [b[0] + (c[0] - b[0]) * bite / q, b[1] + (c[1] - b[1]) * bite / q];
    const middle: Point = [(start[0] + 2 * b[0] + end[0]) / 4, (start[1] + 2 * b[1] + end[1]) / 4];
    if (dry(start, middle) && dry(middle, end)) out.push(start, middle, end);
    else out.push(b);
  }
  out.push(line.at(-1)!);
  return out;
}
