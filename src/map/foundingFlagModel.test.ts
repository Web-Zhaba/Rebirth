import { describe, expect, it } from "vitest";
import { DEFAULT_FLAG, type FlagDesign } from "../sim/heraldry";
import { buildDustFigureVerts, buildFoundingFlagModel, FLAGPOLE_HEIGHT } from "./foundingFlagModel";

describe("foundingFlagModel", () => {
  it("builds valid finite geometry with non-empty cloth for default and custom flags", () => {
    const custom: FlagDesign = {
      pattern: "quarterly",
      field: "#285347",
      division: "#d29c4c",
      layers: [
        { symbol: "star", color: "#f5e6bd", x: 40, y: 35, size: 30 },
        { symbol: "wheat", color: "#c07a22", x: 110, y: 65, size: 34 },
      ],
    };
    for (const flag of [DEFAULT_FLAG, custom]) {
      const m = buildFoundingFlagModel(0, 0, 12, flag, { phase: 1.5, wind: 0.8, unfurl: 1, zOffset: 0 });
      const verts = m.positions.length / 3;
      expect(verts).toBeGreaterThan(100);
      expect(m.normals.length).toBe(m.positions.length);
      expect(m.colors.length).toBe(m.positions.length);
      expect(m.facade.length).toBe(verts * 4);
      expect(m.indices.length % 3).toBe(0);
      expect(m.positions.every(Number.isFinite)).toBe(true);
      const zMax = Math.max(...m.positions.filter((_, i) => i % 3 === 2));
      expect(zMax).toBeGreaterThan(12 + FLAGPOLE_HEIGHT);
    }
  });

  it("waves the banner vertices over time and lifts with zOffset", () => {
    const a = buildFoundingFlagModel(0, 0, 0, DEFAULT_FLAG, { phase: 0, unfurl: 1, zOffset: 0 });
    const b = buildFoundingFlagModel(0, 0, 0, DEFAULT_FLAG, { phase: 0.7, unfurl: 1, zOffset: 0 });
    const high = buildFoundingFlagModel(0, 0, 0, DEFAULT_FLAG, { phase: 0, unfurl: 0.2, zOffset: 20 });
    expect(a.positions).not.toEqual(b.positions);
    const zMinLow = Math.min(...a.positions.filter((_, i) => i % 3 === 2));
    const zMinHigh = Math.min(...high.positions.filter((_, i) => i % 3 === 2));
    expect(zMinHigh - zMinLow).toBeCloseTo(20, 3);
  });

  it("emits figure vertices for dust bursts and none when finished", () => {
    const active = buildDustFigureVerts([{ x: 0, y: 0, groundZ: 5, progress: 0.35, radius: 8, ring: true }]);
    expect(active.length).toBeGreaterThan(0);
    expect(active.length % 27).toBe(0); // 3 vertices * 9 floats per triangle
    expect(buildDustFigureVerts([{ x: 0, y: 0, groundZ: 5, progress: 1, radius: 8, ring: true }]).length).toBe(0);
  });
});
