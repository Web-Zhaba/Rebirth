import { describe, expect, it } from "vitest";
import { geodeticToEcef } from "../geo/ellipsoid";
import { tileToLngLat } from "../geo/mercator";
import { budgetWeight, keepAt, MIN_KEEP, SCATTER_ZOOM, thinReach, tileFrame, tileMargin, vegetationReach } from "./forestTiles";

describe("forest tiles", () => {
  it("keeps the same projected silhouette cutoff for tall and short vegetation", () => {
    const view = { viewportH: 800, tanHalfY: 1 / 3 };
    expect(vegetationReach(view, 12, 12_000)).toBe(9600);
    expect(vegetationReach(view, 0.5, Infinity)).toBe(400);
    expect(vegetationReach(view, 0.5, 225)).toBe(225);
    expect(vegetationReach({ ...view, viewportH: 400 }, 0.5, 225)).toBe(200);
  });

  it("keeps everything within the reach and thins to a sixteenth", () => {
    expect(keepAt(100, 500)).toBe(1);
    expect(keepAt(1000, 500)).toBe(0.5);
    expect(keepAt(1e6, 500)).toBe(MIN_KEEP);
  });

  it("protects the near field continuously even when the budget is exhausted", () => {
    expect(keepAt(699, 0, 700)).toBe(1);
    expect(keepAt(700.01, 0, 700)).toBeGreaterThan(0.999);
    expect(keepAt(1400, 0, 700)).toBe(0.25);
    expect(keepAt(1400, 900, 700)).toBeCloseTo(900 / 1400);
  });

  it("finds the reach that fits the budget, everything when it fits", () => {
    const tiles = Array.from({ length: 40 }, (_, i) => ({ n: 1000, d: 200 + i * 300 }));
    expect(thinReach(tiles, 1e9, 450)).toBe(Infinity);
    const r = thinReach(tiles, 15000, 450);
    const total = tiles.reduce((a, t) => a + t.n * keepAt(t.d, r, 450), 0);
    expect(total).toBeLessThanOrEqual(15000);
    expect(total).toBeGreaterThan(14900);
  });

  it("ramps the budget in at the sides and far edge without a whole tile jump", () => {
    const weight = (x: number, d: number) =>
      budgetWeight(tileMargin([[1, 0, 0, 0]], [x, 0, 0], 500), 500, 12000, d);
    expect(weight(-500, 1000)).toBe(0);
    expect(weight(-250, 1000)).toBe(0.5);
    expect(weight(0, 1000)).toBe(1);
    expect(weight(0, 12250)).toBe(0.5);
    expect(weight(0, 12500)).toBe(0);
    const reach = (x: number) => thinReach([{ d: 4000, n: 30000 }, { d: 4000, n: 10000 * weight(x, 4000) }], 15000, 700);
    expect(reach(-499)).toBeCloseTo(reach(-501), 0);
    expect(reach(-249)).toBeLessThan(reach(-250));
    expect(reach(-249)).toBeGreaterThan(reach(-250) * 0.998);
  });

  it("maps a tile onto a flat square that meets its corners", () => {
    const x = 18_700;
    const y = 10_900;
    const t = tileFrame(x, y);
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const ll = tileToLngLat(SCATTER_ZOOM, x, y, u, v);
      const e = geodeticToEcef(ll.lat, ll.lng, 0);
      const p = [0, 1, 2].map((i) => t.centre[i] + (u - 0.5) * t.east[i] + (v - 0.5) * t.south[i]);
      expect(Math.hypot(p[0] - e[0], p[1] - e[1], p[2] - e[2])).toBeLessThan(0.05);
    }
  });
});
