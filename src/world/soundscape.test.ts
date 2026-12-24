import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFrame } from "./frame";
import { tileToLngLat } from "./mercator";
import { NATURE_MAXZOOM } from "./nature";
import { sampleSoundscape } from "./soundscape";
import * as terrain from "./terrain";
import * as tiles from "./tiles";

const extent = 4096;
const [lng, lat] = tileToLngLat(NATURE_MAXZOOM, 2184.5, 1388.5);
const frame = makeFrame(lat, lng);
const shore = extent / 2;
function box(cls: string, left = 0): tiles.Poly {
  return { cls, sub: "", bbox: [left, 0, extent, extent], rings: [[left, 0, extent, 0, extent, extent, left, extent]] };
}
const woods: tiles.LandTile = { known: true, extent, land: [box("wood")], water: [] };

describe("nature soundscape", () => {
  beforeEach(() => {
    vi.spyOn(terrain, "terrainAt").mockResolvedValue({ elevation: 2510, slope: 28 });
    vi.spyOn(tiles, "getLandTile").mockResolvedValue(woods);
  });
  afterEach(() => vi.restoreAllMocks());

  it("uses one DEM sample and one request per land tile", async () => {
    expect(await sampleSoundscape(lng, lat)).toEqual({ elevation: 2510, slope: 28, coast: 0, forest: 1, water: 0 });
    expect(terrain.terrainAt).toHaveBeenCalledTimes(1);
    expect(tiles.getLandTile).toHaveBeenCalledTimes(1);
  });

  it("fades from either side of the beach and suppresses trees over water", async () => {
    vi.mocked(tiles.getLandTile).mockResolvedValue({ ...woods, water: [box("ocean", shore)] });
    const at = (east: number) => sampleSoundscape(...frame.toLngLat(east, 0));
    for (const sign of [-1, 1]) {
      expect((await at(sign * 240)).coast).toBe(1);
      expect((await at(sign * 380)).coast).toBeCloseTo(2 / 3);
      expect((await at(sign * 565)).coast).toBe(0);
    }
    expect((await at(0)).forest).toBeGreaterThan(0.3);
    expect(await at(380)).toMatchObject({ water: 1, forest: 0 });
  });

  it.each(["lake", "river", "pond"])("ignores a %s shore for surf", async cls => {
    vi.mocked(tiles.getLandTile).mockResolvedValue({ ...woods, water: [box(cls, shore)] });
    const sample = await sampleSoundscape(lng, lat);
    expect(sample.water).toBeGreaterThan(0.3);
    expect(sample.coast).toBe(0);
  });

  it("does not mistake missing tiles or seams in open water for land", async () => {
    const ocean = { ...woods, water: [box("ocean")] };
    vi.mocked(tiles.getLandTile).mockImplementation(async x => x === 0 ? { extent, water: [], land: [] } : ocean);
    expect(await sampleSoundscape(179.99999, 0)).toMatchObject({ coast: 0, water: 1, forest: 0 });
    expect(tiles.getLandTile).toHaveBeenCalledTimes(4);
    vi.mocked(tiles.getLandTile).mockResolvedValue(ocean);
    expect((await sampleSoundscape(179.99999, 0)).coast).toBe(0);
    vi.mocked(tiles.getLandTile).mockImplementation(async x => x === 0 ? woods : ocean);
    expect((await sampleSoundscape(179.99999, 0)).coast).toBe(1);
  });

  it("avoids polar requests and lets the caller retry a network failure", async () => {
    expect((await sampleSoundscape(0, 89)).coast).toBe(0);
    expect(tiles.getLandTile).not.toHaveBeenCalled();
    expect(terrain.terrainAt).not.toHaveBeenCalled();
    vi.mocked(tiles.getLandTile).mockRejectedValue(new Error("network"));
    await expect(sampleSoundscape(lng, lat)).rejects.toThrow("network");
  });
});
