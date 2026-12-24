import { describe, expect, it } from "vitest";
import { drySegment, riverBridge, type Point } from "./regionalTiles";

const polygon: Point[] = [[-3, -40], [3, -40], [3, 40], [-3, 40], [-3, -40]];
const area = (kind: string) => ({
  kind, rings: [polygon], flat: [polygon.flat()], box: [-3, -40, 3, 40] as [number, number, number, number],
});
const link: Point[] = [[-10, 0], [10, 0]];
const river = { areas: [area("river")], rivers: [] };

describe("region road hydrology", () => {
  it("allows a verified crossing only between dry banks of a short river", () => {
    expect(riverBridge(link, river, 1)).toBe(true);
    expect(drySegment(link[0], link[1], river)).toBe(false);
    expect(riverBridge(link, { areas: [area("lake")], rivers: [] }, 1)).toBe(false);
    expect(riverBridge(link, { areas: [area("ocean")], rivers: [] }, 1)).toBe(false);
    expect(riverBridge([[-10, 0], [1, 0]], river, 1)).toBe(false);
    expect(riverBridge([[1, 0], [10, 0]], river, 1)).toBe(false);
    expect(riverBridge(link, river, 10)).toBe(false);
    expect(riverBridge(link, { areas: [], rivers: [] }, 1)).toBe(false);
  });

  it("admits a mapped line river only when the bridge actually crosses it", () => {
    const hydro = { areas: [], rivers: [[[0, -7], [0, 7]]] as [Point, Point][] };
    expect(riverBridge(link, hydro, 1)).toBe(true);
    expect(riverBridge([[0, -8], [0, 8]], hydro, 1)).toBe(false);
    expect(drySegment([0, -8], [0, 8], hydro)).toBe(false);
    expect(drySegment([-10, 0], [-7, 0], hydro)).toBe(true);
  });
});
