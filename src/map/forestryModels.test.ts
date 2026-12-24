import { describe, expect, it } from "vitest";
import { buildForestryModel } from "./forestryModels";

describe("forestryModels", () => {
  it("leaves a single stable snag above the ground after a burn", () => {
    const make = () => buildForestryModel(50, 40, 4, "burned", 19, () => 10);
    const tree = make();
    expect(tree).toEqual(make());
    expect(tree.positions.every(Number.isFinite)).toBe(true);
    expect(Math.max(...tree.positions.filter((_, i) => i % 3 === 2))).toBeGreaterThan(13);
    expect(Math.max(...tree.indices)).toBeLessThan(tree.positions.length / 3);
    expect(tree.colors.length).toBe(tree.normals.length);
  });

  it("builds valid indexed meshes for felled coupes and saplings seated on sloped terrain", () => {
    const ground = (x: number, y: number) => 12 + x * 0.05 - y * 0.02;

    const felled = buildForestryModel(50, 40, 9.5, "felled", 12345, ground);
    expect(felled.positions.length).toBeGreaterThan(0);
    expect(felled.indices.length).toBeGreaterThan(0);
    expect(felled.positions.length % 3).toBe(0);
    expect(felled.normals.length).toBe(felled.positions.length);
    expect(felled.colors.length).toBe(felled.positions.length);
    for (const v of felled.positions) expect(Number.isFinite(v)).toBe(true);
    const maxVertFelled = felled.positions.length / 3;
    for (const idx of felled.indices) expect(idx).toBeLessThan(maxVertFelled);

    const sapling = buildForestryModel(50, 40, 9.5, "sapling", 12345, ground);
    expect(sapling.positions.length).toBeGreaterThan(0);
    expect(sapling.indices.length).toBeGreaterThan(0);
    expect(sapling.positions.length % 3).toBe(0);
    const maxVertSapling = sapling.positions.length / 3;
    for (const idx of sapling.indices) expect(idx).toBeLessThan(maxVertSapling);
  });
});
