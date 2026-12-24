import { BUILDINGS } from "../sim/buildings";
import type { EconomyStats } from "../sim/types";
import type { FrontKind } from "../sim/phenomena";
import { calendar } from "../sim/time";
import { WILD_STEP } from "../sim/wildland";
import type { FirePoint } from "../sim/incidents";
import type { WeatherState } from "../sim/weather";
import { buildFactor, EFFECTS, fieldWork, foodNeedFactor, workFactor } from "../sim/weatherEffects";
import type { IconName } from "./icons";
import { decimal, L, plural } from "../i18n";

// Pure helpers behind the weather chip of the top bar: the condition word, the icon, the tooltip lines and what the
// weather costs the town today. The factor functions come from the simulation, so the words always match the numbers.

export type Condition = FrontKind | "clear" | "partly" | "overcast" | "rain" | "downpour" | "snow";

export const CONDITION_WORD: Record<Condition, string> = {
  snowstorm: L("Снежная буря", "snowstorm"),
  tropicalRain: L("Тропический ливень", "tropical downpour"),
  monsoon: L("Муссон", "monsoon"),
  drought: L("Засуха", "drought"),
  heatwave: L("Аномальная жара", "heat wave"),
  tornado: L("Смерч", "tornado"),
  hail: L("Град", "hail"),
  fog: L("Густой туман", "dense fog"),
  freezingRain: L("Ледяной дождь", "freezing rain"),
  iceFog: L("Ледяной туман", "ice fog"),
  dustStorm: L("песчаная буря", "sandstorm"),
  thunderstorm: L("гроза", "thunderstorm"),
  clear: L("ясно", "clear"),
  partly: L("переменная облачность", "partly cloudy"),
  overcast: L("пасмурно", "overcast"),
  rain: L("дождь", "rain"),
  downpour: L("ливень", "downpour"),
  snow: L("снег", "snow"),
  blizzard: L("метель", "blizzard"),
  hurricane: L("ураган", "hurricane"),
};

export const CONDITION_ICON: Record<Condition, IconName> = {
  snowstorm: "weatherSnow",
  tropicalRain: "weatherDownpour",
  monsoon: "weatherDownpour",
  drought: "weatherClear",
  heatwave: "weatherClear",
  tornado: "weatherHurricane",
  hail: "weatherSnow",
  fog: "weatherOvercast",
  freezingRain: "weatherRain",
  iceFog: "weatherOvercast",
  dustStorm: "weatherDust",
  thunderstorm: "weatherThunder",
  clear: "weatherClear",
  partly: "weatherPartly",
  overcast: "weatherOvercast",
  rain: "weatherRain",
  downpour: "weatherDownpour",
  snow: "weatherSnow",
  blizzard: "weatherBlizzard",
  hurricane: "weatherHurricane",
};

export const HURRICANE_WIND = 20; // m/s
export const BLIZZARD_WIND = 12; // m/s
export const DOWNPOUR_MM = EFFECTS.rainHeavy; // mm/h
export const RAIN_MIN_MM = 0.1; // below this the sky counts as dry
export const OVERCAST_FROM = 0.65;
export const PARTLY_FROM = 0.3;

export function condition(w: { cloud: number; precip: number; snow: boolean; wind: number }): Condition {
  if (w.wind > HURRICANE_WIND) return "hurricane";
  if (w.precip >= RAIN_MIN_MM) {
    if (w.snow) return w.wind > BLIZZARD_WIND ? "blizzard" : "snow";
    return w.precip > DOWNPOUR_MM ? "downpour" : "rain";
  }
  if (w.cloud >= OVERCAST_FROM) return "overcast";
  if (w.cloud >= PARTLY_FROM) return "partly";
  return "clear";
}

const dec = (v: number, digits = 1) => decimal((Math.round(v * 10 ** digits) / 10 ** digits).toString());

// Rounded degrees with a true minus sign; no "−0".
export function tempText(t: number): string {
  const r = Math.round(t);
  return `${r < 0 ? "−" : ""}${Math.abs(r)}°C`;
}

// Crop estimate as a percentage of a normal year: only from spring to the end of autumn (season 0..2, as in calendar()),
// winter has nothing to forecast.
export function cropText(crop: number, season: number): string | null {
  if (season > 2 || !Number.isFinite(crop)) return null;
  return L(`урожай ~${Math.round(crop * 100)} %`, `crop ~${Math.round(crop * 100)}%`);
}

export interface WeatherChip {
  cond: Condition;
  icon: IconName;
  temp: string;
  word: string;
  rows: { label: string; value: string }[];
  notes: string[]; // ground and water states, crop estimate
  effects: EffectLine[]; // what the weather costs the town today
  impact: EffectTone | null; // set when the chip should warn before the tooltip is opened
}

