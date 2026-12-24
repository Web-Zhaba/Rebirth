import { describe, expect, it } from "vitest";
import { buildFishingModel, type FishingModelVariant } from "./fishingModels";

describe("fishingModels", () => {
  it("builds valid indexed meshes for all open-water and winter ice variants", () => {
    const ground = () => 4.2;
    const variants: FishingModelVariant[] = ["depleted", "recovering", "ice_depleted", "ice_recovering"];

    for (const v of variants) {
      const m = buildFishingModel(30, -25, 6.5, v, 98765, ground);
      expect(m.positions.length).toBeGreaterThan(0);
      expect(m.indices.length).toBeGreaterThan(0);
      expect(m.positions.length % 3).toBe(0);
      expect(m.normals.length).toBe(m.positions.length);
      expect(m.colors.length).toBe(m.positions.length);
      for (const val of m.positions) expect(Number.isFinite(val)).toBe(true);
      const maxVert = m.positions.length / 3;
      for (const idx of m.indices) expect(idx).toBeLessThan(maxVert);
    }
  });
});
