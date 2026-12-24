import { describe, expect, it } from "vitest";
import { step } from "./clock";
import { startWeather, weatherStep } from "./weather";
import { YEAR_MIN } from "./time";
import { applyCmd } from "./commands";
import { extractPatchAt, fieldWorkCandidates, fieldWorkWorkerAssignments, pickExtractSpot } from "./fieldWork";
import { emptyGrowth } from "./growth";
import { incidentStep, parseIncidents } from "./incidents";
import { fireCrewHours, produceStep } from "./production";
import { addRoad, emptyRoads } from "./roads";
import { fireGround, fireDamage, fireMaterial, roofChance, SPREAD, spreadChance } from "./fireSpread";
import { makeWildland, WILD_SIDE } from "./wildland";
import { parseSave } from "./save";
import type { Building, SimState } from "./types";
import { emptyZones, qkey } from "./zones";

const start = 360;
const city = { name: "Woodland", lat: 23, lng: 13, foundedAt: 1_800_000_000_000 };

function storm(): SimState {
  const b: Building = {
    id: 1, template: "woodcutter", zone: "placed", state: "active", paid: true,
    lot: { cx: 100, cy: 12, angle: 0, w: 1, d: 1 }, side: 1, site: { forest: 1, water: 0, rock: 0 },
    footprint: [[96, 8], [104, 8], [104, 16], [96, 16]], height: 3, labor: 45, done: 45, created: 0, level: 1, streak: 0,
  };
  const s = emptyGrowth(1, start);
  const zones = emptyZones();
  const [x, y] = fieldWorkCandidates(b)[0];
  zones.terrain[qkey(x, y)] = { land: "forest", slope: 0 };
  return {
    ...s, zones, roads: emptyRoads(), buildings: { 1: b }, nextBuildingId: 2, realTime: city.foundedAt, gameMinutes: start,
    weather: {
      ...s.weather,
      site: { lat: city.lat, lng: city.lng, seed: 1, phase: 0, elev: 100, biome: "steppe" },
      now: { temp: 28, wind: 12, cloud: 1, precip: 0, snow: false }, soil: 0.1, surface: 0.08,
      front: { kind: "thunderstorm", start, peakStart: start + 60, peakEnd: start + 130, end: start + 190, strength: 1, intensity: 0, dry: true, direction: 1 },
    },
  };
}

function struck(): SimState {
  const s = incidentStep(storm());
  return incidentStep({ ...s, gameMinutes: s.weather.pendingStrike!.at });
}

const reload = (sim: SimState) => parseSave({ version: 4, city, sim: JSON.parse(JSON.stringify(sim)) }, city.foundedAt)!.sim;

const woods = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(1));

function wilderness() {
  const s = storm();
  s.buildings = {};
  s.zones = emptyZones();
  s.wildland = woods;
  s.weather.now.wind = 16;
  s.weather.surface = 0;
  return s;
}

function burning() {
  const s = wilderness();
  s.gameMinutes += SPREAD.interval;
  s.weather.front = undefined;
  s.weather.fire = { buildingId: 0, x: 128, y: 128, at: start, intensity: 0.65, phase: "burning", direction: 0 };
  return s;
}

