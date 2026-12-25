import { depotCallsOf, depotReturnsAfter, planDepotTrips, type DepotCall } from "./fireDepotDuty";
import { BUILDINGS } from "./buildings";
import { residentMoveFactor } from "./needs";
import { ageOf, isAdultAge, lotFront } from "./people";
import { roadNet } from "./roadNetCache";
import { navigationRoads } from "./navigationRoads";
import type { Building, Resident, SimState } from "./types";
import { snapToRoad, spotTree, walkMetres, walkTo, type Spot } from "./walkNet";

export const BUCKETS = { perWell: 4, perRoof: 3, total: 24, muster: 300, doorWalk: 16 };

type XY = [number, number];
export interface BucketTrip {
  residentId: number;
  wellId: number;
  structureId: number;
  water: number; // intensity removed in one ten-minute step
  depotId?: number; // a station uses its own hand-pump reservoir instead of a well
  call?: DepotCall; // accepted target and dispatch radius, not the current radius setting
  travel?: number; // minutes to wheel the loaded apparatus along this route
  arrival?: number; // first water cannot arrive before the approach is complete
  pts: XY[]; // the return leg retraces this path empty-handed
}

interface Supply {
  id: number;
  door: XY;
  reach: number;
  spot?: Spot;
  carriers?: Resident[];
  used: number;
}

// Update visible orders immediately when roofs change or the player intervenes.
// Suppression itself always uses the live road network and roster at tick start.
export function dispatchBuckets(s: SimState): SimState {
  if (!s.weather.fire) return s;
  const { buckets: _, depotCalls: _old, ...fire } = s.weather.fire;
  const trips = planBuckets(s);
  const calls = depotCallsOf(trips);
  const returns = depotReturnsAfter(s, _old, calls, _);
  const { depotReturns: _returns, ...weather } = s.weather;
  return { ...s, weather: { ...weather, ...(returns && { depotReturns: returns }), fire: trips.length ? { ...fire, buckets: trips, ...(calls.length && { depotCalls: calls }) } : fire } };
}

