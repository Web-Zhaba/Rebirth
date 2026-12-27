import { smoothstep } from "../../map/clouds/cloudQuality";
import { frontIntensity, skyPulse } from "../../sim/phenomena";
import type { WeatherState } from "../../sim/weather";
import { SNOW_TEMP_FAR, SNOW_TEMP_NEAR, TOWN_FAR_M, TOWN_NEAR_M, type FrontLook } from "../../engine/sky/weather";

// The town's weather as the engine draws it (view/engine/weather.ts): pure, so tests need no worker or GPU.

// On founding the simulation may arrive seconds before the cloud worker's first
// texture. Ease only that first upload, even if it missed the entire camera move.
// Normal loads, quality switches and subsequent cube swaps retain their own timing.
export function foundingCubeFade() {
  let pending = false;
  let readyAt: number | null = null;
  return (now: number, ready: boolean, entrance: number) => {
    if (entrance < 1) pending = true;
    if (!ready) {
      readyAt = null;
      return 0;
    }
    if (!pending) return 1;
    readyAt ??= now;
    const opacity = Math.min(entrance, smoothstep(0, 900, now - readyAt));
    if (opacity === 1) pending = false;
    return opacity;
  };
}

// DEV: parts of the town's weather forced for visual checks (window.engineWeather).
export interface WeatherOverride {
  snowpack?: number; // m
  ice?: number;
  precip?: number; // mm/h
  snowing?: boolean;
  wind?: number; // m/s
  dust?: number; // 0..1
  thunder?: number;
  direction?: number; // radians, east towards north
  particleTime?: number; // DEV: freeze the particle field to inspect its anchoring
  flash?: number;
  cloudCover?: number; // DEV: exact global field climate override, 0..1
  cloudType?: number; // DEV: stratus 0 .. convection 1
  cloudTime?: number; // DEV: freeze/advance physical wind time in seconds
}

// Interpolate the front on the same game clock as the sun. DEV previews leave the
// simulation untouched, including when a real front is active.
export function frontLook(
  w: WeatherState | null | undefined, o: WeatherOverride, minute: number,
  visibility: number, clouds: boolean, flashes: boolean, strike: number,
): FrontLook | null {
  const f = w?.front;
  const preview = o.dust !== undefined || o.thunder !== undefined;
  if (visibility <= 0 || (!preview && !f && !strike && !o.flash)) return null;
  const intensity = f && !preview ? frontIntensity(f, minute) : 0;
  const amount = (v: number) => visibility * Math.max(0, Math.min(1, v));
  const dust = amount(o.dust ?? (f?.kind === "dustStorm" ? intensity : 0));
  const thunder = clouds ? amount(o.thunder ?? (f?.kind === "thunderstorm" ? intensity : 0)) : 0;
  const fog = amount(f?.kind === "fog" || f?.kind === "iceFog" ? intensity : 0) * (f?.kind === "iceFog" ? -1 : 1);
  const hail = amount(f?.kind === "hail" ? intensity : 0);
  const freezingRain = amount(f?.kind === "freezingRain" ? intensity : 0);
  const sheet = f && !preview && thunder > 0 && flashes ? skyPulse(f, minute) : 0;
  const flash = clouds && flashes ? amount(o.flash ?? Math.max(sheet, strike)) : 0;
  if (Math.max(dust, thunder, flash, Math.abs(fog), hail, freezingRain) <= 0.001) return null;
  const angle = o.direction ?? f?.direction ?? 0;
  const cold = w?.site?.biome === "coldDesert";
  return {
    dust, thunder, flash, fog, hail, freezingRain,
    wind: [Math.cos(angle), Math.sin(angle)],
    tint: dust > 0 ? (cold ? [0.76, 0.68, 0.55] : [0.88, 0.62, 0.36]) : [0.52, 0.60, 0.69],
    passage: f && !preview ? 1 - 2 * smoothstep(f.peakStart, f.peakEnd, minute) : 1,
  };
}

// The town's weather now, with the DEV override on top.
export interface TownWeather {
  snowpack: number; // m
  ice: number;
  precip: number; // mm/h
  snowing: boolean;
  wind: number; // m/s
  soil: number;
}

export function townWeather(w: WeatherState | null | undefined, o: WeatherOverride): TownWeather | null {
  if (!w && !Object.keys(o).length) return null;
  return {
    snowpack: o.snowpack ?? w?.snowpack ?? 0,
    ice: o.ice ?? w?.ice ?? 0,
    precip: o.precip ?? w?.now.precip ?? 0,
    snowing: o.snowing ?? w?.now.snow ?? false,
    wind: o.wind ?? w?.now.wind ?? 2,
    soil: w?.soil ?? 0,
  };
}

// Wet ground: while rain falls, and a little after while the soil is soaked.
export function wetness(precip: number, snowing: boolean, soil: number): number {
  const rain = snowing ? 0 : smoothstep(0.05, 1.5, precip);
  return Math.max(rain, 0.5 * smoothstep(0.7, 1, soil));
}

const LAPSE = 0.0065; // °C per m

// Share of the town's falling precipitation, wetness and ice at a distance (m) from its origin.
export const townShare = (dist: number): number => 1 - smoothstep(TOWN_NEAR_M, TOWN_FAR_M, dist);

// Blend snow depth by difference in seasonal mean, but use the actual town pack in and around town.
export function snowAtTemp(own: number, local: number, temp: number, townTemp: number | null, townWeight = 0): number {
  const k = townTemp === null ? 1 : smoothstep(SNOW_TEMP_NEAR, SNOW_TEMP_FAR, Math.abs(temp - townTemp));
  return own + (local - own) * k * (1 - townWeight);
}

// A texel of the weather cube (map/clouds/weatherCube.ts): cover, precipitation share of precipMax, sea-level
// climate mean temperature (°C) of the season.
export interface CubeWeather {
  cover: number;
  precip: number; // 0..1
  temp: number;
}

// Weather on the ground away from the town, from the cube alone: snow 0..1 where the season's mean at this height is
// below freezing (the snow cover follows the climate, not a snowpack), wet ground under rain, ice on water in the
// cold. precipMax turns the share back into mm/h.
export function climateGround(c: CubeWeather, altM: number, precipMax: number): { temp: number; snow: number; wet: number; ice: number; precip: number; snowing: boolean } {
  const t = c.temp - LAPSE * altM;
  const falling = smoothstep(0.03, 0.4, c.precip);
  return {
    temp: t,
    snow: 1 - smoothstep(-6, 1, t),
    wet: falling * smoothstep(0, 2, t),
    ice: 1 - smoothstep(-10, -2, t),
    precip: c.precip * precipMax,
    snowing: t < 0.5,
  };
}