describe("wildfire", () => {
  it("strikes unsurveyed-by-crews woodland, survives reloads and finishes once without logging", () => {
    const planned = reload(incidentStep(wilderness()));
    const target = planned.weather.pendingStrike!;
    expect(target.buildingId).toBe(0);
    let s = incidentStep({ ...planned, gameMinutes: target.at });
    expect(s.weather.fire?.buildingId).toBe(0);
    s.weather.front = undefined;
    let peak = 0;
    for (let i = 0; i < 160 && s.weather.fire; i++) {
      const fire = s.weather.fire;
      const active = [fire, ...(fire.neighbors ?? [])];
      const trail = fire.trail ?? [];
      peak = Math.max(peak, active.length);
      expect(active.length).toBeLessThanOrEqual(SPREAD.active);
      expect(active.length + trail.length).toBeLessThanOrEqual(SPREAD.total);
      const keys = [...active.map(p => qkey(p.x, p.y)), ...trail.map(([x, y]) => qkey(x, y))];
      expect(new Set(keys).size).toBe(keys.length);
      expect(fire.direction).toBe(1);
      const next = { ...s, gameMinutes: s.gameMinutes + 10 };
      const loaded = reload(s);
      expect(loaded.weather.fire).toEqual(fire);
      s = incidentStep(next);
      expect(incidentStep({ ...loaded, gameMinutes: next.gameMinutes }).weather.fire).toEqual(s.weather.fire);
      expect(s.weather.fire?.neighbors?.filter(p => p.at === next.gameMinutes).length ?? 0).toBeLessThanOrEqual(SPREAD.newPerTick);
    }
    expect(peak).toBeGreaterThan(48);
    expect(s.fieldPatches.length).toBeGreaterThan(250);
    expect(s.gameMinutes - target.at).toBeLessThanOrEqual(SPREAD.duration + 150);
    expect(s.fieldPatches.every(p => Math.hypot(p.x - target.x, p.y - target.y) <= SPREAD.range)).toBe(true);
    expect(s.weather.fire).toBeUndefined();
    expect(s.fieldPatches.length).toBeGreaterThan(1);
    expect(s.fieldPatches.every(p => p.burned && p.buildingId === 0)).toBe(true);
    expect(reload(s).fieldPatches).toEqual(s.fieldPatches);
    expect(s.stock).toEqual(planned.stock);
    expect(s.events).toHaveLength(2);
    expect(s.chronicle.filter(e => e.kind === "forestFire")).toHaveLength(1);
  });

  it("carries embers to a roof, persists fractional coordinates and leaves a repairable shell", () => {
    const s = burning();
    s.wildland = undefined;
    s.zones.terrain[qkey(128, 128)] = { land: "forest", slope: 0 };
    const b = storm().buildings[1];
    b.lot = { ...b.lot, cx: 144.25, cy: 128.5, angle: 0.1 };
    s.buildings = { 1: b };
    let next = incidentStep(s);
    for (let i = 1; i <= 5 && !next.weather.fire?.neighbors; i++)
      next = incidentStep({ ...next, gameMinutes: s.gameMinutes + i * SPREAD.interval });
    const roof = next.weather.fire!.neighbors![0];
    expect(roof).toMatchObject({ structureId: 1, x: b.lot.cx, y: b.lot.cy, buildingId: 0 });
    expect(reload(next).weather.fire).toEqual(next.weather.fire);
    const helped = incidentStep({ ...next, gameMinutes: next.gameMinutes + 30 }, new Map([[1, 1]]));
    expect(helped.weather.fire?.neighbors?.[0].structureId).toBe(1);
    expect(helped.buildings[1].state).toBe("active");
    const demolished = incidentStep({ ...next, buildings: {}, gameMinutes: next.gameMinutes + 10 });
    expect(demolished.weather.fire?.neighbors).toBeUndefined();
    for (let i = 0; i < 20 && next.weather.fire; i++) {
      next = incidentStep({ ...reload(next), gameMinutes: next.gameMinutes + 10 });
    }
    expect(next.weather.fire).toBeUndefined();
    expect(next.buildings[1]).toMatchObject({ state: "building", paid: false });
    expect(next.fieldPatches).toHaveLength(1);
    expect(next.chronicle.filter(e => e.kind === "forestFire")).toHaveLength(1);
  });

  it("respects the separate roof budget, including previously rescued buildings", () => {
    const s = burning();
    s.wildland = undefined;
    s.zones.terrain[qkey(128, 128)] = { land: "forest", slope: 0 };
    const b = storm().buildings[1];
    b.lot = { ...b.lot, cx: 144, cy: 128 };
    s.buildings = { 1: b };
    for (const exposed of [[1], Array.from({ length: SPREAD.structures }, (_, i) => i + 2)]) {
      s.weather.fire!.exposed = exposed;
      for (let i = 0; i < 30; i++) {
        s.weather.site!.seed = i;
        expect(incidentStep(s).weather.fire?.neighbors).toBeUndefined();
      }
    }
  });

  it("stops at the incident deadline", () => {
    const s = burning();
    s.weather.fire!.origin = { x: 128, y: 128, at: start };
    s.gameMinutes = start + SPREAD.duration;
    s.weather.fire!.at = s.gameMinutes - 20;
    expect(incidentStep(s).weather.fire?.neighbors).toBeUndefined();
  });

  function house(id: number, x: number, template = "izba"): Building {
    const b = storm().buildings[1];
    return { ...b, id, template, zone: template === "izba" ? "res" : "placed",
      lot: { ...b.lot, cx: x, cy: 7 }, footprint: [[x-4,4],[x+4,4],[x+4,10],[x-4,10]] };
  }

  function street() {
    const s = burning();
    s.buildings = { 1: house(1, 80), 2: house(2, 92), 3: house(3, 104), 4: house(4, 140) };
    s.nextBuildingId = 5;
    s.weather.fire = { ...s.weather.fire!, origin: { x: 80, y: 8, at: start },
      x: 80, y: 7, structureId: 1, exposed: [1], intensity: 0.35 };
    return s;
  }

  it("uses the shortest wall gap, both materials and the wind for roof transmission", () => {
    const a = house(1, 0), b = house(2, 12);
    const mixed = house(3, 12, "townhall"), stone = house(4, 12, "restored");
    expect([a, mixed, stone].map(fireMaterial)).toEqual(["wood", "mixed", "stone"]);
    expect(fireDamage(a, 0.7)).toBeGreaterThan(fireDamage(mixed, 0.7));
    const chance = (to: Building, alignment = 1) => roofChance(a, to, 14, alignment, 0, 0, 1);
    expect(chance(b)).toBeGreaterThan(chance(mixed));
    expect(chance(mixed)).toBeGreaterThan(chance(stone));
    expect(chance(b)).toBeGreaterThan(chance(b, -1));
    expect(chance(b)).toBeGreaterThan(chance(house(3, 20)));
    expect(chance(house(3, 26))).toBe(0);
    expect(roofChance(stone, a, 14, 1, 0, 0, 1)).toBeLessThan(chance(b));
    expect(roofChance(a, b, 14, 1, 0.1, 1, 1)).toBe(0);
  });

  it("relays across a street over multiple steps, preserving damage and firebreaks on reload", () => {
    let s = street();
    s.weather.fireResponse = false;
    let third = false;
    for (let i = 0; i < 60 && s.weather.fire; i++) {
      const current = incidentStep(s);
      if (i === 0) {
        expect(current.buildings[1].state).toBe("active");
        expect(current.buildings[1].durability).toBeLessThan(100);
        expect(current.weather.fire?.exposed).not.toContain(3);
      }
      if (current.weather.fire?.exposed?.includes(3)) third = true;
      s = reload(current);
      expect(s.weather.fire).toEqual(current.weather.fire);
      s.gameMinutes += 10;
    }
    expect(third).toBe(true);
    expect(s.weather.fire).toBeUndefined();
    expect(s.buildings[4].durability).toBeUndefined();
    expect(s.fieldPatches).toHaveLength(0);
  });

  it("redirects limited water to the selected roof until that fire is out", () => {
    const s = street();
    s.buildings[4] = house(4, 10, "well");
    const road = addRoad(emptyRoads(), [[0, 0], [120, 0]], "dirt", 1, [0]);
    if (!road.ok) throw new Error(road.reason);
    s.roads = road.graph;
    s.weather.fire!.neighbors = [{ x: 92, y: 7, structureId: 2, buildingId: 0, at: start, phase: "burning", intensity: 0.1 }];
    s.weather.fire!.exposed = [1, 2];
    expect(applyCmd(s, { type: "setFirePriority", id: 3 }, undefined).ok).toBe(false);
    const order = applyCmd(s, { type: "setFirePriority", id: 2 }, undefined);
    if (!order.ok) throw new Error(order.reason);
    expect(order.sim.weather.fire?.buckets?.map(t => t.structureId)).toEqual([2, 2, 2, 1]);
    const loaded = reload(order.sim);
    expect(loaded.weather.fire!.priority).toBe(2);
    expect(loaded.weather.fire!.buckets).toBeUndefined();
    const next = incidentStep(loaded);
    expect(next.weather.fire?.priority).toBeUndefined();
    expect(next.weather.fire?.buckets?.map(t => t.structureId)).toEqual([1, 1, 1]);
    expect(next.buildings[2].durability).toBeUndefined();
  });

  it("uses actual well trips to save a burning home at night, then repairs partial damage", () => {
    const s = street();
    s.buildings = { 1: s.buildings[1], 2: house(2, 10, "well") };
    const road = addRoad(emptyRoads(), [[0, 0], [100, 0]], "dirt", 1, [0]);
    if (!road.ok) throw new Error(road.reason);
    s.roads = road.graph;
    s.gameMinutes = 23 * 60;
    s.weather.fire = { ...s.weather.fire!, at: s.gameMinutes, origin: undefined, intensity: 0.5 };
    const first = step(s);
    expect(first.weather.fire?.buckets).toHaveLength(3);
    const off = step({ ...s, weather: { ...s.weather, fireResponse: false } });
    expect(off.weather.fire?.buckets).toBeUndefined();
    expect(first.buildings[1].durability!).toBeGreaterThan(off.buildings[1].durability!);
    expect(Object.keys(first.residents)).toEqual(Object.keys(s.residents));
    let rescued = first;
    for (let i = 0; i < 5 && rescued.weather.fire; i++) rescued = step(rescued);
    expect(rescued.weather.fire).toBeUndefined();
    expect(rescued.buildings[1].state).toBe("active");
    const day = step({ ...rescued, gameMinutes: 1440 + 600 });
    expect(day.buildings[1].durability ?? 100).toBeGreaterThan(rescued.buildings[1].durability!);
  });

  it("favours downwind neighbours and stops transmission on wet or snowy ground", () => {
    const s = burning();
    for (const sign of [-1, 1]) {
      s.weather.fire!.direction = sign === 1 ? 0 : Math.PI;
      let downwind = 0;
      for (let seed = 0; seed < 100; seed++) {
        s.weather.site!.seed = seed;
        const child = incidentStep(s).weather.fire?.neighbors?.[0];
        if (child && sign * (child.x - 128) > 0) downwind++;
      }
      expect(downwind).toBeGreaterThan(65);
    }
    expect(spreadChance(0, 1, 0, 0, 1)).toBe(spreadChance(0, -1, 0, 0, 1));
    expect(spreadChance(14, 1, 0.45, 0, 1)).toBeLessThan(spreadChance(14, 1, 0.2, 0, 1));
    for (const change of [{ surface: SPREAD.wetLimit }, { now: { ...s.weather.now, precip: SPREAD.rainLimit } }, { snowpack: 0.1 }]) {
      expect(incidentStep({ ...s, weather: { ...s.weather, ...change } }).weather.fire?.neighbors).toBeUndefined();
    }
  });

  it("checks barriers and local ownership before igniting a neighbour", () => {
    const s = burning();
    const crosses = () => fireGround(s, [s.weather.fire!]).canCross(128, 128, 8, 0);
    expect(crosses()).toBe(true);
    s.zones.terrain[qkey(132, 128)] = { land: "water", slope: 0 };
    expect(crosses()).toBe(false);
    s.zones = emptyZones();
    s.clearings = [{ id: 1, pts: [[130, 120], [134, 120], [134, 136], [130, 136]], area: 64, forest: 1, done: 1, labor: 1 }];
    expect(crosses()).toBe(false);
    s.clearings = [];
    const road = addRoad(s.roads, [[132, 100], [132, 156]], "path", 1, [1]);
    if (!road.ok) throw new Error(road.reason);
    s.roads = road.graph;
    expect(crosses()).toBe(false);
    s.buildings = storm().buildings;
    const g = fireGround(s, [s.weather.fire!]);
    expect(g.owner(136, 128)).toBe(1);
    expect(g.owner(136, 240)).toBe(0);
  });

  it("bounds and deduplicates malformed saved fronts without replaying resolved trees", () => {
    const s = burning();
    const p = s.weather.fire!;
    const neighbors = Array.from({ length: SPREAD.active * 2 }, (_, i) => ({ ...p, x: p.x + 8 * i }));
    const trail = Array.from({ length: SPREAD.total * 2 }, (_, i) => [p.x, p.y - i * 8]);
    const f = parseIncidents({ fire: { ...p, neighbors, trail, direction: Infinity, lost: SPREAD.total * 2 } }, s.gameMinutes).fire!;
    expect(f.direction).toBeUndefined();
    expect(f.neighbors!.every(q => q.x !== p.x)).toBe(true);
    expect(f.neighbors!.length + 1).toBeLessThanOrEqual(SPREAD.active);
    expect(f.trail!.every(q => q[1] !== p.y)).toBe(true);
    expect(f.lost).toBe(f.trail!.length);
    expect(f.trail!.length + f.neighbors!.length + 1).toBeLessThanOrEqual(SPREAD.total);
  });

  it("splits one crew's effort across two trees and never charges the wild tree", () => {
    const s = burning();
    s.buildings = storm().buildings;
    const p = { ...s.weather.fire!, buildingId: 1, at: start - 10 };
    s.weather.fire = { ...p, neighbors: [{ ...p, x: 136 }, { ...p, buildingId: 0, x: 320 }] };
    const f = incidentStep(s, new Map([[1, 0.5]])).weather.fire!;
    expect(f.intensity).toBeCloseTo(f.neighbors![0].intensity);
    expect(f.neighbors![1].intensity - f.intensity).toBeCloseTo(0.76 * 0.25);
  });
});

