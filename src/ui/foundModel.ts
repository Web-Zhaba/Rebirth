import { CULTURE_IDS } from "../sim/cultureCatalog";
import { FLAG_PATTERNS, FLAG_SYMBOLS, type FlagDesign } from "../sim/heraldry";
import type { Site } from "../sim/types";
import type { Biome } from "../world/biomeCatalog";
import type { Land } from "../world/landcover";
import { L } from "../i18n";

export const canFoundOn = (name: string, land: Land | null): boolean =>
  land !== null && land !== "water" && name.length >= 1 && name.length <= 40;

// Neutral descriptive settlement names offered when founding a town.
export const SETTLEMENT_NAMES = [
  L("Речной", "Riverside"),
  L("Лесной", "Woodland"),
  L("Луговой", "Meadowbrook"),
  L("Холмистый", "Hillcrest"),
  L("Озёрный", "Lakeside"),
  L("Каменный", "Stonefield"),
  L("Новый Берег", "New Shore"),
  L("Тихая Долина", "Quiet Valley"),
  L("Северный", "Northfield"),
  L("Южный", "Southfield"),
  L("Зелёный Мыс", "Green Cape"),
  L("Ясная Поляна", "Clear Glade"),
  L("Светлый", "Brightwater"),
  L("Солнечный", "Sunnyside"),
  L("Ключевой", "Springwell"),
  L("Новая Гавань", "New Haven"),
];

export const NAME_CHOICES = 5;

// A stable set of suggestions for a spot: the same place always offers the same names.
export function suggestNames(lat: number, lng: number, count = NAME_CHOICES): string[] {
  let h = (Math.round(lat * 1000) * 73856093) ^ (Math.round(lng * 1000) * 19349663);
  h = Math.abs(h) % SETTLEMENT_NAMES.length;
  const step = 7; // coprime with the list length, so the picks never repeat
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(SETTLEMENT_NAMES[(h + i * step) % SETTLEMENT_NAMES.length]);
  return out;
}

// Short remarks on a spot from the land shares around it and the slope; empty for an unremarkable place.
export function siteNotes(site: Site, slope: number | null, river: boolean): string[] {
  const out: string[] = [];
  if (river) out.push(L("Река рядом: вода и рыба под рукой", "River nearby: water and fish at hand"));
  if (site.water >= 0.3) out.push(L("Много воды вокруг, застраивать тесно", "Lots of water around, little room to build"));
  if (site.forest >= 0.6) out.push(L("Густой лес: брёвна рядом, но поля придётся расчищать", "Dense forest: logs are close, but fields will need clearing"));
  else if (site.forest < 0.05 && site.water < 0.3) out.push(L("Открытая земля: удобно под поля, леса поблизости мало", "Open land: good for fields, little forest nearby"));
  if (site.rock >= 0.2) out.push(L("Камень или песок рядом", "Stone or sand nearby"));
  if (slope !== null && slope >= 10) out.push(L("Крутой склон: строить будет трудно", "Steep slope: building will be hard"));
  return out;
}

// Picks a geographically and climatically fitting starting architectural style from the 8 distinct traditions
// so players immediately see real climate-matched silhouettes on their chosen ground.
export function defaultCultureFor(lat: number, lng: number, biome?: Biome | null): string {
  if (biome) {
    if (biome.warmth === "polar" || biome.warmth === "cold") return lng < 20 ? "culture.north" : "culture.veche";
    if (biome.moisture === "arid") {
      if (lat >= 8 && lat <= 20 && lng >= -18 && lng <= 22) return "culture.niger";
      return lng < -20 ? "culture.solstice" : "culture.nile";
    }
    if (biome.warmth === "hot" && (biome.moisture === "wet" || biome.moisture === "flooded")) {
      return "culture.mekong";
    }
    if (biome.key === "mountainMeadow" || biome.key === "steppe") return "culture.solstice";
    if (biome.key === "savanna") return lat >= 8 && lng >= -18 && lng <= 22 ? "culture.niger" : "culture.hills";
  }
  if (lat > 56) return "culture.veche";
  if (lng > 95) return lat > 22 ? "culture.east_ports" : "culture.mekong";
  if (lng < -30) return lat > 25 ? "culture.veche" : "culture.solstice";
  if (lat >= 8 && lat <= 20 && lng >= -18 && lng <= 22) return "culture.niger";
  if (lat < 8 && lng >= -10 && lng <= 48) return "culture.hills";
  if (lat < 33 && lng >= -15 && lng <= 62) return "culture.nile";
  return "culture.masonry";
}

