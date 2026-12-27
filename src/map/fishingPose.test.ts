import { describe, expect, it } from "vitest";
import { fishingPose, TACKLE_VERTICES, writeTackle, type FishingGesture } from "./fishingPose";
import { buildRig, orient, PART, villagerLook, writeVillager, type Vec3 } from "./villagerModel";
import { apply } from "./villagerMotion";
import { ARM_LEN, SHOULDER_X, SHOULDER_Y } from "./villagerSculpt";

const rigs = [buildRig(villagerLook(11, 30, "m"), 1), buildRig(villagerLook(22, 38, "f"), 1)];
const dir: [number, number] = [.6, -.8];
const origin: Vec3 = [13, 27, 8.13];
function draw(gesture: FishingGesture, progress: number, feet = origin) {
  const rig = rigs[0];
  const pose = orient(fishingPose(rig, gesture, progress), ...dir);
  const buffer = new Float32Array(9 + TACKLE_VERTICES * 9).fill(NaN);
  const end = writeTackle(pose, rig.look.scale, feet, dir, gesture, progress, 8, buffer, 9);
  expect(end).toBeLessThanOrEqual(buffer.length);
  expect(buffer[8]).toBeNaN();
  return buffer.subarray(9, end);
}

describe("fishing", () => {
  it("plants both feet and keeps the grip inside both palms", () => {
    for (const rig of rigs) {
      const out = new Float32Array(rig.data.length);
      for (const gesture of ["cast", "wait", "reel", "land", "unload"] as const) {
        for (let i = 0; i <= 10; i++) {
          const pose = orient(fishingPose(rig, gesture, i / 10), ...dir);
          writeVillager(rig, pose, origin, out, 0);
          let low = Infinity;
          for (let j = 2; j < out.length; j += 9) low = Math.min(low, out[j]);
          expect(low, rig.look.sex + gesture + i).toBeCloseTo(origin[2], 4);
          if (gesture === "unload") continue;
          for (const part of [PART.armL, PART.armR]) {
            const arm = pose[part];
            const hand = apply(arm.m, [part === PART.armL ? -SHOULDER_X : SHOULDER_X, SHOULDER_Y - ARM_LEN, 0]);
            expect(Math.hypot(...hand.map((v, k) => v + arm.t[k] - pose[8].t[k]))).toBeLessThan(.05);
          }
        }
      }
    }
  });

  it("emits bounded finite figure vertices and joins the gestures continuously", () => {
    const phases = ["cast", "wait", "reel", "land"] as const;
    for (const [j, gesture] of phases.entries()) {
      if (j) expect(draw(gesture, 0)).toEqual(draw(phases[j - 1], 1));
      for (let i = 0; i <= 20; i++) {
        const data = draw(gesture, i / 20);
        expect(data.length).toBeGreaterThan(0);
        expect(data.every(Number.isFinite)).toBe(true);
        let error = 0;
        for (let k = 3; k < data.length; k += 9) error = Math.max(error, Math.abs(1 - Math.hypot(data[k], data[k + 1], data[k + 2])));
        expect(error).toBeLessThan(1e-5);
      }
    }
    expect(draw("land", .5).length).toBe(TACKLE_VERTICES * 9);
    expect(draw("unload", .5)).toHaveLength(0);
  });

  it("casts forward, holds the float at water level through hull bob, dips on a bite and lifts the catch", () => {
    function float(gesture: FishingGesture, p: number, z = 8.13) {
      const data = draw(gesture, p, [13, 27, z]);
      let f = 0, top = -Infinity, count = 0;
      for (let i = 0; i < data.length; i += 9) {
        if (data[i + 6] < .9 || data[i + 7] > .3) continue;
        f += (data[i] - origin[0]) * dir[0] + (data[i + 1] - origin[1]) * dir[1];
        top = Math.max(top, data[i + 2]);
        count++;
      }
      return { distance: f / count, top };
    }
    expect(float("cast", .35).distance).toBeLessThan(0);
    expect(float("wait", 0).distance).toBeCloseTo(3.8, 4);
    expect(float("wait", 0).top).toBeCloseTo(8.18, 4);
    expect(float("wait", 0, 8.07)).toEqual(float("wait", 0));
    expect(float("wait", .98).top).toBeLessThan(8.06);
    expect(float("land", .1).top).toBeGreaterThan(9);
    expect(float("land", 1).distance).toBeLessThan(.6);
  });
});
