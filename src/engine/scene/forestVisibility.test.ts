import { describe, expect, it } from "vitest";
import type { Drawable } from "../engine";
import { CASTER_MARGIN, ForestVisibility } from "./forestVisibility";

const wall = (): Drawable => ({ occluder: true, depthVersion: 1, draw() {} });

describe("forest visibility reuse", () => {
  it("only reuses the scatter with the same jobs, growth, terrain and depth target", () => {
    const cache = new ForestVisibility();
    const update = (jobs = false, grow = 1, hiz = 1, terrain = 1) =>
      cache.changed(jobs, grow, [1, 0, 0], hiz, terrain, []);
    expect(update()).toBe(true);
    expect(update()).toBe(false);
    expect(update(true)).toBe(true);
    expect(update(false, 0.9)).toBe(true);
    expect(update(false, 0.9, 2)).toBe(true);
    expect(update(false, 0.9, 2, 2)).toBe(true);
    expect(update(false, 0.9, 2, 2)).toBe(false);
  });

  it("observes occluder replacement, movement and removal, ignoring non-depth draws", () => {
    const cache = new ForestVisibility();
    const update = (...objects: Drawable[]) => cache.changed(false, 1, [0, 0, 0], 1, 1, objects);
    const a = wall();
    expect(update(a)).toBe(true);
    expect(update(a, { draw() {} })).toBe(false);
    a.depthVersion = 2;
    expect(update(a)).toBe(true);
    expect(update({ ...a })).toBe(true);
    expect(update()).toBe(true);
    expect(update()).toBe(false);
    delete a.depthVersion;
    expect(update(a)).toBe(true);
    expect(update(a)).toBe(true);
  });

  it("tracks cumulative shadow movement and switches shadows on and off immediately", () => {
    const cache = new ForestVisibility();
    const update = (x: number) => cache.changed(false, 1, [x, 0, 0], 1, 1, []);
    expect(update(0)).toBe(true);
    expect(update(CASTER_MARGIN * 0.5)).toBe(true);
    expect(update(CASTER_MARGIN)).toBe(false);
    expect(update(CASTER_MARGIN * 1.6)).toBe(true);
    expect(update(0)).toBe(true);
    expect(update(0)).toBe(false);
  });
});
