import { unit, type CarryCargo, type CartCargo, type Light, type Rest, type Trip } from "../map/life";
import { BUILDINGS, CREW, FOCUS_CREWS, recipeOf, siteCrew } from "./buildings";
import { EVENING } from "./evening";
import { tolokaActive, workHours } from "./levers";
import { idleWorkplaces, inputOf } from "./fields";
import { polyLength, walkTo, WALK_SPEED, MAX_COMMUTE, snapToRoad, spotTree, treeFrom, type Spot, type Walk } from "./walkNet";
import { ageOf, buildingCentre, constructionWork, isAdultAge, isFinishedHouse, isWorkplace, lotFront } from "./people";
import { footRoutes, OFFROAD_SPEED } from "./footRoutes";
import { roadNet } from "./roadNetCache";
import { navigationRoads } from "./navigationRoads";
import { residentMoveFactor } from "./needs";
import { SHELTER_DRAW_DISTANCE, shelterDoor, shelterPoint } from "./shelters";
import { worksFromCamp } from "./jobs";
import { GOOD } from "./production";
import { isCleared } from "./clearing";
import { fieldWorkReach, fieldWorkWorkerAssignments, fireDuty, isFieldWorkBuilding, type FieldWorkSlot } from "./fieldWork";
import { SIGNS } from "./weatherSigns";
import { ORIGIN_RADIUS, ROAD_KINDS, roadCrew, workableEdges } from "./roads";
import { pedestrianLanes } from "./walkLanes";
import { CAMP_STORE_ID, Ledger } from "./storage";
import { CELL_SIZE, pointInPolygon } from "./zones";
import { START_MINUTE_OF_DAY } from "./time";
import { byGood } from "./goods";
import type { Building, Resident, SimState, Stock } from "./types";

// Visual life: derived from the state once per game day and never stored in it.
export interface LifeData {
  day: number;
  trips: Trip[];
  rests: Rest[]; // every resident, where they stay off their walks
  traffic: Record<number, number>; // road edge id -> commuters using it per day
  lights: Light[];
}

export const MAX_WALKERS = 300;
export const MAX_ERRANDS = 60; // daytime/evening neighborhood errands and strolls
export const MAX_CARTS = 6; // per producer per day
export const CART_SPEED = 3000 / 60; // m per game minute, 3 km/h
export const CART_RANGE = 6000; // m of road from the camp
export const LOAD: Record<keyof Stock, number> = byGood((g) => g.load); // units in one cart load
const CART_CARGO: Record<keyof Stock, CartCargo> = {
  logs: "logs",
  planks: "planks",
  stone: "stone",
  food: "food",
  clothes: "goods",
  dishes: "goods",
  furniture: "goods",
  tools: "goods",
};
const cargoForGood = (good: keyof Stock | undefined): CarryCargo => {
  if (good === "logs" || good === "planks" || good === "stone" || good === "food") return good;
  return "goods";
};

export const MAX_GUESTS = 12; // evening walkers to one tavern
const DAY_MIN = 1440;
export const CAMP_CLEAR = 3; // m around the founding point the tent folk leave free
export const CAMP_PER = 1.6; // m of camp radius per square root of its people
const ERRAND_REACH = 350; // m along road for neighborhood errands
const CART_ID0 = 2 ** 30;
const EVENING_ID0 = 2 ** 29;
const FIELD_TRIP_ID0 = 2 ** 28;
const ERRAND_ID0 = 2 ** 27;

// The day's timetable in game minutes of the day, from the work hours the levers set (07-19, 05-21 in the «Долгий
// день»): walkers leave for work within the hour before it starts and head home within the hour after it ends.
export interface Schedule {
  toWork: number; // earliest departure to work
  workFrom: number;
  workTo: number;
  homeAt: number; // earliest departure home
}
export function scheduleOf(l: Parameters<typeof workHours>[0]): Schedule {
  const w = workHours(l);
  return { toWork: (w.start - 1) * 60, workFrom: w.start * 60, workTo: w.end * 60, homeAt: w.end * 60 };
}

const roundPoint = ([x, y]: Pt): Pt => [cm(x), cm(y)];
const round2 = (pts: Pt[]): Pt[] => pts.map(roundPoint);
const centre = (b: Building): [number, number] => {
  const [x, y] = buildingCentre(b);
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
};

type Pt = [number, number];

// A new work site or a newly usable road can change the current day's routes.
// Ignore incremental labour: it moves progress bars, not people.
export function lifeLayoutChanged(before: SimState, after: SimState): boolean {
  const differs = <T>(a: Record<number, T>, b: Record<number, T>, changed: (old: T, next: T) => boolean): boolean => {
    if (a === b) return false;
    for (const id in a) if (!(id in b)) return true;
    for (const id in b) if (!(id in a) || (a[id] !== b[id] && changed(a[id], b[id]))) return true;
    return false;
  };
  if (before.region?.links !== after.region?.links || before.region?.homeAccess !== after.region?.homeAccess) return true;
  if (before.roads.nodes !== after.roads.nodes || differs(before.roads.edges, after.roads.edges, (a, b) =>
    a.kind !== b.kind || a.a !== b.a || a.b !== b.b || (a.done >= a.labor) !== (b.done >= b.labor) ||
    a.upgrade?.kind !== b.upgrade?.kind || a.stone !== b.stone)) return true;
  if (differs(before.buildings, after.buildings, (a, b) =>
    a.template !== b.template || a.state !== b.state || a.lot !== b.lot || a.paid !== b.paid || !!a.upgrade !== !!b.upgrade)) return true;
  if (tolokaActive(before.levers, before.gameMinutes) !== tolokaActive(after.levers, after.gameMinutes)) return true;
  const a = before.clearings, b = after.clearings;
  return a !== b && (a.length !== b.length || a.some((c, i) => c !== b[i] && (c.id !== b[i].id || isCleared(c) !== isCleared(b[i]))));
}

