import { describe, expect, it } from "vitest";
import { WildlifeMotion } from "./wildlifeMotion";

describe("wildlife movement between worker updates", () => {
  it("uses the last verified position and smoothly rotates through the shortest arc", () => {
    const m = new WildlifeMotion();
    const before = { id: 1, x: 0, y: 1, heading: 3.1 };
    const after = { id: 1, x: 10, y: 3, heading: -3.1 };
    m.update([before], 0, 0);
    m.update([after], 10, 15);
    expect(m.at(after)).toEqual({ id: 1, x: 5, y: 2, heading: Math.PI });
    expect(m.moving(after)).toBe(true);
    m.update([after], 10, 20);
    expect(m.at(after)).toBe(after);
    expect(m.moving(after)).toBe(false);
  });

  it("never interpolates after a gap or an animal disappearing and regenerating", () => {
    const m = new WildlifeMotion();
    const p = { id: 1, x: 2, y: 3, heading: 4 };
    m.update([p], 10, 10);
    const other = { ...p, x: 18 };
    m.update([other], 40, 43);
    expect(m.at(other)).toBe(other);
    m.update([], 50, 50);
    m.update([p], 60, 60);
    expect(m.at(p)).toBe(p);
  });
});
