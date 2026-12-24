import { L } from "../i18n";
import type { BiomeKey } from "../world/biomeCatalog";
import { dayOf, calendar } from "./time";
import type { SimState } from "./types";
import { isWildForest, isWildOpen, WILD_RADIUS, WILD_SIDE, WILD_STEP } from "./wildland";
import { pointInPolygon } from "./zones";

const food = ["berries", "mushrooms", "nuts", "fruit", "cloudberries", "seeds"] as const;
export type WildFood = typeof food[number];
const names: Record<WildFood, [string, string, number, number]> = {
  berries: ["Лесные ягоды", "Wild berries", 0.62, 0.9],
  mushrooms: ["Лесные грибы", "Wild mushrooms", 0.35, 0.72],
  nuts: ["Лесные орехи", "Wild nuts", 0.48, 1.15],
  fruit: ["Дикие плоды", "Wild fruit", 0.83, 1.0],
  cloudberries: ["Морошка", "Cloudberries", 0.41, 0.8],
  seeds: ["Съедобные семена", "Edible seeds", 0.62, 0.84],
};
export const wildFoodName = (kind: WildFood) => L(names[kind][0], names[kind][1]);
export const wildFoodHeight = (kind: WildFood) => names[kind][2];
export const wildFoodKg = (kind: WildFood) => names[kind][3];
const species: Partial<Record<BiomeKey, readonly WildFood[]>> = {
  broadleaf: ["berries", "mushrooms", "nuts"], conifer: ["berries", "mushrooms", "nuts"],
  taiga: ["berries", "mushrooms", "cloudberries"], tundra: ["cloudberries", "mushrooms"],
  temperateRainforest: ["berries", "mushrooms"], mountainMeadow: ["berries", "mushrooms"],
  swamp: ["cloudberries", "berries"], mediterranean: ["fruit", "nuts"],
  rainforest: ["fruit", "nuts", "mushrooms"], floodedForest: ["fruit", "nuts"],
  dryForest: ["fruit", "seeds"], tropicalConifer: ["nuts", "mushrooms"], savanna: ["fruit", "seeds"],
  steppe: ["berries", "seeds"], miombo: ["fruit", "mushrooms"], fynbos: ["berries", "seeds"], mangrove: ["fruit"],
};
const openHabitats: Partial<Record<BiomeKey, readonly WildFood[]>> = {
  steppe: ["berries", "seeds"], tundra: ["cloudberries"], mountainMeadow: ["berries", "mushrooms"],
  swamp: ["cloudberries", "berries"], savanna: ["seeds"], fynbos: ["berries", "seeds"],
};
export const openForageBiome = (biome: BiomeKey | undefined): boolean => Boolean(biome && openHabitats[biome]);
export type ForageWorld = Pick<SimState, "weather" | "wildland" | "buildings" | "clearings" | "fieldPatches" | "gameMinutes" | "forageUntil">;
export interface FoodPatch { id: number; x: number; y: number; kind: WildFood }
export const FORAGE_RANGE = 4;
const hash = (n: number) => {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
};

export function foodPatch(s: ForageWorld, id: number, stock = false): FoodPatch | null {
  const wx = s.weather;
  const site = wx.site;
  if (!site?.biome || !Number.isInteger(id) || id < 0 || id >= WILD_SIDE ** 2) return null;
  let x = id % WILD_SIDE * WILD_STEP - WILD_RADIUS;
  let y = Math.floor(id / WILD_SIDE) * WILD_STEP - WILD_RADIUS;
  const n = hash((id + 1) ^ site.seed);
  const biome = site.biome;
  const forest = isWildForest(s.wildland, x, y);
  const list = forest ? species[biome] : isWildOpen(s.wildland, x, y) ? openHabitats[biome] : undefined;
  if (!list || n % (forest ? 5 : 11) !== 0) return null;
  x += ((n >>> 6) % 481 - 240) / 100;
  y += ((n >>> 16) % 481 - 240) / 100;
  const kind = list[(n >>> 3) % list.length];
  if (!stock) {
    const season = calendar(s.gameMinutes).season;
    const cold = wx.snowpack > 0.045 || wx.now.temp < -3;
    const seasonal = ["broadleaf", "tundra", "taiga", "conifer", "mountainMeadow", "temperateRainforest", "steppe"].includes(biome);
    const localSeason = site.lat < 0 ? (season + 2) % 4 : season;
    if (cold || (seasonal && localSeason === 3) || (kind === "nuts" && seasonal && localSeason < 2)) return null;
    if ((s.forageUntil?.[id] ?? -1) > dayOf(s.gameMinutes)) return null;
  }
  if (s.clearings.some(c => pointInPolygon(x, y, c.pts))) return null;
  if (Object.values(s.buildings).some(b => Math.abs(b.lot.cx - x) < 70 && Math.abs(b.lot.cy - y) < 70 && pointInPolygon(x, y, b.footprint))) return null;
  if (s.fieldPatches.some(p => p.kind === "forestry" && p.phase === "depleted" && Math.hypot(x - p.x, y - p.y) <= p.r)) return null;
  return { id, x, y, kind };
}

export function* foodPatches(s: ForageWorld, x: number, y: number, radius: number, stock = false): Generator<FoodPatch> {
  const at = (p: number) => (p + WILD_RADIUS) / WILD_STEP;
  const lo = (p: number) => Math.max(0, Math.floor(at(p - radius - 3)));
  const hi = (p: number) => Math.min(WILD_SIDE - 1, Math.ceil(at(p + radius + 3)));
  for (let j = lo(y); j <= hi(y); j++) for (let i = lo(x); i <= hi(x); i++) {
    const p = foodPatch(s, j * WILD_SIDE + i, stock);
    if (p && Math.hypot(x - p.x, y - p.y) <= radius) yield p;
  }
}

export function blocksFoodRay(s: Pick<ForageWorld, "buildings">, ox: number, oy: number, p: FoodPatch): boolean {
  const nearby = Object.values(s.buildings).filter(b => b.state !== "planned" && Math.hypot(b.lot.cx - ox, b.lot.cy - oy) < 70);
  for (let i = 1; i < 12; i++) {
    const t = i / 12;
    if (nearby.some(b => pointInPolygon(ox + (p.x - ox) * t, oy + (p.y - oy) * t, b.footprint))) return true;
  }
  return false;
}

export function foodInReach(s: ForageWorld, x: number, y: number, heading: number, id: number): FoodPatch | null {
  const p = foodPatch(s, id);
  if (!p) return null;
  const dx = p.x - x;
  const dy = p.y - y;
  const angle = heading * Math.PI / 180;
  const d = Math.hypot(dx, dy);
  return d <= FORAGE_RANGE && dx * Math.sin(angle) + dy * Math.cos(angle) >= 0.86 * d && !blocksFoodRay(s, x, y, p) ? p : null;
}

export function forageFuel(s: ForageWorld, b: { lot: { cx: number; cy: number } }, radius: number, stock = false): number {
  if (!s.weather.site) return 1; // sim fixtures without a real map
  if (!s.weather.site.biome || !s.wildland || (!stock && (s.weather.snowpack > .045 || s.weather.now.temp < -3))) return 0;
  let patches = 0;
  for (const _patch of foodPatches(s, b.lot.cx, b.lot.cy, radius, stock)) {
    if (++patches === 4) return 1;
  }
  return patches / 4;
}

