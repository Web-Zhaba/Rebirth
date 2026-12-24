import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFrame } from "./frame";
import { forestGrid, landAt } from "./landcover";
import { locate } from "./mercator";
import { NATURE_MAXZOOM, WATERWAY_ZOOM } from "./nature";
import type { Poly } from "./tiles";
import * as tiles from "./tiles";

const extent = 4096;
function box(cls: string, x: number, y: number, w: number, h: number): Poly {
  return { cls, sub: "", bbox: [x, y, x + w, y + h], rings: [[x, y, x + w, y, x + w, y + h, x, y + h]] };
}
const woods = box("wood", 0, 0, extent, extent);

describe("forest survey", () => {
  beforeEach(() => {
    vi.spyOn(tiles, "getLandTile").mockResolvedValue({ extent, land: [woods], water: [] });
    vi.spyOn(tiles, "getWaterwayTile").mockResolvedValue({ extent, lines: [] });
  });

  afterEach(() => vi.restoreAllMocks());

  it("does not mistake missing coarse land or fine waterway tiles for a dry building site", async () => {
    await expect(landAt(12, 50, true)).rejects.toThrow("Missing land survey");
    vi.mocked(tiles.getLandTile).mockResolvedValue({ known:true, extent, land:[], water:[] });
    await expect(landAt(12, 50, true)).rejects.toThrow("Missing waterway survey");
    vi.mocked(tiles.getWaterwayTile).mockResolvedValue({ known:true, extent, lines:[] });
    await expect(landAt(12, 50, true)).resolves.toBe("meadow");
  });

  it("matches point lookup including polygon holes, land priority, rivers and water, sampling each tile once", async () => {
    const lat = 50.03, lng = 12.037;
    const frame = makeFrame(lat, lng);
    const land = locate(lng, lat, NATURE_MAXZOOM);
    const x = land.u * extent, y = land.v * extent;
    const hole = box("rock", x - 40, y - 25, 16, 44);
    vi.mocked(tiles.getLandTile).mockResolvedValue({
      extent,
      land: [box("sand", x + 17, y - 20, 32, 34), { ...woods, rings: [...woods.rings, ...hole.rings] }],
      water: [box("water", x - 8, y + 11, 55, 16)],
    });
    const river = locate(lng, lat, WATERWAY_ZOOM).u * extent;
    vi.mocked(tiles.getWaterwayTile).mockResolvedValue({ extent, lines: [{ cls: "stream", bbox: [river, 0, river, extent], pts: [river, 0, river, extent] }] });
    const grid = await forestGrid(frame, 17, 8);
    expect(tiles.getLandTile).toHaveBeenCalledTimes(1);
    expect(tiles.getWaterwayTile).toHaveBeenCalledTimes(1);
    expect(grid.includes(0) && grid.includes(1)).toBe(true);
    for (let i = 0; i < grid.length; i++) {
      const [a, b] = frame.toLngLat((i % 17 - 8) * 8, (Math.floor(i / 17) - 8) * 8);
      expect(grid[i]).toBe(Number(await landAt(a, b) === "forest"));
    }
  });

  it("deduplicates across the antimeridian and skips waterway requests for bare tiles", async () => {
    const frame = makeFrame(0, 179.99999);
    vi.mocked(tiles.getLandTile).mockImplementation(async x => ({ extent, land: x === 0 ? [] : [woods], water: [] }));
    const grid = await forestGrid(frame, 193, 8);
    expect(tiles.getLandTile).toHaveBeenCalledTimes(4);
    expect(tiles.getWaterwayTile).toHaveBeenCalledTimes(2);
    expect(grid[0]).toBe(1);
    expect(grid[192]).toBe(0);
  });

  it("keeps barren habitat distinct from underwater cells during wildlife surveys", async () => {
    const frame = makeFrame(50.03, 12.037);
    vi.mocked(tiles.getLandTile).mockResolvedValue({
      extent, land: [box("sand", 0, 0, extent, extent)], water: [],
    });
    const river = locate(12.037, 50.03, WATERWAY_ZOOM).u * extent;
    vi.mocked(tiles.getWaterwayTile).mockResolvedValue({
      extent, lines: [{ cls: "stream", bbox: [river, 0, river, extent], pts: [river, 0, river, extent] }],
    });
    const grid = await forestGrid(frame, 17, 8, true);
    expect(grid[8 * 17 + 8]).toBe(0);
    expect(grid[8 * 17 + 12]).toBe(3);
    expect(grid.includes(2)).toBe(false);
  });

  it("limits high-latitude requests and fails closed on a missing river tile", async () => {
    await forestGrid(makeFrame(84, 0), 193, 8);
    expect(vi.mocked(tiles.getWaterwayTile).mock.calls.length).toBeLessThanOrEqual(16);
    vi.mocked(tiles.getWaterwayTile).mockRejectedValue(new Error("network"));
    await expect(forestGrid(makeFrame(10, 0), 193, 8)).rejects.toThrow("network");
  });
});
