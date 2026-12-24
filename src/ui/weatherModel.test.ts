import { describe, expect, it } from "vitest";
import { emptyWeather, type WeatherState } from "../sim/weather";
import { condition, cropText, fireSummary, tempText, weatherChip } from "./weatherModel";

const w = (o: Partial<Parameters<typeof condition>[0]> = {}) => ({ cloud: 0, precip: 0, snow: false, wind: 3, ...o });

describe("condition", () => {
  it("picks by cloud cover when dry", () => {
    expect(condition(w())).toBe("clear");
    expect(condition(w({ cloud: 0.4 }))).toBe("partly");
    expect(condition(w({ cloud: 0.8 }))).toBe("overcast");
  });
  it("uses the gameplay threshold for downpours", () => {
    expect(condition(w({ cloud: 0.9, precip: 1 }))).toBe("rain");
    expect(condition(w({ cloud: 0.9, precip: 1.1 }))).toBe("downpour");
  });
  it("snow and blizzard at wind 12", () => {
    expect(condition(w({ cloud: 0.9, precip: 1, snow: true, wind: 8 }))).toBe("snow");
    expect(condition(w({ cloud: 0.9, precip: 1, snow: true, wind: 13 }))).toBe("blizzard");
  });
  it("hurricane over 20 m/s wins", () => {
    expect(condition(w({ wind: 21, precip: 2 }))).toBe("hurricane");
    expect(condition(w({ wind: 20 }))).toBe("clear");
  });
});

describe("text", () => {
  it("uses a true minus and no negative zero", () => {
    expect(tempText(-3.4)).toBe("−3°C");
    expect(tempText(-0.2)).toBe("0°C");
    expect(tempText(21.6)).toBe("22°C");
  });
  it("crop estimate only before winter", () => {
    expect(cropText(0.853, 1)).toBe("урожай ~85 %");
    expect(cropText(0.853, 3)).toBeNull();
  });
});

describe("weatherChip", () => {
  const site = { lat: 50, lng: 14, elev: 200, seed: 1, phase: 0 };
  it("distinguishes wild and reachable fires and shows the downwind compass direction", () => {
    const fire = { x: 100, y: 40, buildingId: 0, at: 0, phase: "smoulder" as const, intensity: 0.5, direction: -Math.PI / 2 };
    const ws: WeatherState = { ...emptyWeather(), site, now: { ...emptyWeather().now, wind: 6 }, fire, surface: 0.17 };
    expect(fireSummary(ws)).toMatchObject({ count: 1, unreachable: 1, wind: "Ветер на Ю", response: "Вне досягаемости" });
    ws.fire = { ...fire, direction: Math.PI / 4, neighbors: [{ ...fire, x: 105, buildingId: 1, phase: "burning" }] };
    expect(fireSummary(ws, 1)).toMatchObject({ title: "Лесной пожар · 2 очага", unreachable: 1, wind: "Ветер на СВ", response: "На тушении · 1 бригада" });
    const chip = weatherChip(ws, 0)!;
    expect(chip.rows).toContainEqual({ label: "Влажность подстилки", value: "17 %" });
    expect(chip.notes).toContain("Вне досягаемости лесорубов: 1.");
    expect(fireSummary(ws, 0)?.response).toBe("Нет бригад на смене");
    expect(fireSummary({ ...ws, fireResponse: false })?.response).toBe("Тушение выкл.");
  });

  it("targets the hottest building first and separates burned forest from structural damage", () => {
    const tree = { x: 100, y: 40, buildingId: 0, at: 0, phase: "burning" as const, intensity: 0.9 };
    const house = { ...tree, x: 110, structureId: 7, intensity: 0.45 };
    const mill = { ...tree, x: 120, structureId: 8, buildingId: 1, intensity: 0.7 };
    const ws: WeatherState = { ...emptyWeather(), site, fire: { ...tree, neighbors: [house, mill], lost: 125, damaged: 2 } };
    expect(fireSummary(ws, 1)).toMatchObject({ title: "Пожар · 2 здания", focus: mill, stands: 1, unreachable: 1 });
    const chip = weatherChip(ws, 0)!;
    expect(chip.rows).toContainEqual({ label: "Лес в огне", value: "64 м²" });
    expect(chip.rows).toContainEqual({ label: "Выгорело леса", value: "0,8 га" });
    expect(chip.rows).toContainEqual({ label: "Повреждено зданий", value: "2" });
    ws.fire = house;
    expect(fireSummary(ws)).toMatchObject({ title: "Горит здание", response: "Воду не несут", canRespond: true, focus: house, stands: 0 });
    expect(weatherChip(ws, 0)!.rows.some(r => r.label === "Лес в огне")).toBe(false);
  });

  it("keeps the emergency toggle available without loggers and reports residents using wells", () => {
    const roof = { x: 100, y: 40, buildingId: 0, structureId: 3, at: 0, phase: "burning" as const, intensity: 0.9 };
    const ws: WeatherState = { ...emptyWeather(), site, fire: roof };
    expect(weatherChip(ws, 0)!.notes.join(" ")).toContain("колодец");
    ws.fire = { ...roof, buckets: [{ residentId: 2, wellId: 1, structureId: 3, water: 0.08, pts: [] }] };
    expect(fireSummary(ws)).toMatchObject({ canRespond: true, carriers: 1, response: "Носят воду · 1 чел." });
    expect(weatherChip(ws, 0)!.rows).toContainEqual({ label: "Жители с вёдрами", value: "1" });
    expect(fireSummary({ ...ws, fireResponse: false })).toMatchObject({ canRespond: true, carriers: 0, response: "Тушение выкл." });
  });

  it("shows a large fire's footprint on the HUD", () => {
    const fire = { x: 0, y: 40, buildingId: 0, at: 0, phase: "burning" as const, intensity: 0.8 };
    const neighbors = Array.from({ length: 95 }, (_, i) => ({ ...fire, x: (i + 1) * 8 }));
    expect(fireSummary({ ...emptyWeather(), site, fire: { ...fire, neighbors } })?.title).toBe("Лесной пожар · 0,61 га");
  });

  it("is hidden without a site", () => {
    expect(weatherChip(emptyWeather(), 0)).toBeNull();
    expect(weatherChip(undefined, 0)).toBeNull();
  });
  it("lists details and flags", () => {
    const ws: WeatherState = { ...emptyWeather(), site, now: { temp: -5, cloud: 0.9, precip: 0.5, snow: true, wind: 6 }, snowpack: 0.12, frozen: 0.8, ice: 0.1, soil: 0.42 };
    const c = weatherChip(ws, 3)!;
    expect(c.temp).toBe("−5°C");
    expect(c.word).toBe("снег");
    expect(c.rows.map((r) => r.value)).toEqual(["6 м/с", "0,5 мм/ч", "42 %", "12 см"]);
    expect(c.notes).toEqual(["Земля промёрзла"]);
  });
});