export function frontName(w: WeatherState): string {
  const f = w.front!;
  if (f.kind === "thunderstorm" && f.dry) return L("сухая гроза", "dry thunderstorm");
  if (f.kind === "dustStorm" && w.site?.biome !== "desert") return L("пыльная буря", "dust storm");
  return CONDITION_WORD[f.kind];
}

function localTime(minute: number): string {
  const c = calendar(minute);
  return String(c.hour).padStart(2, "0") + ":" + String(c.minute).padStart(2, "0");
}

const COMPASS = [L("В", "E"), L("СВ", "NE"), L("С", "N"), L("СЗ", "NW"), L("З", "W"), L("ЮЗ", "SW"), L("Ю", "S"), L("ЮВ", "SE")];

function forestArea(cells: number) {
  const sqm = cells * WILD_STEP ** 2;
  return sqm < 1000 ? `${sqm} ${L("м²", "m²")}` : `${dec(sqm / 10000, 2)} ${L("га", "ha")}`;
}

export const FIRE_RESPONSE_LABEL = L("Автоматическое тушение пожаров", "Automatic firefighting");
const wellReach = BUILDINGS.well.service!.reach;
export const FIRE_RESPONSE_HINT = L(
  `Днём и ночью жители носят воду к горящим зданиям. От колодца до здания по готовым дорогам должно быть не больше ${wellReach} м. В рабочие часы лесорубы прерывают рубку, чтобы тушить лес поблизости. Пожарные из депо выезжают и к домам, и к лесным очагам в заданном радиусе.`,
  `Day and night, residents carry water to burning buildings within ${wellReach} m of a well along completed roads. During work hours, loggers pause harvesting to fight nearby forest fires. Trained crews from a fire station respond to buildings and woodland within its selected reach.`,
);

export function fireSummary(ws: WeatherState, crews = 0) {
  const fire = ws.fire;
  if (!fire) return null;
  const count = 1 + (fire.neighbors?.length ?? 0);
  let unreachable = 0, structures = 0, burning = false;
  let focus: FirePoint = fire;
  for (let i = 0; i < count; i++) {
    const point = i ? fire.neighbors![i - 1] : fire;
    if (point.structureId != null) {
      if (!structures || point.intensity > focus.intensity) focus = point;
      structures++;
    }
    if (!point.structureId && point.buildingId === 0) unreachable++;
    if (point.phase === "burning") burning = true;
  }
  const stands = count - structures;
  const direction = ws.front?.direction ?? fire.direction;
  const toward = direction == null ? "" : COMPASS[(Math.round(direction * 4 / Math.PI) % 8 + 8) % 8];
  const wind = toward && ws.now.wind >= 0.5 ? L(`Ветер на ${toward}`, `Wind toward ${toward}`) : "";
  const label = burning ? L("Лесной пожар", "Forest fire") : L("Дым в лесу", "Smoke in the woods");
  const title = structures === 1 ? L("Горит здание", "Building on fire")
    : structures > 1 ? L(`Пожар · ${structures} ${plural(structures, "здание", "здания", "зданий")}`, `${structures} buildings on fire`)
    : count >= 8 ? `${label} · ${forestArea(stands)}`
    : count === 1 ? label : `${label} · ${count} ${plural(count, "очаг", "очага", "очагов", "fire")}`;
  const crewCount = `${crews} ${plural(crews, "бригада", "бригады", "бригад", "crew")}`;
  const firefighters = ws.fireResponse !== false ? fire.buckets?.filter(t => t.depotId).length ?? 0 : 0;
  const carriers = ws.fireResponse !== false ? fire.buckets?.length ?? 0 : 0;
  const canRespond = structures > 0 || unreachable < count || firefighters > 0 || ws.fireResponse === false;
  const response = !canRespond ? L("Вне досягаемости", "Out of reach")
    : ws.fireResponse === false ? L("Тушение выкл.", "Response off")
    : firefighters ? L(`Пожарные на выезде: ${firefighters}`, `Firefighters dispatched: ${firefighters}`)
    : carriers ? L(`Носят воду · ${carriers} чел.`, `Carrying water · ${carriers}`)
    : structures ? L("Воду не несут", "No water carriers")
    : crews === 0 ? L("Нет бригад на смене", "No crews on duty")
    : L(`На тушении · ${crewCount}`, `${crewCount} responding`);
  return { title, count, unreachable, wind, response, focus, structures, stands, canRespond, carriers };
}

