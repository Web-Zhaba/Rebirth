import { describe, expect, it } from "vitest";
import { ACTIONS, buildRig, orient, PART, poseOf, villagerLook, walkTime, writeVillager, type Affine, type Vec3 } from "./villagerModel";
import { apply } from "./villagerMotion";
import { ELBOW_Y, HIP_X, KNEE_Y, SHOULDER_X } from "./villagerSculpt";

const point = (a: Affine, p: Vec3) => apply(a.m, p).map((v, i) => v + a.t[i]);

describe("articulated resident motion", () => {
  const adult = buildRig(villagerLook(8, 32, "m"));
  const child = buildRig(villagerLook(9, 6, "m"));
  const skirt = buildRig(villagerLook(22, 29, "f"));

  it("cancels the resident's advance during each foot's stance, at different statures", () => {
    for (const rig of [adult, child, skirt]) {
      const out = new Float32Array(rig.data.length);
      for (const action of ["walk", "carry", "pull"] as const) {
        for (const [part, start] of [[PART.footL, .25], [PART.footR, .75]] as const) {
          const index = rig.parts[part].start * 9;
          let planted = 0;
          for (let frame = 0; frame <= 20; frame++) {
            const distance = (start + frame / 40) * rig.look.scale;
            const pose = poseOf(rig, action, walkTime(rig, distance));
            writeVillager(rig, pose, [0, 0, distance], out, 0);
            if (!frame) planted = out[index + 2];
            expect(out[index + 2]).toBeCloseTo(planted, 5);
            expect(out[index + 1]).toBeCloseTo(0, 5);
          }
        }
      }
    }
  });

  it("keeps the knee and elbow connected when the resident turns", () => {
    const pose = orient(poseOf(adult, "walk", 0), .6, .8);
    for (const [part, pivot] of [[PART.legL, [-HIP_X, KNEE_Y, 0]], [PART.armR, [SHOULDER_X, ELBOW_Y, 0]]] as [number, Vec3][]) {
      const upper = pose[part], joint = upper.joint!;
      expect(joint.lower.m).not.toEqual(upper.m);
      const hinge = point(upper, pivot);
      for (const segment of [joint.middle, joint.lower]) {
        point(segment, pivot).forEach((v, i) => expect(v).toBeCloseTo(hinge[i], 6));
      }
    }
  });

  it("keeps contact throughout each cycle, including heel lift, crouching and sleep", () => {
    for (const rig of [adult, skirt, buildRig(child.look, 0)]) {
      const out = new Float32Array(rig.data.length);
      for (const action of ACTIONS) {
        let deviation = 0;
        for (let i = 0; i < 75; i++) {
          writeVillager(rig, poseOf(rig, action, i / 25), [0, 0, 0], out, 0);
          let low = Infinity;
          for (let j = 1; j < out.length; j += 9) low = Math.min(low, out[j]);
          deviation = Math.max(deviation, Math.abs(low));
        }
        expect(deviation, action).toBeLessThan(1e-4);
      }
    }
  });

  it("holds the same grip relative to the box when standing or striding", () => {
    const distances = [false, true].flatMap(walking => [0, .3, .7].map(time => {
      const pose = poseOf(adult, "carry", time, walking);
      const box = point(pose[PART.torso], [0, 1.16, .33]);
      const hand = point(pose[PART.armL].joint!.lower, [-SHOULDER_X, .94, 0]);
      return Math.hypot(...hand.map((v, i) => v - box[i]));
    }));
    expect(distances[0]).toBeCloseTo(.17, 1);
    expect(Math.max(...distances) - Math.min(...distances)).toBeLessThan(1e-6);
  });
});
