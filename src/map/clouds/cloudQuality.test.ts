import { describe, expect, it } from "vitest";
import { CUBE_SIZE, FADE_FROM, FADE_TO } from "./constants";
import { cloudOpacity, FLASH_FRAME_MS, MARCH_CLOCK_MIN, needsMarch, PRESETS, orbitalScale, initialOrbitalBudget, updateOrbitalBudget, smoothstep, targetSize, type MadeMarch } from "./cloudQuality";

describe("presets", () => {
  it("match the plan table", () => {
    expect(PRESETS.low).toEqual({ scale: 0.32, steps: 14, lightSteps: 1, detail: false });
    expect(PRESETS.medium).toEqual({ scale: 0.48, steps: 24, lightSteps: 2, detail: true });
    expect(PRESETS.high).toEqual({ scale: 0.65, steps: 36, lightSteps: 2, detail: true });
    expect(CUBE_SIZE).toEqual({ low: 128, medium: 192, high: 192 });
  });
  it("scales the drawing buffer and never goes below one pixel", () => {
    expect(targetSize(1920, 1080, 0.5)).toEqual({ width: 960, height: 540 });
    expect(targetSize(1001, 7, 0.35)).toEqual({ width: 350, height: 2 });
    expect(targetSize(0, 0, 0.5)).toEqual({ width: 1, height: 1 });
  });
});

describe("cloudOpacity", () => {
  it("is on far out, off close up, smooth between", () => {
    expect(cloudOpacity(1.5)).toBe(1);
    expect(cloudOpacity(FADE_FROM)).toBe(1);
    expect(cloudOpacity(FADE_TO)).toBe(0);
    expect(cloudOpacity(10)).toBe(0);
    const mid = cloudOpacity((FADE_FROM + FADE_TO) / 2);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
  });
  it("never steps by more than a hair between nearby zooms", () => {
    let prev = cloudOpacity(FADE_FROM);
    for (let z = FADE_FROM + 0.05; z <= FADE_TO; z += 0.05) {
      const v = cloudOpacity(z);
      expect(prev - v).toBeLessThan(0.04);
      prev = v;
    }
  });
});

describe("needsMarch", () => {
  const matrix = Float64Array.from({ length: 16 }, (_, i) => i + 0.5);
  const key = { matrix, width: 960, height: 540, clock: 1000, mix: 0, version: 3, quality: "medium" as const, generation: 0, flash: false };
  const made: MadeMarch = { ...key, at: 1000 };
  it("marches the first time and then reuses the target", () => {
    expect(needsMarch(null, key, false, 1000)).toBe(true);
    expect(needsMarch(made, { ...key, matrix: Float32Array.from(matrix) }, false, 1500)).toBe(false);
  });
  it("marches when the view, size, quality, uploads or context changed", () => {
    const m2 = Float64Array.from(matrix);
    m2[5] += 1e-9;
    expect(needsMarch(made, { ...key, matrix: m2 }, false, 1100)).toBe(true);
    // keys longer than a matrix (the engine appends its eye position) compare every entry
    expect(needsMarch(made, { ...key, matrix: [...matrix, 1, 2, 3] }, false, 1100)).toBe(true);
    const long = { ...made, matrix: [...matrix, 1, 2, 3] };
    expect(needsMarch(long, { ...key, matrix: [...matrix, 1, 2, 3] }, false, 1100)).toBe(false);
    expect(needsMarch(long, { ...key, matrix: [...matrix, 1, 2, 3.5] }, false, 1100)).toBe(true);
    expect(needsMarch(made, { ...key, width: 961 }, false, 1100)).toBe(true);
    expect(needsMarch(made, { ...key, quality: "low" }, false, 1100)).toBe(true);
    expect(needsMarch(made, { ...key, version: 4 }, false, 1100)).toBe(true);
    expect(needsMarch(made, { ...key, generation: 1 }, false, 1100)).toBe(true);
  });
  it("marches when the clock moved more than five game minutes", () => {
    expect(needsMarch(made, { ...key, clock: 1000 + MARCH_CLOCK_MIN }, false, 1100)).toBe(false);
    expect(needsMarch(made, { ...key, clock: 1000 + MARCH_CLOCK_MIN + 0.1 }, false, 1100)).toBe(true);
    expect(needsMarch(made, { ...key, clock: 1000 - 6 }, false, 1100)).toBe(true);
  });
  it("marches when the cube blend changes while the clock is paused", () => {
    expect(needsMarch(made, { ...key, mix: 1 / 32 }, false, 1100)).toBe(true);
  });
  it("throttles flashes to 30 fps and wipes the last flash", () => {
    const flashing = { ...made, flash: true };
    expect(needsMarch(flashing, { ...key, flash: true }, true, 1000 + FLASH_FRAME_MS - 1)).toBe(false);
    expect(needsMarch(flashing, { ...key, flash: true }, true, 1000 + FLASH_FRAME_MS)).toBe(true);
    expect(needsMarch(made, { ...key, flash: true }, true, 1000 + FLASH_FRAME_MS)).toBe(true);
    expect(needsMarch(flashing, key, false, 1001)).toBe(true);
  });
});

describe("orbital quality budget", () => {
  it("limits the work at 4K without downscaling a small view arbitrarily", () => {
    const small = orbitalScale(800, 600, "medium");
    expect(small).toBe(PRESETS.medium.scale);
    const scale = orbitalScale(3840, 2160, "medium");
    expect(3840 * 2160 * scale ** 2).toBeLessThanOrEqual(450001);
    expect(orbitalScale(1440, 900, "medium", 0.64)).toBeLessThan(orbitalScale(1440, 900, "medium"));
  });
  it("reduces only after repeated slow samples and recovers gradually after a quiet period", () => {
    let b = initialOrbitalBudget();
    b = updateOrbitalBudget(b, 16, 0);
    expect(b.factor).toBe(1);
    b = updateOrbitalBudget(b, 1, 200);
    b = updateOrbitalBudget(b, 14, 400);
    b = updateOrbitalBudget(b, 13, 800);
    expect(b.factor).toBeCloseTo(0.8);
    expect(updateOrbitalBudget(b, 1, 4000).factor).toBeCloseTo(0.8);
    expect(updateOrbitalBudget(b, 1, 9000).factor).toBeCloseTo(0.9);
  });
});