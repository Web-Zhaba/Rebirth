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

export function regionalLevel(a: number, b: number): RegionalLink["level"] {
  const development = Math.min(a,b), hub = Math.max(a,b);
  return development >= 200 ? "stone" : hub >= 200 || development >= 100 ? "dirt" : "path";
}

// Candidate-only metadata, in local metres. Strip it after certifying the invented attachments;
// never serialize these preliminary links in place of established roads.
export type MappedCandidate = RegionalLink & { pendingGround?: [Point, Point][] };

export function buildRegionLinks(origin: RegionOrigin, neighbors: readonly Neighbor[], ways: readonly MapRoad[], dry: (a: Point, b: Point) => boolean): MappedCandidate[] {
  const frame = makeFrame(origin.lat, origin.lng);
  const net: Net = { adj: new Map(), edges: [] };
  const points: Point[] = [];
  const coords = new Map<string, number>();
  const bridges = new Set<string>();
  const invented = new Set<string>();
  const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
  const parent: number[] = [];
  const ground: [number, number][] = [];
  const node = (at: Point, exact = false): number => {
    // Half-metre quantization reunites duplicate points across a tile seam, not separate riverbanks.
    let key = `${Math.round(at[0] * 2)}:${Math.round(at[1] * 2)}`;
    let found = coords.get(key);
    // Survey gates and projections must not snap silently over even a tiny unknown strip.
    if (exact && found !== undefined && between(points[found], at) > 1e-6) {
      key = `exact:${at[0]}:${at[1]}`; found = coords.get(key);
    }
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
  const edge = (a: number, b: number, added = false): void => {
    if (a === b) return;
    const aa = net.adj.get(a) ?? [];
    if (aa.some(([id]) => id === b)) return;
    if (added) invented.add(edgeKey(a,b));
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
    const to = node(on.foot, true);
    edge(on.a, to); edge(to, on.b); edge(from, to, true);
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
    const at = frame.toLocal(n.lng, n.lat), gate = node(at,true);
    let joined = 0;
    for (const nearest of nearby(at, ROAD_GATE_M)) {
      if (root(nearest.a) === root(gate)) { if (!joined) joined++; continue; }
      if (nearest.d > 1e-6 && !dry(at, nearest.foot)) continue;
      connect(gate, nearest);
      if (++joined >= 3) break;
    }
    return joined ? [{ n, node: gate }] : [];
  });
  const out: MappedCandidate[] = [];
  const roots: typeof terminals = [];
  for (const target of terminals) {
    // Connect to the nearest already surveyed road settlement; leave disconnected components separate.
    const tree = treeFrom(net, [[target.node, 0]], 2 * REGION_RADIUS_M);
    const closest = roots.filter((r) => !!tree.dist.get(r.node)).sort((a, b) => tree.dist.get(a.node)! - tree.dist.get(b.node)!)[0];
    if (closest) {
      const path = nodePath(tree, closest.node);
      if (path && path.length > 1) {
        const runs: { bridge: boolean; xy: Point[] }[] = [];
        const pendingGround: [Point,Point][] = [];
        for (let i = 1; i < path.length; i++) {
          const key=edgeKey(path[i-1],path[i]);
          if (invented.has(key)) pendingGround.push([points[path[i-1]],points[path[i]]]);
          const bridge = bridges.has(key);
          const last = runs.at(-1);
          if (!last || last.bridge !== bridge || last.xy.length >= POINTS_PER_SECTION) runs.push({ bridge, xy: [points[path[i - 1]], points[path[i]]] });
          else last.xy.push(points[path[i]]);
        }
        const geo = (p: Point): Point => {
          const [lng, lat] = frame.toLngLat(...p);
          return [normalLon(lng), lat];
        };
        out.push({
          from: target.n.id, to: closest.n.id, level: regionalLevel(target.n.population, closest.n.population),
          // OSM vertices and bridge banks are authoritative. Only generated roads are rounded.
          sections: runs.map(({ bridge, xy }) => ({ bridge, points: xy.map(geo) })),
          ...(pendingGround.length && {pendingGround}),
        });
      }
    }
    roots.push(target);
  }
  return out;
}
