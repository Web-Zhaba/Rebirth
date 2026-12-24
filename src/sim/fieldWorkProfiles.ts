import { L } from "../i18n";
import { clearedAt, landOver } from "./clearing";
import { distToEdge, ROAD_KINDS } from "./roads";
import { calendar, DAY_MIN } from "./time";
import type { Building, FieldPatch, FieldWorkKind, SimState, Stock } from "./types";
import type { WeatherState } from "./weather";
import { SIGNS, stormy } from "./weatherSigns";
import { CELL_SIZE, pointInPolygon, qkey } from "./zones";

export type FieldWorkIcon = "woodcutter" | "orchard" | "fisher" | "food" | "log";

export type FieldWorkTransport = "walk" | "boat";

export type FieldWorkSlot =
  | { kind: "yard" }
  | { kind: "extract" | "tend"; at: [number, number]; transport: FieldWorkTransport; carry?: boolean };

export interface FieldWorkStats {
  kind: FieldWorkKind;
  depleted: number;
  recovering: number;
  totalSpots: number;
  healthShare: number;
  yieldFactor: number;
}

export interface ClearOpts {
  road?: number;
  building?: number;
  fields?: boolean;
  clearings?: boolean;
}

export interface FieldWorkFpProfile {
  extractGood: keyof Stock;
  extractBaseRate: number;
  extractStoreFullReason: string;
  extractNoSpotReason: string;
  extractResultDetail: (stored: number) => string;
  extractActionLabel: string;
  extractWorkLabel: string;
  extractTitle: string;
  extractIcon: FieldWorkIcon;
  extractStrokes: number;
  extractSearchMax: number;
  extractRangePad: number;
  yardCheckMinDist: number;

  tendActionLabel: string;
  tendYardActionLabel: string;
  tendWorkLabel: string;
  tendAlreadyDoneReason: string;
  tendResultDetail: string;
  tendDepletedTitle: string;
  tendDepletedSubtitle: string;
  tendDepletedSearchMax: number;
  tendDepletedRangePad: number;
  tendRecoverTitle: (weather: WeatherState) => string;
  tendRecoverSubtitle: (progress: number) => string;
  tendRecoverSearchMax: number;
  tendRecoverRangePad: number;
  tendIcon: FieldWorkIcon;
  tendStrokes: number;
  tendInitialProgress: (weather: WeatherState, quality: number) => number;
  tendNeedsDelta: { rest: number; food: number };

  favorKind: "wood" | "food";
  favorText: string;
  waypointLabel: string;
  waypointIcon: FieldWorkIcon;
  yardSubtitle: (stats: FieldWorkStats) => string;
  dialogueNote: (depleted: number, recovering: number) => string;
}

