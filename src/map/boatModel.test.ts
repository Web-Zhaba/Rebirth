import { describe, expect, it } from "vitest";
import { buildBoatRig, writeBoat } from "./boatModel";

describe("boatModel", () => {
  it("builds finite vertices with unit normals and animates oars when rowing", () => {
    const rig = buildBoatRig();
    expect(rig.vertices).toBeGreaterThan(20);
    expect(rig.parts).toHaveLength(3);

    const out0 = new Float32Array(rig.vertices * 9);
    const out1 = new Float32Array(rig.vertices * 9);
    const next0 = writeBoat(rig, [0, 1], [10, 20, 5], true, 0, out0, 0);
    const next1 = writeBoat(rig, [0, 1], [10, 20, 5], true, 0.6, out1, 0);
    expect(next0).toBe(rig.vertices * 9);
    expect(next1).toBe(rig.vertices * 9);

    for (let i = 0; i < out0.length; i += 9) {
      expect(Number.isFinite(out0[i])).toBe(true);
      expect(Number.isFinite(out0[i + 1])).toBe(true);
      expect(Number.isFinite(out0[i + 2])).toBe(true);
      const nLen = Math.hypot(out0[i + 3], out0[i + 4], out0[i + 5]);
      expect(nLen).toBeCloseTo(1, 4);
    }

    // Left oar vertices (part 1) move across time while rowing
    const oarStart = rig.parts[1].start * 9;
    let moved = false;
    for (let i = oarStart; i < (rig.parts[1].start + rig.parts[1].count) * 9; i++) {
      if (Math.abs(out0[i] - out1[i]) > 1e-3) {
        moved = true;
        break;
      }
    }
    expect(moved).toBe(true);
  });
});
