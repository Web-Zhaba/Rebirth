import { describe, expect, it } from "vitest";
import type { WeatherState } from "../../sim/weather";
import { mppAtZoom, zoomAtMpp } from "../view";
import { climateGround, foundingCubeFade, frontLook, snowAtTemp, townShare, townWeather, wetness } from "./townWeather";

describe("founding weather cube", () => {
  it("uses the slower of the first texture and the live reveal without fading twice", () => {
    const fade = foundingCubeFade();
    expect(fade(0, true, 0)).toBe(0);
    expect(fade(450, true, .3)).toBe(.3);
    expect(fade(1000, true, .6)).toBe(.6);
    expect(fade(1500, true, 1)).toBe(1);
  });
  it("softens a late first upload without delaying later refreshes or save loads", () => {
    const fade = foundingCubeFade();
    expect(fade(0, false, .2)).toBe(0);
    expect(fade(5000, false, 1)).toBe(0);
    expect(fade(6000, true, 1)).toBe(0);
    expect(fade(6450, true, 1)).toBeCloseTo(.5);
    expect(fade(6900, true, 1)).toBe(1);
    expect(fade(7000, false, 1)).toBe(0);
    expect(fade(7100, true, 1)).toBe(1);
    expect(foundingCubeFade()(1000, true, 1)).toBe(1);
  });
});

const state = (now: Partial<WeatherState["now"]>, rest: Partial<WeatherState> = {}): WeatherState =>
  ({ now: { temp: 5, cloud: 0.5, precip: 0, snow: false, wind: 3, ...now }, snowpack: 0, ice: 0, soil: 0.3, ...rest }) as WeatherState;

describe("town weather", () => {
  it("is null with no weather and no override", () => {
    expect(townWeather(null, {})).toBeNull();
  });
  it("takes the sim's weather and lets the DEV override win", () => {
    const w = state({ precip: 1.2, snow: true, wind: 7 }, { snowpack: 0.3, ice: 0.4, soil: 0.9 });
    expect(townWeather(w, {})).toEqual({ snowpack: 0.3, ice: 0.4, precip: 1.2, snowing: true, wind: 7, soil: 0.9 });
    expect(townWeather(w, { precip: 3, snowing: false })).toMatchObject({ precip: 3, snowing: false, snowpack: 0.3 });
    expect(townWeather(null, { snowpack: 0.5 })).toMatchObject({ snowpack: 0.5, precip: 0, snowing: false });
  });
});

describe("local atmospheric fronts", () => {
  const front = {
    kind: "dustStorm", start: 0, peakStart: 60, peakEnd: 180, end: 240,
    intensity: 0, strength: 0.8, direction: Math.PI / 2, dry: true,
  } as const;
  const w = state({}, { front });
  const storm = state({}, { front: { ...front, kind: "thunderstorm" } });
  it("draws dense fog independently of cloud settings and distinguishes colder-front particles", () => {
    const look = (kind: "fog" | "iceFog" | "hail" | "freezingRain", minute = 120, visibility = 1) =>
      frontLook(state({}, { front: { ...front, kind } }), {}, minute, visibility, false, false, 0);
    expect(look("fog")).toMatchObject({ fog: 0.8, dust: 0, thunder: 0 });
    expect(look("iceFog", 120, 0.5)).toMatchObject({ fog: -0.4 });
    expect(look("fog", 240)).toBeNull();
    expect(look("hail")).toMatchObject({ hail: 0.8, freezingRain: 0 });
    expect(look("freezingRain")).toMatchObject({ hail: 0, freezingRain: 0.8 });
  });


  it("uses the interpolated clock for approach and clearance and fades at map scale", () => {
    expect(frontLook(w, {}, 0, 1, true, true, 0)).toBeNull();
    const approach = frontLook(w, {}, 30, 1, true, true, 0)!;
    expect(approach.dust).toBeCloseTo(0.4);
    expect(approach.wind[0]).toBeCloseTo(0);
    expect(approach.wind[1]).toBeCloseTo(1);
    expect(approach.passage).toBe(1);
    expect(frontLook(w, {}, 120, 0.5, true, true, 0)).toMatchObject({ dust: 0.4, passage: 0 });
    expect(frontLook(w, {}, 210, 1, true, true, 0)).toMatchObject({ dust: 0.4, passage: -1 });
    expect(frontLook(w, {}, 240, 1, true, true, 0)).toBeNull();
    expect(frontLook(storm, {}, 60, 0, true, true, 1)).toBeNull();
  });

  it("keeps local dust when clouds are hidden and disables flashes with reduced motion", () => {
    expect(frontLook(w, {}, 60, 1, false, false, 0)).toMatchObject({ dust: 0.8 });
    expect(frontLook(storm, {}, 60, 1, false, true, 1)).toBeNull();
    expect(frontLook(storm, {}, 60, 1, true, false, 1)).toMatchObject({ thunder: 0.8, flash: 0 });
    expect(frontLook(storm, {}, 60, 1, true, true, 0)?.flash).toBeGreaterThan(0);
    expect(frontLook(storm, {}, 60, 1, true, true, 1)?.flash).toBe(1);
  });

  it("supports visual-only overrides without inheriting a live storm or mutating it", () => {
    expect(frontLook(storm, { dust: 2, direction: 0 }, 60, 1, true, true, 0)).toMatchObject({
      dust: 1, thunder: 0, wind: [1, 0], flash: 0,
    });
    expect(frontLook(null, { thunder: 1, flash: 0.75 }, 60, 1, true, true, 0)).toMatchObject({ thunder: 1, flash: 0.75 });
    expect(storm.front?.kind).toBe("thunderstorm");
  });
});

