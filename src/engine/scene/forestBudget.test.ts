import { describe, expect, it } from "vitest";
import { DETAIL_SPACING, TREE_SPACING } from "../../world/forestMix";
import { CANDIDATE_BUDGET, DETAIL_BUDGET, TREE_BUDGET, candidateStride, detailGrid, dispatchWidth, fitCandidates, treeGrid, type CandidateJob } from "./forestBudget";
import { forestSlotCaps } from "./forestProfiles";

const job = (dMin: number, grid = 16, keep = 1): CandidateJob => ({ grid, dMin, keep });
const total = (jobs: CandidateJob[]) => jobs.reduce((sum, j) =>
  sum + (j.keep > 0 ? Math.ceil(j.grid / candidateStride(j.keep)) ** 2 : 0), 0);

describe("forest candidate budget", () => {
  it("keeps tree spacing wider than the tripled detail grid across latitudes", () => {
    for (const width of [110, 683, 1223]) {
      expect(Math.abs(treeGrid(width) - width / TREE_SPACING * 1.2)).toBeLessThanOrEqual(0.5);
      for (const spacing of Object.values(DETAIL_SPACING)) {
        expect(Math.abs(detailGrid(width, spacing) - width / spacing * Math.sqrt(3))).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it("can draw the whole tree budget in either distance band within a 32 MiB instance buffer", () => {
    const caps = forestSlotCaps(TREE_BUDGET, DETAIL_BUDGET);
    for (const band of caps.slice(-3, -1)) expect(band).toBeGreaterThanOrEqual(TREE_BUDGET);
    expect(caps.at(-1)).toBeGreaterThanOrEqual(DETAIL_BUDGET);
    expect(caps.reduce((sum, n) => sum + n, 0) * 32).toBeLessThanOrEqual(32 * 1024 ** 2);

    const extCaps = forestSlotCaps(TREE_BUDGET, DETAIL_BUDGET, 6, 65_536);
    for (const band of extCaps.slice(-3, -1)) expect(band).toBeGreaterThanOrEqual(TREE_BUDGET);
    expect(extCaps.at(-1)).toBeGreaterThanOrEqual(DETAIL_BUDGET);
    expect(extCaps.reduce((sum, n) => sum + n, 0) * 32).toBeLessThanOrEqual(32 * 1024 ** 2);
  });

  it("dispatches the dense grid without a nearly empty last row", () => {
    for (const n of [1, 65535, 65536, 131071, Math.ceil(CANDIDATE_BUDGET / 64)]) {
      const x = dispatchWidth(n), y = Math.ceil(n / x);
      expect(x).toBeLessThanOrEqual(65535);
      expect(x * y).toBeGreaterThanOrEqual(n);
      expect(x * y - n).toBeLessThan(y);
    }
  });

  it("uses the coarsest grid that represents the requested density", () => {
    expect([1, 0.251, 0.25, 0.063, 1 / 16].map(candidateStride)).toEqual([1, 1, 2, 2, 4]);
  });

  it("keeps the same cells across stride transitions on a partial grid", () => {
    // Mirror cellRank in forestScatter.wgsl. Each coarser grid owns the lowest ranks.
    function selected(keep: number, stride: number) {
      const cells = [];
      for (let y = 0; y < 37; y += stride) for (let x = 0; x < 37; x += stride) {
        const bits = x | y;
        const r = ((x * 53 + y * 97) % 257) / 257;
        const rank = (bits & 3) === 0 ? r / 16 : (1 + 3 * r) / ((bits & 1) === 0 ? 16 : 4);
        if (rank < keep) cells.push(y * 37 + x);
      }
      return cells;
    }
    let previous = new Set(selected(1, 1));
    for (const keep of [0.251, 0.25, 0.249, 0.1, 0.063, 1 / 16]) {
      const cells = selected(keep, candidateStride(keep));
      expect(cells).toEqual(selected(keep, 1));
      expect(cells.every(cell => previous.has(cell))).toBe(true);
      previous = new Set(cells);
    }
  });

  it("leaves an affordable frame untouched, including partial rows", () => {
    const trees = [job(500, 17, 0.25)];
    const details = [job(200)];
    fitCandidates(trees, details, 81 + 256);
    expect(trees[0].keep).toBe(0.25);
    expect(details[0].keep).toBe(1);
  });

  it("thins distant details before touching trees", () => {
    const trees = [job(5000)];
    const details = [job(20), job(100), job(150)];
    fitCandidates(trees, details, 256 + 256 + 64 + 64);
    expect(trees[0].keep).toBe(1);
    expect(details[0].keep).toBe(1);
    expect(details[1].keep).toBeCloseTo(0.25);
    expect(details[2].keep).toBeCloseTo(1 / 9);
    expect(total(trees) + total(details)).toBeLessThanOrEqual(640);
  });

  it("retains every tree tile when distant trees must thin too", () => {
    const trees = [job(5000), job(10), job(600), job(3000, 17, 0.05)];
    const details = [job(5)];
    fitCandidates(trees, details, 256 + 64 + 16 + 25 + 16);
    expect(trees[1].keep).toBe(1);
    expect(trees[3].keep).toBe(0.05);
    expect(trees.every(t => t.keep > 0)).toBe(true);
    expect(details[0].keep).toBe(1 / 16);
    expect(total(trees) + total(details)).toBeLessThanOrEqual(377);
  });

  it("drops details before trees, keeping the closest tree tiles as a last resort", () => {
    for (const max of [0, 16, 32, 48]) {
      const trees = [job(500), job(10), job(100)];
      const details = [job(5)];
      fitCandidates(trees, details, max);
      expect(details[0].keep).toBe(0);
      expect(trees.filter(t => t.keep > 0).map(t => t.dMin).sort((a, b) => a - b)).toEqual([10, 100, 500].slice(0, max / 16));
      expect(total(trees)).toBeLessThanOrEqual(max);
    }
  });
});
