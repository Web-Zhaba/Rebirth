import { describe, expect, it } from "vitest";
import { DAY_MIN, DAYS_PER_SEASON } from "../sim/time";
import { CALM } from "../sim/weather";
import { natureLevels, QUIET } from "./natureModel";

const woods = { forest: 1, water: 0, coast: 0, elevation: 130, slope: 3 };
const beach = { ...woods, forest: 0, water: 0.6, coast: 1 };
const peak = { ...woods, forest: 0, elevation: 3000, slope: 36 };

describe("nature mix", () => {
  it("brings birds forward at dawn and gives the forest a quieter winter", () => {
    const morning = natureLevels(woods, 0.2, 0);
    expect(morning.birds).toBeGreaterThan(natureLevels(woods, 0.2, 360).birds);
    expect(morning.birds).toBeGreaterThan(natureLevels(woods, 0.2, 3 * DAYS_PER_SEASON * DAY_MIN).birds);
    expect(natureLevels(woods, 0.2, 16 * 60)).toMatchObject({ birds: 0, breeze: morning.breeze });
    expect(morning).toMatchObject({ wind: 0, gulls: 0, surf: 0 });
  });

  it("lets wind and surf through a storm while birds take shelter", () => {
    const storm = { ...CALM, precip: 4, wind: 16 };
    expect(natureLevels(woods, 1, 0, storm).birds).toBe(0);
    expect(natureLevels(peak, 1, 0, storm).wind).toBeGreaterThan(natureLevels(peak, 1, 0).wind);
    expect(natureLevels(peak, 1, 0)).toMatchObject({ birds: 0, breeze: 0, surf: 0 });
    expect(natureLevels(beach, 1, 0, storm).surf).toBeGreaterThan(natureLevels(beach, 1, 0).surf);
  });

  it("keeps surf at night, fades with zoom and goes quiet offshore", () => {
    const day = natureLevels(beach, 1, 0);
    expect(day.gulls).toBeGreaterThan(0);
    expect(natureLevels(beach, 1, 960)).toMatchObject({ surf: day.surf, gulls: 0 });
    expect(natureLevels(beach, 6, 0).surf).toBeLessThan(day.surf);
    expect(natureLevels(beach, 10, 0)).toEqual(QUIET);
    expect(natureLevels({ ...beach, coast: 0, water: 1 }, 1, 0)).toEqual(QUIET);
  });
});
