import { DAYS_PER_SEASON, YEAR_DAYS } from "./time";
import { describe, expect, it, vi } from "vitest";
import { advanceTo, BASE_TICK, calendar, daylight, OFFLINE_CAP, TICK_MS } from "./clock";
import { applyDelta, snapshotDelta } from "./delta";
import { Handler, toSnapshot, type Storage } from "./handler";
import { DEFAULT_FLAG, type FlagDesign } from "./heraldry";
import type { FromWorker } from "./protocol";
import { emptyGrowth, seedOf } from "./growth";
import { emptyRoads } from "./roads";
import { emptyZones } from "./zones";
import { migrateLegacy, parseSave } from "./save";
import type { City, RoadGraph, SaveV4, SimState } from "./types";
import { startWeather } from "./weather";

const NOW = 1_800_000_000_000;
const city: City = { name: "Череповец", lat: 59.12, lng: 37.9, foundedAt: NOW - 1000 };
const growth = (now = 0) => emptyGrowth(seedOf(city.foundedAt), now);

// Two connected edges starting at the founding point, plus one isolated edge.
const roadsInProgress = (): RoadGraph => ({
  nodes: {
    1: { id: 1, x: 0, y: 0 },
    2: { id: 2, x: 100, y: 0 },
    3: { id: 3, x: 200, y: 0 },
    4: { id: 4, x: 1000, y: 1000 },
    5: { id: 5, x: 1100, y: 1000 },
  },
  edges: {
    6: { id: 6, a: 1, b: 2, kind: "dirt", length: 100, labor: 120, done: 0 },
    7: { id: 7, a: 2, b: 3, kind: "path", length: 100, labor: 40, done: 0 },
    8: { id: 8, a: 4, b: 5, kind: "path", length: 100, labor: 40, done: 0 },
  },
  nextId: 9,
});

describe("clock", () => {
  it("one-shot equals many increasing calls", () => {
    const start = { realTime: NOW, gameMinutes: 0, roads: roadsInProgress(), zones: emptyZones(), ...growth() };
    let t = NOW;
    let s = start;
    let seed = 7;
    while (t < NOW + 3_600_000) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      t += seed % 5000;
      s = advanceTo(s, t);
    }
    expect(s).toEqual(advanceTo(start, t));
    expect(s.roads.edges[6].done).toBeGreaterThan(0); // construction really ran
  });
  it("runs whole ticks only", () => {
    const s = advanceTo({ realTime: NOW, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...growth() }, NOW + 25_000);
    expect(s).toEqual({ realTime: NOW + 2 * TICK_MS, gameMinutes: 2 * BASE_TICK, roads: emptyRoads(), zones: emptyZones(), ...growth() });
  });
  it("caps offline gap", () => {
    const s = advanceTo({ realTime: NOW, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...growth() }, NOW + 3 * OFFLINE_CAP);
    expect(s.gameMinutes).toBe((OFFLINE_CAP / 1000) * 1);
    expect(s.realTime).toBe(NOW + 3 * OFFLINE_CAP);
  });
  it("calendar start, rollover", () => {
    expect(calendar(0)).toEqual({ year: 1, season: 0, dayOfSeason: 1, dayOfYear: 1, hour: 6, minute: 0 });
    expect(calendar(18 * 60)).toMatchObject({ dayOfSeason: 2, hour: 0, minute: 0 });
    expect(calendar(DAYS_PER_SEASON * 1440)).toMatchObject({ season: 1, dayOfSeason: 1, hour: 6 });
    const y2 = calendar(YEAR_DAYS * 1440);
    expect(y2).toMatchObject({ year: 2, season: 0, dayOfSeason: 1, dayOfYear: 1 });
    expect(calendar((YEAR_DAYS - 1) * 1440)).toMatchObject({ year: 1, season: 3, dayOfSeason: DAYS_PER_SEASON, dayOfYear: YEAR_DAYS });
  });
  it("daylight extremes", () => {
    expect(daylight(0)).toBe(0);
    expect(daylight(3)).toBe(0);
    expect(daylight(12)).toBe(1);
    expect(daylight(23)).toBe(0);
    const dawn = daylight(6);
    expect(dawn).toBeGreaterThan(0);
    expect(dawn).toBeLessThan(1);
  });
});