// Everything the chip shows; null while there is no site (calm default), so the chip is hidden.
export function weatherChip(ws: WeatherState | null | undefined, season: number, eco?: EconomyStats | null): WeatherChip | null {
  if (!ws || !ws.site) return null;
  const w = ws.now;
  const cond = ws.front?.kind ?? condition(w);
  const rows = [
    { label: L("Ветер", "Wind"), value: `${dec(w.wind, 0)} ${L("м/с", "m/s")}` },
    { label: L("Осадки", "Precipitation"), value: w.precip >= RAIN_MIN_MM ? `${dec(w.precip)} ${L("мм/ч", "mm/h")}` : L("нет", "none") },
    { label: L("Влажность почвы", "Soil moisture"), value: `${Math.round(ws.soil * 100)}${L(" %", "%")}` },
  ];
  const cm = Math.round(ws.snowpack * 100);
  if (cm >= 1) rows.push({ label: L("Снега", "Snow"), value: `${cm} ${L("см", "cm")}` });
  const notes: string[] = [];
  if (ws.front) {
    const f = ws.front;
    rows.push({ label: L("Пик", "Peak"), value: localTime(f.peakStart) + "–" + localTime(f.peakEnd) });
    rows.push({ label: L("Стихнет к", "Clearing by"), value: localTime(f.end) });
    if (f.kind === "dustStorm") notes.push(L("Пыль мешает работе на раскопах и в карьерах.", "Dust slows surveys and quarrying."));
    else if (f.dry) notes.push(L("Сухая древесина может загореться от молнии.", "Lightning can ignite dry trees."));
  }
  const fire = fireSummary(ws, eco?.fireCrews);
  if (fire) {
    if (fire.wind) rows[0].label = fire.wind;
    rows.push({ label: L("Влажность подстилки", "Forest floor moisture"), value: `${Math.round((ws.surface ?? ws.soil) * 100)}${L(" %", "%")}` });
    if (ws.fire?.evacuees?.length) rows.push({ label: L("Эвакуация жителей", "Residents evacuating"), value: String(ws.fire.evacuees.length) });
    if (fire.stands) rows.push({ label: L("Лес в огне", "Forest on fire"), value: forestArea(fire.stands) });
    if (ws.fire?.lost) rows.push({ label: L("Выгорело леса", "Forest lost"), value: forestArea(ws.fire.lost) });
    if (ws.fire?.damaged) rows.push({ label: L("Повреждено зданий", "Buildings damaged"), value: String(ws.fire.damaged) });
    notes.push(`${fire.title}. ${fire.response}.`);
    if (fire.structures) {
      rows.push({ label: L("Жители с вёдрами", "Water carriers"), value: String(fire.carriers) });
      if (eco?.fireCrews) rows.push({ label: L("Бригады лесорубов", "Logging crews"), value: String(eco.fireCrews) });
      if (ws.fireResponse === false) notes.push(L("Включите тушение в предупреждении о пожаре.", "Enable firefighting in the fire alert."));
      else if (!fire.carriers) notes.push(L(
        `Добровольцам нужны свободные взрослые и работающий колодец в пределах ${wellReach} м по дороге. Вместо колодца может выехать бригада из пожарного депо, если до дома есть путь в её радиусе.`,
        `Volunteer bucket crews need available adults and a working well within ${wellReach} m by road. Alternatively, a staffed fire station can cover the house if a route is within its dispatch range.`,
      ));
    }
    if (fire.unreachable && fire.unreachable < fire.count) notes.push(L(`Вне досягаемости лесорубов: ${fire.unreachable}.`, `Out of reach of loggers: ${fire.unreachable}.`));
  }
  if (ws.frozen >= 0.5) notes.push(L("Земля промёрзла", "The ground is frozen"));
  if (ws.ice >= 0.5) notes.push(L("Вода покрыта льдом", "The water is covered in ice"));
  const crop = cropText(ws.crop, season);
  if (crop) notes.push(crop);
  return {
    cond,
    icon: CONDITION_ICON[cond],
    temp: tempText(w.temp),
    word: ws.front ? frontName(ws) : CONDITION_WORD[cond],
    rows,
    notes,
    effects: effectLines(ws, eco),
    impact: weatherImpact(ws, eco),
  };
}

// ---- What the weather costs today ----

export type EffectTone = "bad" | "warn" | "ok";

export interface EffectLine {
  key: string;
  label: string;
  value: string;
  tone: EffectTone;
}

