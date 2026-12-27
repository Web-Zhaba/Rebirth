import { describe, expect, it } from "vitest";
import {
  ARRIVAL_DURATION_MS,
  ARRIVAL_FLAG_DELAY_MS,
  ARRIVAL_FLAG_IMPACT_AT_MS,
  ARRIVAL_SLOT_DELAYS_MS,
  FLAG_DROP_HEIGHT_M,
  REBUILD_DUR_MS,
  REBUILD_STAGGER_MS,
  RETRACT_DUR_MS,
  sampleFoundingAnim,
  type FoundingAnimState,
} from "./foundingAnim";

const base = (over: Partial<FoundingAnimState> = {}): FoundingAnimState => ({
  mode: "staging",
  startedAt: 1000,
  styleChangedAt: null,
  retractStartedAt: null,
  flagEditedAt: null,
  slotCount: 4,
  reducedMotion: false,
  ...over,
});

describe("sampleFoundingAnim", () => {
  it("drops the flag from the sky, triggers impact and rolls out road + staggered buildings", () => {
    const s = base();
    const t0 = sampleFoundingAnim(s, 1000);
    expect(t0.flag.visible).toBe(false);
    expect(t0.roadFrac).toBe(0);
    expect(t0.slots.every((x) => !x.visible)).toBe(true);

    const dropStart = sampleFoundingAnim(s, 1000 + ARRIVAL_FLAG_DELAY_MS + 10);
    expect(dropStart.flag.visible).toBe(true);
    expect(dropStart.flag.zOffset).toBeGreaterThan(FLAG_DROP_HEIGHT_M * 0.8);
    expect(sampleFoundingAnim(s, 1000 + ARRIVAL_FLAG_IMPACT_AT_MS - 1).roadFrac).toBe(0);

    const impact = sampleFoundingAnim(s, 1000 + ARRIVAL_FLAG_IMPACT_AT_MS + 40);
    expect(impact.flag.zOffset).toBe(0);
    expect(impact.flag.impactProgress).toBeGreaterThan(0);
    expect(impact.roadFrac).toBeGreaterThan(0);

    const midBuild = sampleFoundingAnim(s, 1000 + ARRIVAL_SLOT_DELAYS_MS[0] + 60);
    expect(midBuild.slots[0].visible).toBe(true);
    expect(midBuild.slots[0].rise).toBeGreaterThan(0);

    const done = sampleFoundingAnim(s, 1000 + ARRIVAL_DURATION_MS);
    expect(done.roadFrac).toBe(1);
    expect(done.flag.unfurl).toBe(1);
    expect(done.slots.every((x) => x.visible && x.rise === undefined && x.scaleZ === 1)).toBe(true);
    expect(done.animating).toBe(false);
  });

  it("sweeps a fast style-switch rebuild wave from previous style to new style", () => {
    const s = base({ styleChangedAt: 7000 });
    const down = sampleFoundingAnim(s, 7060);
    expect(down.slots[0].usePreviousStyle).toBe(true);
    expect(down.slots[0].scaleZ).toBeLessThan(1);
    expect(down.slots[3].usePreviousStyle).toBe(true);
    expect(down.slots[3].scaleZ).toBe(1);

    const up = sampleFoundingAnim(s, 7260);
    expect(up.slots[0].usePreviousStyle).toBe(false);
    expect(up.slots[0].scaleZ).toBeGreaterThan(0.5);

    const done = sampleFoundingAnim(s, 7000 + 3 * REBUILD_STAGGER_MS + REBUILD_DUR_MS + 20);
    expect(done.slots.every((x) => !x.usePreviousStyle && x.scaleZ === 1)).toBe(true);
    expect(done.animating).toBe(false);
  });

  it("does not spawn missing houses on cancellation during construction", () => {
    const cancel = 1000 + ARRIVAL_SLOT_DELAYS_MS[0] + 30;
    const before = sampleFoundingAnim(base(), cancel);
    const after = sampleFoundingAnim(base({ mode: "retracting", retractStartedAt: cancel }), cancel + 100);
    expect(after.slots.map((slot) => slot.visible)).toEqual([true, false, false, false]);
    expect(after.slots[0].rise).toBe(before.slots[0].rise);
    expect(after.roadFrac).toBeLessThan(before.roadFrac);
  });

  it("retracts cleanly on cancel and snaps immediately under reduced motion", () => {
    const retracting = base({ mode: "retracting", retractStartedAt: 5000 });
    const mid = sampleFoundingAnim(retracting, 5000 + RETRACT_DUR_MS / 2);
    expect(mid.retractDone).toBe(false);
    expect(mid.roadFrac).toBeGreaterThan(0);
    expect(mid.roadFrac).toBeLessThan(1);

    const end = sampleFoundingAnim(retracting, 5000 + RETRACT_DUR_MS + 10);
    expect(end.retractDone).toBe(true);
    expect(end.roadFrac).toBe(0);

    const reduced = sampleFoundingAnim(base({ reducedMotion: true }), 1000);
    expect(reduced.flag.visible).toBe(true);
    expect(reduced.flag.zOffset).toBe(0);
    expect(reduced.roadFrac).toBe(1);
    expect(reduced.slots.every((x) => x.visible && x.scaleZ === 1)).toBe(true);
    expect(reduced.animating).toBe(false);
  });
});