describe("save", () => {
  const valid: SaveV4 = { version: 4, city, sim: { realTime: NOW, gameMinutes: 50, roads: roadsInProgress(), zones: emptyZones(), ...growth(50) } };
  it("accepts valid", () => {
    expect(parseSave(valid, NOW)).toEqual(valid);
    expect(parseSave({ ...valid, city: { ...city, flag: {} } }, NOW)?.city).toEqual(city);
  });
  it("accepts a v4 save without roads as an empty graph", () => {
    const old = { version: 4, city, sim: { realTime: NOW, gameMinutes: 50 } };
    expect(parseSave(old, NOW)).toEqual({ ...old, sim: { ...old.sim, roads: emptyRoads(), zones: emptyZones(), ...growth(50) } });
  });
  it("rejects broken roads", () => {
    const withRoads = (roads: unknown) => ({ ...valid, sim: { ...valid.sim, roads } });
    const r = roadsInProgress();
    expect(parseSave(withRoads(null), NOW)).toBeNull();
    expect(parseSave(withRoads({ ...r, nextId: 8 }), NOW)).toBeNull();
    expect(parseSave(withRoads({ ...r, nodes: { ...r.nodes, 1: { id: 1, x: NaN, y: 0 } } }), NOW)).toBeNull();
    expect(parseSave(withRoads({ ...r, edges: { ...r.edges, 6: { ...r.edges[6], b: 99 } } }), NOW)).toBeNull();
    expect(parseSave(withRoads({ ...r, edges: { ...r.edges, 6: { ...r.edges[6], kind: "road" } } }), NOW)).toBeNull();
    expect(parseSave(withRoads({ ...r, edges: { ...r.edges, 6: { ...r.edges[6], length: 0 } } }), NOW)).toBeNull();
    expect(parseSave(withRoads({ ...r, edges: { ...r.edges, 6: { ...r.edges[6], done: 121 } } }), NOW)).toBeNull();
  });
  it("rejects garbage", () => {
    expect(parseSave(null, NOW)).toBeNull();
    expect(parseSave("x", NOW)).toBeNull();
    expect(parseSave({ ...valid, version: 2 }, NOW)).toBeNull();
    expect(parseSave({ ...valid, city: { ...city, name: "" } }, NOW)).toBeNull();
    expect(parseSave({ ...valid, city: { ...city, name: "x".repeat(41) } }, NOW)).toBeNull();
    expect(parseSave({ ...valid, city: { ...city, lat: 91 } }, NOW)).toBeNull();
    expect(parseSave({ ...valid, sim: { realTime: NOW, gameMinutes: -1 } }, NOW)).toBeNull();
    expect(parseSave({ ...valid, sim: { realTime: NaN, gameMinutes: 0 } }, NOW)).toBeNull();
  });
  it("keeps the town when the device clock moves backwards", () => {
    const earlier = NOW - 120_000;
    expect(parseSave(valid, earlier)).toEqual({ ...valid, sim: { ...valid.sim, realTime: earlier } });
  });
  it("migrates v1 and v2", () => {
    const legacyCity = { ...city, cell: "891234" };
    for (const version of [1, 2]) {
      const raw = JSON.stringify({ version, city: legacyCity, economy: { food: 5 } });
      const s = migrateLegacy(raw, NOW)!;
      expect(s).toEqual({ version: 4, city, sim: { realTime: NOW, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...growth() } });
      expect(s.city).not.toHaveProperty("cell");
    }
  });
  it("rejects bad legacy", () => {
    expect(migrateLegacy("not json", NOW)).toBeNull();
    expect(migrateLegacy(JSON.stringify({ version: 4, city }), NOW)).toBeNull();
    expect(migrateLegacy(JSON.stringify({ version: 2, city: { ...city, name: 5 } }), NOW)).toBeNull();
  });
});