// Emergency duty is available at night too. One local shortest-path tree per
// threatened door, then one per selected well shared by all nearby households.
export function planBuckets(s: SimState): BucketTrip[] {
  const fire = s.weather.fire;
  if (!fire || s.weather.fireResponse === false) return [];
  const points = [fire, ...(fire.neighbors ?? [])];
  const roofs = points.filter(p => p.structureId && s.buildings[p.structureId]?.state === "active");
  const busy = new Set(points.map(p => p.buildingId));
  const unsafe = new Set(roofs.map(p => p.structureId));
  const wells: Supply[] = [], stations: Building[] = [];
  for (const key in s.buildings) {
    const b = s.buildings[key];
    const template = BUILDINGS[b.template];
    if (b.state === "active" && template?.fireDepot && !unsafe.has(b.id)) stations.push(b);
    if (b.state === "active" && template?.water && template.service && !unsafe.has(b.id)) {
      wells.push({ id: b.id, reach: template.service.reach, door: lotFront(b), used: 0 });
    }
  }
  const trips: BucketTrip[] = planDepotTrips(s, points, stations, unsafe, BUCKETS.total, BUCKETS.perRoof);
  if (!roofs.length || !wells.length || trips.length >= BUCKETS.total) return trips;
  const walkRoads=navigationRoads(s),net = roadNet(walkRoads);
  if (!net.edges.length) return [];
  const assigned = new Set(trips.map(t => t.residentId));
  for (const r of s.weather.depotReturns ?? []) if (r.until > s.gameMinutes) assigned.add(r.residentId);
  const homes = new Map<number, Spot | null>();

  function recruit(w: Supply, from: Spot): Resident[] {
    const tree = spotTree(net, from, BUCKETS.muster);
    const candidates: { r: Resident; distance: number }[] = [];
    for (const key in s.households) {
      const h = s.households[key];
      const id = h.home ?? 0;
      if (unsafe.has(id)) continue; // the household is evacuating
      let spot = homes.get(id);
      if (spot === undefined) {
        const [x, y] = id ? lotFront(s.buildings[id]) : [0, 0];
        if (Math.abs(x - w.door[0]) > BUCKETS.muster || Math.abs(y - w.door[1]) > BUCKETS.muster) continue;
        spot = snapToRoad(net, x, y);
        homes.set(id, spot);
      }
      if (!spot || spot.off > BUCKETS.doorWalk) continue;
      const distance = walkMetres(tree, from, spot);
      if (distance > BUCKETS.muster) continue;
      if (candidates.length === BUCKETS.total && distance > candidates[BUCKETS.total - 1].distance) continue;
      for (const who of h.members) {
        const r = s.residents[who];
        if (!r || assigned.has(who) || r.inClass || !isAdultAge(ageOf(r.born, s.gameMinutes))) continue;
        if ((s.fp?.active && s.fp.residentId === who) || (r.job !== null && (busy.has(r.job) || BUILDINGS[s.buildings[r.job]?.template]?.fireDepot))) continue;
        // Keep only the nearest responders, breaking equal distances by resident id.
        let i = candidates.length;
        while (i && (distance < candidates[i - 1].distance || (distance === candidates[i - 1].distance && r.id < candidates[i - 1].r.id))) i--;
        if (i < BUCKETS.total) {
          candidates.splice(i, 0, { r, distance });
          if (candidates.length > BUCKETS.total) candidates.pop();
        }
      }
    }
    // Only the nearest 24 can ever be used, even if other wells share them.
    return candidates.map(c => c.r);
  }

  const maxReach = wells.reduce((n, w) => Math.max(n, w.reach), 0);
  roofs.sort((a, b) => Number(b.structureId === fire.priority) - Number(a.structureId === fire.priority)
    || b.intensity - a.intensity || a.at - b.at || a.structureId! - b.structureId!);
  for (const point of roofs) {
    const b: Building = s.buildings[point.structureId!];
    const door = lotFront(b);
    const end = snapToRoad(net, ...door);
    if (!end || end.off > BUCKETS.doorWalk) continue;
    const tree = spotTree(net, end, maxReach);
    const routes: { w: Supply; distance: number }[] = [];
    for (const w of wells) {
      if (w.used >= BUCKETS.perWell || Math.abs(w.door[0] - door[0]) > w.reach || Math.abs(w.door[1] - door[1]) > w.reach) continue;
      const spot = w.spot ?? snapToRoad(net, ...w.door);
      if (!spot || spot.off > BUCKETS.doorWalk) continue;
      w.spot = spot;
      const distance = walkMetres(tree, end, spot);
      if (distance <= w.reach) routes.push({ w, distance });
    }
    let count = trips.filter(t => t.structureId === b.id).length;
    if (count >= BUCKETS.perRoof) continue;
    for (const { w, distance } of routes.sort((a, b) => a.distance - b.distance || a.w.id - b.w.id)) {
      const spot = w.spot!;
      const walk = walkTo(tree, end, spot, w.reach);
      if (!walk) continue;
      const path: XY[] = [w.door, spot.at];
      for (const n of walk.nodes.reverse()) path.push([walkRoads.nodes[n].x, walkRoads.nodes[n].y]);
      path.push(end.at, door);
      const pts = path.filter(([x, y], i) => !i || x !== path[i - 1][0] || y !== path[i - 1][1]);
      for (const r of w.carriers ??= recruit(w, spot)) {
        if (assigned.has(r.id)) continue;
        assigned.add(r.id);
        const water = 0.11 * residentMoveFactor(r) / (1 + distance / w.reach);
        trips.push({ residentId: r.id, wellId: w.id, structureId: b.id, water, pts });
        w.used++;
        count++;
        if (trips.length >= BUCKETS.total) return trips;
        if (count === BUCKETS.perRoof || w.used === BUCKETS.perWell) break;
      }
      if (count === BUCKETS.perRoof) break;
    }
  }
  return trips;
}
