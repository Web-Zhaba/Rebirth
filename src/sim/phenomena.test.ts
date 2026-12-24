import { describe, expect, it } from "vitest";
import { emptyWeather, startWeather, weatherStep, type WeatherSite } from "./weather";
import { FRONTS, frontIntensity, localWeather, skyPulse, surfaceMoisture, type WeatherFront } from "./phenomena";
import { savedFront } from "./saveMigrations";
import { buildFactor, fieldWork, workFactor } from "./weatherEffects";
import { weatherChip } from "../ui/weatherModel";
import { YEAR_MIN } from "./time";
import { emptyGrowth } from "./growth";
import { emptyRoads } from "./roads";
import { emptyZones } from "./zones";
import { parseSave } from "./save";
import type { SimState } from "./types";

const site: WeatherSite = { lat: 23, lng: 13, elev: 200, seed: 1, biome: "desert", phase: 0 };
const front: WeatherFront = { kind: "dustStorm", start: 20, peakStart: 80, peakEnd: 170, end: 230, direction: 0.3, strength: 1, dry: true, intensity: 0 };
const w = { ...emptyWeather(), site, front, soil: 0.1, surface: 0.08 };
const raw = { ...w.now, temp: 29, wind: 7 };

describe("local weather fronts", () => {
  it("uses a smooth bounded envelope and the same work restrictions and labels at peak", () => {
    expect([0, 20, 50, 80, 170, 200, 230, 250].map(t => frontIntensity(front, t))).toEqual([0, 0, 0.5, 1, 1, 0.5, 0, 0]);
    const peak = { ...w, ...localWeather(w, raw, 100) };
    expect(peak.now.wind).toBe(18);
    expect(peak.now.precip).toBe(0);
    expect(weatherChip(peak, 0)?.cond).toBe("dustStorm");
    for (const f of [buildFactor(peak), fieldWork(peak), workFactor("dig", peak), workFactor("quarry", peak)]) expect(f).toBeCloseTo(0.2);
    expect(localWeather(peak, raw, front.end).front).toBeUndefined();
  });

  it("never lifts dust from snow, wet ground or ice, and never ignites storms in frozen air", () => {
    expect(FRONTS.dustStorm.chance(w, raw, 12)).toBeGreaterThan(0);
    expect(FRONTS.dustStorm.chance({ ...w, snowpack: 0.2 }, raw, 12)).toBe(0);
    expect(FRONTS.dustStorm.chance({ ...w, surface: 1 }, raw, 12)).toBe(0);
    expect(FRONTS.dustStorm.weights.ice).toBeUndefined();
    expect(FRONTS.thunderstorm.chance(w, { ...raw, temp: -1 }, 12)).toBe(0);
  });

  it("separates thunder from dry wind, preserving rain that already falls", () => {
    const storm = { ...front, kind: "thunderstorm" as const };
    const dry = localWeather({ ...w, front: storm }, raw, 80);
    const wet = localWeather({ ...w, front: { ...storm, dry: false } }, raw, 80);
    expect(dry.now.precip).toBeLessThan(0.1);
    expect(wet.now.precip).toBeGreaterThan(2);
    expect(buildFactor({ ...w, ...wet })).toBeCloseTo(0.3);
    expect(fieldWork({ ...w, ...wet })).toBeCloseTo(0.2);
    expect(surfaceMoisture(w, wet.now, 1)).toBe(1);
    expect(surfaceMoisture(w, dry.now, 1)).toBeLessThan(w.surface);
    expect(localWeather({ ...w, front: storm }, { ...raw, precip: 1.4 }, 80).now.precip).toBe(1.4);
    expect(skyPulse(storm, 80)).toBe(1);
    expect(skyPulse(front, 80)).toBe(0);
    expect(weatherChip({ ...w, ...dry }, 0)?.word).toBe("сухая гроза");
    expect(savedFront({ ...storm, end: 0 }, 80)).toBeUndefined();
    expect(savedFront({ ...storm, kind: "constructor" }, 80)).toBeUndefined();
  });

  it("generates local episodes from the climate and resumes the same peak and cooldown from a save", () => {
    const city = { name: "Dune", lat: site.lat, lng: site.lng, foundedAt: 1800000000000 };
    let s: SimState = { ...emptyGrowth(1), roads: emptyRoads(), zones: emptyZones(), realTime: city.foundedAt, gameMinutes: 0, weather: startWeather(site) };
    expect(s.weather.front).toBeUndefined();
    const tick = (a: SimState) => weatherStep({ ...a, gameMinutes: a.gameMinutes + 10 });
    while (s.weather.front?.kind !== "dustStorm" && s.gameMinutes < 4 * YEAR_MIN) s = tick(s);
    expect(s.weather.front?.kind).toBe("dustStorm");
    s = tick(s);
    const end = s.weather.front!.end;
    const save = JSON.parse(JSON.stringify({ version: 4, city, sim: s }));
    let resumed = parseSave(save, s.realTime)!.sim;
    while (s.gameMinutes < end + 100) {
      expect(resumed.weather).toEqual(s.weather);
      s = tick(s);
      resumed = tick(resumed);
    }
    expect(resumed.weather.front).toBeUndefined();
    expect(resumed.weather.frontReady).toBeGreaterThan(resumed.gameMinutes);
  });
});

describe("extreme regional fronts", () => {
  const peak = (kind: WeatherFront["kind"], base = raw) =>
    localWeather({ ...w, front: { ...front, kind, dry: false } }, base, 100).now;

  it("applies distinct rain, snow, ice, drought and wind effects at peak", () => {
    expect(peak("blizzard")).toMatchObject({ snow: true, wind: 22 });
    expect(peak("snowstorm").wind).toBeLessThan(peak("blizzard").wind);
    expect(peak("freezingRain")).toMatchObject({ snow: false, temp: -1 });
    expect(peak("tropicalRain").precip).toBeGreaterThan(peak("monsoon").precip);
    expect(peak("drought", { ...raw, precip: 1 }).precip).toBe(0);
    expect(peak("heatwave").temp).toBeGreaterThan(raw.temp);
    expect(peak("hurricane").wind).toBeGreaterThan(32);
    expect(peak("tornado").wind).toBeGreaterThan(peak("hurricane").wind);
    expect(peak("hail").precip).toBeGreaterThan(3);
    expect(peak("fog").wind).toBeLessThan(raw.wind);
    expect(peak("iceFog").temp).toBeLessThan(raw.temp);
  });

  it("gates events by biome and generation conditions and keeps multiday fronts on reload", () => {
    expect(FRONTS.hurricane.weights.desert).toBeUndefined();
    expect(FRONTS.hurricane.weights.mangrove).toBeGreaterThan(0);
    expect(FRONTS.monsoon.chance(w, { ...raw, temp: 4, cloud: 1 }, 16)).toBe(0);
    const cold = { ...raw, temp: -20, wind: 2 };
    expect(FRONTS.iceFog.chance(w, cold, 4)).toBeGreaterThan(0);
    expect(FRONTS.iceFog.chance(w, cold, 15)).toBe(0);
    const monsoon = { ...front, kind: "monsoon", start: 20, peakStart: 60, peakEnd: 1860, end: 1920, dry: false };
    expect(savedFront(monsoon, 1800)).toEqual({ ...monsoon, intensity: 1 });
    expect(savedFront({ ...monsoon, end: 10000 }, 1800)).toBeUndefined();
  });
});
