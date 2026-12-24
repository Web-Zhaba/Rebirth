import { describe, expect, it } from "vitest";
import { BIOMES } from "../world/biomeCatalog";
import { ANIMALS, BIOME_ANIMALS } from "../world/wildlifeCatalog";
import { advanceWildlife, isWildlifeGround, restoreWildlife, wildlifeLineClear } from "./wildlife";
import { makeWildland, restoreWildland, WILD_SIDE } from "./wildland";
import { wildlifeStep } from "./hunting";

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
  it("can retreat through and past its home radius, then return after residents leave", () => {
    const deer = { ...advanceWildlife(world).find(a => a.kind === "deer")!, x: 59, y: 0, homeX: 0, homeY: 0, heading: 0 };
    let a=deer;
    for(let i=0;i<16;i++){
      const pursuer={x:a.x-3,y:a.y};
      a=advanceWildlife({...world, gameMinutes:gameMinutes+i*10,wildlife:[a]},[pursuer]).find(b=>b.id===deer.id)!;
      expect(a.state).toBe("flee");
      expect(Math.hypot(a.x-pursuer.x,a.y-pursuer.y)).toBeGreaterThan(3);
      expect(isWildlifeGround(world,a.x,a.y)).toBe(true);
    }
    const escaped=a;
    expect(Math.hypot(escaped.x,escaped.y)).toBeGreaterThan(61);
    for(let i=0;i<240;i++)
      a=advanceWildlife({...world,gameMinutes:gameMinutes+(i+16)*10,wildlife:[a]}).find(b=>b.id===a.id)!;
    expect(Math.hypot(a.x,a.y)).toBeLessThan(61);
    expect(a.state).not.toBe("flee");
  });

  it("uses the nearest resident and escapes from the edge without leaving surveyed terrain", () => {
    const deer = { ...advanceWildlife(world).find(a => a.kind === "deer")!, x: 766,y:0, homeX:700,homeY:0 };
    const near={x:764,y:0}, another={x:750,y:12};
    const a=advanceWildlife({...world,wildlife:[deer]},[another,near]).find(a=>a.id===deer.id)!;
    expect(a.state).toBe("flee");
    expect(Math.hypot(a.x-near.x,a.y-near.y)).toBeGreaterThan(2);
    expect(a.x).toBeLessThanOrEqual(768);
    expect(isWildlifeGround(world,a.x,a.y)).toBe(true);
  });

  it("does not cross narrow footprints that lie between terrain samples", () => {
    const barrier={footprint:[[1.01,-.1],[1.04,-.1],[1.04,.1],[1.01,.1]]};
    const blocked={...world,buildings:{1:barrier} as unknown as typeof world.buildings};
    expect(wildlifeLineClear(blocked,{x:0,y:0},{x:2,y:0})).toBe(false);
    expect(wildlifeLineClear(blocked,{x:0,y:1},{x:2,y:1})).toBe(true);
  });
  it("uses the shared outdoor sample, ignoring dead residents and honoring updated defender positions", () => {
    const deer = { ...advanceWildlife(world).find(a => a.kind === "deer")!, x: 60, y: 0, homeX: 0, homeY: 0, heading: 0 };
    const sampled = [{id:9,x:59,y:0},{id:10,x:250,y:0}];
    const state = {...world,wildlife:[deer],residents:{10:{id:10}}} as unknown as Parameters<typeof wildlifeStep>[0];
    const unchanged = wildlifeStep(state,sampled).wildlife?.find(a=>a.id===deer.id);
    expect(unchanged?.state).not.toBe("flee");
    const moved = wildlifeStep({...state,wildlifeDefense:{10:{x:57,y:0,beast:2,heading:0,homeX:250,homeY:0,phase:"defend"}}},sampled)
      .wildlife?.find(a=>a.id===deer.id);
    expect(moved?.state).toBe("flee");
    expect(moved!.x).toBeGreaterThan(deer.x);
  });
});
