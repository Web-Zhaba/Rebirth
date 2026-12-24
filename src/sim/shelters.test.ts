import { describe, expect, it } from "vitest";
import { BUILDINGS, startLevel } from "./buildings";
import { emptyGrowth } from "./growth";
import { spawnPointFor } from "./firstPerson";
import { Handler, type Storage } from "./handler";
import { computeLife } from "./life";
import { footRoutes } from "./footRoutes";
import { buildNet, snapToRoad } from "./walkNet";
import { dailyStep, freeHomes, rebalanceJobs } from "./people";
import { dailyEconomy } from "./production";
import type { FromWorker } from "./protocol";
import { addRoad, distToEdge, emptyRoads } from "./roads";
import { parseSave } from "./save";
import { nearbyShelterMood, settleShelters, shelterDoor, shelterRing, temporaryShelters } from "./shelters";
import type { Building, City, SaveV4, SimState } from "./types";
import { makeWildland, WILD_SIDE } from "./wildland";
import { emptyZones, pointInPolygon, qkey } from "./zones";
import { resolveShelterCollision } from "../view/engine/firstPersonWalk";

const now = 1_800_000_000_000;
const city: City = { name: "Проверка времянок", lng: 37, lat: 50, foundedAt: now };
const dry = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(2), true);
const wet = makeWildland(new Uint8Array(WILD_SIDE ** 2), true);
const fresh = (wildland = dry): SimState => ({ realTime: now, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...emptyGrowth(11), wildland });

function site(id: number, template: string, cx: number, cy: number): Building {
  const b = BUILDINGS[template];
  return { id, template, zone: b.zone, state: "active", lot: { cx, cy, angle: 0, w: b.w, d: b.d }, door: [cx, cy - 4], side: 1,
    footprint: [[cx - 3, cy - 3], [cx + 3, cy - 3], [cx + 3, cy + 3], [cx - 3, cy + 3]],
    height: b.height, level: startLevel(template), labor: b.labor, done: b.labor, paid: true, created: 0, streak: 0 };
}

