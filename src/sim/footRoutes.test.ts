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