export function stepCultureId(current: string, delta: -1 | 1, list: readonly string[] = CULTURE_IDS): string {
  const idx = list.indexOf(current);
  const base = idx < 0 ? 0 : idx;
  return list[(base + delta + list.length) % list.length];
}

// Natural-dye heraldic swatches that stay harmonious with Rebirth's terrain and bark palette.
export const FLAG_SWATCHES: readonly { hex: string; name: string }[] = [
  { hex: "#285347", name: L("Хвойный", "Pine green") },
  { hex: "#2b4d63", name: L("Речной", "River slate") },
  { hex: "#8a2f1f", name: L("Киноварь", "Cinnabar") },
  { hex: "#c07a22", name: L("Янтарь", "Resin amber") },
  { hex: "#d29c4c", name: L("Охра", "Ochre gold") },
  { hex: "#e7d5ad", name: L("Береста", "Birch cream") },
  { hex: "#4f6942", name: L("Луговой", "Meadow moss") },
  { hex: "#68546b", name: L("Вереск", "Heather plum") },
  { hex: "#3d3427", name: L("Дёготь", "Tar brown") },
  { hex: "#1e2822", name: L("Уголь", "Charcoal") },
];

const LIGHT_SWATCHES = new Set(["#d29c4c", "#e7d5ad", "#c07a22"]);

// Generates a balanced, high-contrast heraldic banner from the natural-dye palette.
export function randomFlag(seed = Math.floor(Math.random() * 0x7fffffff)): FlagDesign {
  let s = (seed >>> 0) || 1;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(next() * arr.length)];
  const darks = FLAG_SWATCHES.filter((c) => !LIGHT_SWATCHES.has(c.hex));
  const lights = FLAG_SWATCHES.filter((c) => LIGHT_SWATCHES.has(c.hex));
  const field = pick(darks).hex;
  const division = pick(lights).hex;
  const pattern = pick(FLAG_PATTERNS);
  const symbol = pick(FLAG_SYMBOLS);
  const chargeCol = pattern === "plain" ? division : pick(FLAG_SWATCHES.filter((c) => c.hex !== field && c.hex !== division)).hex;
  return {
    pattern,
    field,
    division,
    layers: [{ symbol, color: chargeCol, x: 75, y: 50, size: 46 }],
  };
}

// Plain-language explanation whenever «Основать» cannot run yet, so the action is never silently disabled.
export function foundBlockReason(params: {
  hasName: boolean;
  hasStyle: boolean;
  isWater: boolean;
  checkingSite: boolean;
  deniedMessage: string | null;
  failedCheck: boolean;
}): string {
  if (params.isWater) return L("Здесь вода — выберите участок на суше", "This spot is water — choose dry land");
  if (params.deniedMessage) return params.deniedMessage;
  if (params.failedCheck) return L("Не удалось проверить участок — повторите попытку", "Could not verify the site — try again");
  if (params.checkingSite) return L("Проверяем участок…", "Verifying the site…");
  if (!params.hasStyle) return L("Выберите архитектурный стиль ниже", "Choose an architectural style below");
  if (!params.hasName) return L("Введите название города или выберите из подсказок", "Enter a city name or pick a suggestion");
  return "";
}
