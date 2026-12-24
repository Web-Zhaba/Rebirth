import { describe, expect, it } from "vitest";
import { geodeticToEcef, enuAt, type Vec3 } from "../../engine/geo/ellipsoid";
import { advectClouds, CLOUD_TILE_M, CLOUD_WRAP_TILES, cloudHit, cloudOptical, smoothLayerShare, HIGH_CLOUD_M, LOW_CLOUD_M } from "./cloudField";

describe("shared cloud sheets", () => {
  it("uses the same absolute intersection for a camera and sunlight along one ray", () => {
    const p = geodeticToEcef(56, 42, 320), { east, up } = enuAt(56, 42);
    const sun = east.map((x, i) => (x + up[i]) / Math.SQRT2) as Vec3;
    const eye = p.map((x, i) => x + sun[i] * 95) as Vec3;
    for (const height of [LOW_CLOUD_M, HIGH_CLOUD_M]) {
      const t = cloudHit(p, sun, height), tEye = cloudHit(eye, sun, height);
      expect(t).toBeGreaterThan(0);
      expect(t - tEye).toBeCloseTo(95, 4);
      const q = p.map((x, i) => x + sun[i] * t);
      const qEye = eye.map((x, i) => x + sun[i] * tEye);
      expect(Math.hypot(...q.map((x, i) => x - qEye[i]))).toBeLessThan(0.001);
    }
  });
  it("moves a low-cloud shadow toward the actual sun and accounts for height of terrain", () => {
    const p = geodeticToEcef(0, 0), mountain = geodeticToEcef(0, 0, 1000);
    const sun: Vec3 = [Math.SQRT1_2, Math.SQRT1_2, 0];
    const t = cloudHit(p, sun, LOW_CLOUD_M), tm = cloudHit(mountain, sun, LOW_CLOUD_M);
    expect(t * sun[1]).toBeCloseTo(LOW_CLOUD_M, -1);
    expect((t - tm) * sun[1]).toBeCloseTo(1000, -1);
    expect(cloudHit(geodeticToEcef(0, 0, 3000), sun, LOW_CLOUD_M)).toBe(-1);
  });
  it("intersects smoothly at the horizon, resolves both directions from above", () => {
    const p = geodeticToEcef(0, 0);
    const grazing = cloudHit(p, [0, 1, 0], LOW_CLOUD_M);
    expect(grazing).toBeGreaterThan(100000);
    expect(grazing).toBeLessThan(200000);
    expect(cloudHit(geodeticToEcef(0, 0, 9000), [-1, 0, 0], HIGH_CLOUD_M)).toBeCloseTo(1400, 5);
  });
  it("moves at physical wind speed regardless of clock or frame partition", () => {
    let a: Vec3 = [0, 0, 0], b: Vec3 = [0, 0, 0];
    for (let i = 0; i < 60; i++) a = advectClouds(a, [6, 8, 0], 1 / 60, true);
    for (let i = 0; i < 10; i++) b = advectClouds(b, [6, 8, 0], 1 / 10, true);
    expect(Math.hypot(...a)).toBeCloseTo(10, 7);
    expect(a[0]).toBeCloseTo(b[0], 7);
    expect(a[1]).toBeCloseTo(b[1], 7);
    expect(advectClouds(a, [20, 1, 0], 1000, false)).toEqual(a);
    expect(advectClouds([CLOUD_WRAP_TILES * CLOUD_TILE_M - 1, 0, 0], [20, 0, 0], 0.1, true)[0]).toBe(1);
  });
  it("keeps clear rays transparent, dense cores opaque and grazing edges soft", () => {
    expect(cloudOptical(0, 0.1)).toBe(0);
    expect(cloudOptical(3, 1)).toBeGreaterThan(0.9);
    expect(cloudOptical(0.3, 0.2)).toBeGreaterThan(cloudOptical(0.3, 1));
  });
});

describe("finite orbital cloud thickness", () => {
  it("integrates a thin cloud continuously even when a step is wider than its height", () => {
    // Smooth-edged layer: 200m of solid interior and two 100m ramps = 300m optical height.
    for (const step of [50, 125, 500, 1400]) {
      let depth = 0;
      for (let h=step/2; h<5000; h+=step)
        depth += smoothLayerShare(1000, 1100, 1300, 1400, h, step / 2) * step;
      expect(depth).toBeCloseTo(300, 6);
    }
    expect(smoothLayerShare(1000,1100,1300,1400,500,50)).toBe(0);
    expect(smoothLayerShare(1000,1100,1300,1400,1200,40)).toBe(1);
  });
  it("the phase period also repeats at the macro scale and vortex lattice", () => {
    expect(CLOUD_WRAP_TILES / 128 / 2).toBe(1);
    expect(CLOUD_WRAP_TILES % 8).toBe(0);
  });
});