import { describe, expect, it } from "vitest";
import { TREE_SCATTER_PAD, treeScatterUv } from "./forestScatterPosition";

describe("tree scatter position", () => {
  it("breaks up the sampling cells along each axis, including the sparse LOD subsets", () => {
    for (const [i, j] of [[5, 6], [8, 10], [8, 12]]) {
      const centre = treeScatterUv(i, j, 32, 0.5, 0.5);
      const dx = treeScatterUv(i, j, 32, 0, 0.5);
      const dy = treeScatterUv(i, j, 32, 0.5, 0.99);
      expect(centre).toEqual([(i + 0.5) / 32, (j + 0.5) / 32]);
      expect(dx[0] * 32).toBeLessThan(i);
      expect(dx[1]).toBe(centre[1]);
      expect(dy[1] * 32).toBeGreaterThan(j + 1);
      expect(dy[0]).toBe(centre[0]);
    }
    expect(treeScatterUv(8, 8, 32, 0, 0)[0]).toBeLessThan(treeScatterUv(8, 9, 32, 0, 0)[0]);
  });

  it("reflects into the tile without clamping a line of trees against its borders", () => {
    expect(treeScatterUv(0, 0, 8, 0, 0)).toEqual([1.375 / 8, 1.375 / 8]);
    expect(treeScatterUv(0, 0, 8, 0.2, 0.2)[0]).toBeGreaterThan(0);
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
      for (const r of [0, 0.01, 0.5, 0.99]) {
        const [u, v] = treeScatterUv(i, j, 8, r, 1 - r);
        expect(u).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        expect(Math.max(Math.abs(u * 8 - i), Math.abs(v * 8 - j))).toBeLessThan(TREE_SCATTER_PAD);
      }
    }
  });
});
