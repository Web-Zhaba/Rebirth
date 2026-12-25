import { GOODS_UPGRADE } from "./goods";
import { memoLast } from "./memo";
import { BUILDINGS, upgradable, upgradeLabor } from "./buildings";
import { isUnlocked } from "./tech";
import { floorBlocker } from "./foundationLots";
import { ageOf, countResidents, isAdultAge, isFinishedHouse, lotFront, rebalanceJobs } from "./people";
import { snapToRoad, spotTree, walkMetres, type Net, type Spot } from "./walkNet";
import { roadNet } from "./roadNetCache";
import {navigationRoads} from "./navigationRoads";
import { servicePreviewIndex } from "./servicePreviewIndex";
import { CAMP, countServices, covers, isService, learnPerDay, SERVICE, SERVICE_IDS, SERVICE_LIST, SERVICES, withService } from "./services";
import { classPupils, schoolSeats } from "./school";
import { learningFactor, MOOD_NEUTRAL, needsOf } from "./needs";
import { finishedMonuments, monumentLand, monumentsNear, typicalNear, typicalRestored } from "./monuments";
import type { Building, Household, RoadGraph, ServiceId, ServiceStats, SimState } from "./types";
import { L } from "../i18n";

// ---------- coverage ----------

export function computeCoverage(s: Pick<SimState, "buildings" | "roads" | "residents" | "region">): Record<number, number> {
  const out: Record<number, number> = {};
  const services = Object.values(s.buildings).filter((b) => b.state === "active" && isService(b.template));
  if (services.length === 0) return out;
  const net = roadNet(navigationRoads(s));
  if (net.edges.length === 0) return out;
  const workers = new Map<number, number>();
  for (const r of Object.values(s.residents)) if (r.job !== null) workers.set(r.job, (workers.get(r.job) ?? 0) + 1);

  // Кэшируем позиции домов с их координатами для быстрой AABB-отсечки
  const spots: { id: number; spot: Spot; x: number; y: number }[] = [];
  const camp = snapToRoad(net, 0, 0); // the tent families live in the camp at the founding point
  if (camp) spots.push({ id: CAMP, spot: camp, x: 0, y: 0 });
  for (const b of Object.values(s.buildings)) {
    if (!isFinishedHouse(b)) continue;
    const [x, y] = lotFront(b);
    const p = snapToRoad(net, x, y);
    if (p) spots.push({ id: b.id, spot: p, x, y });
  }

  for (const b of services) {
    const id = b.template as ServiceId;
    if (BUILDINGS[id].jobs > 0 && (workers.get(b.id) ?? 0) < 1) continue;
    const range = SERVICES[id].reach;
    const [x, y] = lotFront(b);
    const from = snapToRoad(net, x, y);
    if (!from || from.off > range) continue;

    const tree = spotTree(net, from, range);
    for (const h of spots) {
      // Ранняя геометрическая отсечка: расстояние по дорогам не может быть меньше прямого евклидова расстояния
      if (Math.abs(h.x - x) > range || Math.abs(h.y - y) > range) continue;
      if (walkMetres(tree, from, h.spot) <= range) {
        out[h.id] = withService(out[h.id] ?? 0, id);
      }
    }
  }
  return out;
}

export interface ServiceCoveragePreview {
  houses: number;
  residents: number;
  newHouses: number;
  newResidents: number;
}

// Potential coverage from a candidate service door, using the same road-distance primitives as live coverage.
// Workers are intentionally ignored: this previews where the service can reach once it is staffed.
export function previewServiceCoverage(
  s: Pick<SimState, "buildings" | "roads" | "coverage" | "region"> & { houseResidents: Record<number, number> },
  id: ServiceId,
  x: number,
  y: number,
): ServiceCoveragePreview {
  const zero = { houses: 0, residents: 0, newHouses: 0, newResidents: 0 };
  const index = servicePreviewIndex(navigationRoads(s), s.buildings, s.houseResidents);
  const { net } = index;
  if (net.edges.length === 0) return zero;
  const range = SERVICES[id].reach;
  const from = snapToRoad(net, x, y);
  if (!from || from.off > range) return zero;
  const tree = spotTree(net, from, range);

  let houses = 0;
  let residents = 0;
  let newHouses = 0;
  let newResidents = 0;
  for (const h of index.houses) {
    if (Math.abs(h.x - x) > range || Math.abs(h.y - y) > range) continue;
    if (walkMetres(tree, from, h.spot) > range) continue;
    houses++;
    residents += h.people;
    if (!covers(s.coverage[h.id], id)) {
      newHouses++;
      newResidents += h.people;
    }
  }
  return { houses, residents, newHouses, newResidents };
}

// ---------- land value ----------

const BUCKET = SERVICE.landRadius;
const LAND_RADIUS_SQ = SERVICE.landRadius * SERVICE.landRadius;
const bkey = (bx: number, by: number) => bx * 65536 + by;

