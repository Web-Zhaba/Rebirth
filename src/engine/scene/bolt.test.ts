import { describe, expect, it } from "vitest";
import { BOLT_SEGMENTS, boltSegments, boltTop } from "./bolt";

describe("local bolt geometry", () => {
  it("reuses one bounded path for a strike and its return stroke", () => {
    const path = boltSegments(991);
    expect(BOLT_SEGMENTS).toBeLessThanOrEqual(700);
    expect(path).toHaveLength(BOLT_SEGMENTS * 8);
    expect(path).toEqual(boltSegments(991));
    expect(path).not.toEqual(boltSegments(992));
    expect([...path.slice(0, 4)]).toEqual([0, 0, 0, 1]);
    expect(path.every(Number.isFinite)).toBe(true);
  });

  it("lights the exact cloud endpoint and splits into dimmer, tapering side channels", () => {
    for (const seed of [0, 11, 87, 991, 0xffffffff]) {
      const path = boltSegments(seed);
      const main = new Set<string>();
      let tip = 0;
      let secondary = 0;
      let lowest = Infinity;
      let valid = true;
      for (let i = 0; i < path.length; i += 8) {
        if (path[i + 6] > path[i + 2]) {
          main.add(path.slice(i, i + 3).join());
          tip = i + 4;
          valid &&= path[i + 7] >= 0.78;
        } else {
          valid &&= path[i + 3] <= 0.65 && path[i + 3] > path[i + 7] && path[i + 7] >= 0;
          if (main.has(path.slice(i, i + 3).join())) lowest = Math.min(lowest, path[i + 2]);
          else if (path[i - 1] === 0) secondary++;
        }
      }
      expect(valid).toBe(true);
      expect([...path.slice(tip, tip + 3)]).toEqual(boltTop(seed));
      expect(lowest).toBeLessThan(50);
      expect(secondary).toBeGreaterThan(0);
    }
  });

  it("connects every fork to a parent channel and keeps endpoints above the crown", () => {
    const path = boltSegments(87);
    const visited = new Set(["0,0,0"]);
    for (let i = 0; i < path.length; i += 8) {
      expect(visited.has(path.slice(i, i + 3).join())).toBe(true);
      visited.add(path.slice(i + 4, i + 7).join());
      expect(path[i + 6]).toBeGreaterThan(0);
    }
  });
});
