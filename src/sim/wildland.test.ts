import { describe, expect, it, vi } from "vitest";
import { Handler, toSnapshot, type Storage, type WoodlandSampler } from "./handler";
import { parseSave } from "./save";
import { savedWildland } from "./saveMigrations";
import type { SaveV4 } from "./types";
import { isWildForest, makeWildland, wildCandidates, WILD_SIDE, type Wildland } from "./wildland";

const city = { name: "Woodland", lat: 50, lng: 14, foundedAt: 1800000000000 };
const now = city.foundedAt;
const cells = () => new Uint8Array(WILD_SIDE * WILD_SIDE);
const woods = makeWildland(cells().fill(1));

function setup(sample: WoodlandSampler, initial?: SaveV4) {
  let saved = initial;
  const storage: Storage = {
    get: async () => saved,
    put: async (s) => { saved = s; },
    clear: async () => { saved = undefined; },
  };
  return { handler: new Handler(storage, () => {}, undefined, undefined, async () => "broadleaf", sample), get: () => saved };
}

describe("wild woodland without logging sites", () => {
  it("stores bounded coverage, reindexes saves and selects a deterministic bounded set of candidates", () => {
    expect(JSON.stringify(woods).length).toBeLessThan(11000);
    const cover = savedWildland({ ...woods, seeds: [99999999] });
    expect(cover).toEqual(woods);
    const selected = wildCandidates(woods, 530);
    expect(selected).toHaveLength(24);
    expect(new Set(selected.map(p => p.join(","))).size).toBe(24);
    expect(wildCandidates(cover, 530)).toEqual(selected);
    expect(wildCandidates(cover, 168)).not.toEqual(selected);
    expect(selected.every(([x, y]) => isWildForest(cover, x, y))).toBe(true);
    expect(isWildForest(cover, 769, 0)).toBe(false);
    expect(isWildForest(cover, NaN, 0)).toBe(false);
    expect(savedWildland({ cover: "not a map" })).toBeUndefined();
    expect(wildCandidates(undefined, 2)).toEqual([]);
  });

  it("keeps a single isolated stand and declines dry land", () => {
    const data = cells();
    data[0] = 1;
    data[data.length - 1] = 1;
    const coverage = makeWildland(data);
    expect(wildCandidates(coverage, 0)).toEqual([[-768, -768], [768, 768]]);
    expect(isWildForest(coverage, 0, 0)).toBe(false);
    expect(isWildForest(coverage, 768, 768)).toBe(true);
  });

  it("does not block founding, preserves intervening ticks and reuses the saved survey off the main thread", async () => {
    let finish!: (s: Wildland) => void;
    const town = setup(() => new Promise(resolve => { finish = resolve; }));
    await town.handler.handle({ t: "found", city, now });
    expect(town.get()?.sim.wildland).toBeUndefined();
    town.handler.tick(now + 10000);
    const completeSurvey = makeWildland(cells().fill(1), true);
    finish(completeSurvey);
    await town.handler.idle();
    const saved = town.get()!;
    expect(saved.sim.gameMinutes).toBeGreaterThan(0);
    expect(saved.sim.wildland).toEqual(completeSurvey);
    expect(saved.sim.wildlife?.length).toBe(64);
    expect(toSnapshot(saved.sim).wildland).toEqual(completeSurvey);
    const sample = vi.fn(async () => completeSurvey);
    const reused = setup(sample, saved);
    await reused.handler.handle({ t: "load", now, legacy: null });
    await reused.handler.idle();
    expect(sample).not.toHaveBeenCalled();
    const old = setup(sample, { ...saved, sim: { ...saved.sim, wildland: woods, wildlife: undefined } });
    await old.handler.handle({ t: "load", now, legacy: null });
    await old.handler.idle();
    expect(sample).toHaveBeenCalledOnce();
    expect(old.get()?.sim.wildland).toEqual(completeSurvey);
    const patch = { id: 1, x: 8, y: 8, r: 4, phase: "depleted", at: 0, progress: 0, buildingId: 0, burned: true, kind: "forestry" };
    const roundtrip = parseSave({ ...saved, sim: { ...saved.sim, fieldPatches: [patch, { ...patch, id: 2, kind: "fishing" }] } }, now)!;
    expect(roundtrip.sim.fieldPatches).toEqual([patch]);
  });

  it("skips failed surveys, retries a legacy town on load and ignores an in-flight result after reset", async () => {
    const town = setup(async () => { throw new Error("offline"); });
    await town.handler.handle({ t: "found", city, now });
    await town.handler.idle();
    expect(town.get()?.sim.wildland).toBeUndefined();
    const retry = setup(async () => woods, town.get());
    await retry.handler.handle({ t: "load", now, legacy: null });
    await retry.handler.idle();
    expect(retry.get()?.sim.wildland).toEqual(woods);
    let finish!: (s: Wildland) => void;
    const stale = setup(() => new Promise(resolve => { finish = resolve; }));
    await stale.handler.handle({ t: "found", city, now });
    await stale.handler.handle({ t: "reset" });
    const completeSurvey = makeWildland(cells().fill(1), true);
    finish(completeSurvey);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(stale.get()).toBeUndefined();
  });
});