interface Commuter {
  id: number;
  points: () => Pt[];
  speed: number; // m per game minute: a hungry or tired resident walks slower
  builder?: true;
}

export function computeLife(s: SimState, day = 0): LifeData {
  const walkRoads=navigationRoads(s),net = roadNet(walkRoads);
  const foot = footRoutes(s);
  const trips: Trip[] = [];
  const traffic: Record<number, number> = {};
  const lights: Light[] = [];
  const sch = scheduleOf(s);

  // lights: houses with a household (vacant ones stay dark), workplaces with at least one worker (a workshop
  // whose input is missing stays dark), taverns glow in the evening
  const worked = new Set<number>();
  for (const r of Object.values(s.residents)) if (r.job !== null) worked.add(r.job);
  const lit = new Set<number>();
  for (const h of Object.values(s.households)) {
    if (h.home === null || h.members.length === 0 || lit.has(h.home)) continue;
    const b = s.buildings[h.home];
    if (!isFinishedHouse(b)) continue;
    lit.add(b.id);
    const [x, y] = centre(b);
    lights.push({ id: b.id, x, y, kind: "house" });
  }
  for (const b of Object.values(s.buildings)) {
    if (!isWorkplace(b) || !worked.has(b.id)) continue;
    const input = inputOf(b.template);
    if (input && s.stock[input] <= 1e-9) continue;
    const [x, y] = centre(b);
    lights.push({ id: b.id, x, y, kind: BUILDINGS[b.template]?.evenings ? "tavern" : "work" });
  }
  const toloka = tolokaActive(s.levers, s.gameMinutes);
  const sites = constructionSites(s, toloka);
  const fieldSlots = fieldWorkAssignments(s, toloka, sites.length > 0);
  const rests = restsOf(s, sch, toloka, sites, fieldSlots);
  // what the figure of a walker needs of the resident: their sex and age today
  const person = (id: number) => ({ who: id, sex: s.residents[id].sex, age: ageOf(s.residents[id].born, s.gameMinutes) });
  const commuteTimes = new Map<number, { arrive: number; leave: number }>();

  const blockedFieldTrips = new Set<number>();
  const emitFieldTrips = () => {
    let fieldTripId = FIELD_TRIP_ID0;
    const span = Math.max(60, sch.workTo - sch.workFrom - 180);
    for (const [rid, slot] of fieldSlots) {
      if (slot.kind === "yard" || blockedFieldTrips.has(rid)) continue;
      const r = s.residents[rid];
      const work = r && r.job !== null ? s.buildings[r.job] : undefined;
      if (!r || !work) continue;
      const p = person(r.id);

      if (slot.transport === "boat") {
        const [cx, cy] = centre(work);
        const legLen = Math.hypot(slot.at[0] - cx, slot.at[1] - cy);
        if (legLen < 4) continue;
        const launchDist = Math.min(legLen * 0.5, Math.max(work.lot.w, work.lot.d) * CELL_SIZE * 0.45);
        const pierLaunch: [number, number] = [
          cx + ((slot.at[0] - cx) / legLen) * launchDist,
          cy + ((slot.at[1] - cy) / legLen) * launchDist,
        ];
        const boatDist = Math.hypot(slot.at[0] - pierLaunch[0], slot.at[1] - pierLaunch[1]);
        if (boatDist < 2) continue;
        const boatSpeed = WALK_SPEED * 0.72 * residentMoveFactor(r);
        const boatTravel = boatDist / boatSpeed;
        const times = commuteTimes.get(rid) ?? { arrive: sch.workFrom, leave: sch.workTo };
        const launchDepart = times.arrive;
        const dockDepart = Math.max(launchDepart + boatTravel + 15, times.leave - boatTravel);
        trips.push({
          id: fieldTripId++,
          kind: "boat",
          pts: round2([pierLaunch, slot.at]),
          depart: launchDepart,
          speed: boatSpeed,
          ...p,
          purpose: "work",
          midday: true,
        });
        const midMin = launchDepart + boatTravel + 10;
        const midMax = dockDepart - boatTravel * 2 - 20;
        if (midMax > midMin + 5) {
          const midDepart = Math.min(midMax, Math.max(midMin, sch.workFrom + 90 + unit(r.id, 40) * span));
          trips.push({
            id: fieldTripId++,
            kind: "boat",
            pts: round2([slot.at, pierLaunch]),
            depart: midDepart,
            speed: boatSpeed,
            ...p,
            purpose: "work",
            midday: true,
            carry: true,
          });
          trips.push({
            id: fieldTripId++,
            kind: "boat",
            pts: round2([pierLaunch, slot.at]),
            depart: midDepart + boatTravel + 10,
            speed: boatSpeed,
            ...p,
            purpose: "work",
            midday: true,
          });
        }
        trips.push({
          id: fieldTripId++,
          kind: "boat",
          pts: round2([slot.at, pierLaunch]),
          depart: dockDepart,
          speed: boatSpeed,
          ...p,
          purpose: "work",
          midday: true,
          carry: true,
        });
        continue;
      }

      const door = lotFront(work);
      const legLen = Math.hypot(door[0] - slot.at[0], door[1] - slot.at[1]);
      if (legLen < 4) continue;
      const speed = WALK_SPEED * residentMoveFactor(r);
      const travel = legLen / speed;
      const planting = slot.kind === "tend" && BUILDINGS[work.template]?.fieldWork === "forestry" && !fireDuty(s.weather, work.id);
      for (let round = 0; round < 2; round++) {
        const depart = sch.workFrom + 90 + ((round + unit(r.id, 40 + round)) / 2) * span;
        trips.push({
          id: fieldTripId++,
          kind: "walk",
          pts: round2([slot.at, door]),
          depart,
          speed,
          ...p,
          purpose: "work",
          midday: true,
          ...(slot.carry ? { carry: true as const, carryCargo: cargoForGood(GOOD[work.template]) } : {}),
        });
        trips.push({
          id: fieldTripId++,
          kind: "walk",
          pts: round2([door, slot.at]),
          depart: depart + travel + 12,
          speed,
          ...p,
          purpose: "work",
          midday: true,
          ...(planting ? { carry: true as const, carryCargo: "saplings" as const } : {}),
        });
      }
    }
  };


  // door -> its spot on the net, once per building
  const spot = new Map<number, Spot | null>();
  const locate = (b: Building): Spot | null => {
    let l = spot.get(b.id);
    if (l === undefined) {
      const [x, y] = lotFront(b);
      l = foot.roadAccess(walkRoads, [x, y], snapToRoad(net, x, y));
      spot.set(b.id, l);
    }
    return l;
  };
  // a walk drawn as points: the first door, the road where the walk joins it, the nodes passed, the road where it leaves, the last door
  const trail = (nodes: number[], from: [number, number], to: [number, number], doors: [[number, number], [number, number]]): [number, number][] => {
    const pts: [number, number][] = [doors[0], from, ...nodes.map((n): [number, number] => [walkRoads.nodes[n].x, walkRoads.nodes[n].y]), to, doors[1]];
    return pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
  };

  // edge between two adjacent nodes (the shortest one if several run in parallel)
  const edgeOf = new Map<number, { id: number; len: number }>();
  const pair = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  for (const e of Object.values(walkRoads.edges)) {
    if (e.done < e.labor) continue;
    const k = pair(e.a, e.b);
    const old = edgeOf.get(k);
    if (!old || e.length < old.len) edgeOf.set(k, { id: e.id, len: e.length });
  }

  const footTrail = (nodes: number[], from: Spot, to: Spot, doors: [[number, number], [number, number]], who: number) => {
    const pts: [number, number][] = [doors[0], from.at, ...nodes.map((n): [number, number] => [walkRoads.nodes[n].x, walkRoads.nodes[n].y]), to.at, doors[1]];
    const widths = [0];
    const width = (edge: number | undefined) => edge === undefined ? 0 : ROAD_KINDS[walkRoads.edges[edge].kind].width;
    if (!nodes.length) widths.push(width(from.edge.id));
    else {
      widths.push(width(from.edge.id));
      for (let i = 1; i < nodes.length; i++) widths.push(width(edgeOf.get(pair(nodes[i - 1], nodes[i]))?.id));
      widths.push(width(to.edge.id));
    }
    widths.push(0);
    return pedestrianLanes(pts, widths, who);
  };

  // the traffic of a walk: the edges between the nodes it passes, and the edges of its ends when it runs along
  // them for a stretch (a door right on a node counts nothing there); its own edge when it stays on one
  const countTraffic = (walk: Walk, from: Spot, to: Spot) => {
    const used = new Set<number>();
    if (walk.nodes.length === 0) used.add(from.edge.id);
    else {
      const first = walk.nodes[0];
      const last = walk.nodes[walk.nodes.length - 1];
      if ((from.edge.a === first ? from.t : from.edge.length - from.t) > 0) used.add(from.edge.id);
      if ((to.edge.a === last ? to.t : to.edge.length - to.t) > 0) used.add(to.edge.id);
      for (let i = 1; i < walk.nodes.length; i++) {
        const e = edgeOf.get(pair(walk.nodes[i - 1], walk.nodes[i]));
        if (e) used.add(e.id);
      }
    }
    for (const id of used) if(s.roads.edges[id]) traffic[id] = (traffic[id] ?? 0) + 1;
  };

  const trees = new Map<Spot, Map<number, ReturnType<typeof spotTree>>>();
  const trailFor = (from: Spot | null, to: Spot | null, doors: [Pt, Pt], who: number, limit: number, traffic = false) => {
    if (from && to) {
      let limits = trees.get(from);
      if (!limits) { limits = new Map(); trees.set(from, limits); }
      let tree = limits.get(limit);
      if (!tree) { tree = spotTree(net, from, limit); limits.set(limit, tree); }
      const walk = walkTo(tree, from, to, limit);
      if (walk) {
        if (traffic) countTraffic(walk, from, to);
        return { points: () => round2(footTrail(walk.nodes, from, to, doors, who)), metres: walk.metres, factor: 1 };
      }
    }
    const path = foot.between(doors[0], doors[1], limit * OFFROAD_SPEED);
    return path && { points: () => path.pts, metres: path.metres, factor: OFFROAD_SPEED };
  };

  const limit = MAX_COMMUTE * WALK_SPEED;
  const camp = foot.roadAccess(walkRoads, [0, 0], snapToRoad(net, 0, 0));
  const restByResident = new Map(rests.map((r) => [r.who, r]));
  const temporarySpots = new Map<string, Spot | null>();
  const temporarySpot = (at: Pt): Spot | null => {
    const key = at.join(":");
    let spot = temporarySpots.get(key);
    if (spot === undefined) {
      spot = foot.roadAccess(walkRoads, at, snapToRoad(net, ...at));
      temporarySpots.set(key, spot);
    }
    return spot;
  };
  const routed: Commuter[] = [];
  for (const r of Object.values(s.residents)) {
    if (r.inClass) continue;
    const hh = s.households[r.household];
    const home = hh && hh.home !== null ? s.buildings[hh.home] : undefined;
    const housed = isFinishedHouse(home);
    const shelter = shelterDoor(hh);
    const rest = restByResident.get(r.id);
    if (rest?.work?.build && rest.work.at) {
      const from: Pt = rest.home ?? rest.homeDoor ?? [0, 0];
      const to = rest.work.at;
      if (polyLength([from, to]) < 0.1) continue;
      const route = trailFor(housed ? locate(home) : temporarySpot(from), temporarySpot(to), [from, to], r.id, limit);
      if (!route) { delete rest.work; continue; } // no dry approach: never materialize on the site
      routed.push({ id: r.id, points: route.points, speed: WALK_SPEED * residentMoveFactor(r) * route.factor, builder: true });
      continue;
    }
    if (r.job === null) continue;
    const work = s.buildings[r.job];
    if (!isWorkplace(work) || (!housed && !shelter && !worksFromCamp(work))) continue;
    const from = housed ? lotFront(home) : shelter ?? rest?.home ?? [0, 0] as Pt;
    const to = lotFront(work);
    const route = trailFor(housed ? locate(home) : shelter ? temporarySpot(from) : camp, locate(work), [from, to], r.id, limit, true);
    if (!route) {
      if (foot.surveyed && rest) { delete rest.work; blockedFieldTrips.add(r.id); } // disconnected: no visual jump into and out of a workplace
      continue;
    }
    const fslot = fieldSlots.get(r.id);
    const dest = fslot && fslot.kind !== "yard" && fslot.transport !== "boat" ? fslot.at : undefined;
    const finalLeg = dest && route.factor !== 1 ? foot.between(to, dest, limit * OFFROAD_SPEED - route.metres) : null;
    const points = finalLeg ? () => [...route.points(), ...finalLeg.pts.slice(1)]
      : dest && route.factor === 1 ? () => [...route.points(), dest] : route.points;
    if (dest && route.factor !== 1 && !finalLeg) {
      blockedFieldTrips.add(r.id);
      if (rest?.work) rest.work = { at: to, from: rest.work.from, to: rest.work.to };
    }
    if (route.metres < 1e-6 && !dest) continue;
    if (shelter && rest) rest.home = shelter;
    routed.push({ id: r.id, points, speed: WALK_SPEED * residentMoveFactor(r) * route.factor });
  }
  // walkers: the MAX_WALKERS commuters with the lowest hash
  routed.sort((p, q) => unit(p.id, 1) - unit(q.id, 1) || p.id - q.id);
  for (const c of routed.slice(MAX_WALKERS)) if (c.builder) delete restByResident.get(c.id)!.work;
  const homeBy = new Map<number, number>(); // walker -> minute of the day they are back home from work
  for (const c of routed.slice(0, MAX_WALKERS)) {
    const pts = c.points();
    if (pts.length < 2) continue;
    const travel = polyLength(pts) / c.speed;
    // leaves within the hour before work but early enough to be there when it starts
    const out = sch.toWork + unit(c.id, 2) * Math.max(0, (c.builder ? 15 : 60) - travel);
    const back = sch.homeAt + unit(c.id, 3) * (c.builder ? 20 : 60);
    homeBy.set(c.id, back + travel);
    commuteTimes.set(c.id, { arrive: out + travel, leave: back });
    trips.push({ id: c.id * 2, kind: "walk", pts, depart: out, speed: c.speed, ...person(c.id), purpose: "work" });
    trips.push({ id: c.id * 2 + 1, kind: "walk", pts: [...pts].reverse(), depart: back, speed: c.speed, ...person(c.id), purpose: "home" });
  }
  emitFieldTrips();

  // evenings: up to MAX_GUESTS households from the homes within reach of each staffed tavern send one adult there
  // within 90 minutes of the end of work (once back from it), who stays 45-90 minutes and walks home
  let guest = 0;
  const tavernGuests = new Set<number>();
  const taverns = Object.values(s.buildings).filter((b) => BUILDINGS[b.template]?.evenings && isWorkplace(b) && worked.has(b.id));
  const homes = new Map<number, number>(); // house id -> an adult of its household: the guest, and the hash
  for (const h of Object.values(s.households)) {
    if (h.home === null || homes.has(h.home)) continue;
    const adult = h.members.find((m) => s.residents[m] && isAdultAge(ageOf(s.residents[m].born, s.gameMinutes)));
    if (adult !== undefined) homes.set(h.home, adult);
  }
  for (const t of taverns) {
    const tl = locate(t);
    const cands: { who: number; house: Building }[] = [];
    for (const [hid, who] of homes) if (isFinishedHouse(s.buildings[hid])) cands.push({ who, house: s.buildings[hid] });
    cands.sort((p, q) => unit(p.who, 5) - unit(q.who, 5) || p.who - q.who);
    let n = 0;
    for (const c of cands) {
      if (n >= MAX_GUESTS) break;
      const hl = locate(c.house);
      const route = trailFor(hl, tl, [lotFront(c.house), lotFront(t)], c.who, EVENING.tavernReach);
      if (!route) continue;
      const pts = route.points();
      const len = polyLength(pts);
      if (len < 5) continue;
      const speed = WALK_SPEED * residentMoveFactor(s.residents[c.who]) * route.factor;
      const out = Math.max(sch.workTo + unit(c.who, 6) * 90, (homeBy.get(c.who) ?? 0) + 5);
      const back = out + len / speed + 45 + unit(c.who, 7) * 45;
      trips.push({ id: EVENING_ID0 + guest++, kind: "walk", pts, depart: out % DAY_MIN, speed, ...person(c.who), purpose: "tavern" });
      trips.push({ id: EVENING_ID0 + guest++, kind: "walk", pts: [...pts].reverse(), depart: back % DAY_MIN, speed, ...person(c.who), purpose: "home" });
      tavernGuests.add(c.who);
      n++;
    }
  }

  // daytime errands & evening strolls: short neighborhood walks that keep streets alive without changing traffic counts
  const emitErrands = () => {
    interface ErrandPlace {
      id: number;
      spot: Spot | null;
      door: [number, number];
      community: boolean;
      carry: boolean;
      carryCargo?: CarryCargo;
    }
    const destinations: ErrandPlace[] = [];
    if (camp || foot.surveyed) destinations.push({ id: 0, spot: camp && camp.off <= 80 ? camp : null, door: [0, 0], community: true, carry: true, carryCargo: "food" });
    for (const b of Object.values(s.buildings)) {
      if (b.state !== "active") continue;
      const t = BUILDINGS[b.template];
      const community = !!(t && (t.water || t.trades || t.store || t.service || t.monument || t.seat));
      const occupiedHouse = isFinishedHouse(b) && homes.has(b.id);
      if (!community && !occupiedHouse) continue;
      const sp = locate(b);
      if (!sp && !foot.surveyed) continue;
      const carry = !!(t && (t.water || t.trades || t.store));
      const carryCargo: CarryCargo | undefined = !t
        ? undefined
        : t.water
          ? "water"
          : t.store
            ? t.keeps || t.store.food
              ? "food"
              : "goods"
            : t.trades
              ? "goods"
              : undefined;
      destinations.push({ id: b.id, spot: sp && sp.off <= 80 ? sp : null, door: lotFront(b), community, carry, carryCargo });
    }
    if (destinations.length === 0) return;

    const restWork = new Set<number>();
    for (const rest of rests) if (rest.work) restWork.add(rest.who);

    interface ErrandCand {
      r: Resident;
      originId: number;
      originSpot: Spot | null;
      originDoor: [number, number];
      idle: boolean;
      winFrom: number;
      winSpan: number;
      preferCommunity: boolean;
    }
    const cands: ErrandCand[] = [];
    for (const r of Object.values(s.residents)) {
      if (r.inClass || fieldSlots.has(r.id) || restByResident.get(r.id)?.work?.build) continue;
      if (ageOf(r.born, s.gameMinutes) < 5) continue;
      const hh = s.households[r.household];
      const home = hh && hh.home !== null ? s.buildings[hh.home] : undefined;
      const homeSpot = isFinishedHouse(home) ? locate(home) : null;
      const shelter = shelterDoor(hh);
      const standing = restByResident.get(r.id)?.home ?? shelter;
      const validHome = isFinishedHouse(home) && (homeSpot || foot.surveyed)
        ? { id: home.id, spot: homeSpot && homeSpot.off <= 80 ? homeSpot : null, door: lotFront(home) }
        : shelter && standing ? { id: -r.household, spot: temporarySpot(standing), door: standing } : null;
      const validCamp = camp && camp.off <= 80 ? { id: 0, spot: camp, door: [0, 0] as Pt } : null;

      if (!restWork.has(r.id)) {
        const origin = validHome ?? validCamp;
        if (!origin) continue;
        cands.push({
          r,
          originId: origin.id,
          originSpot: origin.spot,
          originDoor: origin.door,
          idle: true,
          winFrom: sch.workFrom + 20,
          winSpan: Math.max(40, sch.workTo - sch.workFrom - 100),
          preferCommunity: true,
        });
        continue;
      }

      if (unit(r.id, 46) < 0.45 && r.job !== null) {
        const work = s.buildings[r.job];
        const workSpot = work && isWorkplace(work) ? locate(work) : null;
        if (work && (workSpot || foot.surveyed)) {
          cands.push({
            r,
            originId: work.id,
            originSpot: workSpot && workSpot.off <= 80 ? workSpot : null,
            originDoor: lotFront(work),
            idle: false,
            winFrom: sch.workFrom + 90,
            winSpan: Math.max(30, sch.workTo - sch.workFrom - 180),
            preferCommunity: true,
          });
          continue;
        }
      }

      if (!tavernGuests.has(r.id) && validHome) {
        const winFrom = sch.workTo + 20;
        const winEnd = Math.min(21.5 * 60, sch.workTo + 140);
        cands.push({
          r,
          originId: validHome.id,
          originSpot: validHome.spot,
          originDoor: validHome.door,
          idle: false,
          winFrom,
          winSpan: Math.max(20, winEnd - winFrom),
          preferCommunity: false,
        });
      }
    }

    cands.sort((a, b) => Number(b.idle) - Number(a.idle) || unit(a.r.id, 47) - unit(b.r.id, 47) || a.r.id - b.r.id);

    // Bucket destinations by their door. A walk cannot be shorter than the straight
    // distance between its endpoints, so only adjacent buckets can contain a match.
    const bucket = (v: number) => Math.floor(v / ERRAND_REACH);
    const byBlock = new Map<string, ErrandPlace[]>();
    for (const d of destinations) {
      const key = `${bucket(d.door[0])}:${bucket(d.door[1])}`;
      const list = byBlock.get(key);
      if (list) list.push(d);
      else byBlock.set(key, [d]);
    }
    const nearby = (at: Pt): ErrandPlace[] => {
      const out: ErrandPlace[] = [];
      const x = bucket(at[0]), y = bucket(at[1]);
      for (let i = x - 1; i <= x + 1; i++)
        for (let j = y - 1; j <= y + 1; j++)
          out.push(...(byBlock.get(`${i}:${j}`) ?? []));
      return out.sort((a, b) => a.id - b.id); // same deterministic destination order
    };

    let errandId = 0;
    let emitted = 0;
    for (const c of cands) {
      if (emitted >= MAX_ERRANDS) break;
      type Option = { dest: ErrandPlace; route: NonNullable<ReturnType<typeof trailFor>> };
      const commOpts: Option[] = [];
      const allOpts: Option[] = [];
      for (const d of nearby(c.originDoor)) {
        const dx = d.door[0] - c.originDoor[0], dy = d.door[1] - c.originDoor[1];
        if (d.id === c.originId || dx * dx + dy * dy > ERRAND_REACH * ERRAND_REACH) continue;
        const route = trailFor(c.originSpot, d.spot, [c.originDoor, d.door], c.r.id, ERRAND_REACH);
        if (!route || route.metres < (route.factor === 1 ? 25 : 8)) continue;
        allOpts.push({ dest: d, route });
        if (d.community) commOpts.push({ dest: d, route });
      }
      const pool = c.preferCommunity && commOpts.length > 0 ? commOpts : allOpts;
      if (pool.length === 0) continue;
      const chosen = pool[Math.floor(unit(c.r.id, 48) * pool.length)];
      const { factor } = chosen.route;
      const pts = chosen.route.points();
      const len = polyLength(pts);
      if (len < (factor === 1 ? 15 : 8)) continue;
      const speed = WALK_SPEED * residentMoveFactor(c.r) * factor;
      const outDepart = c.winFrom + unit(c.r.id, 49) * c.winSpan;
      const backDepart = (outDepart + Math.max(len / speed, 15) + 15 + unit(c.r.id, 50) * 25) % DAY_MIN;
      trips.push({
        id: ERRAND_ID0 + errandId++,
        kind: "walk",
        pts,
        depart: outDepart % DAY_MIN,
        speed,
        ...person(c.r.id),
        purpose: "errand",
        midday: true,
      });
      trips.push({
        id: ERRAND_ID0 + errandId++,
        kind: "walk",
        pts: [...pts].reverse(),
        depart: backDepart,
        speed,
        ...person(c.r.id),
        purpose: "errand",
        midday: true,
        ...(chosen.dest.carry && outDepart < sch.workTo ? { carry: true as const, carryCargo: chosen.dest.carryCargo ?? "goods" } : {}),
      });
      emitted++;
    }
  };
  emitErrands();

  // carts: one per load of yesterday's output, producer -> the nearest store with room for it (storage.ts), or the camp
  if (camp) {
    const tree = spotTree(net, camp, CART_RANGE);
    const ledger = new Ledger(s);
    const storeTrees = new Map<number, { spot: Spot; tree: ReturnType<typeof spotTree> } | null>();
    const storeTree = (id: number, at: [number, number]) => {
      if (!storeTrees.has(id)) {
        const spot = id === CAMP_STORE_ID ? camp : snapToRoad(net, at[0], at[1]);
        storeTrees.set(id, spot ? { spot, tree: id === CAMP_STORE_ID ? tree : spotTree(net, spot, CART_RANGE) } : null);
      }
      return storeTrees.get(id)!;
    };
    let n = 0;
    for (const b of Object.values(s.buildings)) {
      const good = GOOD[b.template];
      if (b.state !== "active" || !good || !BUILDINGS[b.template]) continue;
      const made = s.prod.yesterday[b.id] ?? 0;
      if (!(made > 0)) continue;
      const loads = Math.min(MAX_CARTS, Math.ceil(made / LOAD[good] - 1e-9));
      const to = ledger.near(good, lotFront(b), "room")[0]?.point ?? ledger.points[0];
      const st = storeTree(to.id, to.at);
      const l = locate(b);
      const walk = l && st && walkTo(st.tree, st.spot, l, CART_RANGE);
      if (!l || !st || !walk) continue;
      const pts = round2(trail([...walk.nodes].reverse(), l.at, st.spot.at, [lotFront(b), to.at]));
      for (let k = 0; k < loads; k++) {
        trips.push({ id: CART_ID0 + n++, kind: "cart", pts, depart: sch.workFrom + ((k + 0.5) * (sch.workTo - sch.workFrom)) / loads, speed: CART_SPEED, cargo: CART_CARGO[good] });
      }
    }
    // families on their way: a cart from the built node farthest from the camp to the promised house,
    // timed to arrive when they do (the trip repeats daily, but the family is gone by then)
    let far: number | null = null;
    for (const [node, d] of tree.dist) if (s.roads.nodes[node] && (far === null || d > tree.dist.get(far)! || (d === tree.dist.get(far) && node < far))) far = node;
    const fromFar = far === null || s.incoming.length === 0 ? null : treeFrom(net, [[far, 0]], CART_RANGE);
    for (const f of s.incoming) {
      const house = s.buildings[f.house];
      const l = fromFar && isFinishedHouse(house) ? locate(house) : null;
      const walk = l && fromFar && walkTo(fromFar, null, l, CART_RANGE);
      if (!l || !walk || far === null) continue;
      const farAt: [number, number] = [walkRoads.nodes[far].x, walkRoads.nodes[far].y];
      const pts = round2(trail(walk.nodes, farAt, l.at, [farAt, lotFront(house)]));
      const depart = f.arrive - polyLength(pts) / CART_SPEED;
      trips.push({ id: CART_ID0 + n++, kind: "cart", pts, depart: (((depart + START_MINUTE_OF_DAY) % 1440) + 1440) % 1440, speed: CART_SPEED, cargo: "settlers" });
    }
  }
  return { day, trips, rests, traffic, lights };
}

