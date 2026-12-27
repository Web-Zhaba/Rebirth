import { describe, expect, it, vi } from "vitest";
import { buildBoatRig } from "../../map/boatModel";
import { buildCarryRig } from "../../map/carryModel";
import type { Rest, Trip } from "../../map/life";
import { buildRig, villagerLook } from "../../map/villagerModel";
import { fishingVertices, writeFisher } from "./fishingFigure";
import { FishingMotion, type FishingPlacement } from "./fishingMotion";

const params = { mode: "map" as const, gameMinPerSec: 4, mpp: .1 };
const ctx = { skipWho: () => false, waterAt: (x: number) => Number(x >= 11) };
const hand = (index: number, boat = index > 0): Rest => ({
  who: 10 + index, sex: "f", age: 26, home: null, workDoor: [0, 0],
  work: { from: 420, to: 1140, at: [35, 0], boat: boat ? true : undefined, fishing: { index, reach: 100 } },
});
function run(rests: Rest[], seconds: number, context = ctx) {
  const motion = new FishingMotion();
  const frames: FishingPlacement[] = [];
  for (let i = 0; i < seconds * 10; i++) {
    motion.step(rests, null, 480 + i * .4, .1, params, context);
    frames.push(...motion.active.values());
  }
  return frames;
}

describe("fishing shifts", () => {
  it("shares the coast, boards offshore, casts, lands and brings both catches back to the door", () => {
    const workers = [hand(0), hand(1)];
    const frames = run(workers, 60);
    for (const worker of workers) {
      const path = frames.filter(f => f.trip.who === worker.who);
      const phases = [...new Set(path.map(f => f.phase))];
      const catchFish = ["cast", "wait", "reel", "land", "turn"];
      expect(phases).toEqual(worker.work!.boat
        ? ["approach", "board", "rowOut", ...catchFish, "rowBack", "stepOff", "carry", "unload"]
        : ["approach", ...catchFish, "carry", "unload"]);
      for (const [i, f] of path.entries()) {
        if (f.trip.kind === "boat") expect(f.at[0]).toBeGreaterThan(11);
        else if (!f.lift) expect(f.at[0]).toBeLessThan(11);
        if (f.phase === "carry") expect(f.trip.carryCargo).toBe("food");
        if (f.phase === "unload") expect(f.at).toEqual(worker.workDoor);
        if (i) expect(Math.hypot(f.at[0] - path[i - 1].at[0], f.at[1] - path[i - 1].at[1])).toBeLessThan(.3);
      }
    }
  });

  it("alternates solo outings, keeps boats in during storms and stays on shore at small ponds", () => {
    const solo = [hand(0, true)];
    const casts = run(solo, 80).filter(f => f.phase === "cast");
    expect(casts[0].trip.kind).toBe("boat");
    expect(casts.some(f => f.trip.kind === "walk")).toBe(true);
    for (const context of [{ ...ctx, storm: true }, { ...ctx, waterAt: (x: number) => Number(x >= 11 && x < 17) }]) {
      const frames = run(solo, 40, context);
      expect(frames.some(f => f.trip.kind === "boat" || f.moored)).toBe(false);
      expect(frames.some(f => f.phase === "unload")).toBe(true);
    }
  });

  it("waits for terrain, locks the route across patch changes and yields to pause, dialogue and other duties", () => {
    const motion = new FishingMotion(), rest = hand(1);
    const waterAt = vi.fn<(x: number) => number | null>(() => null);
    const step = (overrides = {}) => {
      motion.step([rest], null, 540, .2, { ...params, ...overrides }, { ...ctx, waterAt });
      return motion.active.get(rest.who)!;
    };
    for (let i = 0; i < 10; i++) expect(step().phase).toBe("hut");
    expect(waterAt).toHaveBeenCalledTimes(1);
    waterAt.mockImplementation(ctx.waterAt);
    for (let i = 0; i < 30; i++) step();
    const before = step();
    expect(before.phase).toBe("board");
    rest.work!.at = [-50, 20];
    for (const overrides of [{ gameMinPerSec: 0 }, { pausedWho: rest.who }]) {
      expect(step(overrides)).toEqual({ ...before, speedMps: 0 });
    }
    expect(step().at[0]).toBeGreaterThan(before.at[0]);
    motion.step([rest], null, 540, .2, params, { ...ctx, skipWho: () => true });
    expect(motion.active.size).toBe(0);
    motion.step([rest], null, 1139, .2, params, ctx);
    expect(motion.active.get(rest.who)?.phase).toBe("hut");
    motion.step([rest], null, 1140, .2, params, ctx);
    expect(motion.active.size).toBe(0);
  });

  it("keeps the original commute without spawning a second scheduled skiff", () => {
    const motion = new FishingMotion();
    const walk: Trip = { who: 11, kind: "walk", purpose: "work", id: 8, pts: [[-5, 0], [0, 0]], depart: 420, speed: 40 };
    const trips: Trip[] = [walk, { ...walk, kind: "boat", id: 9, midday: true }];
    const actual = motion.travelTrips(trips);
    expect(actual).toEqual([walk]);
    expect(motion.travelTrips(trips)).toBe(actual);
  });

  it("fits each stage including moored hull, rod and cargo into the renderer budget", () => {
    const rig = buildRig(villagerLook(11, 26, "f"), 1), boat = buildBoatRig(), food = buildCarryRig("food");
    const stages = new Map(run([hand(1)], 50).map(f => [f.phase, f]));
    for (const f of stages.values()) {
      const cargo = f.trip.carry ? food : null;
      const limit = rig.vertices + fishingVertices(f, boat) + (cargo?.vertices ?? 0);
      const data = new Float32Array(9 * limit).fill(NaN);
      const end = writeFisher(f, rig, boat, cargo, [...f.at, 7], (x, y) => [x, y, 7], 2, data, 0);
      expect(end).toBeLessThanOrEqual(data.length);
      expect(end).toBeGreaterThan(rig.vertices * 9);
      expect(data.subarray(0, end).every(Number.isFinite)).toBe(true);
    }
  });
});
