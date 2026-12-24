import { describe, expect, it } from "vitest";
import { foodPatch, foodPatches, forageFuel, type ForageWorld } from "./forage";
import { makeWildland, restoreWildland, WILD_SIDE } from "./wildland";
import { emptyWeather } from "./weather";
import { DAY_MIN } from "./time";

function world(kind: "tundra" | "taiga" | "desert", cell: number): ForageWorld {
  const wildland = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(cell), true);
  const empty = emptyWeather();
  return { gameMinutes: 12 * DAY_MIN, wildland, clearings: [], buildings: {}, fieldPatches: [],
    weather: { ...empty, now: { ...empty.now, temp: 12 }, site: { lat: 60, lng: 25, elev: 0, seed: 777, phase: 0, biome: kind } } };
}

describe("wild food habitats", () => {
  it("finds cloudberries in surveyed tundra meadow, not on ice or in desert", () => {
    const open = world("tundra", 2);
    const picks = [...foodPatches(open, 0, 0, 80)];
    expect(picks.length).toBeGreaterThan(0);
    expect(new Set(picks.map(p => p.kind))).toEqual(new Set(["cloudberries"]));
    expect([...foodPatches(world("tundra", 0), 0, 0, 80)]).toEqual([]);
    expect([...foodPatches(world("desert", 2), 0, 0, 80)]).toEqual([]);
    const recovered = restoreWildland(open.wildland!.cover, open.wildland!.open);
    expect([...foodPatches({ ...open, wildland: recovered }, 0, 0, 80)]).toEqual(picks);
  });

  it("hides harvested food until its regrowth day, and scales camp yield for sparse patches", () => {
    const stand = world("taiga", 1);
    const first = foodPatches(stand, 0, 0, 80).next().value!;
    const depleted = { ...stand, forageUntil: { [first.id]: 16 } };
    expect(foodPatch(depleted, first.id)).toBeNull();
    expect(foodPatch({ ...depleted, gameMinutes: 16 * DAY_MIN }, first.id)).toEqual(first);
    expect(forageFuel(stand, { lot: { cx: first.x, cy: first.y } }, 1)).toBe(.25);
    expect(forageFuel(depleted, { lot: { cx: first.x, cy: first.y } }, 1)).toBe(0);
    expect(forageFuel({ ...stand, wildland: undefined }, { lot: { cx: first.x, cy: first.y } }, 150)).toBe(0);
  });
});