// Where residents stay off their walks: in their house (out of sight), by their shelter, or around the founding
// camp while waiting for a site; at work in work hours when working, on the plot when it is worked in
// the open. The builders (the artel: adults without work, or whose workplace stands idle; everyone in a toloka) fill
// the crews of the construction sites in the order the work is shared (see allocateLabor); those no crew has room for
// stay idle.
function fieldWorkAssignments(s: SimState, toloka: boolean, hasSites: boolean): Map<number, FieldWorkSlot> {
  const idle = hasSites ? idleWorkplaces(s) : new Set<number>();
  const byBuilding = new Map<number, Resident[]>();
  for (const r of Object.values(s.residents)) {
    if (r.job === null || r.inClass) continue;
    const job = s.buildings[r.job];
    if (!isFieldWorkBuilding(job)) continue;
    const age = ageOf(r.born, s.gameMinutes);
    const artel = hasSites && isAdultAge(age) && (toloka || idle.has(r.job));
    if (artel) continue;
    const list = byBuilding.get(job.id);
    if (list) list.push(r);
    else byBuilding.set(job.id, [r]);
  }
  const out = new Map<number, FieldWorkSlot>();
  for (const [bid, workers] of byBuilding) {
    workers.sort((a, b) => a.id - b.id);
    const slots = fieldWorkWorkerAssignments(s, s.buildings[bid], workers.length);
    for (let i = 0; i < workers.length; i++) {
      if (slots[i]) out.set(workers[i].id, slots[i]);
    }
  }
  return out;
}

