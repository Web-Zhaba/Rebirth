import { describe, expect, it } from "vitest";
import { cellPhase, precipCounts, PRECIP_SPANS } from "./precipBands";

describe("world-space precipitation", () => {
  it("keeps all particle types in the same two local volumes without exceeding the budget", () => {
    expect(PRECIP_SPANS).toEqual([16, 38]);
    expect(precipCounts(0)).toEqual([0, 0]);
    for (const count of [1, 150.7, 4349, 6000, 12000]) {
      const [near, far] = precipCounts(count);
      expect(near + far).toBe(Math.round(count));
      expect(Math.abs(near - count * 0.42)).toBeLessThan(1);
    }
  });

  // Same analytic placement as the shader. Ignore the far wrap boundary where both copies fade out.
  const rel = (seed: number, eye: number, span: number) => {
    const x = seed - cellPhase(eye, span) + 0.5;
    return (x - Math.floor(x) - 0.5) * span;
  };

  it("subtracts the camera's motion but leaves particles in place across an eye-phase wrap", () => {
    for (const span of PRECIP_SPANS) for (const tile of [-701, -1, 0, 1, 879]) {
      const start = tile * span - 0.2, end = start + 0.6;
      expect((rel(0.13, start, span) + start)).toBeCloseTo(rel(0.13, end, span) + end, 8);
      expect(rel(0.13, end, span) - rel(0.13, start, span)).toBeCloseTo(-0.6, 8);
    }
  });
});
