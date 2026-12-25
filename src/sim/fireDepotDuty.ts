import type { BucketTrip } from "./bucketCrew";
import { fireDepotRadius, FIRE_DEPOT_RADIUS } from "./fireDepotRadius";
import { footRoutes } from "./footRoutes";
import type { FirePoint } from "./incidents";
import { capacityOf } from "./jobs";
import { isWorkHour } from "./levers";
import { calendar } from "./time";
import { residentMoveFactor } from "./needs";
import { ageOf, isAdultAge, lotFront } from "./people";
import { roadNet } from "./roadNetCache";
import { navigationRoads } from "./navigationRoads";
import type { Building, Resident, SimState } from "./types";
import { polyLength, snapToRoad, spotTree, walkTo, WALK_SPEED, type Spot, type Tree } from "./walkNet";

type XY = [number, number];
// The accepted order and earliest station-ready time are durable. Paths and suppression are always derived.
export interface DepotCall { residentId: number; depotId: number; x: number; y: number; structureId: number; sent: number; limit: number; readyAt?: number }
export interface DepotReturn { residentId: number; depotId: number; until: number }
export interface DepotTrip extends BucketTrip { depotId: number; call: DepotCall; arrival: number }
// About 1 km/h moving a loaded hand pump; the client uses the same trip duration.
const CART_M_PER_MIN = WALK_SPEED / 4;
export const MAX_DEPOT_RETURN = Math.ceil(FIRE_DEPOT_RADIUS.max / (WALK_SPEED * 0.5)); // worst-case empty return
const sameCall = (a: DepotCall, b: DepotCall) =>
  a.residentId === b.residentId && a.depotId === b.depotId && a.sent === b.sent && a.structureId === b.structureId && a.x === b.x && a.y === b.y;

// Retiring a call reserves the time necessary to walk back and refill at the station.
// During a partial first approach, only the distance that could have been covered is charged.
// Once a crew reaches its target we conservatively allow the complete return, even if its visual bucket cycle was underway.
export function depotReturnsAfter(s: SimState, before: readonly DepotCall[] = [], keep: readonly DepotCall[] = [],
  trips: readonly BucketTrip[] = []): DepotReturn[] | undefined {
  if (!s.weather.depotReturns?.length && !before.length) return undefined;
  const minute = s.gameMinutes;
  const result = new Map((s.weather.depotReturns ?? []).filter(r => r.until > minute && s.residents[r.residentId])
    .map(r => [r.residentId, r]));
  for (const c of before) {
    if (keep.some(next => sameCall(c, next))) continue;
    const r = s.residents[c.residentId];
    if (!r) continue;
    const factor = residentMoveFactor(r);
    const route = trips.find(t => t.call && sameCall(t.call, c));
    const distance = route ? Math.min(c.limit, polyLength(route.pts)) : c.limit;
    const night = isWorkHour(calendar(c.sent).hour, s.levers) ? 0 : Math.max(0, r.commute ?? 0);
    const available = Math.max(c.sent + night, c.readyAt ?? 0);
    const covered = Math.min(distance, Math.max(0, minute - available - 1) * CART_M_PER_MIN * factor);
    const until = Math.max(c.readyAt ?? 0, minute + Math.min(MAX_DEPOT_RETURN, covered / (WALK_SPEED * factor)));
    const existing = result.get(c.residentId);
    if (until > minute && (!existing || until > existing.until))
      result.set(c.residentId, { residentId: c.residentId, depotId: c.depotId, until });
  }
  return result.size ? [...result.values()] : undefined;
}
const LOAD = 0.26; // trained crew with the station's hand pump and cistern; intensity per 10 game min
const key = (x: number, y: number, id = 0) => `${id}:${x}:${y}`;
interface Depot {
  b: Building; door: XY; radius: number; cap: number; crew: Resident[];
  from?: Spot | null; tree?: Tree;
}
interface Route { pts: XY[]; metres: number }

