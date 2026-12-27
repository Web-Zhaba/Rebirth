import {navigationRoads} from "../sim/navigationRoads";
import type {Region} from "../sim/region";
import { cutOffEdges, needsWork, workLeft } from "../sim/roads";
import { YEAR_DAYS } from "../sim/time";
import { massText } from "../sim/units";
import type { EconomyStats, HarvestStats, NeedsStats, RoadGraph } from "../sim/types";
import { decimal, L } from "../i18n";

// Pure helpers behind the top bar: number formats, the day phase, daily deltas and warnings.

// Tons with one decimal, comma as the separator: 1600 -> "1,6", 33000 -> "33".
export const tons = (kg: number) => decimal((Math.round(kg / 100) / 10).toString());
export const amount = (v: number) => decimal((v >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toString());
export const pad = (n: number) => String(n).padStart(2, "0");

export const LOW_FOOD_DAYS = 30;

function ruYearWord(years: number): string {
  const mod100 = years % 100;
  const mod10 = years % 10;
  if (mod10 === 1 && mod100 !== 11) return "год";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "года";
  return "лет";
}

// Formats food coverage using the game's real year length (YEAR_DAYS = 32): e.g. "12 дн.", "1 год", "11 лет 9 дн.".
export function formatFoodDuration(days: number): string {
  const total = Math.max(0, Math.floor(days));
  if (total < YEAR_DAYS) return L(`${total} дн.`, `${total} d`);
  const years = Math.floor(total / YEAR_DAYS);
  const rest = total % YEAR_DAYS;
  const yr = L(`${years} ${ruYearWord(years)}`, `${years} y`);
  return rest === 0 ? yr : `${yr} ${L(`${rest} дн.`, `${rest} d`)}`;
}

export type DayPhase = "morning" | "day" | "evening" | "night";
export const PHASE_LABEL: Record<DayPhase, string> = { morning: L("утро", "morning"), day: L("день", "day"), evening: L("вечер", "evening"), night: L("ночь", "night") };

// Night matches clock.ts isNight (22:00-05:00); morning to 11:00, day to 17:00, evening to 22:00.
export function dayPhase(hour: number): DayPhase {
  if (hour >= 22 || hour < 5) return "night";
  if (hour < 11) return "morning";
  if (hour < 17) return "day";
  return "evening";
}

// A per-day change as signed text: "+24/дн", "−3/дн" (true minus sign); null when it rounds to nothing.
export function perDay(v: number, unit = ""): string | null {
  const a = amount(Math.abs(v));
  if (a === "0") return null;
  return `${v > 0 ? "+" : "−"}${a}${unit ? ` ${unit}` : ""}${L("/дн", "/day")}`;
}

export const deltaDir = (v: number): "up" | "down" | "" => (amount(Math.abs(v)) === "0" ? "" : v > 0 ? "up" : "down");

// The year's grain in the barn against what the sowing promised: «356 кг из 400 кг», or just what was gathered while
// nothing stands in the fields.
export function harvestText(h: HarvestStats): string {
  const gathered = massText(h.gathered);
  return h.promised > 0 ? `${gathered} ${L("из", "of")} ${massText(h.promised)}` : gathered;
}

// Food, kg a day: what the town brings in (the harvest counted as the year's average, the makers and the foraging) minus
// what it eats. The harvest lands in one autumn week, so yesterday's output is no rate at all — a day of it would show a
// loss every day but a few (see sim/production.ts foodIncome).
export const foodNet = (eco: EconomyStats): number => eco.foodIn.total - eco.foodPerDay;

export interface Warning {
  id: string;
  text: string;
}

// Problems worth a line in the bar. Always text next to an icon, never colour alone.
export function warnings(args: { food: number; eco: EconomyStats; builders: number; queue: number; logs: number; building: number; weather?: string | null; needs?: NeedsStats }): Warning[] {
  const { food, eco, builders, queue, logs, building, weather, needs } = args;
  const out: Warning[] = [];
  if (eco.foodPerDay > 0 && food < eco.foodPerDay) out.push({ id: "famine", text: L("Голод: еда закончилась", "Famine: food has run out") });
  else if (eco.foodPerDay > 0 && eco.foodDays < LOW_FOOD_DAYS) out.push({ id: "lowfood", text: L(`Еды на ${formatFoodDuration(eco.foodDays)}`, `Food for ${formatFoodDuration(eco.foodDays)}`) });
  else if (eco.foodPerDay > 0 && eco.outlook < 1) out.push({ id: "outlook", text: L("Запасов на год не хватит", "Stores won’t last the year") });
  if (needs) {
    if (needs.starving > 0) out.push({ id: "starving", text: L(`Голодают: ${needs.starving}`, `Starving: ${needs.starving}`) });
    if (needs.tired > 0) out.push({ id: "tired", text: L(`Не высыпаются: ${needs.tired}`, `Not sleeping enough: ${needs.tired}`) });
    if (needs.lonely > 0) out.push({ id: "lonely", text: L(`Одиноки: ${needs.lonely}`, `Lonely: ${needs.lonely}`) });
    if (needs.freezing > 0) out.push({ id: "freezing", text: L(`Мёрзнут: ${needs.freezing}`, `Freezing: ${needs.freezing}`) });
  }
  if (weather) out.push({ id: "weather", text: weather });
  if (queue > 0 && builders === 0) out.push({ id: "nohands", text: L("Некому строить", "No one to build") });
  if (building > 0 && logs < 0.05) out.push({ id: "nologs", text: L("Не хватает брёвен", "Short of logs") });
  if (eco.admin && eco.admin.factor < 1) out.push({ id: "admin", text: L(`Перегрузка управления: работа −${Math.round((1 - eco.admin.factor) * 100)} %`, `Administration overloaded: work −${Math.round((1 - eco.admin.factor) * 100)}%`) });
  return out;
}

// Unfinished, reachable road edges: how many and the labor (person-hours) left on them.
export function roadQueue(g: RoadGraph | null | undefined, region?:Region): { cut: Set<number>; queue: number; remaining: number } {
  const cut = g ? cutOffEdges(navigationRoads({roads:g,region})) : new Set<number>();
  let queue = 0;
  let remaining = 0;
  if (g) {
    for (const e of Object.values(g.edges)) {
      if (needsWork(e) && !cut.has(e.id)) {
        queue++;
        remaining += workLeft(e);
      }
    }
  }
  return { cut, queue, remaining };
}
