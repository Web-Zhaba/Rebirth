import { describe, expect, it } from "vitest";
import { pedestrianLanes } from "./walkLanes";

describe("pedestrian road lanes", () => {
  it("uses stable, different positions across the roadway without shifting turns or off-road legs", () => {
    const points: [number, number][] = [[0, -4], [0, 0], [60, 0], [60, 30]];
    const paths = Array.from({ length: 10 }, (_, who) => pedestrianLanes(points, [0, 5, 1.5], who + 1));
    expect(new Set(paths.map(p => p[3][1])).size).toBeGreaterThan(7);
    expect(paths[0]).toEqual(pedestrianLanes(points, [0, 5, 1.5], 1));
    for (const p of paths) {
      expect(p.slice(0, 2)).toEqual(points.slice(0, 2));
      expect(p[6]).toEqual(points[2]);
      expect(p.at(-1)).toEqual(points.at(-1));
      expect(Math.abs(p[3][1])).toBeLessThan(2.5);
      expect(Math.abs(p[8][0] - 60)).toBeLessThan(0.75);
    }
  });
  it("leaves unpaved legs and zero-length steps alone", () => {
    expect(pedestrianLanes([[0, 0], [0, 0], [10, 4]], [5, 0], 10)).toEqual([[0, 0], [10, 4]]);
  });
});