const pctText = (v: number) => `${Math.round(v * 100)}${L(" %", "%")}`;
const toneOf = (factor: number): EffectTone => (factor >= 0.85 ? "ok" : factor >= 0.5 ? "warn" : "bad");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// The strongest condition that is holding the town back right now, in one phrase; null on a mild clear day.
// Order matters: a frozen field is the reason even if it is also snowing.
export function weatherReason(ws: WeatherState | null | undefined): string | null {
  if (!ws || !ws.site) return null;
  const w = ws.now;
  if (ws.front) return frontName(ws);
  if (ws.snowpack > EFFECTS.groundSnow) return L("снег на земле", "snow on the ground");
  if (ws.frozen > 0.5) return L("земля промёрзла", "frozen ground");
  if (ws.ice > EFFECTS.iceAbove) return L("вода подо льдом", "water under ice");
  if (w.wind > EFFECTS.storm) return L("буря", "storm");
  if (w.precip >= RAIN_MIN_MM) {
    if (w.snow) return L("снегопад", "snowfall");
    return w.precip > EFFECTS.rainHeavy ? L("ливень", "downpour") : L("дождь", "rain");
  }
  if (ws.soil > EFFECTS.waterlogged) return L("распутица", "mud season");
  if (ws.soil < EFFECTS.drought) return L("засуха", "drought");
  if (w.temp > EFFECTS.hot) return L("жара", "heat");
  if (w.temp < EFFECTS.build.coldBelow) return L("мороз", "frost");
  if (w.temp > 0 && w.temp < 4) return L("оттепель", "thaw");
  return null;
}

// The effect lines of the chip tooltip: the two big factors always, the rest only when they bite.
export function effectLines(ws: WeatherState | null | undefined, eco?: EconomyStats | null): EffectLine[] {
  if (!ws || !ws.site) return [];
  const fw = fieldWork(ws);
  const bf = buildFactor(ws);
  const out: EffectLine[] = [
    { key: "field", label: L("Полевые работы", "Field work"), value: pctText(fw), tone: toneOf(fw) },
    { key: "build", label: L("Стройка", "Building"), value: pctText(bf), tone: toneOf(bf) },
  ];
  const food = foodNeedFactor(ws);
  if (food > 1.005) out.push({ key: "food", label: L("Расход еды", "Food use"), value: `+${Math.round((food - 1) * 100)}${L(" %", "%")}`, tone: food > 1.15 ? "warn" : "ok" });
  if (eco && eco.firewood > 0.001) out.push({ key: "wood", label: L("Дрова", "Firewood"), value: L(`${dec(eco.firewood)} м³ в день`, `${dec(eco.firewood)} m³ a day`), tone: "ok" });
  if (eco && eco.unheated.people > 0) out.push({ key: "cold", label: L("Без дров", "No firewood"), value: L(`${eco.unheated.people} чел.`, `${eco.unheated.people} people`), tone: "bad" });
  return out;
}

// The tone of the chip itself. Field work is 0 all winter by design, so it only counts while a field window is open.
export function weatherImpact(ws: WeatherState | null | undefined, eco?: EconomyStats | null): EffectTone | null {
  if (!ws || !ws.site) return null;
  if (ws.fire || (eco && eco.unheated.people > 0)) return "bad";
  const bf = buildFactor(ws);
  if (bf <= 0.4) return "bad";
  if (bf <= 0.7 || ws.front) return "warn";
  if (eco?.fields.window) {
    const fw = fieldWork(ws);
    if (fw <= 0.35) return "bad";
    if (fw <= 0.7) return "warn";
  }
  return null;
}

// One line for the warnings strip: only when the weather really cuts the work or leaves someone without fuel.
export function weatherWarning(ws: WeatherState | null | undefined, eco?: EconomyStats | null): string | null {
  if (!ws || !ws.site) return null;
  if (eco && eco.unheated.people > 0) return L(`Нет дров: мёрзнут ${eco.unheated.people} чел.`, `No firewood: ${eco.unheated.people} people are freezing`);
  const fw = fieldWork(ws);
  const bf = buildFactor(ws);
  const parts: string[] = [];
  if (eco?.fields.window && fw <= 0.7) parts.push(L(`полевые работы ${Math.round(fw * 100)} %`, `field work ${Math.round(fw * 100)}%`));
  if (bf <= 0.7) parts.push(L(`стройка ${Math.round(bf * 100)} %`, `building ${Math.round(bf * 100)}%`));
  if (parts.length === 0) return null;
  const reason = weatherReason(ws);
  return `${reason ? `${cap(reason)}: ` : ""}${parts.join(", ")}`;
}

// A workplace slowed by the weather today, in the words of its panel; null when nothing holds it back.
export function workFactorText(template: string, ws: WeatherState | null | undefined): { pct: number; reason: string | null } | null {
  if (!ws || !ws.site) return null;
  const f = workFactor(template, ws);
  if (f >= 0.995) return null;
  return { pct: Math.round(f * 100), reason: weatherReason(ws) };
}

// A site under construction slowed by the weather today; null when nothing holds it back.
export function buildFactorText(ws: WeatherState | null | undefined): { pct: number; reason: string | null } | null {
  if (!ws || !ws.site) return null;
  const f = buildFactor(ws);
  if (f >= 0.995) return null;
  return { pct: Math.round(f * 100), reason: weatherReason(ws) };
}
