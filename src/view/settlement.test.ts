import { describe, expect, it } from "vitest";
import { settlementMix, workSound } from "./settlement";

describe("settlement acoustics", () => {
  it("uses the nearest source, including eye height, and rotates stereo with the camera", () => {
    const near = settlementMix([0, 0, 10], 0);
    near.add("axe", [8, 0, 1]);
    near.add("axe", [-80, 0, 1]);
    expect(near.levels.axe!.pan).toBeGreaterThan(0);
    const acrossStreet = settlementMix([0, 0, 35], 0);
    acrossStreet.add("axe", [0, 0, 0]);
    expect(acrossStreet.levels.axe!.gain).toBeLessThan(0.35);
    const high = settlementMix([0, 0, 100], 180);
    high.add("axe", [8, 0, 1]);
    high.add("steps", [8, 0, 1]);
    expect(high.levels.axe!.gain).toBeLessThan(near.levels.axe!.gain);
    expect(high.levels.axe!.pan).toBeLessThan(0);
    expect(high.levels.steps).toBeUndefined();
    const far = settlementMix([0, 0, 250], 90);
    far.add("axe", [0, 0, 1]);
    expect(far.levels).toEqual({});
  });
  it("reserves chatter for nearby groups, with quieter pairs", () => {
    const mix = settlementMix([0, 0, 3], 90);
    mix.resident([0, 0, 1]);
    mix.resident([20, 0, 1]);
    expect(mix.levels.voices).toBeUndefined();
    mix.resident([1, 0, 1]);
    const pair = mix.levels.voices!.gain;
    expect(pair).toBeGreaterThan(0);
    mix.resident([2, 0, 1]);
    expect(mix.levels.voices!.gain).toBeGreaterThan(pair);
  });
  it("distinguishes tree clearing from construction and ordinary outdoor work", () => {
    const work = { at: null, from: 0, to: 100 };
    expect(workSound(work)).toBeUndefined();
    expect(workSound({ ...work, build: true })).toBe("hammer");
    expect(workSound({ ...work, build: true, task: "felling" })).toBe("axe");
    expect(workSound({ ...work, task: "sawing" })).toBe("saw");
    expect(workSound({ ...work, task: "forging" })).toBe("hammer");
  });
});
