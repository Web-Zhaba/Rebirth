import { expect, it } from "vitest";
import { dot, length } from "../geo/ellipsoid";
import { meteorAt } from "./meteor";

it("keeps meteors sparse, bounded and tangent to the sky at every latitude", () => {
  for (const eye of [[6378137, 0, 0], [300000, 900000, 6200000]] as const) {
    let count = 0;
    for (let t = 0; t < 128; t += 0.04) {
      const streak = meteorAt(t, [...eye]);
      if (!streak) continue;
      count++;
      expect(length(streak.head)).toBeCloseTo(1);
      expect(length(streak.back)).toBeCloseTo(1);
      expect(dot(streak.head, streak.back)).toBeCloseTo(0);
      expect(streak.opacity).toBeGreaterThan(0);
      expect(streak.opacity).toBeLessThanOrEqual(1);
      expect(streak.tail).toBeLessThan(0.10);
    }
    expect(count / (128 / 0.04)).toBeLessThan(0.08);
    expect(count).toBeGreaterThan(100);
  }
});