function restsOf(
  s: SimState,
  sch: Schedule,
  toloka: boolean,
  sites: CrewSite[],
  fieldSlots: ReadonlyMap<number, FieldWorkSlot>,
): Rest[] {
  const housed = (r: Resident) => {
    const hh = s.households[r.household];
    const b = hh && hh.home !== null ? s.buildings[hh.home] : undefined;
    return isFinishedHouse(b);
  };
  const all = Object.values(s.residents);
  const camp = CAMP_PER * Math.sqrt(all.filter((r) => !housed(r)).length);
  let site = 0;
  let taken = 0;
  const crewSpot = (who: number): [number, number] | null => {
    while (site < sites.length && taken >= sites[site].crew) {
      site++;
      taken = 0;
    }
    if (site >= sites.length) return null;
    taken++;
    return sites[site].spot(who);
  };
  const idle = idleWorkplaces(s);
  const staffed = new Map<number, number>();
  const fishingCrew = new Map<number, number>();
  const hours = { from: sch.workFrom, to: sch.workTo };
  return all.map((r) => {
    const age = ageOf(r.born, s.gameMinutes);
    const a = 2 * Math.PI * unit(r.id, 8);
    const d = CAMP_CLEAR + camp * Math.sqrt(unit(r.id, 9));
    const hh = s.households[r.household];
    const door = shelterDoor(hh);
    const home: [number, number] | null = housed(r) ? null : hh?.shelter
      ? roundPoint(shelterPoint(hh.shelter, (unit(r.id, 8) - 0.5) * 1.3, -SHELTER_DRAW_DISTANCE - 0.2 - unit(r.id, 9) * 0.45))
      : [cm(d * Math.cos(a)), cm(d * Math.sin(a))];
    const job = r.job !== null && !r.inClass ? s.buildings[r.job] : undefined;
    const artel = sites.length > 0 && isAdultAge(age) && !r.inClass && (toloka || r.job === null || idle.has(r.job));
    const spot = artel ? crewSpot(r.id) : null;
    const homeId = s.households[r.household]?.home;
    const house = homeId == null ? undefined : s.buildings[homeId];
    const rest: Rest = { who: r.id, sex: r.sex, age, home,
      ...(isFinishedHouse(house) ? { homeDoor: lotFront(house) } : door ? { homeDoor: door } : {}),
      ...(isWorkplace(job) ? { workDoor: lotFront(job), ...(BUILDINGS[job.template].fireDepot ? { firefighter: true as const } : {}) } : {}),
      ...(isFinishedHouse(house) || door ? { sleep: { from: 22 * 60 + unit(r.id, 55) * 30, to: 5 * 60 + unit(r.id, 56) * 40 } } : {}),
    };
    if (spot !== null) {
      const from = (sch.workFrom + sch.workTo) / 2 + (unit(r.id, 57) - 0.5) * 40;
      rest.work = { at: spot, ...hours, build: true, pause: { from, to: from + 24 } };
      if (sites[site].clearing) rest.work.task = "felling";
    }
    else if (!artel && isWorkplace(job)) {
      const fslot = fieldSlots.get(r.id);
      if (fslot && fslot.kind !== "yard") {
        rest.work = { at: fslot.at, ...hours, ...(fslot.transport === "boat" ? { boat: true as const } : {}) };
      } else if (BUILDINGS[job.template]?.outdoors) {
        const index = staffed.get(job.id) ?? 0;
        staffed.set(job.id, index + 1);
        rest.work = { at: spotOn(job.footprint, r.id, centre(job)), ...hours, station: { building: job.id, index } };
      } else rest.work = { at: null, ...hours };
      if (!idle.has(job.id)) {
        const good = recipeOf(job.template)?.good;
        if (fslot && BUILDINGS[job.template].fieldWork === "fishing" && s.weather.ice <= SIGNS.iceAbove) {
          // The yard hand fishes from the bank. The remaining crew can use boats where the shore allows.
          const index = fishingCrew.get(job.id) ?? 0;
          fishingCrew.set(job.id, index + 1);
          rest.work.fishing = { index, reach: fieldWorkReach(job) };
        } else if (fslot?.kind === "extract" && BUILDINGS[job.template].fieldWork === "forestry") rest.work.task = "felling";
        else if (fslot?.kind === "tend" && BUILDINGS[job.template].fieldWork === "forestry" && !fireDuty(s.weather, job.id)) rest.work.task = "planting";
        else if (good === "planks") rest.work.task = "sawing";
        else if (good === "tools") rest.work.task = "forging";
      }
    }
    return rest;
  });
}

