import type { BiomeKey } from "../world/biomeCatalog";
import { DAY_MIN, START_MINUTE_OF_DAY } from "./time";
import type { Weather, WeatherState } from "./weather";

export interface WeatherFront {
  kind: FrontKind;
  start: number;
  peakStart: number;
  peakEnd: number;
  end: number;
  direction: number; // from east towards north, radians
  strength: number;
  intensity: number;
  dry: boolean;
}

interface FrontRule {
  salt: number;
  weights: Partial<Record<BiomeKey, number>>;
  duration: { approach: number; peak: readonly [number, number]; clearing: number }; // game minutes, multiples of 10
  cooldown: number;
  chance: (state: WeatherState, base: Weather, hour: number) => number;
  dry: (state: WeatherState, base: Weather) => boolean;
  sample: (front: WeatherFront, base: Weather) => Weather;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

// Independent per-window draws. Adding a rule never consumes a town RNG draw.
function roll(seed: number, window: number, salt: number): number {
  let x = seed ^ Math.imul(window, 0x9e3779b9) ^ salt;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

const dustStorm: FrontRule = {
  salt: 0x467226,
  weights: { desert: 1, coldDesert: 0.85, steppe: 0.45 },
  duration: { approach: 60, peak: [60, 120], clearing: 60 },
  cooldown: DAY_MIN,
  chance(w, base, hour) {
    if (w.snowpack > 0.005 || w.frozen > 0.5 || base.precip > 0 || base.snow || base.temp < 1) return 0;
    const dry = clamp((0.55 - (w.surface ?? w.soil)) / 0.35);
    const gust = 0.35 + 0.65 * clamp(base.wind / 8);
    return 0.028 * dry * gust * (hour >= 8 && hour < 19 ? 1 : 0.25);
  },
  dry: () => true,
  sample: (f, base) => ({ ...base, wind: Math.max(base.wind, 3 + 15 * f.intensity) }),
};

const thunderstorm: FrontRule = {
  salt: 0x1751cd,
  weights: {
    broadleaf: 1, conifer: 1, taiga: 0.85, savanna: 1.15, dryForest: 1.15, miombo: 1.15,
    rainforest: 0.85, tropicalConifer: 1, floodedForest: 0.85, swamp: 0.9, mangrove: 0.9,
    temperateRainforest: 0.9, mediterranean: 1, fynbos: 1, mountainMeadow: 0.7, steppe: 0.7,
  },
  duration: { approach: 60, peak: [70, 140], clearing: 60 },
  cooldown: DAY_MIN / 2,
  chance(w, base, hour) {
    if (base.temp < 10 || base.snow || w.snowpack > 0.02) return 0;
    const heat = clamp((base.temp - 10) / 12);
    const convection = base.cloud > 0.55 ? 0.45 + 0.55 * clamp(base.precip) : heat * 0.28;
    return 0.075 * convection * (0.45 + heat * 0.55) * (hour >= 11 && hour < 21 ? 1 : 0.45);
  },
  dry: (w, base) => (w.surface ?? w.soil) < 0.28 && base.precip < 0.1 && base.temp > 16,
  sample(f, base) {
    const a = f.intensity;
    const precip = Math.max(base.precip, (f.dry ? 0.05 : 2.8) * smooth((a - 0.3) / 0.7));
    return { ...base, cloud: base.cloud + (1 - base.cloud) * a, wind: Math.max(base.wind, 3 + 13 * a), precip };
  },
};

// Front strength blends regional weather into the base atmosphere over the existing envelope.
function regional(
  salt: number, weights: FrontRule["weights"], peak: readonly [number, number],
  chance: FrontRule["chance"],
  effect: { temperature?: number; cloud?: number; rain?: number; wind?: number; snow?: boolean; freeze?: boolean },
  cooldown = DAY_MIN,
): FrontRule {
  return {
    salt, weights, duration: { approach: 40, peak, clearing: 60 }, cooldown, chance,
    dry: () => false,
    sample(f, base) {
      const a = f.intensity;
      const blend = (from: number, to: number) => from + (to - from) * a;
      const adjusted = base.temp + (effect.temperature ?? 0) * a;
      const temp = effect.freeze ? blend(base.temp, -1) : effect.snow ? Math.min(adjusted, 0) : adjusted;
      const precip = effect.rain === undefined ? base.precip
        : blend(base.precip, effect.rain === 0 ? 0 : Math.max(effect.rain, base.precip));
      return {
        ...base, temp, precip,
        cloud: effect.cloud === undefined ? base.cloud : blend(base.cloud, effect.cloud),
        wind: effect.wind === undefined ? base.wind : blend(base.wind, effect.wind),
        snow: precip > 0 && (effect.snow ?? (effect.freeze ? false : temp < .5)),
      };
    },
  };
}

const wintry = { broadleaf: .6, conifer: 1, taiga: 1, mountainMeadow: 1, tundra: 1, coldDesert: .5, steppe: .6 };
const humid = { rainforest: 1, mangrove: 1, floodedForest: 1, swamp: 1, temperateRainforest: 1, broadleaf: .7, conifer: .7 };
const tropical = { rainforest: 1, dryForest: .75, savanna: .65, mangrove: 1, floodedForest: 1, tropicalConifer: .7, miombo: .7 };
const drylands = { desert: 1, steppe: 1, savanna: 1, dryForest: 1, miombo: .8, mediterranean: .8, fynbos: .7 };
const afternoon = (hour: number) => hour >= 11 && hour < 20;
const night = (hour: number) => hour < 8 || hour > 22;
const damp = (w: WeatherState) => (w.surface ?? w.soil) > .53;
const snowstorm = regional(0x515008, wintry, [300, 620],
  (_w, b) => b.temp < 0 && b.cloud > .43 ? .09 : 0, { temperature: -2, cloud: .96, rain: 1.7, wind: 11, snow: true });
const blizzard = regional(0x515024, wintry, [200, 520],
  (_w, b) => b.temp < -5 && b.wind > 6 && b.cloud > .48 ? .075 : 0, { temperature: -5, cloud: 1, rain: 2.4, wind: 22, snow: true });
const tropicalRain = regional(0x515040, tropical, [120, 310],
  (_w, b, hour) => b.temp > 21 && b.cloud > .57 && afternoon(hour) ? .17 : 0, { temperature: -2, cloud: 1, rain: 8, wind: 13 });
const monsoon = regional(0x515056, tropical, [1740, 2980],
  (w, b) => b.temp > 22 && b.cloud > .68 && (damp(w) || b.precip > .3) ? .034 : 0,
  { temperature: -2, cloud: .98, rain: 3.8, wind: 11 }, 3 * DAY_MIN);
const drought = regional(0x515072, drylands, [3400, 5600],
  (w, b) => b.temp > 25 && b.cloud < .44 && w.soil < .47 ? .032 : 0,
  { temperature: 4, cloud: .12, rain: 0 }, 3 * DAY_MIN);
const heatwave = regional(0x515088, { ...drylands, broadleaf: .45, swamp: .5, rainforest: .45 }, [1440, 2750],
  (_w, b) => b.temp > 26 && b.cloud < .62 ? .055 : 0, { temperature: 8, cloud: .22, rain: 0 }, 2 * DAY_MIN);
const hurricane = regional(0x515104, { mangrove: 1 }, [440, 780],
  (w, b) => w.site && Math.abs(w.site.lat) >= 6 && Math.abs(w.site.lat) < 33 && w.site.elev < 200
    && b.temp > 23 && b.cloud > .65 ? .045 : 0,
  { temperature: -2, cloud: 1, rain: 12, wind: 45 }, 3 * DAY_MIN);
const tornado = regional(0x515120, { steppe: 1, broadleaf: .6, savanna: .5 }, [30, 80],
  (_w, b, hour) => b.temp > 19 && b.cloud > .61 && b.wind > 5 && afternoon(hour) ? .037 : 0,
  { temperature: -3, cloud: .98, rain: 4, wind: 52 }, 2 * DAY_MIN);
const hail = regional(0x515136, { ...wintry, swamp: .7, mediterranean: .8 }, [40, 100],
  (_w, b, hour) => b.temp > 4 && b.temp < 26 && b.cloud > .64 && afternoon(hour) ? .075 : 0,
  { temperature: -3, cloud: .95, rain: 3.8, wind: 15, snow: false });
const fog = regional(0x515152, humid, [180, 400],
  (w, b, hour) => b.temp > 0 && b.wind < 5 && damp(w) && night(hour) ? .20 : 0, { cloud: .8, wind: 2 });
const freezingRain = regional(0x515168, wintry, [140, 320],
  (_w, b) => b.temp > -4 && b.temp < 3 && b.cloud > .60 ? .082 : 0, { freeze: true, cloud: .96, rain: 2.5 });
const iceFog = regional(0x515184, { taiga: .7, coldDesert: .55, tundra: 1, ice: .75 }, [200, 500],
  (_w, b, hour) => b.temp < -15 && b.wind < 6 && night(hour) ? .17 : 0, { temperature: -3, cloud: .74, wind: 1 });

export const FRONTS = {
  dustStorm, thunderstorm, snowstorm, blizzard, tropicalRain, monsoon, drought, heatwave, hurricane, tornado, hail, fog, freezingRain, iceFog,
};
export type FrontKind = keyof typeof FRONTS;
const kinds = Object.keys(FRONTS) as FrontKind[];

export function frontIntensity(f: WeatherFront, t: number): number {
  return f.strength * smooth(Math.min((t - f.start) / (f.peakStart - f.start), (f.end - t) / (f.end - f.peakEnd)));
}

// Distant lightning only. A matching thunder roll is triggered as the simulation crosses each pulse.
export const sheetInterval = 50;
export function skyPulse(f: WeatherFront, minute: number): number {
  if (f.kind !== "thunderstorm" || minute < f.peakStart || minute > f.peakEnd) return 0;
  const age = (minute - f.peakStart) % sheetInterval;
  return f.strength * (Math.exp(-age * 2.6) + (age >= 0.8 ? 0.55 * Math.exp(-(age - 0.8) * 3) : 0));
}

const WINDOW = 180;
function startFront(w: WeatherState, base: Weather, t: number): WeatherFront | undefined {
  const site = w.site;
  if (!site?.biome || t < (w.frontReady ?? 0)) return;
  const window = Math.floor(t / WINDOW);
  const seed = site.seed ^ Math.imul(Math.round(site.lng * 100), 0x7f4a7c15) ^ Math.round(site.lat * 100);
  if (t % WINDOW !== 10 * Math.floor(roll(seed, window, 0xbc9d) * (WINDOW / 10))) return;
  const hour = ((t + START_MINUTE_OF_DAY) % DAY_MIN) / 60;
  let best = 1;
  let front: WeatherFront | undefined;
  for (const kind of kinds) {
    const rule = FRONTS[kind];
    const weight = rule.weights[site.biome];
    if (!weight) continue;
    const chance = weight * rule.chance(w, base, hour);
    if (!chance) continue;
    const draw = (channel: number) => roll(seed, window, rule.salt + channel);
    const score = draw(0) / chance;
    if (score > best || (score === best && (!front || kind >= front.kind))) continue;
    best = score;
    const { approach, peak: [min, max], clearing } = rule.duration;
    const peakStart = t + approach;
    const peakEnd = peakStart + min + 10 * Math.floor(draw(1) * ((max - min) / 10 + 1));
    front = {
      kind, start: t, peakStart, peakEnd, end: peakEnd + clearing,
      strength: 0.72 + draw(2) * 0.28, intensity: 0, direction: draw(3) * Math.PI * 2,
      dry: rule.dry(w, base),
    };
  }
  return front;
}

export function localWeather(w: WeatherState, base: Weather, t: number) {
  const prev = w.front;
  const front = prev && t < prev.end
    ? { ...prev, intensity: frontIntensity(prev, t) }
    : startFront(w, base, t);
  const ready = front ? front.end + FRONTS[front.kind].cooldown : w.frontReady;
  const frontReady = ready && ready > t ? ready : undefined;
  const now = front && front.intensity > 0 ? FRONTS[front.kind].sample(front, base) : base;
  return { front, frontReady, now };
}

// Fine fuels dry in hours while crop soil integrates over days.
export function surfaceMoisture(w: WeatherState, now: Weather, hours: number): number {
  const old = w.surface ?? w.soil;
  if (now.snow || w.snowpack > 0.005) return 1;
  const drying = (0.01 + Math.max(0, now.temp) * 0.0025) * (1 - 0.75 * now.cloud) + 0.002 * now.wind;
  return clamp(old + hours * (now.precip * 0.6 - drying + 0.12 * (w.soil - old)));
}
