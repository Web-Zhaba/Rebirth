import { BUILDINGS, recipeOf } from "../../sim/buildings";
import { ROAD_KINDS } from "../../sim/roads";
import { CART_SPEED } from "../../sim/life";
import { pedestrianLanes } from "../../sim/walkLanes";
import { buildNet, MAX_COMMUTE, polyLength, snapToRoad, spotTree, WALK_SPEED, walkTo, type Spot } from "../../sim/walkNet";
import type { RoadGraph } from "../../sim/types";
import type { WorldSceneMarker } from "../../sim/region";
import type { WorkSpot, XY } from "../../map/modelGeometry";
import { unit, type CarryCargo, type CartCargo, type Rest, type Trip } from "../../map/life";
import { townDistance, townHash, type UrbanStreet } from "./aggregateStreetPlan";
import type { ActiveAggregateBuild, AggregateLayout, AggregateSite } from "./aggregateTown";

const DAY_MIN = 1440;
const WORK_FROM = 7 * 60;
const WORK_TO = 19 * 60;
const TO_WORK = WORK_FROM - 60;
const MAX_AGG_WORKERS = 96;
const MAX_AGG_ERRANDS = 54;
const MAX_AGG_CARTS = 12;
const MAX_TAVERN_GUESTS = 10;
const COMMUTE_LIMIT = 900;
const ERRAND_LIMIT = 420;
const CART_LIMIT = 1400;

export interface AggregateLifeData {
  trips: Trip[];
  rests: Rest[];
}

const cm = (v: number): number => Math.round(v * 100) / 100;
const roundPts = (pts: XY[]): XY[] => pts.map(([x, y]) => [cm(x), cm(y)]);
const pointKey = (p: XY): string => `${Math.round(p[0] * 1000)}:${Math.round(p[1] * 1000)}`;

function buildStreetGraph(streets: readonly UrbanStreet[]): RoadGraph {
  const graph: RoadGraph = { nodes: {}, edges: {}, nextId: 1 };
  const ids = new Map<string, number>();
  const nodeOf = (p: XY): number => {
    const k = pointKey(p);
    const hit = ids.get(k);
    if (hit !== undefined) return hit;
    const id = graph.nextId++;
    graph.nodes[id] = { id, x: p[0], y: p[1] };
    ids.set(k, id);
    return id;
  };
  for (const s of streets) {
    const a = nodeOf(s.a);
    const b = nodeOf(s.b);
    if (a === b) continue;
    const id = graph.nextId++;
    graph.edges[id] = { id, a, b, kind: s.kind, length: townDistance(s.a, s.b), labor: 1, done: 1 };
  }
  return graph;
}

// Position a builder or outdoor worker neatly along a building's frontage or yard perimeter.
function sitePerimeterSpot(site: AggregateSite, who: number, index: number, total: number): { at: XY; facing: number } {
  const [cx, cy] = site.center;
  const [dx, dy] = [site.door[0] - cx, site.door[1] - cy];
  const dl = Math.hypot(dx, dy) || 1;
  const fx = dx / dl;
  const fy = dy / dl;
  const sx = -fy;
  const sy = fx;
  const r = site.ring;
  const edgeLen = r.length >= 2 ? townDistance(r[0], r[1]) : 8;
  const spread = (total > 1 ? (index / (total - 1) - 0.5) : 0) * Math.min(edgeLen * 0.72, 7.5);
  const jitter = (unit(who, 31) - 0.5) * 0.8;
  const distOut = dl + 1.05 + unit(who, 32) * 0.55;
  const at: XY = [cm(cx + fx * distOut + sx * (spread + jitter)), cm(cy + fy * distOut + sy * (spread + jitter))];
  const facing = Math.atan2(cy - at[1], cx - at[0]);
  return { at, facing };
}