export function computeLandValue(s: Pick<SimState, "buildings" | "households">, coverage: Record<number, number>): Record<number, number> {
  const out: Record<number, number> = {};
  const monuments = finishedMonuments(s.buildings);
  const typical = typicalRestored(s.buildings);
  const grid = new Map<number, { x: number; y: number; mood: number }[]>();
  for (const h of Object.values(s.households)) {
    const home = h.home === null ? undefined : s.buildings[h.home];
    if (!home) continue;
    const k = bkey(Math.floor(home.lot.cx / BUCKET), Math.floor(home.lot.cy / BUCKET));
    const item = { x: home.lot.cx, y: home.lot.cy, mood: h.mood };
    const l = grid.get(k);
    if (l) l.push(item);
    else grid.set(k, [item]);
  }
  for (const b of Object.values(s.buildings)) {
    if (!isFinishedHouse(b)) continue;
    const bx = Math.floor(b.lot.cx / BUCKET);
    const by = Math.floor(b.lot.cy / BUCKET);
    let sum = 0;
    let n = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const o of grid.get(bkey(bx + dx, by + dy)) ?? []) {
          const offX = o.x - b.lot.cx;
          const offY = o.y - b.lot.cy;
          if (offX * offX + offY * offY > LAND_RADIUS_SQ) continue;
          sum += o.mood;
          n++;
        }
      }
    }
    const moodTerm = n > 0 ? SERVICE.landMoodWeight * (sum / n - 50) : 0;
    const v = SERVICE.landBase + SERVICE.landPerService * countServices(coverage[b.id]) + moodTerm + monumentLand(monumentsNear(monuments, b.lot.cx, b.lot.cy), typicalNear(typical, b.lot.cx, b.lot.cy));
    out[b.id] = Math.round(Math.min(100, Math.max(0, v)));
  }
  return out;
}

// ---------- daily ----------

export function refreshServices<T extends SimState>(s: T): T {
  const coverage = computeCoverage(s);
  return { ...s, coverage, landValue: computeLandValue(s, coverage) };
}

// The least share of its goods any family of a house got at the last midnight; houses whose
// families have not been served yet are left out.
export function houseGoods(households: Record<number, Household>): Map<number, number> {
  const out = new Map<number, number>();
  for (const h of Object.values(households)) if (h.home !== null && h.served !== undefined) out.set(h.home, Math.min(out.get(h.home) ?? 1, h.served));
  return out;
}

export function upgradeShortfall(land: number, services: number | undefined, mood: number | undefined, goods?: number): string[] {
  const out: string[] = [];
  if (land < SERVICE.upgradeLand) {
    const missing = SERVICE_LIST.filter((sv) => !covers(services, sv.id)).map((sv) => sv.name.toLowerCase());
    out.push(L(`стоимость участка ${land} из ${SERVICE.upgradeLand}`, `land value ${land} of ${SERVICE.upgradeLand}`) + (missing.length ? `, ${L("нет", "missing")}: ${missing.join(", ")}` : ""));
  }
  if (mood === undefined || mood < SERVICE.upgradeMood) out.push(L(`настроение ${mood === undefined ? 0 : mood} из ${SERVICE.upgradeMood}`, `mood ${mood === undefined ? 0 : mood} of ${SERVICE.upgradeMood}`));
  if (goods !== undefined && goods < GOODS_UPGRADE - 1e-9) out.push(L(`товары получены на ${Math.round(goods * 100)} % из ${Math.round(GOODS_UPGRADE * 100)} %`, `goods served ${Math.round(goods * 100)}% of ${Math.round(GOODS_UPGRADE * 100)}%`));
  return out;
}

export function upgradeBlockers(s: Pick<SimState, "progress" | "coverage" | "landValue">, b: Building, mood: number | undefined, goods?: number): string[] {
  if (!upgradable(b)) return [];
  const tech = b.foundationId ? floorBlocker(s.progress, b) : isUnlocked(s.progress, "upgrade") ? null : L("откроется с технологией «Просторное жильё»", "unlocks with the Spacious Housing technology");
  // a building on an old foundation that is no house gets its next floor as soon as the technology allows
  if (b.foundationId && b.zone !== "res") return tech ? [tech] : [];
  return [...(tech ? [tech] : []), ...upgradeShortfall(s.landValue[b.id] ?? 0, s.coverage[b.id], mood, goods)];
}

// May the building be raised now as far as the technology goes?
const techAllows = (s: Pick<SimState, "progress">, b: Building): boolean => (b.foundationId ? floorBlocker(s.progress, b) === null : isUnlocked(s.progress, "upgrade"));

