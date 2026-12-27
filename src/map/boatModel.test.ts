import { describe, expect, it } from "vitest";
import { boatBob, BOAT_FLOOR_Y, buildBoatRig, writeBoat } from "./boatModel";
import { buildRig, orient, PART, poseOf, villagerLook } from "./villagerModel";
import { apply } from "./villagerMotion";
import { ARM_LEN, SHOULDER_X, SHOULDER_Y } from "./villagerSculpt";

describe("boatModel", () => {
  it("dips both blades on the drive and keeps the palms on the handles through recovery", () => {
    const boat = buildBoatRig();
    const out = new Float32Array(boat.vertices * 9);
    for (const look of [villagerLook(8, 32, "m"), villagerLook(22, 29, "f")]) {
      const rig = buildRig(look);
      let worst = 0;
      for (let i = 0; i < 32; i++) {
        const time = i * Math.PI / (16 * 2.6);
        writeBoat(boat, [.6, .8], [0, 0, 0], true, time, out, 0);
        const pose = orient(poseOf(rig, "row", time), .6, .8);
        for (const side of [0, 1]) {
          const hand = pose[side ? PART.armR : PART.armL];
          const palm = hand.joint?.lower ?? hand;
          const local = apply(palm.m, [side ? SHOULDER_X : -SHOULDER_X, SHOULDER_Y - ARM_LEN, 0]);
          const [x, y, z] = local.map((v, k) => (v + palm.t[k]) * look.scale);
          const { start, count } = boat.parts[side + 1];
          let closest = Infinity, bottom = Infinity;
          for (let j = start * 9; j < (start + count) * 9; j += 9) {
            bottom = Math.min(bottom, out[j + 2]);
            closest = Math.min(closest, Math.hypot(out[j] - x, out[j + 1] - y, out[j + 2] - z - boatBob(time) - BOAT_FLOOR_Y));
          }
          if (i === 0) expect(bottom).toBeLessThan(-.1);
          if (i === 16) expect(bottom).toBeGreaterThan(.1);
          worst = Math.max(worst, closest);
        }
      }
      expect(worst).toBeLessThan(.065);
    }
  });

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