// Run only during an incident. The dispatcher shares a bounded walking tree between a station's crew,
// and keeps accepted orders ahead of new alarms. Missing staff, roads and unsafe addresses release a call.
export function planDepotTrips(s: SimState, points: readonly FirePoint[], stations: Building[], unsafe: ReadonlySet<number | undefined>, max: number, perPoint: number): DepotTrip[] {
  if (!stations.length) return [];
  const depots = new Map<number, Depot>();
  for (const b of stations) {
    const cap = capacityOf(b, s);
    if (cap > 0) depots.set(b.id, { b, door: lotFront(b), radius: fireDepotRadius(b), cap, crew: [] });
  }
  if (!depots.size) return [];
  const walkRoads=navigationRoads(s),net = roadNet(walkRoads);
  if (!net.edges.length) return [];
  for (const k in s.residents) {
    const r = s.residents[k], d = r.job != null && depots.get(r.job);
    if (!d || d.crew.length >= d.cap || r.inClass || !isAdultAge(ageOf(r.born, s.gameMinutes))
      || (s.fp?.active && s.fp.residentId === r.id) || unsafe.has(s.households[r.household]?.home ?? -1)) continue;
    d.crew.push(r);
  }
  for (const [id, d] of depots) if (!d.crew.length) depots.delete(id);
  if (!depots.size) return [];
  const feet = footRoutes(s);
  const targetSpots = new Map<FirePoint, { spot: Spot; tail: XY[] } | null>();
  const cache = new Map<Depot, Map<FirePoint, Route | null>>();
  function route(d: Depot, p: FirePoint, limit: number): Route | null {
    const roof = p.structureId ? s.buildings[p.structureId] : undefined;
    if (p.structureId && (!roof || roof.state !== "active" || roof.lot.cx !== p.x || roof.lot.cy !== p.y)) return null;
    const goal: XY = roof ? lotFront(roof) : [p.x, p.y];
    if (Math.hypot(d.door[0] - goal[0], d.door[1] - goal[1]) > limit) return null;
    let per = cache.get(d);
    if (!per) cache.set(d, per = new Map());
    const known = per.get(p);
    if (known !== undefined) return known && known.metres <= limit ? known : null;
    if (d.from === undefined) d.from = feet.roadAccess(walkRoads, d.door, snapToRoad(net, ...d.door));
    if (!d.from || d.from.off > 16) return null;
    const tree = d.tree ??= spotTree(net, d.from, FIRE_DEPOT_RADIUS.max);
    let dst = targetSpots.get(p);
    if (dst === undefined) {
      const snapped = snapToRoad(net, ...goal);
      dst = null;
      if (snapped) {
        if (roof && snapped.off <= 16 && feet.roadAccess(walkRoads, goal, snapped)) dst = { spot: snapped, tail: [snapped.at, goal] };
        else if (!roof) {
          const last = feet.between(snapped.at, goal, FIRE_DEPOT_RADIUS.max);
          if (last) dst = { spot: { ...snapped, off: last.metres }, tail: last.pts };
        }
      }
      targetSpots.set(p, dst);
    }
    const walk = dst && walkTo(tree, d.from, dst.spot, FIRE_DEPOT_RADIUS.max);
    if (!walk || !dst) { per.set(p, null); return null; }
    const all: XY[] = [d.door, d.from.at, ...walk.nodes.map((id): XY => [walkRoads.nodes[id].x, walkRoads.nodes[id].y]), ...dst.tail];
    const pts = all.filter((pt, i) => !i || pt[0] !== all[i-1][0] || pt[1] !== all[i-1][1]);
    const found = pts.length >= 2 ? { pts, metres: walk.metres } : null;
    per.set(p, found);
    return found && found.metres <= limit ? found : null;
  }

  const trips: DepotTrip[] = [], assigned = new Set<number>(), loads = new Map<FirePoint, number>();
  const byTarget = new Map(points.map(p => [key(p.x, p.y, p.structureId), p]));
  const add = (d: Depot, r: Resident, p: FirePoint, path: Route, sent: number, limit: number, readyAt?: number) => {
    const { x, y, structureId = 0 } = p;
    const factor = residentMoveFactor(r);
    const call: DepotCall = { depotId: d.b.id, residentId: r.id, x, y, structureId, sent, limit, ...(readyAt !== undefined && { readyAt }) };
    const muster = isWorkHour(calendar(sent).hour, s.levers) ? 0 : Math.max(0, r.commute ?? 0);
    const travel = path.metres / (CART_M_PER_MIN * factor);
    trips.push({ depotId: d.b.id, residentId: r.id, structureId, call, wellId: d.b.id, pts: path.pts, travel, arrival: Math.max(sent + muster, readyAt ?? sent) + 1 + travel,
      water: LOAD * factor / (1 + path.metres / FIRE_DEPOT_RADIUS.max) });
    assigned.add(r.id);
    loads.set(p, (loads.get(p) ?? 0) + 1);
  };
  for (const c of s.weather.fire?.depotCalls ?? []) {
    const d = depots.get(c.depotId), r = d?.crew.find(r => r.id === c.residentId);
    const p = byTarget.get(key(c.x, c.y, c.structureId));
    if (!d || !r || !p || assigned.has(r.id) || (loads.get(p) ?? 0) >= perPoint) continue;
    const path = route(d, p, c.limit);
    if (path) add(d, r, p, path, c.sent, c.limit, c.readyAt);
    if (trips.length >= max) return trips;
  }
  const returns = new Map(depotReturnsAfter(s, s.weather.fire?.depotCalls, depotCallsOf(trips), s.weather.fire?.buckets)
    ?.map(r => [r.residentId, r.until]));
  const free = new Set([...depots.values()].filter(d => d.crew.some(r => !assigned.has(r.id))));
  const ranked = [...points].sort((a,b) => Number(!!b.structureId && b.structureId === s.weather.fire?.priority) - Number(!!a.structureId && a.structureId === s.weather.fire?.priority)
    || Number(!!b.structureId) - Number(!!a.structureId) || b.intensity-a.intensity || a.at-b.at || a.x-b.x || a.y-b.y);
  for (const p of ranked) {
    if (!free.size) break;
    if ((loads.get(p) ?? 0) >= perPoint) continue;
    const options: { d: Depot; path: Route }[] = [];
    for (const d of free) {
      const path = route(d, p, d.radius);
      if (path) options.push({ d, path });
    }
    for (const {d, path} of options.sort((a,b) => a.path.metres-b.path.metres || a.d.b.id-b.d.b.id)) {
      for (const r of d.crew) {
        if (!assigned.has(r.id)) add(d, r, p, path, s.gameMinutes, d.radius, returns.get(r.id));
        if (trips.length >= max) return trips;
        if ((loads.get(p) ?? 0) >= perPoint) break;
      }
      if (d.crew.every(r => assigned.has(r.id))) free.delete(d);
      if ((loads.get(p) ?? 0) >= perPoint) break;
    }
  }
  return trips;
}

export const depotCallsOf = (buckets: readonly BucketTrip[]) => buckets.flatMap(t => t.call ? [t.call] : []);
