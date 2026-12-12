import { beforeAll, describe, expect, it } from "vitest";
import png from "../../world/biomes.png?inline";
import { biomeId, decodeBiomeMap, type BiomeMap } from "../../world/biomes";
import { SPECIES } from "../../world/trees";
import { lngLatToTile } from "../geo/mercator";
import { gpuProfiles, tileForest } from "./forestProfiles";
import { SCATTER_ZOOM } from "./forestTiles";

let map: BiomeMap;
beforeAll(async () => { map = await decodeBiomeMap(await (await fetch(png)).arrayBuffer()); });

function at(lng: number, lat: number) {
  const tile = lngLatToTile(lng, lat, SCATTER_ZOOM);
  return tileForest(map, Math.floor(tile.x), Math.floor(tile.y));
}

describe("forest ecotones", () => {
  it("thins the forest across the Yamal treeline, with only dwarf species on open tundra", () => {
    const forest = at(70, 65);
    const transition = at(70, 66.41);
    const tundra = at(70, 70);
    expect(forest.id).toBe(biomeId("taiga"));
    expect(tundra.id).toBe(biomeId("tundra"));
    expect(transition.density).toBeGreaterThan(tundra.density);
    expect(transition.density).toBeLessThan(forest.density);
    expect(transition.openDensity).toBeGreaterThan(0);
    expect(transition.openDensity).toBeLessThan(tundra.openDensity);
    expect(transition.kinds).toEqual(expect.arrayContaining([...forest.kinds, ...tundra.kinds]));
    expect(forest.openDensity).toBe(0);
    expect(gpuProfiles[tundra.id].kinds.map((k) => SPECIES[k]).sort()).toEqual(["dwarfBirch", "dwarfWillow"]);
    expect(at(0, -82).density).toBe(0);
  });

  it("gives adjacent jobs identical IDs and weights all along their shared edge", () => {
    const tile = lngLatToTile(70, 66.41, SCATTER_ZOOM);
    const x = Math.floor(tile.x), y = Math.floor(tile.y);
    const west = tileForest(map, x, y).corners!;
    const east = tileForest(map, x + 1, y).corners!;
    for (const i of [0, 2, 4, 6]) expect(west[i + 1]).toBe(east[i]);
  });
});
