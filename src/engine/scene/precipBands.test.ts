import { describe, expect, it } from "vitest";
import { cellPhase, precipBands, PRECIP_SPANS } from "./precipBands";

describe("world-space precipitation", () => {
  it("crossfades, but never changes the three fixed world scales", () => {
    expect(precipBands(5)).toEqual([1, 0, 0]);
    expect(precipBands(70)).toEqual([0, 1, 0]);
    expect(precipBands(400)).toEqual([0, 0, 1]);
    for (let d = 0; d < 500; d++) {
      const weights = precipBands(d);
      expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
      expect(weights.filter(w => w > 0).length).toBeLessThanOrEqual(2);
      expect(weights.every(w => w >= 0)).toBe(true);
    }
  });

  // Same analytic placement as the shader. Ignore the far wrap boundary where both copies fade out.
  const rel = (seed: number, eye: number, span: number) => {
    const x = seed - cellPhase(eye, span) + 0.5;
    return (x - Math.floor(x) - 0.5) * span;
  };

  it("subtracts the camera's motion but leaves actual drops in place across an eye-phase wrap", () => {
    for (const span of PRECIP_SPANS) for (const tile of [-701, -1, 0, 1, 879]) {
      const start = tile * span - 0.2, end = start + 0.6;
      expect((rel(0.13, start, span) + start)).toBeCloseTo(rel(0.13, end, span) + end, 8);
      expect(rel(0.13, end, span) - rel(0.13, start, span)).toBeCloseTo(-0.6, 8);
    }
  });
});
