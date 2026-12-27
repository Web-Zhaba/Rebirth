import { describe, expect, it } from "vitest";
import type { Rest, Trip } from "../../map/life";
import type { FieldPatch } from "../../sim/types";
import { chopShake, coupePlantSpot, coupeTreeSpot, fallTilt, ForestryMotion } from "./forestryMotion";
import type { MotionParams } from "./lifeMotion";

const baseParams: MotionParams = { mode: "map", mpp: 0.12, gameMinPerSec: 4, pausedWho: null };

function fellerRest(who = 1, coupe: [number, number] = [100, 60], yard: [number, number] = [100, 20]): Rest {
  return {
    who,
    sex: "m",
    age: 29,
    home: [0, 0],
    workDoor: yard,
    work: { at: coupe, from: 7 * 60, to: 19 * 60, task: "felling" },
  };
}

function planterRest(who = 2, coupe: [number, number] = [120, 75], yard: [number, number] = [100, 20]): Rest {
  return {
    who,
    sex: "f",
    age: 26,
    home: [0, 0],
    workDoor: yard,
    work: { at: coupe, from: 7 * 60, to: 19 * 60, task: "planting" },
  };
}

describe("ForestryMotion curves & spots", () => {
  it("computes monotonic fall tilt from creak to ground hit with brief settle", () => {
    expect(fallTilt(0)).toBeCloseTo(0, 6);
    expect(fallTilt(0.25)).toBeGreaterThan(0);
    expect(fallTilt(0.25)).toBeLessThan(0.15);
    expect(fallTilt(0.6)).toBeGreaterThan(fallTilt(0.25));
    expect(fallTilt(0.82)).toBeCloseTo(Math.PI / 2, 4);
    expect(fallTilt(1)).toBeCloseTo(Math.PI / 2, 4);
  });

  it("produces a damped chop shudder right after impact and settles before the next swing", () => {
    expect(Math.abs(chopShake(0.73))).toBeGreaterThan(0.005);
    expect(chopShake(0.35)).toBe(0);
  });

  it("keeps tree and plant spots inside the coupe and away from the yard", () => {
    const yard: [number, number] = [100, 20];
    const coupe: [number, number] = [100, 22];
    for (let i = 0; i < 7; i++) {
      const pt = coupeTreeSpot(coupe, i, yard);
      expect(Math.hypot(pt[0] - yard[0], pt[1] - yard[1])).toBeGreaterThanOrEqual(4.49);
    }
    const p0 = coupePlantSpot([120, 75], 0);
    const p1 = coupePlantSpot([120, 75], 1);
    expect(Math.hypot(p0[0] - p1[0], p0[1] - p1[1])).toBeGreaterThan(1.5);
  });
});

