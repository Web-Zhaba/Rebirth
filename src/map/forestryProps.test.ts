import { describe, expect, it } from "vitest";
import {
  buildAxeModel,
  buildAxeRig,
  buildFreshStumpModel,
  buildFreshStumpRig,
  buildPlantedSaplingModel,
  buildPlantedSaplingRig,
  buildSaplingsModel,
  buildSaplingsRig,
  buildSpadeModel,
  buildSpadeRig,
  writeWorldProp,
} from "./forestryProps";
import { auditModelConnectivity } from "./meshAudit";
import { axeBladeWorld, buildRig, carryAxePose, chopPose, orient, plantPose, villagerLook, writeVillager } from "./villagerModel";

describe("forestryProps meshes", () => {
  it("builds single connected components with no floating parts", () => {
    for (const [name, model] of [
      ["axe", buildAxeModel()],
      ["spade", buildSpadeModel()],
      ["saplings", buildSaplingsModel()],
      ["freshStump", buildFreshStumpModel()],
      ["plantedSapling", buildPlantedSaplingModel()],
    ] as const) {
      const report = auditModelConnectivity(model, { tolerance: 0.03 });
      expect(report.components.length, `${name} components`).toBe(1);
      expect(report.floating, `${name} floating`).toEqual([]);
    }
  });

  it("packs finite unit-normal rigs and transforms world props cleanly", () => {
    for (const [name, rig] of [
      ["axe", buildAxeRig()],
      ["spade", buildSpadeRig()],
      ["saplings", buildSaplingsRig()],
      ["freshStump", buildFreshStumpRig()],
      ["plantedSapling", buildPlantedSaplingRig()],
    ] as const) {
      expect(rig.vertices, name).toBeGreaterThan(0);
      expect(rig.data.length, name).toBe(rig.vertices * 9);
      for (let i = 0; i < rig.data.length; i += 9) {
        for (let k = 0; k < 9; k++) expect(Number.isFinite(rig.data[i + k]), name).toBe(true);
        const nl = Math.hypot(rig.data[i + 3], rig.data[i + 4], rig.data[i + 5]);
        expect(nl, name).toBeCloseTo(1, 4);
      }
    }

    const stump = buildFreshStumpRig();
    const out = new Float32Array(stump.vertices * 9);
    const next = writeWorldProp(stump, [12, 34, 5], 1, 0.7, out, 0);
    expect(next).toBe(stump.vertices * 9);
    for (let i = 0; i < out.length; i += 9) {
      expect(out[i]).toBeGreaterThan(11);
      expect(out[i]).toBeLessThan(13);
      expect(out[i + 2]).toBeGreaterThan(4.5);
      expect(out[i + 2]).toBeLessThan(6);
    }
  });
});

describe("forestry villager poses", () => {
  const male = buildRig(villagerLook(11, 30, "m"), 1);
  const female = buildRig(villagerLook(22, 28, "f"), 1);

  it("keeps feet grounded across chopPose, carryAxePose, and plantPose", () => {
    for (const rig of [male, female]) {
      const out = new Float32Array(rig.data.length);
      for (const [name, gen] of [
        ["chop", (t: number) => chopPose(rig, t)],
        ["carryAxe", (t: number) => carryAxePose(rig, t, true)],
        ["plant", (t: number) => plantPose(rig, t)],
      ] as const) {
        let worst = 0;
        for (let i = 0; i < 40; i++) {
          const pose = gen(i / 40);
          expect(pose.length, name).toBe(rig.parts.length + 1);
          writeVillager(rig, pose, [0, 0, 0], out, 0);
          let low = Infinity;
          for (let j = 1; j < out.length; j += 9) low = Math.min(low, out[j]);
          worst = Math.max(worst, Math.abs(low));
        }
        expect(worst, name).toBeLessThan(1e-4);
      }
    }
  });

  it("swings the axe blade higher on backswing and forward on strike", () => {
    const back = orient(chopPose(male, 0.45), 0, 1);
    const hit = orient(chopPose(male, 0.71), 0, 1);
    const backEdge = axeBladeWorld(back[back.length - 1], [0, 0, 0], male.look.scale);
    const hitEdge = axeBladeWorld(hit[hit.length - 1], [0, 0, 0], male.look.scale);
    expect(backEdge[2]).toBeGreaterThan(hitEdge[2]); // raised high on backswing
    expect(hitEdge[1]).toBeGreaterThan(backEdge[1]); // driven forward along +north (facing [0, 1]) on impact
  });
});
