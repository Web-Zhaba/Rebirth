import { describe, expect, it } from "vitest";
import type { Trip } from "../../map/life";
import { WALK_SPEED } from "../../sim/walkNet";
import { LifeMotion, visualSpeedMps } from "./lifeMotion";

const walk = (over: Partial<Trip> = {}): Trip => ({
  id: 1,
  kind: "walk",
  pts: [
    [0, 0],
    [200, 0],
  ],
  depart: 400,
  speed: WALK_SPEED,
  who: 7,
  purpose: "work",
  ...over,
});

describe("visualSpeedMps", () => {
  it("keeps human pace in fp and scales smoothly with zoom and game speed in map", () => {
    const w = walk();
    expect(visualSpeedMps(w, "fp", 0.1, 1)).toBeCloseTo(1.65, 6);
    expect(visualSpeedMps(w, "fp", 0.1, 0)).toBe(0);
    expect(visualSpeedMps(w, "eye", 0.1, 4)).toBeCloseTo(1.9, 6);

    const close = visualSpeedMps(w, "map", 0.12, 4);
    const far = visualSpeedMps(w, "map", 3.0, 4);
    expect(close).toBeCloseTo(2.6, 6);
    expect(far).toBeCloseTo(15.0, 6);
    expect(visualSpeedMps(w, "map", 0.12, 16)).toBeCloseTo(close * 4, 6);
    expect(visualSpeedMps(w, "map", 0.12, 0)).toBe(0);
  });
});

describe("LifeMotion", () => {
  it("spawns on departure, crosses midnight, and transitions between modes without jumping", () => {
    const motion = new LifeMotion();
    const t1 = walk({ id: 1, depart: 1439.5 });
    expect(motion.step([t1], 1439.0, 0.05, { mode: "map", mpp: 0.5, gameMinPerSec: 4 })).toEqual([]);

    // Crosses 1439.5 -> 0.5
    const spawned = motion.step([t1], 0.5, 0.2, { mode: "map", mpp: 0.12, gameMinPerSec: 4 });
    expect(spawned).toHaveLength(1);
    const xAfterMap = spawned[0].at[0];
    expect(xAfterMap).toBeCloseTo(2.6 * 0.2, 6);

    // Switch to FP mode: position continues from xAfterMap at 1.65 m/s without jumping
    const inFp = motion.step([t1], 0.52, 0.2, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    expect(inFp).toHaveLength(1);
    expect(inFp[0].at[0]).toBeCloseTo(xAfterMap + 1.65 * 0.2, 6);
    expect(motion.activeOf(7)?.at[0]).toBeCloseTo(xAfterMap + 1.65 * 0.2, 6);
  });

  it("ignores small backward snapshot jitter without re-seeding or duplicating", () => {
    const motion = new LifeMotion();
    const t = walk({ id: 1, depart: 400 });
    motion.step([t], 399.9, 0.05, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    const a = motion.step([t], 400.1, 0.2, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    expect(a).toHaveLength(1);
    const x1 = a[0].at[0];

    // Clock jitters backwards by 0.5 min
    const b = motion.step([t], 399.6, 0.2, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    expect(b).toHaveLength(1);
    expect(b[0].at[0]).toBeCloseTo(x1 + 1.65 * 0.2, 6);

    // Recovers past 400.1 without re-spawning from 0
    const c = motion.step([t], 400.2, 0.2, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    expect(c).toHaveLength(1);
    expect(c[0].at[0]).toBeCloseTo(x1 + 1.65 * 0.4, 6);
  });

  it("re-seeds cleanly on large forward time skips and replaces same-resident trips", () => {
    const motion = new LifeMotion();
    const t1 = walk({ id: 1, depart: 400, pts: [[0, 0], [500, 0]] });
    const t2 = walk({ id: 2, depart: 402, pts: [[500, 0], [0, 0]] });
    const tLater = walk({ id: 3, depart: 800, pts: [[0, 10], [500, 10]] });

    motion.step([t1, t2, tLater], 400, 0.1, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    expect(motion.activeOf(7)?.trip.id).toBe(1);

    // Crossing t2.depart replaces t1 for resident 7 instead of rendering two copies
    const res = motion.step([t1, t2, tLater], 402.1, 0.1, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    expect(res).toHaveLength(1);
    expect(res[0].trip.id).toBe(2);

    // Large skip (e.g. sleep) re-seeds at 810
    const afterSleep = motion.step([t1, t2, tLater], 810, 0.1, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    expect(afterSleep).toHaveLength(1);
    expect(afterSleep[0].trip.id).toBe(3);
    expect(afterSleep[0].at[0]).toBeCloseTo(10 * 1.65 + 0.1 * 1.65, 5);
  });

  it("freezes a talked-to resident in place and preserves active trips across array refreshes", () => {
    const motion = new LifeMotion();
    const t = walk({ id: 1, depart: 400 });
    const s1 = motion.step([t], 400, 0.2, { mode: "fp", mpp: 0.1, gameMinPerSec: 1 });
    const x1 = s1[0].at[0];

    const paused = motion.step([{ ...t }], 400.1, 0.2, { mode: "fp", mpp: 0.1, gameMinPerSec: 1, pausedWho: 7 });
    expect(paused).toHaveLength(1);
    expect(paused[0].speedMps).toBe(0);
    expect(paused[0].at[0]).toBeCloseTo(x1, 6);

    const resumed = motion.step([{ ...t }], 400.2, 0.2, { mode: "fp", mpp: 0.1, gameMinPerSec: 1, pausedWho: null });
    expect(resumed[0].speedMps).toBeCloseTo(1.65, 6);
    expect(resumed[0].at[0]).toBeCloseTo(x1 + 1.65 * 0.2, 6);
  });
});