export interface FieldWorkProfile {
  kind: FieldWorkKind;
  defaultReach: number;
  candidateCount: number;
  minRadius: number;
  radiusMargin: number;
  patchRadius: number;
  patchRadiusMin: number;
  patchRadiusSpan: number;
  overlapPad: number;
  unitsPerPatch: number;
  tendHours: number;
  recoverDays: number;
  naturalRecoverDays: number;
  naturalInitialProgress: number;
  yieldFactor: (healthShare: number) => number;
  isClearSpot: (sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings">, x: number, y: number) => boolean;
  isTerrainSpot: (sim: Pick<SimState, "zones" | "clearings">, x: number, y: number) => boolean;
  fallbackSpotCap: (b: Pick<Building, "site">) => number;
  keepPatch: (sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings">, p: FieldPatch) => boolean;
  tendRate: (depletedCount: number, weather: WeatherState) => number;
  dailyStep: (sim: Pick<SimState, "weather" | "gameMinutes">) => number;
  assignWorkers: (
    sim: Pick<SimState, "weather">,
    b: Building,
    workerCount: number,
    depleted: readonly FieldPatch[],
    freshSpots: readonly [number, number][],
  ) => FieldWorkSlot[];
  notFoundReason: string;
  tooFarReason: string;
  fp: FieldWorkFpProfile;
}

const SEASON_GROWTH = [1.35, 1.2, 0.75, 0.15] as const; // spring, summer, autumn, winter
const SEASON_FISHING_RECOVERY = [1.25, 1.15, 0.95, 0.45] as const;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const round2 = (v: number): number => Math.round(v * 100) / 100;

function insideBuildingMargin(b: Building, x: number, y: number, margin: number): boolean {
  const dx = x - b.lot.cx;
  const dy = y - b.lot.cy;
  const c = Math.cos(b.lot.angle);
  const s = Math.sin(b.lot.angle);
  const hw = (CELL_SIZE * b.lot.w) / 2 + margin;
  const hd = (CELL_SIZE * b.lot.d) / 2 + margin;
  return Math.abs(dx * c + dy * s) <= hw && Math.abs(-dx * s + dy * c) <= hd;
}

/** True when `(x, y)` is clear of town roads, building lots, fields, and clearings according to `opts`. */
export function isSpotClearOfTown(
  sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings">,
  x: number,
  y: number,
  opts: ClearOpts = { road: 6, building: 8, fields: true, clearings: true },
): boolean {
  const roadClear = opts.road ?? 6;
  const buildingClear = opts.building ?? 8;
  if (roadClear >= 0) {
    for (const e of Object.values(sim.roads.edges)) {
      const halfW = (ROAD_KINDS[e.kind]?.width ?? 3) / 2;
      if (distToEdge(sim.roads, e, x, y) <= halfW + roadClear) return false;
    }
  }
  if (buildingClear >= 0) {
    for (const b of Object.values(sim.buildings)) {
      if (insideBuildingMargin(b, x, y, buildingClear)) return false;
    }
  }
  if (opts.fields) {
    for (const f of sim.zones.fields) {
      if (pointInPolygon(x, y, f.pts)) return false;
    }
  }
  if (opts.clearings && clearedAt(x, y, sim.clearings)) return false;
  return true;
}

const forestryProfile: FieldWorkProfile = {
  kind: "forestry",
  defaultReach: 150,
  candidateCount: 60,
  minRadius: 20,
  radiusMargin: 12,
  patchRadius: 9.5,
  patchRadiusMin: 8.5,
  patchRadiusSpan: 2.0,
  overlapPad: 1.45,
  unitsPerPatch: 10,
  tendHours: 2.2,
  recoverDays: 14,
  naturalRecoverDays: 10,
  naturalInitialProgress: 0.06,
  yieldFactor: (healthShare) => 0.35 + 0.65 * healthShare,
  isClearSpot: (sim, x, y) => isSpotClearOfTown(sim, x, y, { road: 6, building: 8, fields: true, clearings: true }),
  isTerrainSpot: (sim, x, y) => {
    const info = sim.zones.terrain[qkey(x, y)];
    return info ? landOver(info.land, x, y, sim.clearings) === "forest" : false;
  },
  fallbackSpotCap: (b) => Math.max(8, Math.round(60 * Math.max(0.15, b.site?.forest ?? 0))),
  keepPatch: (sim, p) => isSpotClearOfTown(sim, p.x, p.y, { road: 6, building: 8, fields: true, clearings: true }),
  tendRate: (depletedCount, weather) => {
    const baseRate = depletedCount >= 4 ? 0.55 : 0.28;
    const weatherSlow = weather.frozen > 0.6 || weather.snowpack > 0.15 ? 0.2 : 1;
    return baseRate * weatherSlow;
  },
  dailyStep: (sim) => {
    const season = calendar(sim.gameMinutes).season;
    const seasonMul = SEASON_GROWTH[season] ?? 1;
    const soilMul = clamp(0.85 + sim.weather.soil * 0.3, 0.85, 1.15);
    return (1 / 14) * seasonMul * soilMul;
  },
  assignWorkers: (_sim, b, workerCount, depleted, freshSpots) => {
    if (workerCount <= 0) return [];
    const slots: FieldWorkSlot[] = [];
    let forestSlots = workerCount;
    if (workerCount >= 2) {
      slots.push({ kind: "yard" });
      forestSlots--;
    }
    const tendMax = depleted.length > 0 ? Math.min(depleted.length, Math.max(1, Math.floor(forestSlots / 2))) : 0;
    let tended = 0;
    for (let i = 0; i < tendMax; i++) {
      slots.push({ kind: "tend", at: [depleted[i].x, depleted[i].y], transport: "walk" });
      tended++;
    }
    const standing = freshSpots
      .slice()
      .sort((p, q) => Math.hypot(p[0] - b.lot.cx, p[1] - b.lot.cy) - Math.hypot(q[0] - b.lot.cx, q[1] - b.lot.cy));
    let fellIdx = 0;
    while (slots.length < workerCount) {
      if (fellIdx < standing.length) {
        slots.push({ kind: "extract", at: standing[fellIdx++], transport: "walk", carry: true });
      } else if (tended < depleted.length) {
        slots.push({ kind: "tend", at: [depleted[tended].x, depleted[tended].y], transport: "walk" });
        tended++;
      } else {
        slots.push({ kind: "yard" });
      }
    }
    return slots;
  },
  notFoundReason: L("Лесозаготовка не найдена", "Woodcutter not found"),
  tooFarReason: L("Слишком далеко от участка лесозаготовки", "Too far from woodcutter zone"),
  fp: {
    extractGood: "logs",
    extractBaseRate: 2.4,
    extractStoreFullReason: L("На складах нет места для брёвен", "No store room left for logs"),
    extractNoSpotReason: L("Здесь нет строевого леса для рубки", "No standing timber left to fell here"),
    extractResultDetail: (stored) =>
      L(`Свален лес на делянке: +${round2(stored)} м³ брёвен`, `Felled timber coupe: +${round2(stored)} m³ logs`),
    extractActionLabel: L("Свалить деревья (брёвна)", "Fell trees (logs)"),
    extractWorkLabel: L("Валка леса", "Tree felling"),
    extractTitle: L("Лесная делянка", "Timber stand"),
    extractIcon: "woodcutter",
    extractStrokes: 3,
    extractSearchMax: 26,
    extractRangePad: 0,
    yardCheckMinDist: 14,

    tendActionLabel: L("Высадить саженцы", "Plant saplings"),
    tendYardActionLabel: L("Высадить саженцы на делянке", "Plant saplings at coupe"),
    tendWorkLabel: L("Посадка леса", "Tree planting"),
    tendAlreadyDoneReason: L("Делянка уже засажена или не найдена", "Coupe is already planted or not found"),
    tendResultDetail: L("Высажены саженцы — лес начнёт расти заново", "Planted saplings — the forest will regrow here"),
    tendDepletedTitle: L("Вырубленная делянка", "Felled timber coupe"),
    tendDepletedSubtitle: L("Пни ждут новых саженцев", "Stumps awaiting new saplings"),
    tendDepletedSearchMax: 16,
    tendDepletedRangePad: 4,
    tendRecoverTitle: () => L("Молодые посадки", "Young saplings"),
    tendRecoverSubtitle: (progress) =>
      L(`Рост леса: ${Math.round(progress * 100)} %`, `Forest growth: ${Math.round(progress * 100)}%`),
    tendRecoverSearchMax: 14,
    tendRecoverRangePad: 2,
    tendIcon: "orchard",
    tendStrokes: 2,
    tendInitialProgress: (weather, quality) => (weather.frozen > 0.6 ? 0.06 : round2(0.12 * quality)),
    tendNeedsDelta: { rest: 3, food: 1.5 },

    favorKind: "wood",
    favorText: L("Высадить саженцы на вырубленной делянке", "Plant saplings on a felled timber coupe"),
    waypointLabel: L("Делянка", "Coupe"),
    waypointIcon: "orchard",
    yardSubtitle: (stats) =>
      L(
        `Лес: ${Math.round(stats.healthShare * 100)} % · пни: ${stats.depleted} · саженцы: ${stats.recovering}`,
        `Forest: ${Math.round(stats.healthShare * 100)}% · felled: ${stats.depleted} · saplings: ${stats.recovering}`,
      ),
    dialogueNote: (depleted, recovering) =>
      L(
        ` Делянок под посадку: ${depleted}, подрастает саженцев: ${recovering}.`,
        ` Coupes needing saplings: ${depleted}, young stands growing: ${recovering}.`,
      ),
  },
};

const fishingProfile: FieldWorkProfile = {
  kind: "fishing",
  defaultReach: 100,
  candidateCount: 60,
  minRadius: 14,
  radiusMargin: 8,
  patchRadius: 6.5,
  patchRadiusMin: 5.5,
  patchRadiusSpan: 2.0,
  overlapPad: 1.35,
  unitsPerPatch: 18,
  tendHours: 1.8,
  recoverDays: 8,
  naturalRecoverDays: 5,
  naturalInitialProgress: 0.08,
  yieldFactor: (healthShare) => 0.75 + 0.25 * healthShare,
  isClearSpot: (sim, x, y) => isSpotClearOfTown(sim, x, y, { road: 4, building: 4, fields: false, clearings: false }),
  isTerrainSpot: (sim, x, y) => sim.zones.terrain[qkey(x, y)]?.land === "water",
  fallbackSpotCap: (b) => Math.max(6, Math.round(60 * Math.max(0.12, b.site?.water ?? 0))),
  keepPatch: (sim, p) => isSpotClearOfTown(sim, p.x, p.y, { road: 4, building: 4, fields: false, clearings: false }),
  tendRate: (depletedCount, weather) => (depletedCount >= 3 ? 0.55 : 0.3) * (stormy(weather) ? 0.3 : 1),
  dailyStep: (sim) => {
    const season = calendar(sim.gameMinutes).season;
    const seasonMul = SEASON_FISHING_RECOVERY[season] ?? 1;
    const iceMul = sim.weather.ice > SIGNS.iceAbove ? 0.65 : 1;
    return (1 / 8) * seasonMul * iceMul;
  },
  assignWorkers: (sim, b, workerCount, depleted, freshSpots) => {
    if (workerCount <= 0) return [];
    const slots: FieldWorkSlot[] = [];
    let fieldSlots = workerCount;
    if (workerCount >= 2) {
      slots.push({ kind: "yard" });
      fieldSlots--;
    }
    const transport: FieldWorkTransport = sim.weather.ice > SIGNS.iceAbove ? "walk" : "boat";
    const tendMax = depleted.length > 0 ? Math.min(depleted.length, Math.max(1, Math.floor(fieldSlots / 2))) : 0;
    let tended = 0;
    for (let i = 0; i < tendMax; i++) {
      slots.push({ kind: "tend", at: [depleted[i].x, depleted[i].y], transport });
      tended++;
    }
    const open = freshSpots
      .slice()
      .sort((p, q) => Math.hypot(p[0] - b.lot.cx, p[1] - b.lot.cy) - Math.hypot(q[0] - b.lot.cx, q[1] - b.lot.cy));
    let catchIdx = 0;
    while (slots.length < workerCount) {
      if (catchIdx < open.length) {
        slots.push({ kind: "extract", at: open[catchIdx++], transport, carry: true });
      } else if (tended < depleted.length) {
        slots.push({ kind: "tend", at: [depleted[tended].x, depleted[tended].y], transport });
        tended++;
      } else {
        slots.push({ kind: "yard" });
      }
    }
    return slots;
  },
  notFoundReason: L("Рыболовный причал не найден", "Fishing pier not found"),
  tooFarReason: L("Слишком далеко от участка причала", "Too far from fishing pier zone"),
  fp: {
    extractGood: "food",
    extractBaseRate: 1.8,
    extractStoreFullReason: L("На складах нет места для рыбы", "No store room left for fish"),
    extractNoSpotReason: L("Здесь нет рыбного места для лова", "No fishing spot left here"),
    extractResultDetail: (stored) =>
      L(`Улов на участке: +${round2(stored)} кг рыбы`, `Catch at spot: +${round2(stored)} kg fish`),
    extractActionLabel: L("Порыбачить / закинуть сеть (еда)", "Cast net / fish (food)"),
    extractWorkLabel: L("Рыбная ловля", "Fishing"),
    extractTitle: L("Рыбное место", "Fishing waters"),
    extractIcon: "fisher",
    extractStrokes: 3,
    extractSearchMax: 28,
    extractRangePad: 14,
    yardCheckMinDist: 10,

    tendActionLabel: L("Поставить верши / прикормить", "Set traps / bait spot"),
    tendYardActionLabel: L("Поставить верши на участке", "Set traps at fishing spot"),
    tendWorkLabel: L("Прикорм и снасти", "Baiting & traps"),
    tendAlreadyDoneReason: L("На участке уже стоят снасти или он не найден", "Spot already baited or not found"),
    tendResultDetail: L("Поставлены верши и прикорм — рыба скоро вернётся", "Set traps and bait — fish will return soon"),
    tendDepletedTitle: L("Выловленное место", "Fished-out spot"),
    tendDepletedSubtitle: L("Нужны прикорм и отдых воды", "Needs baiting and rest"),
    tendDepletedSearchMax: 24,
    tendDepletedRangePad: 14,
    tendRecoverTitle: (weather) =>
      weather.ice > SIGNS.iceAbove ? L("Лунка с жерлицей", "Ice-fishing hole") : L("Прикормленное место", "Baited waters"),
    tendRecoverSubtitle: (progress) =>
      L(`Восстановление клёва: ${Math.round(progress * 100)} %`, `Stock recovery: ${Math.round(progress * 100)}%`),
    tendRecoverSearchMax: 24,
    tendRecoverRangePad: 14,
    tendIcon: "fisher",
    tendStrokes: 2,
    tendInitialProgress: (weather, quality) => (weather.ice > SIGNS.iceAbove ? 0.08 : round2(0.14 * quality)),
    tendNeedsDelta: { rest: 2, food: 2 },

    favorKind: "food",
    favorText: L("Поставить верши и прикормить рыбное место", "Set traps and bait a fished-out spot"),
    waypointLabel: L("Рыбное место", "Fishing spot"),
    waypointIcon: "fisher",
    yardSubtitle: (stats) =>
      L(
        `Рыба: ${Math.round(stats.healthShare * 100)} % · выловлено: ${stats.depleted} · прикорм: ${stats.recovering}`,
        `Fish: ${Math.round(stats.healthShare * 100)}% · fished: ${stats.depleted} · baited: ${stats.recovering}`,
      ),
    dialogueNote: (depleted, recovering) =>
      L(
        ` Выловленных мест под прикорм: ${depleted}, подрастает косяков: ${recovering}.`,
        ` Fished-out spots needing bait: ${depleted}, waters recovering: ${recovering}.`,
      ),
  },
};

export const FIELD_WORK_PROFILES: Record<FieldWorkKind, FieldWorkProfile> = {
  forestry: forestryProfile,
  fishing: fishingProfile,
};

export const DAY_MIN_CONST = DAY_MIN;
