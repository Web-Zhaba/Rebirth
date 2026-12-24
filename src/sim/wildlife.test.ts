import { describe, expect, it } from "vitest";
import { BIOMES } from "../world/biomeCatalog";
import { ANIMALS, BIOME_ANIMALS } from "../world/wildlifeCatalog";
import { advanceWildlife, isWildlifeGround, restoreWildlife } from "./wildlife";
import { makeWildland, restoreWildland, WILD_SIDE } from "./wildland";

const gameMinutes = 100;
const meadow = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(2), true);
const world = {
  buildings: {},
  wildland: meadow,
  gameMinutes,
  weather: { site: { seed: 163, biome: "broadleaf" } },
} as unknown as Parameters<typeof advanceWildlife>[0];

describe("biome wildlife", () => {
  it("has a peaceful and hostile species in all catalogued biomes", () => {
    for (const { key } of BIOMES) {
      const [peaceful, hostile] = BIOME_ANIMALS[key];
      expect(ANIMALS[peaceful].hostile).toBe(false);
      expect(ANIMALS[hostile].hostile).toBe(true);
    }
  });

  it("spawns deterministically on surveyed land and round-trips the live herd", () => {
    const animals = advanceWildlife(world);
    expect(animals.length).toBe(64);
    expect(advanceWildlife(world)).toEqual(animals);
    expect(restoreWildlife(JSON.parse(JSON.stringify(animals)))).toEqual(animals);
    expect(animals.every(a => isWildlifeGround(world, a.x, a.y))).toBe(true);
    expect(advanceWildlife({ ...world, wildland: undefined })).toEqual([]);
  });

  it("does not mistake surveyed sea for barren land or for open forage", () => {
    const rock = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(3), true);
    expect(isWildlifeGround({ ...world, wildland: restoreWildland(rock.cover, rock.open, rock.barren) }, 0, 0)).toBe(true);
    expect(isWildlifeGround({ ...world, wildland: makeWildland(new Uint8Array(WILD_SIDE ** 2), true) }, 0, 0)).toBe(false);
  });

  it("flees from hunters when peaceful, leaves hostile charge to combat, and honors the respawn cooldown", () => {
    const wildlife = advanceWildlife(world);
    const deer = wildlife.find(a => a.kind === "deer")!;
    const wolf = wildlife.find(a => a.kind === "wolf")!;
    const next = advanceWildlife({ ...world, wildlife }, [
      { x: deer.x + 3, y: deer.y }, { x: wolf.x + 6, y: wolf.y },
    ]);
    expect(next.find(a => a.id === deer.id)).toMatchObject({ state: "flee" });
    expect(next.find(a => a.id === deer.id)!.x).toBeLessThan(deer.x);
    expect(next.find(a => a.id === wolf.id)?.state).not.toBe("charge");
    const wildlifeTaken = { [deer.id]: gameMinutes + 20 };
    const after = advanceWildlife({ ...world, wildlife, wildlifeTaken });
    expect(after.some(a => a.id === deer.id)).toBe(false);
    expect(advanceWildlife({ ...world, wildlife: after, wildlifeTaken, gameMinutes: gameMinutes + 20 }).find(a => a.id === deer.id)).toEqual(deer);
  });
});