describe("snapshotDelta", () => {
  const sim = (): SimState => ({ realTime: NOW, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...growth() });
  it("carries the clock and only the parts that changed", () => {
    const s = sim();
    const posted = { snap: toSnapshot(s), text: {} };
    const people = posted.snap.people;
    // a tick that moved the clock and the events: the roads are the same object, the people the same content
    const moved = { ...s, gameMinutes: 10, realTime: NOW + 2500, events: [...s.events] };
    const delta = snapshotDelta(posted, toSnapshot(moved));
    expect(Object.keys(delta).sort()).toEqual(["events", "gameMinutes", "realTime"]);
    expect(delta.events).toBe(moved.events);
    expect(posted.snap.people).toBe(people); // the object the main thread has a copy of
    expect(snapshotDelta(posted, toSnapshot(moved))).toEqual({ gameMinutes: 10, realTime: NOW + 2500 });
  });
  it("a derived part goes when its content changes, a part that is gone goes as undefined", () => {
    const s = sim();
    const posted = { snap: { ...toSnapshot(s), old: 1 } as ReturnType<typeof toSnapshot>, text: {} };
    const delta = snapshotDelta(posted, toSnapshot({ ...s, residents: {}, households: {} }));
    expect(delta.people).toMatchObject({ pop: 0 });
    expect("old" in delta && (delta as Record<string, unknown>).old === undefined).toBe(true);
  });
});

describe("patches of the buildings and the road edges", () => {
  const edge = (id: number, done: number) => ({ id, a: 1, b: 2, kind: "path" as const, length: 50, labor: 10, done });
  const house = (id: number, done: number) => ({ id, done }) as unknown as SimState["buildings"][number];
  const base = (): SimState => ({ realTime: NOW, gameMinutes: 0, zones: emptyZones(), ...growth(), roads: { ...emptyRoads(), edges: { 1: edge(1, 0), 2: edge(2, 10) } }, buildings: { 1: house(1, 0), 2: house(2, 5), 3: house(3, 9) } });
  it("work on a site and on a road goes as the entries that moved, and the main thread keeps the rest", () => {
    const s = base();
    const posted = { snap: toSnapshot(s), text: {} };
    const client = structuredClone(posted.snap);
    const worked: SimState = { ...s, gameMinutes: 10, buildings: { 1: house(1, 1), 3: s.buildings[3] }, roads: { ...s.roads, edges: { ...s.roads.edges, 1: edge(1, 4) } } };
    const delta = snapshotDelta(posted, toSnapshot(worked));
    expect(delta).not.toHaveProperty("buildings");
    expect(delta).not.toHaveProperty("roads");
    expect(delta.patch).toEqual({ buildings: { set: { 1: house(1, 1) }, del: [2] }, edges: { set: { 1: edge(1, 4) }, del: [] } });
    const next = applyDelta(client, structuredClone(delta));
    expect(next.buildings).toEqual(worked.buildings);
    expect(next.roads).toEqual(worked.roads);
    expect(next.buildings[3]).toBe(client.buildings[3]); // untouched entries are the same objects: nothing redraws them
    expect(next.roads.edges[2]).toBe(client.roads.edges[2]);
    expect(next.roads.nodes).toBe(client.roads.nodes);
    expect(next).not.toHaveProperty("patch");
  });
  it("a road drawn or removed moves the nodes: the graph goes whole", () => {
    const s = base();
    const posted = { snap: toSnapshot(s), text: {} };
    const roads = { ...s.roads, nodes: { ...s.roads.nodes }, nextId: s.roads.nextId + 1 };
    const delta = snapshotDelta(posted, toSnapshot({ ...s, roads }));
    expect(delta.roads).toBe(roads);
    expect(delta.patch).toBeUndefined();
  });
});

function setup(initial: unknown = undefined) {
  let stored: unknown = initial;
  let puts = 0;
  const storage: Storage = {
    get: async () => stored,
    put: async (s) => {
      stored = s;
      puts++;
    },
    clear: async () => {
      stored = undefined;
    },
  };
  const out: FromWorker[] = [];
  const h = new Handler(storage, (m) => out.push(m));
  return { h, out, get: () => stored, puts: () => puts };
}