describe("ForestryMotion full woodcutter & replanting cycles", () => {
  it("walks to a tree, chops with chips and shudder, fells the tree with a stump, bucks, and carries logs to the yard", () => {
    const motion = new ForestryMotion();
    const rests = [fellerRest(1)];
    const seenPhases = new Set<string>();
    let sawChips = false;
    let sawCrash = false;
    let maxTilt = 0;

    for (let i = 0; i < 360; i++) {
      motion.step(rests, null, 10 * 60, 0.2, baseParams, { biome: "taiga" });
      const active = motion.active.get(1);
      expect(active).toBeDefined();
      seenPhases.add(active!.phase);
      for (const fx of motion.effects) {
        if (fx.kind === "chips") sawChips = true;
        if (fx.kind === "crash") sawCrash = true;
      }
      for (const t of motion.trees) maxTilt = Math.max(maxTilt, t.tilt);
    }

    expect(seenPhases.has("walkToTree")).toBe(true);
    expect(seenPhases.has("chop")).toBe(true);
    expect(seenPhases.has("fall")).toBe(true);
    expect(seenPhases.has("buck")).toBe(true);
    expect(seenPhases.has("carryLogs")).toBe(true);
    expect(seenPhases.has("dropLogs")).toBe(true);
    expect(sawChips).toBe(true);
    expect(sawCrash).toBe(true);
    expect(maxTilt).toBeGreaterThan(1.4);
    expect(motion.stumps.length).toBeGreaterThan(0);

    // Once the sim marks the coupe as depleted, temporary stumps inside that patch are retired.
    const st = motion.stumps[0];
    const patch: FieldPatch = {
      id: 1,
      kind: "forestry",
      buildingId: 1,
      x: st.x,
      y: st.y,
      r: 9.5,
      phase: "depleted",
      progress: 0,
      at: 600,
    };
    motion.step(rests, null, 10 * 60, 0.1, baseParams, { biome: "taiga", patches: [patch] });
    expect(motion.stumps.some((s) => s.id === st.id)).toBe(false);
  });

  it("carries saplings to depleted coupes, plants with soil effects, spawns saplings, and retires them when recovering", () => {
    const motion = new ForestryMotion();
    const rests = [planterRest(2, [120, 75], [100, 20])];
    const depleted: FieldPatch = {
      id: 7,
      kind: "forestry",
      buildingId: 1,
      x: 120,
      y: 75,
      r: 9.5,
      phase: "depleted",
      progress: 0,
      at: 600,
    };
    const seenPhases = new Set<string>();
    let sawSoil = false;

    for (let i = 0; i < 320; i++) {
      motion.step(rests, null, 11 * 60, 0.2, baseParams, { biome: "broadleaf", patches: [depleted] });
      const active = motion.active.get(2);
      expect(active).toBeDefined();
      seenPhases.add(active!.phase);
      if (motion.effects.some((e) => e.kind === "soil")) sawSoil = true;
    }

    expect(seenPhases.has("walkToSpot")).toBe(true);
    expect(seenPhases.has("plant")).toBe(true);
    expect(seenPhases.has("walkToYard")).toBe(true);
    expect(seenPhases.has("fetchSaplings")).toBe(true);
    expect(sawSoil).toBe(true);
    expect(motion.saplings.length).toBeGreaterThan(0);

    // When the sim advances the coupe to recovering, temporary planted saplings retire cleanly.
    const recovering: FieldPatch = { ...depleted, phase: "recovering", progress: 0.08 };
    motion.step(rests, null, 11 * 60, 0.1, baseParams, { biome: "broadleaf", patches: [recovering] });
    expect(motion.saplings.length).toBe(0);
  });

  it("lets a falling tree finish crashing even if the woodcutter leaves shift mid-fall, and freezes cleanly on pause", () => {
    const motion = new ForestryMotion();
    const rests = [fellerRest(3)];
    // Advance until woodcutter enters fall phase.
    let inFall = false;
    for (let i = 0; i < 200; i++) {
      motion.step(rests, null, 10 * 60, 0.2, baseParams, { biome: "broadleaf" });
      if (motion.active.get(3)?.phase === "fall") {
        inFall = true;
        break;
      }
    }
    expect(inFall).toBe(true);
    const tiltBeforePause = motion.trees[0].tilt;

    // Paused frame must not advance the worker or the falling tree.
    motion.step(rests, null, 10 * 60, 0.2, { ...baseParams, gameMinPerSec: 0 }, { biome: "broadleaf" });
    expect(motion.trees[0].tilt).toBeCloseTo(tiltBeforePause, 6);

    // Shift ends (empty rests / off-hours): the falling tree stays in motion as an orphan and leaves a stump.
    const stumpsBefore = motion.stumps.length;
    for (let i = 0; i < 30; i++) {
      motion.step([], null, 20 * 60, 0.2, baseParams, { biome: "broadleaf" });
    }
    expect(motion.trees.length).toBe(0);
    expect(motion.stumps.length).toBeGreaterThan(stumpsBefore);
  });

  it("respects skipWho and off-shift hours without activating", () => {
    const motion = new ForestryMotion();
    const rests = [fellerRest(4)];
    const walks = new Map<number, readonly Trip[]>();
    // Nighttime (22:00): woodcutter is home, not at work.
    motion.step(rests, walks, 22 * 60, 0.2, baseParams);
    expect(motion.active.size).toBe(0);

    // Daytime but skipped (e.g. firefighting or active commute).
    motion.step(rests, walks, 10 * 60, 0.2, baseParams, { skipWho: () => true });
    expect(motion.active.size).toBe(0);
  });
});
