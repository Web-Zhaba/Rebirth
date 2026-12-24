import { describe, expect, it } from "vitest";
import { MAX_EMITTERS, particleBudget } from "./incidentBatch";

describe("wildfire particle budget", () => {
  it("preserves the full single-tree effect and bounds the entire front at all levels of detail", () => {
    expect(particleBudget(1, 25, false, true, true)).toEqual({ curls: 16, flames: 16, stride: 65 });
    for (let count = 1; count <= MAX_EMITTERS; count++) {
      expect(particleBudget(count, 25, false, true, true).stride * count).toBeLessThanOrEqual(768);
      expect(particleBudget(count, 25, true, true, true).stride * count).toBeLessThanOrEqual(480);
      expect(particleBudget(count, 900, false, true, true).stride * count).toBeLessThanOrEqual(288);
    }
    expect(particleBudget(MAX_EMITTERS, 25, true, false, true)).toEqual({ curls: 0, flames: 2, stride: 3 });
  });

  it("omits disabled smoke and sparks without dropping the glow", () => {
    expect(particleBudget(1, 10, true, false, true)).toEqual({ curls: 0, flames: 10, stride: 11 });
    expect(particleBudget(1, 10, false, false, false)).toEqual({ curls: 0, flames: 16, stride: 17 });
  });
});