export function dailyServices(s: SimState): SimState {
  const { coverage, landValue } = refreshServices(s);
  const now = s.gameMinutes;
  const attending = classPupils({ ...s, coverage });

  let residents = s.residents;
  let adultAttendanceChanged = false;
  for (const r of Object.values(s.residents)) {
    const age = ageOf(r.born, now);
    const inClass = attending.has(r.id);
    if (isAdultAge(age) && (inClass !== !!r.inClass || (inClass && r.job !== null))) adultAttendanceChanged = true;
    // A hungry, tired or unhappy pupil learns slower.
    const pace = learnPerDay(age >= SERVICE.schoolTo) * learningFactor(s.households[r.household]?.mood ?? MOOD_NEUTRAL, needsOf(r));
    const school = inClass ? Math.min(100, r.school + pace) : r.school;
    const next = school === r.school && inClass === !!r.inClass ? r : { ...r, school, literate: r.literate || school >= 100, inClass };
    if (next !== r) {
      if (residents === s.residents) residents = { ...residents };
      residents[r.id] = next;
    }
  }

  const moodAt = new Map<number, number>();
  for (const h of Object.values(s.households)) if (h.home !== null) moodAt.set(h.home, Math.min(moodAt.get(h.home) ?? 100, h.mood));
  const goodsAt = houseGoods(s.households);
  let buildings = s.buildings;
  for (const b of Object.values(s.buildings)) {
    if (!upgradable(b) || !techAllows(s, b)) continue;
    // a house is raised for a good place to live; any other building on an old foundation regains its floors at once
    const good = b.zone !== "res" || upgradeShortfall(landValue[b.id] ?? 0, coverage[b.id], moodAt.get(b.id), goodsAt.get(b.id)).length === 0;
    const streak = good ? b.streak + 1 : 0;
    let next: Building = b;
    if (streak >= SERVICE.upgradeDays || (b.zone !== "res" && good)) next = { ...b, streak: 0, upgrade: { labor: upgradeLabor(b), done: 0, paid: false } };
    else if (streak !== b.streak) next = { ...b, streak };
    if (next !== b) {
      if (buildings === s.buildings) buildings = { ...buildings };
      buildings[b.id] = next;
    }
  }
  const next = { ...s, residents, buildings, coverage, landValue };
  return adultAttendanceChanged ? refreshServices(rebalanceJobs(next)) : next;
}

// ---------- aggregates ----------

const coveredHousing = memoLast((buildings: SimState["buildings"], coverage: SimState["coverage"], landValue: SimState["landValue"]) => {
  const covered = Object.fromEntries(SERVICE_IDS.map((id) => [id, 0])) as Record<ServiceId, number>;
  let houses = 0;
  let level2 = 0;
  let value = 0;
  for (const b of Object.values(buildings)) {
    if (!isFinishedHouse(b)) continue;
    houses++;
    if (b.level >= 2) level2++;
    value += landValue[b.id] ?? 0;
    for (const id of SERVICE_IDS) if (covers(coverage[b.id], id)) covered[id]++;
  }
  return { houses, covered, seats: schoolSeats({ buildings }), avgLandValue: houses > 0 ? value / houses : 0, level2 };
});

export function serviceStats(s: Pick<SimState, "buildings" | "residents" | "households" | "gameMinutes" | "coverage" | "landValue" | "levers">): ServiceStats {
  const housing = coveredHousing(s.buildings, s.coverage, s.landValue);
  const c = countResidents(s.residents, s.gameMinutes);
  return { ...housing, pupils: housing.seats ? classPupils(s, housing.seats).size : 0, literate: c.adults > 0 ? c.literate / c.adults : 0 };
}

// ---------- reach drawing ----------

export type Segment = [[number, number], [number, number]];

export function reachSegments(roads: RoadGraph, x: number, y: number, range: number, net: Net = roadNet(roads)): Segment[] {
  const p = snapToRoad(net, x, y);
  if (!p || p.off > range) return [];
  const limit = range - p.off;
  const tree = spotTree(net, p, range);
  const out: Segment[] = [];
  for (const e of net.edges) {
    const spans: [number, number][] = [];
    const da = tree.dist.get(e.a);
    const db = tree.dist.get(e.b);
    if (da !== undefined) spans.push([0, limit - da]);
    if (db !== undefined) spans.push([e.length - (limit - db), e.length]);
    if (e.id === p.edge.id) spans.push([p.t - limit, p.t + limit]);
    const at = (m: number): [number, number] => [e.ax + ((e.bx - e.ax) * m) / e.length, e.ay + ((e.by - e.ay) * m) / e.length];
    const clipped = spans
      .map(([lo, hi]): [number, number] => [Math.max(0, lo), Math.min(e.length, hi)])
      .filter(([lo, hi]) => hi > lo)
      .sort((p1, p2) => p1[0] - p2[0]);
    let cur: [number, number] | null = null;
    for (const span of clipped) {
      if (cur && span[0] <= cur[1]) cur[1] = Math.max(cur[1], span[1]);
      else {
        if (cur) out.push([at(cur[0]), at(cur[1])]);
        cur = [span[0], span[1]];
      }
    }
    if (cur) out.push([at(cur[0]), at(cur[1])]);
  }
  return out;
}