describe("ground lightning and local forest fires", () => {
  it("runs a naturally scheduled storm through the game clock with and without a save at approach", () => {
    const s = storm();
    let town = { ...s, gameMinutes: 0, weather: startWeather({ lat: -2.3, lng: 34.8, elev: 600, phase: 0.5, biome: "savanna", seed: 1 }) };
    // Find a natural onset without running an entire economy for a year.
    while (town.gameMinutes < YEAR_MIN) {
      const probe = weatherStep({ ...town, gameMinutes: town.gameMinutes + 10 });
      if (probe.weather.front?.dry && probe.weather.front.kind === "thunderstorm") break;
      town = probe;
    }
    const approach = step(town);
    const target = approach.weather.pendingStrike!;
    expect(target).toBeDefined();
    let live = approach;
    let resumed = reload(approach);
    while (live.gameMinutes < target.at) {
      live = step(live);
      resumed = step(resumed);
    }
    expect(live.weather.strike).toEqual(target);
    expect(live.weather.fire).toBeDefined();
    expect(resumed.weather).toEqual(live.weather);
  });

  it("only reserves confirmed forest, independent of terrain insertion order and subsequent samples", () => {
    const s = storm();
    const unknown = incidentStep({ ...s, zones: emptyZones() });
    expect(unknown.weather.pendingStrike).toBeUndefined();
    expect(incidentStep({ ...unknown, zones: s.zones, gameMinutes: start + 10 }).weather.pendingStrike).toBeUndefined();
    const planned = incidentStep(s);
    const p = planned.weather.pendingStrike!;
    expect(p).toMatchObject({ buildingId: 1, id: start });
    expect(pickExtractSpot(planned, s.buildings[1])).toBeNull();
    expect(extractPatchAt(planned, 1, p.x, p.y)).toBeNull();
    const terrain = { ...s.zones.terrain };
    for (const [x, y] of fieldWorkCandidates(s.buildings[1])) terrain[qkey(x, y)] = { land: "forest", slope: 0 };
    const sampled = { ...s, zones: { ...s.zones, terrain } };
    expect(incidentStep(sampled).weather.pendingStrike).toEqual(incidentStep({
      ...sampled, zones: { ...s.zones, terrain: Object.fromEntries(Object.entries(terrain).reverse()) },
    }).weather.pendingStrike);
    expect(incidentStep({ ...planned, zones: sampled.zones, gameMinutes: p.at }).weather.strike).toEqual(p);
    expect(incidentStep({ ...planned, buildings: {}, gameMinutes: p.at }).weather.strike).toBeUndefined();
  });

  it("restores reservations, impact and persistent fire exactly once, including a burn outliving its front", () => {
    const planned = reload(incidentStep(storm()));
    const target = planned.weather.pendingStrike!;
    expect(target).toBeDefined();
    let s = reload(incidentStep({ ...planned, gameMinutes: target.at }));
    expect(s.weather.strike).toEqual(target);
    expect(s.weather.pendingStrike).toBeUndefined();
    expect(s.weather.fire?.phase).toBe("smoulder");
    expect(s.events.at(-1)?.pos).toEqual([target.x, target.y]);
    const originalStock = s.stock;
    for (let i = 1; i <= 20; i++) {
      if (i === 3) {
        s = reload({ ...s, weather: { ...s.weather, front: undefined } });
        expect(s.weather.strike).toBeUndefined();
        expect(s.weather.fire?.phase).toBe("burning");
      }
      s = incidentStep({ ...s, gameMinutes: target.at + i * 10 });
    }
    expect(s.weather.fire).toBeUndefined();
    expect(s.fieldPatches).toHaveLength(1);
    expect(s.fieldPatches[0]).toMatchObject({ kind: "forestry", phase: "depleted", buildingId: 1, x: target.x, y: target.y });
    expect(s.stock).toEqual(originalStock);
    expect(s.chronicle.filter((e) => e.kind === "forestFire")).toHaveLength(1);
    expect(s.events).toHaveLength(2);
  });

  it("lets a wet tree survive, rain extinguish a fire, and a demolished workplace release a burning stand", () => {
    const planned = incidentStep(storm());
    const wet = incidentStep({ ...planned, gameMinutes: planned.weather.pendingStrike!.at, weather: { ...planned.weather, surface: 1 } });
    expect(wet.weather.strike).toBeDefined();
    expect(wet.weather.fire).toBeUndefined();
    const s = struck();
    const rained = incidentStep({ ...s, gameMinutes: s.gameMinutes + 10, weather: { ...s.weather, now: { ...s.weather.now, precip: 3 } } });
    expect(rained.weather.fire).toBeUndefined();
    expect(rained.fieldPatches).toEqual([]);
    const gone = incidentStep({ ...s, buildings: {}, gameMinutes: s.gameMinutes + 10 });
    expect(gone.weather.fire).toBeUndefined();
    expect(gone.fieldPatches).toEqual([]);
  });

  it("can kindle on the leading edge and die out in the approaching downpour without a crew", () => {
    const s = storm();
    s.weather.front = { ...s.weather.front!, dry: false, strength: 0.75 };
    s.weather.fireResponse = false;
    let next = reload(incidentStep(s));
    const at = next.weather.pendingStrike!.at;
    expect(at).toBeLessThan(s.weather.front.peakStart);
    while (next.gameMinutes < at) next = step(next);
    expect(next.weather.fire?.phase).toBe("smoulder");
    next = reload(next);
    while (next.gameMinutes < s.weather.front.peakEnd) next = step(next);
    expect(next.weather.fire).toBeUndefined();
    expect(next.fieldPatches).toEqual([]);
    expect(next.chronicle.filter((e) => e.kind === "forestFire")).toHaveLength(1);
  });

  it("diverts only available hands and honours the saved standing order to keep logging", () => {
    const s = struck();
    for (const r of Object.values(s.residents).slice(0, 3)) r.job = 1;
    expect(fireCrewHours(s, 1, [0, 0, 0, 0])).toBe(0);
    expect(fireCrewHours(s, 1, [1, 1, 1, 1])).toBeGreaterThan(0);
    expect(produceStep(s, 1, 1).prod.today[1]).toBeUndefined();
    expect(fieldWorkWorkerAssignments(s, s.buildings[1], 3).every((x) => x.kind === "tend")).toBe(true);
    const result = applyCmd(s, { type: "setFireResponse", on: false }, undefined);
    if (!result.ok) throw new Error(result.reason);
    expect(reload(result.sim).weather.fireResponse).toBe(false);
    expect(fireCrewHours(result.sim, 1, [1, 1, 1, 1])).toBe(0);
    expect(produceStep(result.sim, 1, 1).prod.today[1]).toBeGreaterThan(0);
    let next = s;
    for (let i = 0; i < 7; i++) next = step(next);
    expect(next.weather.fire).toBeUndefined();
    expect(next.fieldPatches).toEqual([]);
    expect(next.chronicle.filter((e) => e.kind === "forestFire")).toHaveLength(1);
  });

  it("discards damaged, stale or already delivered incident records", () => {
    const { weather: w, gameMinutes: t } = struck();
    expect(parseIncidents({ fire: { ...w.fire, intensity: Infinity }, pendingStrike: w.strike }, t, w.front)).toEqual({});
    expect(parseIncidents({ fire: w.fire, strike: w.strike }, t + 200)).toEqual({});
    expect(parseIncidents({ fire: { ...w.fire, x: 123.5 }, strike: { ...w.strike, id: 0 } }, t, w.front)).toEqual({});
  });
});
