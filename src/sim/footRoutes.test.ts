import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import { footRoutes } from "./footRoutes";
import { makeBuilding } from "./growth";
import type { LotCell, TerrainInfo } from "./types";
import { makeWildland, WILD_SIDE } from "./wildland";
import { emptyZones, pointInPolygon, qkey, segmentsIntersect } from "./zones";

const wildland = makeWildland(new Uint8Array(WILD_SIDE * WILD_SIDE).fill(2), true);
const start: LotCell = { key: "1:1:0:0", cx: 0, cy: 0, angle: 0, edge: 1, i: 0, depth: 0, side: 1, block: null };

describe("local foot routes", () => {
  it("detours around a building instead of cutting through its footprint", () => {
    const rect: [number, number][] = [[12, -6], [28, -6], [28, 6], [12, 6]];
    const b = { ...makeBuilding(BUILDINGS.izba, start, start, 1, 0), footprint: rect, state: "active" as const };
    const path = footRoutes({ buildings: { 1: b }, zones: emptyZones(), wildland }).between([0, 0], [40, 0], 150)!;
    expect(path.pts.length).toBeGreaterThan(2);
    expect(path.pts[0]).toEqual([0, 0]);
    expect(path.pts.at(-1)).toEqual([40, 0]);
    for (let i = 1; i < path.pts.length; i++) {
      expect(pointInPolygon(...path.pts[i], rect)).toBe(false);
      for (let j = 0; j < rect.length; j++) {
        expect(segmentsIntersect(path.pts[i - 1], path.pts[i], rect[j], rect[(j + 1) % rect.length])).toBe(false);
      }
    }
  });

  it("refuses a surveyed river, unknown land, and unreasonably long trips", () => {
    const terrain: Record<string, TerrainInfo> = {};
    for (let y = -260; y <= 260; y += 4) terrain[qkey(16, y)] = { land: "water", slope: 0 };
    const routes = footRoutes({ buildings: {}, zones: { ...emptyZones(), terrain }, wildland });
    expect(routes.between([0, 0], [32, 0], 250)).toBeNull();
    expect(routes.between([0, 0], [300, 0], 500)).toBeNull();
    expect(footRoutes({ buildings: {}, zones: emptyZones() }).between([0, 0], [24, 0], 150)).toBeNull();
  });
});

type Pt = [number, number];
const block = (id: number, x: number, y: number, w: number, h: number) => ({
  ...makeBuilding(BUILDINGS.izba, start, start, id, 0), state: "active" as const,
  footprint: [[x, y], [x+w, y], [x+w, y+h], [x, y+h]] as Pt[],
});
const town = { wildland, zones: emptyZones(), buildings: { 1: block(1, 12, -6, 16, 12) } };

describe("both ends of a local foot route", () => {
  it("keeps the original detours and limit at fractional and half-cell positions", () => {
    const routes = footRoutes(town);
    const cases: Pt[][] = [
      [[0.1, -0.9], [12, 8], [36, 8], [40, 1.22]],
      [[-2, -2], [12, 8], [40, 8], [42, 2]],
      [[0, 0], [12, 8], [28, 6]], // end on a corner: contact at the doorway is allowed
    ];
    for (const pts of cases) {
      const first = pts[0], last = pts.at(-1)!;
      const path = routes.between(first, last, 240)!;
      expect(path.pts).toEqual(pts);
      expect(routes.between(last, first, path.metres)).toEqual({ pts: [...pts].reverse(), metres: path.metres });
      expect(routes.between(first, last, path.metres - 1e-8)).toBeNull();
    }
  });

  it("rejects a sealed end in both directions, and opens it after an obstacle is removed", () => {
    const p: Pt = [0, 0], q: Pt = [24, 3];
    expect(footRoutes(town).between(p, q, 240)).toBeNull();
    expect(footRoutes(town).between(q, p, 240)).toBeNull();
    expect(footRoutes({ ...town, buildings: {} }).between(p, q, 240)?.pts).toEqual([p, q]);
  });

  it("keeps a direct route through a gap with no walkable grid centres", () => {
    const narrow = { ...town, buildings: { 1: block(1, -10, -20, 60, 21.9), 2: block(2, -10, 2.1, 60, 20) } };
    expect(footRoutes(narrow).between([4, 2], [23, 2], 19)).toEqual({ pts: [[4, 2], [23, 2]], metres: 19 });
  });
});