describe("handler", () => {
  const saveForLoad = (): SaveV4 => ({
    version: 4,
    city,
    sim: {
      realTime: NOW,
      gameMinutes: 100,
      roads: emptyRoads(),
      zones: emptyZones(),
      ...growth(),
      weather: startWeather({ lat: city.lat, lng: city.lng, elev: 0, seed: seedOf(city.foundedAt), phase: 0 }, 100),
    },
  });

  it("load with nothing", async () => {
    const { h, out } = setup();
    await h.handle({ t: "load", legacy: null, now: NOW });
    expect(out).toEqual([{ t: "loaded", save: null, migrated: false }]);
  });
  it("load legacy migrates and persists", async () => {
    const { h, out, get } = setup();
    const legacy = JSON.stringify({ version: 2, city: { ...city, cell: "x" }, economy: {} });
    await h.handle({ t: "load", legacy, now: NOW });
    const m = out[0] as Extract<FromWorker, { t: "loaded" }>;
    expect(m.migrated).toBe(true);
    expect(m.save?.city).toEqual(city);
    expect((get() as SaveV4).version).toBe(4);
  });
  it("load existing resumes at the saved game time, not the wall time", async () => {
    const saved: SaveV4 = { version: 4, city, sim: { realTime: NOW - 3_600_000, gameMinutes: 100, roads: emptyRoads(), zones: emptyZones(), ...growth() } };
    const { h, out, get } = setup(saved);
    await h.handle({ t: "load", legacy: null, now: NOW });
    const m = out.find((x) => x.t === "loaded") as Extract<FromWorker, { t: "loaded" }>;
    expect(m.migrated).toBe(false);
    expect(m.save?.sim.gameMinutes).toBe(100);
    expect(m.save?.sim.realTime).toBe(NOW);
    expect((get() as SaveV4).sim.gameMinutes).toBe(100);
    expect(out.map((x) => x.t)).toEqual(["loaded", "life"]);
  });
  it("rejects founding queued while an existing town is loading", async () => {
    const saved = saveForLoad();
    const { h, out, get, puts } = setup(saved);
    const loading = h.handle({ t: "load", legacy: null, now: NOW });
    await h.handle({ t: "found", city: { ...city, name: "Другой город" }, now: NOW });
    await loading;
    expect(out.map((m) => m.t)).toEqual(["loaded", "life", "foundFailed"]);
    expect(get()).toBe(saved);
    expect(puts()).toBe(0);
  });
  it("preserves an unreadable save and rejects founding even when a legacy town exists", async () => {
    const raw = { version: 5, city };
    const { h, out, get, puts } = setup(raw);
    await h.handle({ t: "load", legacy: JSON.stringify({ version: 2, city }), now: NOW });
    await h.handle({ t: "found", city, now: NOW });
    expect(out).toEqual([{ t: "loadFailed", reason: "invalid", raw }, { t: "foundFailed" }]);
    expect(get()).toBe(raw);
    expect(puts()).toBe(0);
  });
  it("reports an unavailable save slot as a load failure and blocks founding", async () => {
    const out: FromWorker[] = [];
    const put = vi.fn(async () => {});
    const storage: Storage = { get: async () => { throw new Error("IndexedDB unavailable"); }, put, clear: async () => {} };
    const h = new Handler(storage, (m) => out.push(m));
    await h.handle({ t: "load", legacy: null, now: NOW });
    await h.handle({ t: "found", city, now: NOW });
    expect(out.slice(-2)).toEqual([{ t: "loadFailed", reason: "unavailable" }, { t: "foundFailed" }]);
    expect(put).not.toHaveBeenCalled();
  });
  it("reports a failed write and clears the failure after saving the latest state", async () => {
    const out: FromWorker[] = [];
    let writable = false;
    const put = vi.fn(async (_save: SaveV4) => {
      if (!writable) throw new Error("quota exceeded");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const h = new Handler({ get: async () => saveForLoad(), put, clear: async () => {} }, (m) => out.push(m));
      await h.handle({ t: "load", legacy: null, now: NOW });
      expect(put).not.toHaveBeenCalled();
      await h.handle({ t: "cmd", id: 7, cmd: { type: "addRoad", kind: "path", pts: [[0, 0], [50, 0]], snapTol: 5, labor: [10] } });
      expect(out).toContainEqual({ t: "saveStatus", failed: true });
      expect(out).toContainEqual({ t: "cmdResult", id: 7, ok: true });
      writable = true;
      await h.handle({ t: "flush" });
      expect(out.at(-1)).toEqual({ t: "saveStatus", failed: false });
      expect(Object.keys(put.mock.calls.at(-1)![0].sim.roads.edges)).toHaveLength(1);
    } finally {
      log.mockRestore();
    }
  });
  it("waits for outstanding writes before clearing and keeps the town playable if clearing fails", async () => {
    const out: FromWorker[] = [];
    let finishWrite: () => void = () => {};
    const writing = new Promise<void>((resolve) => { finishWrite = resolve; });
    const put = vi.fn(async () => writing);
    const clear = vi.fn(async () => { throw new Error("IndexedDB unavailable"); });
    const h = new Handler({ get: async () => saveForLoad(), put, clear }, (m) => out.push(m));
    await h.handle({ t: "load", legacy: null, now: NOW });
    const flush = h.handle({ t: "flush" });
    const reset = h.handle({ t: "reset" });
    await Promise.resolve();
    expect(put).toHaveBeenCalledOnce();
    expect(clear).not.toHaveBeenCalled();
    finishWrite();
    await Promise.all([flush, reset]);
    expect(clear).toHaveBeenCalledOnce();
    expect(out.at(-1)).toEqual({ t: "resetFailed" });
    out.length = 0;
    h.tick(NOW + 5000);
    expect(out[0]?.t).toBe("snapshot");
  });
  it("persists every change from concurrent commands before their acknowledgements, then reloads the merged save", async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const saves: SaveV4[] = [];
    const out: FromWorker[] = [];
    const initial = saveForLoad();
    const h = new Handler({
      get: async () => initial,
      put: async (save) => {
        saves.push(structuredClone(save));
        if (saves.length === 1) await hold;
      },
      clear: async () => {},
    }, (m) => out.push(m));
    await h.handle({ t: "load", legacy: null, now: NOW });
    const road = (id: number) => h.handle({ t: "cmd", id, cmd: {
      type: "addRoad", kind: "path", pts: [[(id - 1) * 50, 0], [id * 50, 0]], snapTol: 5, labor: [10],
    } });
    const first = road(1);
    await Promise.resolve();
    const pending = [first, road(2), road(3), road(4)];
    expect(saves).toHaveLength(1);
    expect(out.some((m) => m.t === "cmdResult")).toBe(false);
    release();
    await Promise.all(pending);
    expect(saves.map((s) => Object.keys(s.sim.roads.edges).length)).toEqual([1, 4]);
    expect(out.filter((m) => m.t === "cmdResult" && m.ok).map((m) => m.id)).toEqual([1, 2, 3, 4]);
    const reopened = setup(saves[1]);
    await reopened.h.handle({ t: "load", legacy: null, now: NOW });
    expect(reopened.out[0]).toMatchObject({ t: "loaded", save: { sim: { roads: saves[1].sim.roads } } });
  });
  it("counts a command save toward the next autosave and still honors explicit flush", async () => {
    const { h, puts } = setup(saveForLoad());
    await h.handle({ t: "load", legacy: null, now: NOW });
    h.tick(NOW + 7500);
    await h.handle({ t: "cmd", id: 1, cmd: { type: "admin", op: { k: "stock" } } });
    h.tick(NOW + 10000);
    await h.handle({ t: "flush" });
    expect(puts()).toBe(2);
    h.tick(NOW + 20000);
    await h.handle({ t: "flush" });
    expect(puts()).toBe(4);
  });
  it("keeps a portal pause during founding and uses the surveyed elevation", async () => {
    const out: FromWorker[] = [];
    const elevation = vi.fn(async () => 900);
    const h = new Handler({ get: async () => null, put: async () => {}, clear: async () => {} }, (m) => out.push(m), undefined, elevation);
    await h.handle({ t: "speed", speed: 0, now: NOW });
    await h.handle({ t: "load", legacy: null, now: NOW });
    await h.handle({ t: "found", city, now: NOW, elevation: 120 });
    expect(elevation).not.toHaveBeenCalled();
    expect(out.filter(m => m.t === "loaded").at(-1)).toMatchObject({ t: "loaded", save: { sim: { gameMinutes: 0, weather: { site: { elev: 120 } } } } });
    expect(out.at(-1)).toMatchObject({ t: "life", day: 0 });
    const before = out.length;
    h.tick(NOW + 10_000);
    expect(out).toHaveLength(before);
  });
  it("can found a town when the elevation request never returns", async () => {
    vi.useFakeTimers();
    try {
      const out: FromWorker[] = [];
      const h = new Handler({ get: async () => null, put: async () => {}, clear: async () => {} }, (m) => out.push(m), undefined, () => new Promise(() => {}));
      const founding = h.handle({ t: "found", city, now: NOW });
      await vi.advanceTimersByTimeAsync(3000);
      await founding;
      expect(out.filter(m => m.t === "loaded").at(-1)).toMatchObject({ t: "loaded", save: { sim: { weather: { site: { elev: 0 } } } } });
    } finally {
      vi.useRealTimers();
    }
  });
  it("found", async () => {
    const { h, out, get } = setup();
    await h.handle({ t: "found", city, now: NOW });
    expect(out[0]).toMatchObject({ t: "loaded", migrated: false });
    expect(get()).toEqual({ version: 4, city, sim: { realTime: NOW, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...growth(), weather: (get() as SaveV4).sim.weather } });
    expect((get() as SaveV4).sim.weather.site).toMatchObject({ lat: city.lat, lng: city.lng });
  });
  it("tick posts snapshot only when time advanced", async () => {
    const { h, out } = setup();
    h.tick(NOW); // nothing loaded
    await h.handle({ t: "found", city, now: NOW });
    const town = (out[0] as Extract<FromWorker, { t: "loaded" }>).save!.sim;
    expect(town).toMatchObject({ realTime: NOW, gameMinutes: 0, roads: emptyRoads(), people: { pop: 14, households: 4, tents: 4 } });
    // aggregates only: no individual residents cross the thread boundary
    for (const k of ["residents", "households", "nextPersonId"]) expect(town).not.toHaveProperty(k);
    out.length = 0;
    h.tick(NOW + 2000);
    expect(out).toEqual([]);
    h.tick(NOW + 2500);
    expect(out.map((m) => m.t)).toEqual(["snapshot"]); // the visual life already arrived on founding
    const snap = out[0] as Extract<FromWorker, { t: "snapshot" }>;
    expect(snap.sim).toMatchObject({ realTime: NOW + 2500, gameMinutes: 10 });
    // only what changed since the town was loaded: the roads did not
    for (const k of ["roads", "residents", "households", "zones", "nextPersonId"]) expect(snap.sim).not.toHaveProperty(k);
    h.tick(NOW + 3000);
    expect(out.length).toBe(1);
  });
  it("addRoad command: persisted, snapshot posted, result ok", async () => {
    const { h, out, get } = setup();
    await h.handle({ t: "found", city, now: NOW });
    out.length = 0;
    await h.handle({ t: "cmd", id: 7, cmd: { type: "addRoad", kind: "path", pts: [[0, 0], [50, 0]], snapTol: 5, labor: [10] } });
    expect(out.map((m) => m.t)).toEqual(["snapshot", "life", "cmdResult"]);
    expect(out[2]).toEqual({ t: "cmdResult", id: 7, ok: true });
    const snap = out[0] as Extract<FromWorker, { t: "snapshot" }>;
    expect(Object.keys(snap.sim.roads!.edges)).toHaveLength(1);
    expect((get() as SaveV4).sim.roads).toEqual(snap.sim.roads);
  });
  it("a finished town hall changes the name, raises the flag once a design is chosen, and the town reopens with both", async () => {
    const save = saveForLoad();
    save.sim.nextBuildingId = 2;
    save.sim.buildings[1] = {
      id: 1, template: "townhall", foundationId: "hall", zone: "placed", side: 1, lot: { cx: 0, cy: 0, angle: 0, w: 14, d: 12 },
      footprint: [[-7, -6], [7, -6], [7, 6], [-7, 6]], height: 9, state: "active", labor: 300, done: 300, created: 0, paid: true, level: 1, streak: 0,
    };
    const { h, out, get, puts } = setup(save);
    await h.handle({ t: "load", legacy: null, now: NOW });
    out.length = 0;
    const edit = (name: string, flag?: FlagDesign) => h.handle({ t: "cmd", id: 8, cmd: { type: "setCityIdentity", name, ...(flag ? { flag } : {}) } });
    // A rename alone leaves the flag unset; a chosen design raises it, and the town reopens with both.
    await edit("  Речной  ");
    expect(out).toEqual([{ t: "cityChanged", city: { ...city, name: "Речной" } }, { t: "cmdResult", id: 8, ok: true }]);
    expect(parseSave(get(), NOW)?.city).toEqual({ ...city, name: "Речной" });
    out.length = 0;
    await edit("Новое", DEFAULT_FLAG);
    const changed = { ...city, name: "Новое", flag: DEFAULT_FLAG };
    expect(out).toEqual([{ t: "cityChanged", city: changed }, { t: "cmdResult", id: 8, ok: true }]);
    expect(parseSave(get(), NOW)?.city).toEqual(changed);
    const writes = puts();
    for (const name of ["   ", "x".repeat(41)]) await edit(name);
    await edit("Новое", {} as FlagDesign);
    expect(out.slice(2)).toHaveLength(3);
    expect(out.slice(2).every((m) => m.t === "cmdResult" && !m.ok)).toBe(true);
    expect(puts()).toBe(writes);
    await h.handle({ t: "cmd", id: 9, cmd: { type: "demolish", id: 1 } });
    await edit("Новое");
    expect(out.at(-1)).toMatchObject({ t: "cmdResult", ok: false });
    expect((get() as SaveV4).city).toEqual(changed);
  });
  it("rejected commands change nothing", async () => {
    const { h, out, puts } = setup();
    await h.handle({ t: "cmd", id: 1, cmd: { type: "removeRoad", edgeId: 1 } });
    expect(out).toEqual([{ t: "cmdResult", id: 1, ok: false, reason: "Нет поселения" }]);
    await h.handle({ t: "found", city, now: NOW });
    out.length = 0;
    const before = puts();
    await h.handle({ t: "cmd", id: 2, cmd: { type: "addRoad", kind: "path", pts: [[0, 0], [3, 0]], snapTol: 5, labor: [1] } });
    await h.handle({ t: "cmd", id: 3, cmd: { type: "addRoad", kind: "path", pts: [[0, 0], [NaN, 0]], snapTol: 5, labor: [1] } });
    await h.handle({ t: "cmd", id: 4, cmd: { type: "removeRoad", edgeId: 42 } });
    expect(out.map((m) => m.t)).toEqual(["cmdResult", "cmdResult", "cmdResult"]);
    expect(out.every((m) => m.t === "cmdResult" && !m.ok)).toBe(true);
    expect(out[0]).toMatchObject({ reason: "Слишком коротко" });
    expect(puts()).toBe(before);
  });
  it("removeRoad command removes the edge", async () => {
    const { h, out } = setup();
    await h.handle({ t: "found", city, now: NOW });
    await h.handle({ t: "cmd", id: 1, cmd: { type: "addRoad", kind: "dirt", pts: [[0, 0], [50, 0]], snapTol: 5, labor: [10] } });
    out.length = 0;
    await h.handle({ t: "cmd", id: 2, cmd: { type: "removeRoad", edgeId: 3 } });
    expect(out.map((m) => m.t)).toEqual(["snapshot", "life", "cmdResult"]);
    expect(out[2]).toEqual({ t: "cmdResult", id: 2, ok: true });
    expect((out[0] as Extract<FromWorker, { t: "snapshot" }>).sim.roads).toEqual({ nodes: {}, edges: {}, nextId: 4 });
  });
  it("reset clears", async () => {
    const { h, out, get } = setup();
    await h.handle({ t: "found", city, now: NOW });
    out.length = 0;
    await h.handle({ t: "reset" });
    expect(get()).toBeUndefined();
    expect(out).toEqual([{ t: "resetDone" }]);
    h.tick(NOW + 20_000);
    expect(out.length).toBe(1);
  });
});
