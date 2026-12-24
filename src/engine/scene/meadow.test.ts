import { describe, expect, it, vi } from "vitest";
import { PAGE_SIZE } from "../bake/terrarium";
import { EXAGGERATION } from "../terrain/terrain";
import { MeadowPatchCache } from "./meadow";

const x = 512 * 1000, y = 512 * 800;
const page = { x: 1000, y: 800, z: 11, key: 1, cpu: null };

describe("near meadow geometry", () => {
  it("reuses relief on turns and refreshes it when the source changes", () => {
    const cache = new MeadowPatchCache();
    const range = vi.fn(() => ({ min: 20, max: 40, z: 11 }));
    const terrain = { groundVersion: 1, ranges: { range } };
    const first = cache.get(x, y, page, terrain)!;
    expect(cache.get(x, y, page, terrain)).toBe(first);
    expect(range).toHaveBeenCalledTimes(1);
    expect(first.mid).toBe(30);
    expect(first.radius).toBe(Math.hypot(first.tile.radius, 10) + 2);
    range.mockReturnValue({ min: 30, max: 50, z: 11 });
    const next = cache.get(x, y, { ...page, key: 2 }, terrain)!;
    expect(next.tile).toBe(first.tile);
    expect(next.mid).toBe(40);
    expect(range).toHaveBeenCalledTimes(2);
  });

  it("tracks in-place height repairs and CPU eviction without retaining stale bounds", () => {
    const cache = new MeadowPatchCache();
    const terrain = { groundVersion: 1, ranges: { range: () => ({ min: 20, max: 40, z: 11 }) } };
    const cpu = new Float32Array(PAGE_SIZE ** 2).fill(10);
    const precise = { ...page, cpu };
    const first = cache.get(x, y, precise, terrain)!;
    expect(first.mid).toBe(10 * EXAGGERATION);
    cpu.fill(15);
    terrain.groundVersion++;
    expect(cache.get(x, y, precise, terrain)!.mid).toBe(15 * EXAGGERATION);
    const coarse = cache.get(x, y, page, terrain)!;
    expect(coarse.tile).toBe(first.tile);
    expect(coarse.mid).toBe(30);
    expect(cache.get(x, y, precise, terrain)!.mid).toBe(15 * EXAGGERATION);
  });

  it("handles window collisions without using another patch's frame", () => {
    const cache = new MeadowPatchCache();
    const terrain = { groundVersion: 1, ranges: { range: () => ({ min: 0, max: 0, z: 11 }) } };
    const first = cache.get(x, y, page, terrain)!;
    expect(cache.get(x + 64, y, page, terrain)!.tile.centre).not.toEqual(first.tile.centre);
    expect(cache.get(x, y, page, terrain)!.tile).toEqual(first.tile);
  });
});
