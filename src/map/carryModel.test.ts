import { describe, expect, it } from "vitest";
import { buildCarryRig, CARRY_CARGOS, writeCarryCargo } from "./carryModel";
import { bucketLip, bucketPose, bucketRelease, buildRig, orient, PART, poseOf, villagerLook } from "./villagerModel";

describe("carryModel", () => {
  it("builds finite, unit-normal meshes centered at hand height for every CarryCargo and detail", () => {
    for (const cargo of CARRY_CARGOS) {
      for (const detail of [0, 1] as const) {
        const rig = buildCarryRig(cargo, detail);
        expect(rig.vertices).toBeGreaterThan(0);
        expect(rig.data.length).toBe(rig.vertices * 9);

        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let i = 0; i < rig.data.length; i += 9) {
          for (let j = 0; j < 9; j++) expect(Number.isFinite(rig.data[i + j])).toBe(true);
          const y = rig.data[i + 1];
          const z = rig.data[i + 2];
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
          minZ = Math.min(minZ, z);
          maxZ = Math.max(maxZ, z);
          const nLen = Math.hypot(rig.data[i + 3], rig.data[i + 4], rig.data[i + 5]);
          expect(nLen).toBeCloseTo(1, 4);
        }
        expect(minY).toBeGreaterThan(0.95);
        expect(maxY).toBeLessThan(1.5);
        expect(minZ).toBeGreaterThan(0.15);
        expect(maxZ).toBeLessThan(0.5);
      }
    }
  });

  it("dips the open pail and releases from its tilted lip, with water only on the outward leg", () => {
    const rig = buildRig(villagerLook(4, 33, "m"), 1);
    const lip = (stage: "fill" | "throw" | "carry", p: number) => {
      const pose = orient(bucketPose(rig, stage, p, 0), 0, 1);
      expect(pose).toHaveLength(rig.parts.length + 1);
      return bucketLip(pose[pose.length - 1], [2, 4, 3], rig.look.scale);
    };
    const cast = lip("throw", 0.46);
    expect(lip("fill", 0.4)[2]).toBeLessThan(lip("carry", 0.5)[2]);
    expect(cast[2]).toBeGreaterThan(lip("carry", 0.5)[2]);
    const release = bucketRelease([2, 4, 3], [0, 1], rig.look.scale);
    cast.forEach((v, i) => expect(v).toBeCloseTo(release[i]));
    expect(buildCarryRig("water", 1, false).data).not.toEqual(buildCarryRig("water", 1, true).data);
  });

  it("writes transformed vertices with the villager torso pose and scale", () => {
    const villager = buildRig(villagerLook(1, 28, "m"), 1);
    const pose = orient(poseOf(villager, "carry", 0.25), 0, 1);
    const cargo = buildCarryRig("food", 1);
    const out = new Float32Array(cargo.vertices * 9);
    const next = writeCarryCargo(cargo, pose[PART.torso], villager.look.scale, [10, 20, 5], out, 0);
    expect(next).toBe(cargo.vertices * 9);
    for (let i = 0; i < out.length; i += 9) {
      expect(out[i]).toBeGreaterThan(9);
      expect(out[i]).toBeLessThan(11);
      expect(out[i + 1]).toBeGreaterThan(20);
      expect(out[i + 2]).toBeGreaterThan(5.8);
      expect(out[i + 2]).toBeLessThan(7);
    }
  });
});
