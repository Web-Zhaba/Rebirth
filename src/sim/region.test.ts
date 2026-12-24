import { describe, expect, it, vi } from "vitest";
import { Handler, type Storage } from "./handler";
import type { FromWorker } from "./protocol";
import { makeRegion, type Region } from "./region";
import { parseSave } from "./save";
import { savedRegion } from "./saveMigrations";
import type { City, SaveV4 } from "./types";

const now = 1_800_000_000_000;
const city: City = { lng: 179.99, lat: 50, foundedAt: now, name: "Дом" };

describe("the settlement region", () => {
  it("uses rolling geography at the antimeridian and creates both forms in a dry region", async () => {
    const land = vi.fn((_lng: number, _lat: number) => true);
    const region = await makeRegion(city, land);
    expect(region.neighbors).toHaveLength(3);
    expect(land).toHaveBeenCalledTimes(3);
    expect(region.neighbors.map((n) => n.form)).toEqual(["monarchy", "republic", "republic"]);
    expect(region.neighbors.map((n) => n.population)).toEqual([28, 90, 180]);
    const positions = land.mock.calls;
    expect((await makeRegion(city, () => true)).neighbors.some(({ lng }) => lng < -179)).toBe(true);
    expect(positions.every(([lng, lat]) => lng >= -180 && lng < 180 && Math.abs(50 - lat) < 0.3)).toBe(true);
    expect(await makeRegion({ ...city, name: "Дом после переименования" } as City, land)).toEqual(region);
  });

  it("skips unsuitable sites and an empty survey stays a legitimate region", async () => {
    const land = vi.fn(() => false).mockReturnValueOnce(false).mockReturnValueOnce(true);
    const region = await makeRegion(city, land);
    expect(region.neighbors.map((n) => n.id)).toEqual(["neighbor-2"]);
    const empty = await makeRegion(city, () => false);
    expect(savedRegion(empty)).toEqual({ neighbors: [] });
    expect(land).toHaveBeenCalledTimes(9);
  });

  it("does not mistake a failed map sample for a water tile", async () => {
    const land = vi.fn(() => true).mockImplementationOnce(() => { throw new Error("offline"); });
    await expect(makeRegion(city, land)).rejects.toThrow("offline");
    expect(await makeRegion(city, land)).toEqual(await makeRegion(city, () => true));
  });

  it("keeps usable entries but drops duplicate IDs, duplicate points and malformed entries", async () => {
    const [n] = (await makeRegion(city, () => true)).neighbors;
    const broken = [
      { ...n, lat: Infinity, id: "fake" },
      { ...n, name: new Array(2), id: "empty" },
      { ...n, form: "unknown", id: "form" },
      { ...n, lat: n.lat + 0.1 },
      { ...n, id: "same-point" },
    ];
    expect(savedRegion({ neighbors: [n, ...broken] })).toEqual({ neighbors: [n] });
    expect(savedRegion({ neighbors: broken.slice(0, 3) })).toBeUndefined();
  });

  it("opens a legacy save, publishes the survey once and reuses it on reload", async () => {
    let save: SaveV4 | null = null;
    const messages: FromWorker[] = [];
    const storage: Storage = {
      async get() { return save; },
      async put(next) { save = structuredClone(next); },
      async clear() { save = null; },
    };
    const handler = () => new Handler(storage, (m) => messages.push(m));
    await handler().handle({ t: "found", city, now, elevation: 5 });
    const old = parseSave(save, now);
    expect(old?.sim.region).toBeUndefined();

    let finish!: (region: Region) => void;
    const survey = vi.fn(() => new Promise<Region>((resolve) => { finish = resolve; }));
    const withSurvey = () => new Handler(storage, (m) => messages.push(m), undefined, undefined, undefined, undefined, survey);
    const existing = withSurvey();
    await existing.handle({ t: "load", now, legacy: null });
    expect([...messages].reverse().find((m) => m.t === "loaded")?.save?.sim.region).toBeUndefined();
    const region = await makeRegion(city, () => true);
    finish(region);
    await existing.idle();
    expect([...messages].reverse().find((m) => m.t === "snapshot")?.sim.region).toEqual(region);
    expect(parseSave(save, now)?.sim.region).toEqual(region);

    await withSurvey().handle({ t: "load", now, legacy: null });
    expect([...messages].reverse().find((m) => m.t === "loaded")?.save?.sim.region).toEqual(region);
    expect(survey).toHaveBeenCalledTimes(1);
  });

  it("ignores an older town's survey when a new load owns the worker", async () => {
    let stored: SaveV4 | null = null;
    const pending: ((r: Region) => void)[] = [];
    const storage: Storage = {
      get: async () => stored,
      put: async (s) => { stored = structuredClone(s); },
      clear: async () => { stored = null; },
    };
    const messages: FromWorker[] = [];
    const h = new Handler(storage, (m) => messages.push(m), undefined, undefined, undefined, undefined,
      () => new Promise<Region>((r) => { pending.push(r); }));
    await h.handle({ t: "found", city, now, elevation: 5 });
    const newCity = { ...city, lng: 37, name: "Новый город" };
    stored = { ...parseSave(stored, now)!, city: newCity };
    await h.handle({ t: "load", now, legacy: null });
    expect(pending).toHaveLength(2);
    pending[0](await makeRegion(city, () => true));
    await Promise.resolve();
    await Promise.resolve();
    expect(messages.some((m) => m.t === "snapshot" && m.sim.region)).toBe(false);
    const region = await makeRegion(newCity, () => true);
    pending[1](region);
    await h.idle();
    expect(parseSave(stored, now)?.city).toEqual(newCity);
    expect(parseSave(stored, now)?.sim.region).toEqual(region);
  });

  it("does not recreate a save if an outstanding survey completes while clearing storage", async () => {
    let finish!: (region: Region) => void;
    let clearing!: () => void;
    const survey = () => new Promise<Region>((resolve) => { finish = resolve; });
    const storage: Storage = {
      get: async () => null,
      put: vi.fn(async () => {}),
      clear: () => new Promise<void>((resolve) => { clearing = resolve; }),
    };
    const handler = new Handler(storage, () => {}, undefined, undefined, undefined, undefined, survey);
    await handler.handle({ t: "found", city, now, elevation: 5 });
    const reset = handler.handle({ t: "reset" });
    await Promise.resolve();
    finish(await makeRegion(city, () => true));
    await Promise.resolve();
    clearing();
    await reset;
    expect(storage.put).toHaveBeenCalledTimes(1);
  });
});