// The construction going on, in the order the artel's work is shared (roads, workplaces, houses, clearings; the
// toloka site first with its doubled crew and no roads), each with its crew and a builder's spot on it: a building
// rising or being rebuilt (work along its frontage), a forest being cleared, or a road being laid.
interface CrewSite {
  clearing?: true;
  crew: number;
  spot: (who: number) => [number, number];
}
function constructionSites(s: SimState, toloka: boolean): CrewSite[] {
  if (!constructionWork(s.buildings, navigationRoads(s), s.clearings, s.stock)) return [];
  const roads: CrewSite[] = [];
  if (!toloka) {
    const net = roadNet(navigationRoads(s));
    const radius = (node: { x: number; y: number }) => Math.hypot(node.x, node.y);
    for (const id of workableEdges(navigationRoads(s), s.stock)) {
      const e = s.roads.edges[id];
      const [p, q] = [s.roads.nodes[e.a], s.roads.nodes[e.b]];
      const a = net.adj.has(e.a) || radius(p) <= ORIGIN_RADIUS;
      const b = net.adj.has(e.b) || radius(q) <= ORIGIN_RADIUS;
      const [start, end] = !a || (b && radius(q) < radius(p)) ? [q, p] : [p, q];
      // A crew starts together at the reachable end, not scattered along an unbuilt road.
      const reach = Math.min(e.length, ROAD_KINDS[e.kind].crossesWater ? 2 : 24);
      roads.push({
        crew: roadCrew(e),
        spot: (who) => {
          const t = unit(who, 33) * reach / e.length;
          return [cm(start.x + (end.x - start.x) * t), cm(start.y + (end.y - start.y) * t)];
        },
      });
    }
  }
  const work: CrewSite[] = [];
  const homes: CrewSite[] = [];
  let focus: CrewSite | null = null;
  const focusId = toloka ? s.levers.toloka?.site : null;
  for (const b of Object.values(s.buildings)) {
    let spot: ((who: number) => [number, number]) | null = null;
    if (b.state !== "active" || b.upgrade) {
      const [x, y] = lotFront(b);
      const { angle } = b.lot;
      spot = (who) => {
        const u = 4 * (unit(who, 31) - 0.5);
        return [cm(x + u * Math.cos(angle)), cm(y + u * Math.sin(angle))];
      };
    }
    if (!spot) continue;
    if (b.id === focusId) focus = { crew: siteCrew(b) * FOCUS_CREWS, spot };
    else (b.zone === "res" ? homes : work).push({ crew: siteCrew(b), spot });
  }
  const fell: CrewSite[] = [];
  for (const c of s.clearings ?? []) if (!isCleared(c)) fell.push({ clearing: true, crew: CREW, spot: (who) => spotOn(c.pts, who, c.pts[0]) });
  return [...(focus ? [focus] : []), ...roads, ...work, ...homes, ...fell];
}

const cm = (v: number) => Math.round(v * 100) / 100; // to the centimetre, as the trips

// A resident's own spot in an area: a point of its outline picked by their id, `fallback` if none is hit.
function spotOn(pts: [number, number][], who: number, fallback: [number, number]): [number, number] {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let k = 0; k < 8; k++) {
    const x = x0 + (x1 - x0) * unit(who, 20 + 2 * k);
    const y = y0 + (y1 - y0) * unit(who, 21 + 2 * k);
    if (pointInPolygon(x, y, pts)) return [cm(x), cm(y)];
  }
  return fallback;
}
