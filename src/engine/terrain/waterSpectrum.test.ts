import { describe, expect, it } from "vitest";
import { buildWaterSpectrum } from "./waterSpectrum";

const mips = buildWaterSpectrum();
const base = mips[0];
const SIZE = 32;

describe("water spectrum", () => {
  it("preserves a flat mean normal and height as the ripples become subpixel", () => {
    expect(mips.map((data) => data.length / 4)).toEqual([32, 16, 8, 4, 2, 1].map((n) => n ** 3));
    expect([...mips.at(-1)!]).toEqual([128, 128, 128, 128]);
  });

  it("has a comparable range of slopes on each axis and no wrap edge", () => {
    for (let axis = 0; axis < 3; axis++) {
      const stride = SIZE ** axis;
      let sumSquares = 0;
      let wrap = 0;
      let interior = 0;
      for (let i = 0; i < SIZE ** 3; i++) {
        const value = base[i * 4 + axis];
        sumSquares += (value - 128) ** 2;
        if (Math.floor(i / stride) % SIZE === SIZE - 1) {
          wrap += Math.abs(value - base[(i - (SIZE - 1) * stride) * 4 + axis]);
        } else {
          interior += Math.abs(value - base[(i + stride) * 4 + axis]);
        }
      }
      const rms = Math.sqrt(sumSquares / SIZE ** 3) / 127;
      expect(rms).toBeGreaterThan(0.2);
      expect(rms).toBeLessThan(0.4);
      expect(wrap / (interior / (SIZE - 1))).toBeLessThan(1.2);
    }
  });
});
