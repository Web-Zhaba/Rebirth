import { describe, expect, it } from "vitest";
import { ARRIVAL_DURATION_MS, ARRIVAL_FLAG_DELAY_MS, ARRIVAL_FLAG_IMPACT_AT_MS } from "../map/foundingAnim";
import { arrivalClock, plazaFlight, plazaGoal, surveyFlight } from "./foundingFlight";

describe("founding flight", () => {
  it("keeps local corrections short and caps the descent from orbit", () => {
    const local = surveyFlight(3, 3);
    const far = surveyFlight(100000, 3);
    expect(local.duration).toBeLessThan(far.duration);
    expect(far.duration).toBeLessThan(3000);
    expect(far.profile(.3).travel).toBeGreaterThan(0);
    expect(far.profile(.3).tilt).toBe(0);
    expect(far.profile(1)).toMatchObject({ travel: 1, tilt: 1, turn: 1 });
  });

  it("holds the close-up through impact and finishes at the exact plaza view", () => {
    const at = (ms: number) => plazaFlight(ms / ARRIVAL_DURATION_MS);
    const impact = at(ARRIVAL_FLAG_IMPACT_AT_MS);
    expect(impact.travel).toBe(1);
    expect(impact.distanceScale).toBeLessThan(.5);
    expect(impact.pitchOffset).toBeGreaterThan(0);
    expect(at(ARRIVAL_FLAG_DELAY_MS).distanceScale).toBeGreaterThan(impact.distanceScale);
    expect(at(ARRIVAL_FLAG_IMPACT_AT_MS + 800).distanceScale).toBeGreaterThan(impact.distanceScale);
    expect(at(ARRIVAL_FLAG_IMPACT_AT_MS + 800).turn).toBeGreaterThan(impact.turn);
    expect(plazaFlight(1)).toEqual({ travel: 1, turn: 1, tilt: 1, distanceScale: 1, pitchOffset: 0 });
    expect(plazaGoal([1, 2], [400, 800]).distance).toBeGreaterThan(plazaGoal([1, 2], [800, 400]).distance!);
  });

  it("waits at the drop until terrain is present, then resumes without jumping", () => {
    const clock = arrivalClock(100);
    expect(clock.elapsed(99)).toBe(0);
    expect(clock.elapsed(600)).toBe(500);
    expect(clock.elapsed(5000)).toBe(ARRIVAL_FLAG_DELAY_MS);
    clock.ready(5200);
    clock.ready(5500);
    expect(clock.elapsed(5500)).toBe(ARRIVAL_FLAG_DELAY_MS + 300);
  });

  it("skips even while waiting for terrain and keeps subsequent edits on real time", () => {
    const clock = arrivalClock(100);
    clock.finish(200);
    expect(clock.elapsed(200)).toBe(ARRIVAL_DURATION_MS);
    clock.ready(300);
    expect(clock.elapsed(400)).toBe(ARRIVAL_DURATION_MS + 200);
  });
});
