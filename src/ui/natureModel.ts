import { calendar } from "../sim/time";
import type { Weather } from "../sim/weather";
import type { Soundscape } from "../world/soundscape";

export interface NatureLevels {
  breeze: number;
  wind: number;
  birds: number;
  surf: number;
  gulls: number;
}

export const QUIET: NatureLevels = { breeze: 0, wind: 0, birds: 0, surf: 0, gulls: 0 };
export const FAR_MPP = 10;

function fade(from: number, to: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

// Keep the focus on the ground under the camera. The globe has no local sounds.
export function natureLevels(site: Soundscape, mpp: number, minutes: number, weather?: Weather): NatureLevels {
  if (mpp >= FAR_MPP) return QUIET;
  const { hour, minute, season } = calendar(minutes);
  const time = hour + minute / 60;
  const day = fade(4.5, 6, time) * (1 - fade(18, 20.5, time));
  const dawn = 1 - fade(7, 11, time);
  const gusts = fade(1, 13, weather?.wind ?? 4);
  const storm = Math.max(fade(0, 3, weather?.precip ?? 0), fade(7, 16, weather?.wind ?? 4));
  const warmth = fade(-9, 8, weather?.temp ?? 14);
  const near = 1 - fade(0.65, FAR_MPP, mpp);
  const ridge = fade(500, 2200, site.elevation) * (0.65 + 0.35 * fade(5, 30, site.slope));
  const land = (1 - site.water) * (1 - site.coast * 0.85);
  const canopy = Math.sqrt(site.forest) * (1 - site.coast * 0.7);
  const song = day * (0.7 + 0.3 * dawn) * (1 - storm) * warmth * [1, 0.9, 0.55, 0.22][season];
  return {
    breeze: near * (0.13 * land + 0.14 * canopy) * (1 - ridge) * (0.78 + 0.45 * gusts),
    wind: near * ridge * (0.34 + 0.19 * gusts) * (1 - 0.65 * canopy),
    birds: near * song * (0.09 * land + 0.38 * canopy) * (1 - ridge),
    surf: near * site.coast * (0.38 + 0.14 * gusts),
    gulls: near * site.coast * day * (1 - 0.85 * storm) * 0.31,
  };
}