function carryCargoForSite(site: AggregateSite): { carry: boolean; cargo?: CarryCargo } {
  const rule = BUILDINGS[site.kind];
  if (!rule) return { carry: false };
  if (rule.water) return { carry: true, cargo: "water" };
  if (rule.store) return { carry: true, cargo: rule.keeps || rule.store.food ? "food" : "goods" };
  if (rule.trades) return { carry: true, cargo: "goods" };
  return { carry: false };
}

function workTaskOf(kind: string): "felling" | "sawing" | "forging" | undefined {
  const good = recipeOf(kind)?.good;
  if (good === "planks") return "sawing";
  if (good === "tools") return "forging";
  if (good === "logs") return "felling";
  return undefined;
}

// Deterministic, street-routed daily life for an aggregate AI settlement:
// builders hammering at rising frontier houses, workers commuting to workshops and markets,
// outdoor artisans standing at authored workSpots, daytime errands carrying water/food/goods,
// evening tavern guests and villager-pulled supply carts.
export function computeAggregateLife(
  layout: AggregateLayout,
  marker: Pick<WorldSceneMarker, "id" | "population">,
  activeSites: readonly ActiveAggregateBuild[] = [],
  workSpots?: ReadonlyMap<string | number, readonly WorkSpot[]>,
): AggregateLifeData {
  const streets = layout.streets;
  const sites = layout.sites;
  if (!streets?.length || !sites?.length || !marker.population) return { trips: [], rests: [] };

  const graph = buildStreetGraph(streets);
  const net = buildNet(graph);
  if (!net.edges.length) return { trips: [], rests: [] };

  const edgeOf = new Map<number, { id: number; len: number }>();
  const pair = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  for (const e of Object.values(graph.edges)) {
    const k = pair(e.a, e.b);
    const old = edgeOf.get(k);
    if (!old || e.length < old.len) edgeOf.set(k, { id: e.id, len: e.length });
  }

  const spotCache = new Map<string, Spot | null>();
  const spotOf = (site: AggregateSite): Spot | null => {
    let hit = spotCache.get(site.id);
    if (hit === undefined) {
      hit = snapToRoad(net, site.roadAt[0], site.roadAt[1]);
      spotCache.set(site.id, hit);
    }
    return hit;
  };

  const trees = new Map<Spot, Map<number, ReturnType<typeof spotTree>>>();
  const routeBetween = (from: AggregateSite, to: AggregateSite, who: number, limit: number, lane = true): XY[] | null => {
    const a = spotOf(from);
    const b = spotOf(to);
    if (!a || !b) return null;
    if (townDistance(from.center, to.center) > limit) return null;
    let byLimit = trees.get(a);
    if (!byLimit) {
      byLimit = new Map();
      trees.set(a, byLimit);
    }
    let tree = byLimit.get(limit);
    if (!tree) {
      tree = spotTree(net, a, limit);
      byLimit.set(limit, tree);
    }
    const walk = walkTo(tree, a, b, limit);
    if (!walk) return null;
    const pts: XY[] = [
      from.door,
      a.at,
      ...walk.nodes.map((id): XY => [graph.nodes[id].x, graph.nodes[id].y]),
      b.at,
      to.door,
    ];
    if (!lane) return roundPts(pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]));
    const widths: number[] = [0];
    const width = (edgeId: number | undefined) => (edgeId === undefined ? 0 : ROAD_KINDS[graph.edges[edgeId].kind].width);
    if (!walk.nodes.length) widths.push(width(a.edge.id));
    else {
      widths.push(width(a.edge.id));
      for (let i = 1; i < walk.nodes.length; i++) widths.push(width(edgeOf.get(pair(walk.nodes[i - 1], walk.nodes[i]))?.id));
      widths.push(width(b.edge.id));
    }
    widths.push(0);
    return roundPts(pedestrianLanes(pts, widths, who));
  };

  const buildingIds = new Set(activeSites.map((a) => a.site.id));
  const homes = sites.filter((s) => s.isHome && !buildingIds.has(s.id));
  if (!homes.length) return { trips: [], rests: [] };
  const workplaces = sites.filter((s) => !s.isHome && !buildingIds.has(s.id));
  const community = workplaces.filter((s) => {
    const r = BUILDINGS[s.kind];
    return !!(r && (r.water || r.trades || r.store || r.service || r.seat));
  });
  const stores = workplaces.filter((s) => {
    const r = BUILDINGS[s.kind];
    return !!(r && (r.store || r.trades));
  });
  const taverns = workplaces.filter((s) => !!BUILDINGS[s.kind]?.evenings);

  const seed = (townHash(marker.id) & 0x00ffffff) + 10_000;
  let nextWho = seed * 256;
  let nextTripId = 1;
  const trips: Trip[] = [];
  const rests: Rest[] = [];
  const homeBy = new Map<number, number>();
  const activeBuilders = new Set<number>();

  const makePerson = (adult: boolean) => {
    const who = nextWho++;
    const sex: "m" | "f" = unit(who, 11) < 0.5 ? "m" : "f";
    const age = adult ? 18 + Math.floor(unit(who, 12) * 38) : 7 + Math.floor(unit(who, 12) * 58);
    const speed = WALK_SPEED * (0.88 + unit(who, 14) * 0.22);
    return { who, sex, age, speed };
  };

  // Pick nearest homes to a destination site deterministically.
  const homesNear = (target: AggregateSite, maxCount: number): AggregateSite[] =>
    homes
      .map((h) => ({ h, d: townDistance(h.center, target.center) }))
      .filter((x) => x.d <= COMMUTE_LIMIT && x.d >= 10)
      .sort((a, b) => a.d - b.d || a.h.id.localeCompare(b.h.id))
      .slice(0, maxCount)
      .map((x) => x.h);

  // 1. Builders assigned to every active frontier construction site (2-4 builders per site).
  for (const build of activeSites) {
    const crewCount = marker.population >= 180 ? 4 : marker.population >= 60 ? 3 : 2;
    const nearbyHomes = homesNear(build.site, crewCount * 3);
    if (!nearbyHomes.length) continue;
    let placed = 0;
    for (let i = 0; i < nearbyHomes.length && placed < crewCount; i++) {
      const home = nearbyHomes[i];
      const p = makePerson(true);
      const pts = routeBetween(home, build.site, p.who, COMMUTE_LIMIT);
      if (!pts || pts.length < 2) continue;
      const spot = sitePerimeterSpot(build.site, p.who, placed, crewCount);
      const fullPts: XY[] = [...pts, spot.at];
      const travel = polyLength(fullPts) / p.speed;
      if (travel > MAX_COMMUTE) continue;
      const out = TO_WORK + 10 + unit(p.who, 2) * Math.max(0, 42 - travel);
      const back = WORK_TO + unit(p.who, 3) * 28;
      const carryMaterials = placed % 2 === 0;
      const carryCargo: CarryCargo = placed % 4 === 0 ? "logs" : "planks";
      trips.push({
        id: nextTripId++,
        kind: "walk",
        pts: fullPts,
        depart: out % DAY_MIN,
        speed: p.speed,
        who: p.who,
        sex: p.sex,
        age: p.age,
        purpose: "work",
        ...(carryMaterials ? { carry: true as const, carryCargo } : {}),
      });
      trips.push({
        id: nextTripId++,
        kind: "walk",
        pts: [...fullPts].reverse(),
        depart: back % DAY_MIN,
        speed: p.speed,
        who: p.who,
        sex: p.sex,
        age: p.age,
        purpose: "home",
      });
      // Midday timber delivery trip from nearest store/market to the construction site.
      const supplier = stores.find((st) => townDistance(st.center, build.site.center) <= ERRAND_LIMIT);
      if (supplier && placed < 2) {
        const rawHaul = routeBetween(build.site, supplier, p.who, ERRAND_LIMIT);
        if (rawHaul && rawHaul.length >= 2) {
          const haulPts: XY[] = [spot.at, ...rawHaul];
          const leg = polyLength(haulPts) / p.speed;
          const midOut = WORK_FROM + 120 + placed * 150 + unit(p.who, 19) * 80;
          trips.push({
            id: nextTripId++,
            kind: "walk",
            pts: haulPts,
            depart: midOut % DAY_MIN,
            speed: p.speed,
            who: p.who,
            sex: p.sex,
            age: p.age,
            purpose: "errand",
            midday: true,
          });
          trips.push({
            id: nextTripId++,
            kind: "walk",
            pts: [...haulPts].reverse(),
            depart: (midOut + leg + 14) % DAY_MIN,
            speed: p.speed,
            who: p.who,
            sex: p.sex,
            age: p.age,
            purpose: "errand",
            midday: true,
            carry: true,
            carryCargo,
          });
        }
      }
      const pauseFrom = (WORK_FROM + WORK_TO) / 2 + (unit(p.who, 57) - 0.5) * 40;
      rests.push({
        who: p.who,
        sex: p.sex,
        age: p.age,
        home: null,
        homeDoor: home.door,
        workDoor: build.site.door,
        sleep: { from: 22 * 60 + unit(p.who, 55) * 30, to: 5 * 60 + unit(p.who, 56) * 40 },
        work: { at: spot.at, from: WORK_FROM, to: WORK_TO, build: true, facing: spot.facing, pause: { from: pauseFrom, to: pauseFrom + 24 } },
      });
      homeBy.set(p.who, back + travel);
      activeBuilders.add(p.who);
      placed++;
    }
  }

  // 2. Workers commuting to active workplaces (markets, workshops, civic sites).
  const targetWorkers = Math.min(MAX_AGG_WORKERS, Math.max(12, Math.round(marker.population * 0.35)));
  const staffedWorkplaces = workplaces
    .filter((s) => {
      const r = BUILDINGS[s.kind];
      return !!(r && (r.jobs > 0 || r.trades || r.outdoors));
    })
    .sort((a, b) => Math.hypot(...a.center) - Math.hypot(...b.center) || a.id.localeCompare(b.id));

  let workersPlaced = 0;
  const workerHomePairs: { who: number; sex: "m" | "f"; age: number; speed: number; home: AggregateSite; work: AggregateSite }[] = [];
  for (const work of staffedWorkplaces) {
    if (workersPlaced >= targetWorkers) break;
    const rule = BUILDINGS[work.kind];
    const cap = Math.min(5, Math.max(1, rule?.jobs ? Math.min(rule.jobs, 4) : 2));
    const nearbyHomes = homesNear(work, cap * 3);
    const authored = workSpots?.get(work.id);
    let slot = 0;
    for (let i = 0; i < nearbyHomes.length && slot < cap && workersPlaced < targetWorkers; i++) {
      const home = nearbyHomes[i];
      const p = makePerson(true);
      const pts = routeBetween(home, work, p.who, COMMUTE_LIMIT);
      if (!pts || pts.length < 2) continue;
      const travel = polyLength(pts) / p.speed;
      if (travel > MAX_COMMUTE) continue;
      const out = TO_WORK + unit(p.who, 2) * Math.max(0, 56 - travel);
      const back = WORK_TO + unit(p.who, 3) * 52;
      trips.push({
        id: nextTripId++,
        kind: "walk",
        pts,
        depart: out % DAY_MIN,
        speed: p.speed,
        who: p.who,
        sex: p.sex,
        age: p.age,
        purpose: "work",
      });
      trips.push({
        id: nextTripId++,
        kind: "walk",
        pts: [...pts].reverse(),
        depart: back % DAY_MIN,
        speed: p.speed,
        who: p.who,
        sex: p.sex,
        age: p.age,
        purpose: "home",
      });
      const outdoors = !!(rule?.outdoors || rule?.trades || authored?.length);
      let workRest: NonNullable<Rest["work"]>;
      if (outdoors) {
        const spot = authored?.[slot];
        const fallback = sitePerimeterSpot(work, p.who, slot, cap);
        workRest = {
          at: spot ? spot.at : fallback.at,
          from: WORK_FROM,
          to: WORK_TO,
          facing: spot ? spot.facing : fallback.facing,
          ...(spot?.height !== undefined ? { height: spot.height } : {}),
          ...(workTaskOf(work.kind) ? { task: workTaskOf(work.kind) } : {}),
        };
      } else {
        workRest = {
          at: null,
          from: WORK_FROM,
          to: WORK_TO,
          ...(workTaskOf(work.kind) ? { task: workTaskOf(work.kind) } : {}),
        };
      }
      rests.push({
        who: p.who,
        sex: p.sex,
        age: p.age,
        home: null,
        homeDoor: home.door,
        workDoor: work.door,
        sleep: { from: 22 * 60 + unit(p.who, 55) * 30, to: 5 * 60 + unit(p.who, 56) * 40 },
        work: workRest,
      });
      homeBy.set(p.who, back + travel);
      workerHomePairs.push({ ...p, home, work });
      slot++;
      workersPlaced++;
    }
  }

  // 3. Daytime errands, market runs, water fetches & midday worker errands.
  const errandPool = community.length ? community : workplaces.length ? workplaces : homes;
  const targetErrands = Math.min(MAX_AGG_ERRANDS, Math.max(10, Math.round(marker.population * 0.22)));
  const coreHomes = homes
    .slice()
    .sort((a, b) => Math.hypot(...a.center) - Math.hypot(...b.center) || a.id.localeCompare(b.id));
  let errandsPlaced = 0;
  for (let i = 0; i < coreHomes.length && errandsPlaced < targetErrands; i++) {
    const home = coreHomes[i];
    const p = makePerson(false);
    const nearbyDest = errandPool
      .filter((d) => d.id !== home.id && townDistance(home.center, d.center) <= ERRAND_LIMIT && townDistance(home.center, d.center) >= 14)
      .sort((a, b) => townDistance(home.center, a.center) - townDistance(home.center, b.center) || a.id.localeCompare(b.id));
    if (!nearbyDest.length) continue;
    const dest = nearbyDest[Math.floor(unit(p.who, 48) * Math.min(6, nearbyDest.length))];
    const pts = routeBetween(home, dest, p.who, ERRAND_LIMIT);
    if (!pts || pts.length < 2) continue;
    const len = polyLength(pts);
    if (len < 12) continue;
    const travel = len / p.speed;
    const out = WORK_FROM + 20 + unit(p.who, 49) * (WORK_TO - WORK_FROM - 110);
    const back = out + Math.max(travel, 14) + 14 + unit(p.who, 50) * 28;
    const cargo = carryCargoForSite(dest);
    trips.push({
      id: nextTripId++,
      kind: "walk",
      pts,
      depart: out % DAY_MIN,
      speed: p.speed,
      who: p.who,
      sex: p.sex,
      age: p.age,
      purpose: "errand",
      midday: true,
    });
    trips.push({
      id: nextTripId++,
      kind: "walk",
      pts: [...pts].reverse(),
      depart: back % DAY_MIN,
      speed: p.speed,
      who: p.who,
      sex: p.sex,
      age: p.age,
      purpose: "errand",
      midday: true,
      ...(cargo.carry ? { carry: true as const, carryCargo: cargo.cargo ?? "goods" } : {}),
    });
    // Also a second afternoon walk for half of non-working residents so streets stay lively all afternoon.
    if (errandsPlaced % 2 === 0 && nearbyDest.length > 1) {
      const dest2 = nearbyDest[(Math.floor(unit(p.who, 61) * Math.min(6, nearbyDest.length)) + 1) % Math.min(6, nearbyDest.length)];
      const pts2 = routeBetween(home, dest2, p.who, ERRAND_LIMIT);
      if (pts2 && pts2.length >= 2) {
        const out2 = Math.max(back + 35, WORK_FROM + 360 + unit(p.who, 62) * 240);
        if (out2 < WORK_TO + 60) {
          const back2 = out2 + Math.max(polyLength(pts2) / p.speed, 14) + 16;
          const cargo2 = carryCargoForSite(dest2);
          trips.push({
            id: nextTripId++,
            kind: "walk",
            pts: pts2,
            depart: out2 % DAY_MIN,
            speed: p.speed,
            who: p.who,
            sex: p.sex,
            age: p.age,
            purpose: "errand",
            midday: true,
          });
          trips.push({
            id: nextTripId++,
            kind: "walk",
            pts: [...pts2].reverse(),
            depart: back2 % DAY_MIN,
            speed: p.speed,
            who: p.who,
            sex: p.sex,
            age: p.age,
            purpose: "errand",
            midday: true,
            ...(cargo2.carry ? { carry: true as const, carryCargo: cargo2.cargo ?? "goods" } : {}),
          });
        }
      }
    }
    rests.push({
      who: p.who,
      sex: p.sex,
      age: p.age,
      home: null,
      homeDoor: home.door,
      sleep: { from: 22 * 60 + unit(p.who, 55) * 30, to: 5 * 60 + unit(p.who, 56) * 40 },
    });
    errandsPlaced++;
  }

  // 4. Evening tavern visits & neighborhood strolls (19:15-21:30).
  const tavernGuests = new Set<number>();
  for (const tavern of taverns.slice(0, 3)) {
    let n = 0;
    for (const w of workerHomePairs) {
      if (n >= MAX_TAVERN_GUESTS || tavernGuests.has(w.who) || activeBuilders.has(w.who)) continue;
      if (townDistance(w.home.center, tavern.center) > ERRAND_LIMIT) continue;
      const pts = routeBetween(w.home, tavern, w.who, ERRAND_LIMIT);
      if (!pts || pts.length < 2) continue;
      const travel = polyLength(pts) / w.speed;
      const out = Math.max(WORK_TO + unit(w.who, 6) * 85, (homeBy.get(w.who) ?? WORK_TO) + 6);
      const back = out + travel + 45 + unit(w.who, 7) * 45;
      trips.push({
        id: nextTripId++,
        kind: "walk",
        pts,
        depart: out % DAY_MIN,
        speed: w.speed,
        who: w.who,
        sex: w.sex,
        age: w.age,
        purpose: "tavern",
      });
      trips.push({
        id: nextTripId++,
        kind: "walk",
        pts: [...pts].reverse(),
        depart: back % DAY_MIN,
        speed: w.speed,
        who: w.who,
        sex: w.sex,
        age: w.age,
        purpose: "home",
      });
      tavernGuests.add(w.who);
      n++;
    }
  }

  // 5. Supply carts pulled by villagers along streets between stores, workshops, and construction sites.
  const cartSources = stores.length ? stores : workplaces;
  const cartTargets: { site: AggregateSite; cargo: CartCargo }[] = [
    ...activeSites.map((a, idx) => ({ site: a.site, cargo: (idx % 2 === 0 ? "logs" : "planks") as CartCargo })),
    ...workplaces.slice(0, 12).map((s, idx) => ({
      site: s,
      cargo: (["food", "goods", "logs", "planks", "stone"] as const)[idx % 5],
    })),
  ];
  let carts = 0;
  const maxCarts = Math.min(MAX_AGG_CARTS, Math.max(2, Math.round(marker.population / 70)));
  for (let i = 0; i < cartTargets.length && carts < maxCarts; i++) {
    const target = cartTargets[i];
    const source = cartSources.find((s) => s.id !== target.site.id && townDistance(s.center, target.site.center) >= 24 && townDistance(s.center, target.site.center) <= CART_LIMIT);
    if (!source) continue;
    const pts = routeBetween(source, target.site, seed + i, CART_LIMIT, false);
    if (!pts || pts.length < 2) continue;
    const depart = WORK_FROM + 20 + ((carts + 0.5) / maxCarts) * (WORK_TO - WORK_FROM - 60);
    trips.push({
      id: (2 ** 30) + carts + 1,
      kind: "cart",
      pts,
      depart: depart % DAY_MIN,
      speed: CART_SPEED,
      cargo: target.cargo,
    });
    carts++;
  }

  return { trips, rests };
}
