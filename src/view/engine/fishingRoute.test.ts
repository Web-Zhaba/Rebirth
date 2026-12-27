import { describe, expect, it } from "vitest";
import { fishingRoute, type XY } from "./fishingRoute";

const door: XY = [0, 0];
const target: XY = [45, 0];
const coast = (x: number) => x >= 12 ? 1 : 0;
const cast = (at: XY, dir: XY): XY => [at[0] + 3.8 * dir[0], at[1] + 3.8 * dir[1]];

describe("fishingRoute", () => {
  it("uses separate dry banks for a crew even with a shared target", () => {
    const sites = [0, 1, 2, 3].map(i => fishingRoute(door, target, i, false, coast, 100)!);
    for (const [i, site] of sites.entries()) {
      expect(site.launch).toBeUndefined();
      expect(coast(site.bank[0])).toBe(0);
      expect(coast(cast(site.bank, site.dir)[0])).toBe(1);
      expect(site).toEqual(fishingRoute(door, target, i, false, coast, 100));
      for (const other of sites.slice(0, i)) expect(Math.abs(site.bank[1] - other.bank[1])).toBeGreaterThan(2);
    }
  });

  it("walks to the bank and rows out only with space for the hull, oars and cast", () => {
    const r = fishingRoute(door, target, 0, true, coast, 100)!;
    expect(r.dir).toEqual([1, 0]);
    expect(r.bank[0]).toBeLessThan(12);
    expect(r.launch![0] - 1.4).toBeGreaterThan(12);
    expect(r.spot![0] - r.launch![0]).toBeGreaterThan(15);
    expect(cast(r.spot!, r.dir)[0]).toBeLessThanOrEqual(100);
    expect(fishingRoute(door, target, 0, true, coast, 30)?.spot).toBeUndefined();
  });

  it("keeps the crew on shore at a small pond or a long narrow creek", () => {
    const pond = (x: number, y: number) => Math.hypot(x - 20, y) <= 7 ? 1 : 0;
    const creek = (x: number, y: number) => x >= 10 && Math.abs(y) < 5 ? 1 : 0;
    for (const water of [pond, creek]) {
      const r = fishingRoute(door, target, 0, true, water, 100)!;
      expect(r.spot).toBeUndefined();
      expect(water(...r.bank)).toBe(0);
      expect(water(...cast(r.bank, r.dir))).toBe(1);
    }
  });

  it("never rows across a spit or walks across a separate pool to a larger lake", () => {
    const divided = (x: number, y: number) => Number((x >= 9 && x <= 16 && Math.abs(y) <= 15) || (x >= 22 && Math.abs(y) <= 14));
    const r = fishingRoute(door, target, 0, true, divided, 100)!;
    expect(r.launch).toBeUndefined();
    expect(r.bank[0]).toBeLessThan(9);
    expect(divided(...cast(r.bank, r.dir))).toBe(1);
  });

  it("finds another direction if a patch hint points inland", () => {
    const r = fishingRoute(door, [-40, 0], 0, true, coast, 100)!;
    expect(r.dir[0]).toBeGreaterThan(0);
    expect(coast(r.spot![0])).toBe(1);
  });

  it("rejects unknown approaches and missing banks, and treats half coverage as water", () => {
    expect(fishingRoute(door, target, 0, true, () => null, 100)).toBeNull();
    expect(fishingRoute(door, target, 0, true, x => x >= 4 && x <= 6 ? null : coast(x), 100)).toBeNull();
    expect(fishingRoute(door, target, 0, true, () => 0, 100)).toBeNull();
    expect(fishingRoute(door, target, 0, true, () => 0.5, 100)).toBeNull();
    expect(fishingRoute(door, target, 0, true, x => x >= 10 ? 0.5 : 0.49, 100)?.spot).toBeDefined();
  });
});