describe("wetness", () => {
  it("is dry without rain on a dry soil", () => {
    expect(wetness(0, false, 0.3)).toBe(0);
  });
  it("grows with the rain, not with falling snow", () => {
    expect(wetness(0.5, false, 0.3)).toBeGreaterThan(0);
    expect(wetness(2, false, 0.3)).toBe(1);
    expect(wetness(2, true, 0.3)).toBe(0);
  });
  it("stays a little wet on a soaked soil after the rain", () => {
    expect(wetness(0, false, 1)).toBeCloseTo(0.5);
  });
});

describe("zoomAtMpp", () => {
  it("inverts mppAtZoom", () => {
    for (const z of [2, 6.5, 12, 15.5]) expect(zoomAtMpp(mppAtZoom(z))).toBeCloseTo(z, 9);
  });
});

describe("climate on the ground", () => {
  it("snows and freezes in the cold, wets the warm ground under rain", () => {
    const cold = climateGround({ cover: 1, precip: 0.5, temp: -12 }, 0, 1.3);
    expect(cold).toMatchObject({ snow: 1, wet: 0, ice: 1, snowing: true });
    const warm = climateGround({ cover: 1, precip: 0.5, temp: 15 }, 0, 1.3);
    expect(warm).toMatchObject({ snow: 0, wet: 1, ice: 0, snowing: false });
    expect(warm.precip).toBeCloseTo(0.65);
  });
  it("gets colder with height (6.5 °C per km)", () => {
    expect(climateGround({ cover: 0, precip: 0, temp: 8 }, 0, 1.3).snow).toBe(0);
    expect(climateGround({ cover: 0, precip: 0, temp: 8 }, 2500, 1.3).snow).toBe(1);
  });
  it("hands wetness, ice and falling precipitation over to the climate between 20 and 60 km", () => {
    expect(townShare(10000)).toBe(1);
    expect(townShare(40000)).toBeCloseTo(0.5);
    expect(townShare(80000)).toBe(0);
  });
});

describe("settled snow", () => {
  it("follows the town's accumulation and melt where the seasonal mean is similar", () => {
    const mild = climateGround({ cover: 0, precip: 0, temp: 8 }, 1000, 1.3);
    const cold = climateGround({ cover: 0, precip: 0, temp: 8 }, 2500, 1.3);
    expect(snowAtTemp(0.6, mild.snow, mild.temp, 1)).toBe(0.6);
    expect(snowAtTemp(0, cold.snow, cold.temp, -8)).toBe(0);
  });

  it("gives way to colder and warmer climates across the temperature band", () => {
    expect(snowAtTemp(0.4, 1, -9, -2)).toBe(1);
    expect(snowAtTemp(0.4, 0, 5, -2)).toBe(0);
    expect(snowAtTemp(0.4, 1, -5.5, -2)).toBeCloseTo(0.7);
    expect(snowAtTemp(0.4, 0, 2, null)).toBe(0);
    expect(snowAtTemp(0.024, 0.2, -8, 1, 1)).toBe(0.024); // actual local pack wins over a cold cube
    expect(snowAtTemp(0, 0.2, -8, 1, 1)).toBe(0); // no phantom snow in a town after a thaw
    expect(snowAtTemp(0, 0.2, -8, 1, 0.5)).toBeCloseTo(0.1);
  });
});