describe("self-built shelters", () => {
  it("places one distinct shelter per founder household, with outdoor rest at its door", () => {
    const s = settleShelters(fresh());
    const shelters = temporaryShelters(s.households);
    expect(shelters.map((p) => p.kind)).toEqual(["tent", "tent", "leanTo", "tent"]);
    expect(settleShelters(s)).toBe(s);
    expect(new Set(shelters.map((p) => `${p.x},${p.y}`)).size).toBe(4);
    expect(freeHomes(s.buildings, s.households, s.incoming)).toEqual([]);
    expect(Object.keys(s.buildings)).toEqual([]);
    for (const r of computeLife(s).rests) {
      const door = shelterDoor(s.households[s.residents[r.who].household])!;
      expect(r.homeDoor).toEqual(door);
      const spawn = spawnPointFor(s, s.residents[r.who]);
      expect(Math.hypot(spawn[0] - door[0], spawn[1] - door[1])).toBeLessThan(0.02);
      expect(Math.hypot(r.home![0] - door[0], r.home![1] - door[1])).toBeLessThan(1);
    }
  });

  it("waits for dry land, then makes room for a road without disturbing the other shelters", () => {
    const water = fresh(wet);
    expect(settleShelters(water)).toBe(water);
    const s = settleShelters(fresh());
    const a = s.households[1].shelter!;
    const road = addRoad(emptyRoads(), [[a.x - 4.1, a.y], [a.x + 4.1, a.y]], "dirt", 0, [0]);
    if (!road.ok) throw new Error(road.reason);
    const next = settleShelters({ ...s, roads: road.graph });
    expect(next.households[1].shelter).toBeDefined();
    expect(next.households[1].shelter).not.toEqual(a);
    for (const other of temporaryShelters(next.households)) {
      expect(distToEdge(next.roads, Object.values(next.roads.edges)[0], other.x, other.y)).toBeGreaterThan(5);
    }
    const before = temporaryShelters(s.households).filter((h) => distToEdge(road.graph, Object.values(road.graph.edges)[0], h.x, h.y) > 6);
    expect(before.length).toBeGreaterThan(0);
    for (const h of before) expect(next.households[h.id].shelter).toBe(s.households[h.id].shelter);
  });

  it("moves camp families onto the full finished road network, then preserves those saved places", () => {
    const camp = settleShelters(fresh());
    const trunk = addRoad(camp.roads, [[0, 0], [180, 0], [360, 0], [540, 0]], "dirt", 0, [0, 0, 0]);
    if (!trunk.ok) throw new Error(trunk.reason);
    const branch = addRoad(trunk.graph, [[360, 0], [360, 160]], "dirt", 1, [0]);
    if (!branch.ok) throw new Error(branch.reason);
    const s = settleShelters({ ...camp, roads: branch.graph });
    const sites = temporaryShelters(s.households);
    expect(sites).toHaveLength(4);
    expect(sites.some((p) => p.x > 500)).toBe(true);
    expect(sites.some((p) => p.y > 120)).toBe(true);
    for (const p of sites) {
      const door = shelterDoor(s.households[p.id])!;
      const net = buildNet(s.roads);
      const spot = footRoutes(s).roadAccess(s.roads, door, snapToRoad(net, ...door));
      expect(spot?.off).toBeCloseTo(3.85);
      expect(Math.min(...Object.values(s.roads.edges).map((e) => distToEdge(s.roads, e, p.x, p.y)))).toBeCloseTo(6.5);
      const hit = resolveShelterCollision(p.x, p.y, sites);
      expect(pointInPolygon(...hit, shelterRing(p))).toBe(false);
      expect(resolveShelterCollision(...door, sites)).toEqual(door);
    }
    const save = parseSave(JSON.parse(JSON.stringify({ version: 4, city, sim: s })), now)!;
    expect(temporaryShelters(settleShelters(save.sim).households)).toEqual(sites);
    expect(settleShelters(s)).toBe(s);
    const backAtCamp = settleShelters({ ...s, roads: emptyRoads() });
    expect(temporaryShelters(backAtCamp.households)).toEqual(temporaryShelters(camp.households));
    // Construction beats a shelter, but neighbors needn't move with it.
    const buildOver = { ...s, buildings: { 1: site(1, "izba", sites[0].x, sites[0].y) } };
    const after = settleShelters(buildOver);
    expect(after.households[sites[0].id].shelter).toBeDefined();
    expect(after.households[sites[0].id].shelter).not.toEqual(s.households[sites[0].id].shelter);
    for (const p of sites.slice(1)) expect(after.households[p.id].shelter).toBe(s.households[p.id].shelter);
  });

  it("can reach the surveyed suburbs beyond the founding terrain mask", () => {
    const s = fresh();
    const pts = Array.from({ length: 11 }, (_, i): [number, number] => [i * 120, 0]);
    const road = addRoad(s.roads, pts, "dirt", 0, Array(10).fill(0));
    if (!road.ok) throw new Error(road.reason);
    const terrain = { ...s.zones.terrain };
    for (let x = 772; x < 1200; x += 8) for (const y of [-6.5, 6.5]) terrain[qkey(x, y)] = { land: "meadow", slope: 0 };
    const made = settleShelters({ ...s, roads: road.graph, zones: { ...s.zones, terrain } });
    expect(temporaryShelters(made.households).some((o) => o.x > 1150 && Math.abs(o.y) === 6.5)).toBe(true);
  });

  it("skips a waterlogged verge and never treats an unfinished road or bridge as frontage", () => {
    const initial = fresh();
    const planned = addRoad(initial.roads, [[0, 0], [100, 0]], "dirt", 0, [80]);
    if (!planned.ok) throw new Error(planned.reason);
    const camp = settleShelters({ ...initial, roads: planned.graph });
    const bridge = addRoad(initial.roads, [[0, 0], [100, 0]], "bridge", 0, [0]);
    if (!bridge.ok) throw new Error(bridge.reason);
    expect(temporaryShelters(settleShelters({ ...initial, roads: bridge.graph }).households)).toEqual(temporaryShelters(camp.households));

    const road = addRoad(initial.roads, [[0, 0], [100, 0]], "dirt", 0, [0]);
    if (!road.ok) throw new Error(road.reason);
    const terrain = { ...initial.zones.terrain };
    for (let x = 0; x < 104; x += 4) for (let y = 4; y <= 12; y += 4) terrain[qkey(x, y)] = { land: "water", slope: 0 };
    const made = settleShelters({ ...initial, roads: road.graph, zones: { ...initial.zones, terrain } });
    expect(temporaryShelters(made.households)).toHaveLength(4);
    for (const p of temporaryShelters(made.households)) expect(p.y).toBeCloseTo(-6.5);
  });

  it("opens regular jobs and commutes from shelters without counting those jobs in the attraction bonus", () => {
    const s = fresh();
    const road = addRoad(s.roads, [[0, 0], [100, 0]], "dirt", 0, [0]);
    if (!road.ok) throw new Error(road.reason);
    const next = rebalanceJobs({ ...s, roads: road.graph, buildings: { 1: site(1, "sawpit", 50, 7) } });
    const worker = Object.values(next.residents).find((r) => r.job === 1);
    expect(worker?.commute).toBeGreaterThan(0);
    const trip = computeLife(next).trips.find((t) => t.kind === "walk" && t.who === worker?.id && t.purpose === "work");
    expect(trip).toBeDefined();
    const door = shelterDoor(next.households[worker!.household])!;
    expect(Math.hypot(trip!.pts[0][0] - door[0], trip!.pts[0][1] - door[1])).toBeLessThan(0.02);
    expect(dailyStep(next, { only: [] }).attraction.jobs).toBe(0);
  });

  it("lowers the mood of nearby housed neighbors with a capped effect and retires shelters on move-in", () => {
    const s = settleShelters(fresh());
    const h = s.households[1];
    const shelter = s.households[2].shelter!;
    const house = site(1, "izba5", shelter.x + 6, shelter.y);
    const made = { ...s, households: { ...s.households, 1: { ...h, home: 1, shelter: undefined } }, buildings: { 1: house } };
    const noShelters = { ...made, households: Object.fromEntries(Object.values(made.households).map((h) => [h.id, { ...h, shelter: undefined }])) };
    expect(dailyEconomy(made).households[1].mood).toBeLessThan(dailyEconomy(noShelters).households[1].mood);
    expect(nearbyShelterMood(Array(20).fill(shelter), shelter.x, shelter.y)).toBe(-8);
    expect(Math.abs(nearbyShelterMood([shelter], shelter.x + 100, shelter.y))).toBe(0);
    const moved = dailyStep({ ...s, buildings: { 1: site(1, "izba5", 70, 5) } }, { only: [] });
    const movedIn = Object.values(moved.households).find((o) => o.home === 1);
    expect(movedIn).toBeDefined();
    expect(movedIn!.shelter).toBeUndefined();
    expect(temporaryShelters(moved.households).some((o) => o.id === movedIn!.id)).toBe(false);
  });

  it("upgrades a v4 save without shelters without resetting any residents, and reads their new sites back", async () => {
    const raw: SaveV4 = { version: 4, city, sim: fresh() };
    let written: SaveV4 | undefined;
    const storage: Storage = { get: async () => structuredClone(raw), put: async (s) => { written = structuredClone(s); }, clear: async () => {} };
    const messages: FromWorker[] = [];
    const handler = new Handler(storage, (m) => messages.push(m));
    await handler.handle({ t: "load", now, legacy: null });
    await handler.handle({ t: "flush" });
    expect(messages.find((m) => m.t === "loaded")?.save?.sim.shelters).toHaveLength(4);
    const restored = parseSave(JSON.parse(JSON.stringify(written)), now);
    expect(restored?.sim.residents).toEqual(raw.sim.residents);
    expect(temporaryShelters(restored!.sim.households)).toEqual(temporaryShelters(settleShelters(raw.sim).households));
    expect(temporaryShelters(raw.sim.households)).toHaveLength(0);
  });
});