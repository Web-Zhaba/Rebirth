import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import {
  advanceFieldWork,
  dailyFieldWork,
  FIELD_WORK_PROFILES,
  fieldWorkCandidates,
  fieldWorkReach,
  fieldWorkStats,
  fieldWorkSig,
  fieldWorkWorkerAssignments,
  fireDuty,
  pickExtractSpot,
  extractPatchAt,
  pruneFieldPatches,
  validFieldSpots,
} from "./fieldWork";
import { emptyGrowth, seedOf } from "./growth";
import { computeLife } from "./life";
import { dailyEconomy, economyStats, fireCrewHours, fireCrewHoursByBuilding, produceStep } from "./production";
import { addRoad, emptyRoads } from "./roads";
import { parseSave } from "./save";
import { DAY_MIN, YEAR_MIN } from "./time";
import type { Building, City, FieldPatch, Household, Resident, SimState, TerrainInfo } from "./types";
import { emptyZones, qkey } from "./zones";

const NOW = 1_800_000_000_000;
const city: City = { name: "Лесной", lat: 57.5, lng: 39.8, foundedAt: NOW };

function makeBuilding(template: string, id = 1, cx = 100, cy = 20, site = { forest: 0.8, water: 0, rock: 0 }): Building {
  const t = BUILDINGS[template];
  const hw = t.along / 2;
  const hd = t.deep / 2;
  return {
    id,
    template,
    zone: t.zone,
    lot: { cx, cy, angle: 0, w: t.w, d: t.d },
    side: 1,
    footprint: [
      [cx - hw, cy - hd],
      [cx + hw, cy - hd],
      [cx + hw, cy + hd],
      [cx - hw, cy + hd],
    ],
    height: t.height,
    state: "active",
    labor: t.labor,
    done: t.labor,
    created: 0,
    paid: true,
    level: 1,
    streak: 0,
    site,
  };
}

function makeSim(extraBuildings: Building[] = [makeBuilding("woodcutter")]): SimState {
  const r = addRoad(emptyRoads(), [[0, 0], [100, 0], [200, 0]], "dirt", 1, [0, 0]);
  if (!r.ok) throw new Error(r.reason);
  const growth = emptyGrowth(seedOf(NOW), 0);
  const buildings: Record<number, Building> = {};
  for (const b of extraBuildings) buildings[b.id] = b;
  return {
    realTime: NOW,
    gameMinutes: 600,
    roads: r.graph,
    zones: emptyZones(),
    ...growth,
    buildings,
    nextBuildingId: extraBuildings.length + 1,
  };
}

describe("fieldWork simulation (forestry)", () => {
  it("reserves each burning tree even when crews keep logging and lets wild scars recover naturally", () => {
    const sim = makeSim();
    const wc = sim.buildings[1];
    const [x, y] = validFieldSpots(sim, wc)[0];
    sim.zones.terrain[qkey(x, y)] = { land: "forest", slope: 0 };
    const point = { buildingId: 0, x, y, at: 600, phase: "burning" as const, intensity: 0.7 };
    sim.weather.fire = { ...point, x: x + 40 };
    sim.weather.fireResponse = false;
    expect(pickExtractSpot(sim, wc)).toEqual([x, y]);
    const before = fieldWorkSig(sim);
    sim.weather.fire.neighbors = [point];
    expect(pickExtractSpot(sim, wc)).toBeNull();
    expect(extractPatchAt(sim, wc.id, x, y)).toBeNull();
    const reserved = fieldWorkSig(sim);
    expect(reserved).not.toBe(before);
    point.intensity = 0.4;
    expect(fieldWorkSig(sim)).toBe(reserved);
    delete sim.weather.fire;
    sim.fieldPatches = [{ id: 1, kind: "forestry", buildingId: 0, x, y, r: 4, phase: "depleted", progress: 0, at: 0 }];
    expect(pickExtractSpot(sim, wc)).toBeNull();
    expect(fieldWorkStats(sim, wc).depleted).toBe(0);
    sim.gameMinutes = FIELD_WORK_PROFILES.forestry.naturalRecoverDays * DAY_MIN;
    expect(dailyFieldWork(sim)[0]).toMatchObject({ buildingId: 0, phase: "recovering" });
  });

  it("shares each workplace's available hours across its trees and ignores wild points", () => {
    const sim = makeSim([makeBuilding("woodcutter"), makeBuilding("woodcutter", 2, 170)]);
    sim.gameMinutes = 240;
    const [a, b] = Object.values(sim.residents);
    a.job = 1;
    b.job = 2;
    const wild = { buildingId: 0, x: 140, y: 80, at: 230, phase: "burning" as const, intensity: 0.7 };
    const first = { ...wild, buildingId: 1, x: 105 };
    const second = { ...wild, buildingId: 2, x: 170 };
    const scales = [1, 1, 1, 1];
    sim.weather.fire = { ...wild, neighbors: [first, second] };
    const initial = fireCrewHoursByBuilding(sim, 1, scales);
    expect([...initial.keys()]).toEqual([1, 2]);
    sim.weather.fire.neighbors = [first, { ...first, x: 125 }, second];
    expect(fireCrewHoursByBuilding(sim, 1, scales)).toEqual(initial);
    expect(fireCrewHours(sim, 1, scales)).toBeCloseTo(initial.get(1)! + initial.get(2)!);
    expect(fireCrewHoursByBuilding(sim, 1, [0, 0, 0, 0]).size).toBe(0);
    expect(fireDuty(sim.weather, 0)).toBe(false);
    expect(fieldWorkWorkerAssignments(sim, sim.buildings[1], 2).map((slot) => slot.kind === "tend" && slot.at[0])).toEqual([110, 120]);
    const output = produceStep(sim, 1, 1).prod.today;
    expect(output[1]).toBeUndefined();
    expect(output[2]).toBeUndefined();
    expect(economyStats(sim).fireCrews).toBe(2);
    expect(economyStats({ ...sim, gameMinutes: 960 }).fireCrews).toBe(0);
    sim.weather.fireResponse = false;
    expect(fireCrewHoursByBuilding(sim, 1, scales).size).toBe(0);
    expect(economyStats(sim).fireCrews).toBe(0);
  });

  it("generates candidates inside reach and filters out roads, buildings, fields, clearings, and non-forest terrain", () => {
    const wc = makeBuilding("woodcutter", 1, 100, 20);
    const house = makeBuilding("izba", 2, 130, 50, { forest: 0, water: 0, rock: 0 });
    let sim = makeSim([wc, house]);
    const cands = fieldWorkCandidates(wc);
    expect(cands.length).toBeGreaterThan(20);
    const reach = fieldWorkReach(wc);
    for (const [x, y] of cands) {
      const d = Math.hypot(x - wc.lot.cx, y - wc.lot.cy);
      expect(d).toBeGreaterThanOrEqual(15);
      expect(d).toBeLessThanOrEqual(reach);
    }

    const terrain: Record<string, TerrainInfo> = {};
    for (const [x, y] of cands) {
      terrain[qkey(x, y)] = { land: y > 40 ? "forest" : "meadow", slope: 0 };
    }
    sim = {
      ...sim,
      zones: {
        ...sim.zones,
        terrain,
        fields: [{ id: 1, pts: [[80, 50], [120, 50], [120, 100], [80, 100]], area: 2000 }],
      },
    };
    const spots = validFieldSpots(sim, wc);
    expect(spots.length).toBeGreaterThan(0);
    for (const [x, y] of spots) {
      expect(y).toBeGreaterThan(40);
      expect(x > 80 && x < 120 && y > 50 && y < 100).toBe(false);
    }
  });

  it("keeps baseline yield intact when fresh, drops on felling, and recovers with planting & daily growth", () => {
    const wc = makeBuilding("woodcutter", 1, 100, 20, { forest: 0.8, water: 0, rock: 0 });
    let sim = makeSim([wc]);
    const fresh = fieldWorkStats(sim, wc);
    expect(fresh.healthShare).toBe(1);
    expect(fresh.yieldFactor).toBeCloseTo(1, 9);

    const residents: Record<number, Resident> = {};
    const members: number[] = [];
    for (let i = 1; i <= 4; i++) {
      residents[i] = {
        id: i,
        first: "Иван",
        last: "Лесов",
        sex: "m",
        born: sim.gameMinutes - 28 * YEAR_MIN,
        household: 1,
        spouse: null,
        job: 1,
        commute: 4,
        idleDays: 0,
        literate: false,
        school: 0,
      };
      members.push(i);
    }
    const households: Record<number, Household> = {
      1: { id: 1, last: "Лесов", home: null, members, arrived: 0, founder: true, mood: 70 },
    };
    sim = {
      ...sim,
      residents,
      households,
      nextPersonId: 5,
      nextHouseholdId: 2,
      stock: { ...sim.stock, tools: 50 },
    };

    for (let t = 0; t < 16; t++) {
      sim = produceStep(sim, 1);
    }
    expect(sim.fieldPatches.length).toBeGreaterThan(0);
    const mid = fieldWorkStats(sim, wc);
    expect(mid.depleted + mid.recovering).toBeGreaterThan(0);
    expect(mid.healthShare).toBeLessThan(1);
    expect(mid.yieldFactor).toBeLessThan(1);

    for (let t = 0; t < 12; t++) {
      sim = produceStep(sim, 1);
    }
    expect(sim.fieldPatches.some((p) => p.phase === "recovering")).toBe(true);

    let cur: SimState = {
      ...sim,
      fieldPatches: sim.fieldPatches.map((p) => ({ ...p, phase: "recovering" as const, progress: 0.2 })),
    };
    for (let d = 0; d < 20; d++) {
      cur = dailyEconomy({ ...cur, gameMinutes: cur.gameMinutes + DAY_MIN });
    }
    expect(cur.fieldPatches).toHaveLength(0);
    expect(fieldWorkStats(cur, wc).yieldFactor).toBeCloseTo(1, 9);
  });

  it("self-seeds orphaned depleted patches when woodcutter is demolished and prunes patches covered by roads", () => {
    const wc = makeBuilding("woodcutter", 1, 100, 20);
    const patch: FieldPatch = {
      id: 1,
      kind: "forestry",
      buildingId: 1,
      x: 100,
      y: 80,
      r: 9.5,
      phase: "depleted",
      progress: 0,
      at: 0,
    };
    const roadPatch: FieldPatch = {
      id: 2,
      kind: "forestry",
      buildingId: 1,
      x: 100,
      y: 2,
      r: 9.5,
      phase: "depleted",
      progress: 0,
      at: 0,
    };
    const sim = makeSim([wc]);
    const pruned = pruneFieldPatches({ ...sim, fieldPatches: [patch, roadPatch] });
    expect(pruned.map((p) => p.id)).toEqual([1]);

    const orphaned = {
      ...sim,
      buildings: {},
      fieldPatches: [patch],
      gameMinutes: FIELD_WORK_PROFILES.forestry.naturalRecoverDays * DAY_MIN + 100,
    };
    const regrown = dailyFieldWork(orphaned);
    expect(regrown).toHaveLength(1);
    expect(regrown[0].phase).toBe("recovering");
    expect(regrown[0].progress).toBeGreaterThan(0);
  });

  it("persists fieldPatches across saves and migrates legacy forestry & replant favor saves cleanly", () => {
    const sim = makeSim();
    const adv = advanceFieldWork(sim, sim.buildings[1], 14, 3, [], {});
    const withPatches: SimState = {
      ...sim,
      fieldPatches: adv.fieldPatches,
      prod: { ...sim.prod, fieldWork: adv.accMap },
    };
    const roundTrip = parseSave({ version: 4, city, sim: JSON.parse(JSON.stringify(withPatches)) }, NOW + 10_000);
    expect(roundTrip).not.toBeNull();
    expect(roundTrip!.sim.fieldPatches).toEqual(adv.fieldPatches);
    expect(roundTrip!.sim.prod.fieldWork).toEqual(adv.accMap);

    // Save without fieldPatches or legacy forestry loads with empty array
    const rawEmpty = JSON.parse(JSON.stringify(sim));
    delete rawEmpty.fieldPatches;
    const emptyLoad = parseSave({ version: 4, city, sim: rawEmpty }, NOW + 10_000);
    expect(emptyLoad).not.toBeNull();
    expect(emptyLoad!.sim.fieldPatches).toEqual([]);

    // Legacy v4 save with `sim.forestry`, `sim.prod.forestry`, and `fp.activeFavor.kind = "replant"`
    const rawLegacy = JSON.parse(JSON.stringify(sim));
    delete rawLegacy.fieldPatches;
    rawLegacy.residents = {
      1: {
        id: 1,
        first: "Иван",
        last: "Лесов",
        sex: "m",
        born: 0,
        household: 1,
        spouse: null,
        job: 1,
        commute: 4,
        idleDays: 0,
        literate: false,
        school: 0,
      },
    };
    rawLegacy.households = { 1: { id: 1, last: "Лесов", home: null, members: [1], arrived: 0, founder: true, mood: 70 } };
    rawLegacy.forestry = [
      { id: 1, buildingId: 1, x: 100, y: 80, r: 9.5, phase: "felled", growth: 0, at: 50 },
      { id: 2, buildingId: 1, x: 120, y: 90, r: 9.0, phase: "growing", growth: 0.4, at: 100 },
    ];
    rawLegacy.prod.forestry = { 1: { fell: 4.5, plant: 1.1 } };
    rawLegacy.fp = {
      residentId: 1,
      active: true,
      x: 0,
      y: 0,
      heading: 0,
      relations: {},
      talkedToday: {},
      shiftsDone: 0,
      favorsDone: 0,
      activeFavor: {
        fromId: 1,
        fromName: "Иван Лесов",
        kind: "replant",
        targetId: 1,
        goal: 1,
        progress: 0,
        text: "Высадить саженцы",
      },
    };
    const migrated = parseSave({ version: 4, city, sim: rawLegacy }, NOW + 10_000);
    expect(migrated).not.toBeNull();
    expect(migrated!.sim.fieldPatches).toEqual([
      { id: 1, kind: "forestry", buildingId: 1, x: 100, y: 80, r: 9.5, phase: "depleted", progress: 0, at: 50 },
      { id: 2, kind: "forestry", buildingId: 1, x: 120, y: 90, r: 9.0, phase: "recovering", progress: 0.4, at: 100 },
    ]);
    expect(migrated!.sim.prod.fieldWork).toEqual({ 1: { extract: 4.5, tend: 1.1 } });
    expect(migrated!.sim.fp?.favors).toHaveLength(1);
    expect(migrated!.sim.fp?.favors[0].kind).toBe("tend");
    expect(migrated!.sim.fp?.favors[0].status).toBe("active");
    expect(migrated!.sim.fp?.favors[0].what).toBe("Высадить саженцы");
    expect(migrated!.sim.fp?.favors[0].where).toBeTruthy();
  });

  it("sends lumberjacks out into the woodcutter radius with midday carry trips", () => {
    const house = makeBuilding("izba", 2, 20, 12, { forest: 0, water: 0, rock: 0 });
    const wc = makeBuilding("woodcutter", 1, 100, 20, { forest: 0.8, water: 0, rock: 0 });
    let sim = makeSim([wc, house]);
    const residents: Record<number, Resident> = {};
    const members: number[] = [];
    for (let i = 1; i <= 3; i++) {
      residents[i] = {
        id: i,
        first: "Павел",
        last: "Боров",
        sex: "m",
        born: sim.gameMinutes - 30 * YEAR_MIN,
        household: 1,
        spouse: null,
        job: 1,
        commute: 4,
        idleDays: 0,
        literate: false,
        school: 0,
      };
      members.push(i);
    }
    sim = {
      ...sim,
      residents,
      households: { 1: { id: 1, last: "Боров", home: house.id, members, arrived: 0, founder: true, mood: 70 } },
      nextPersonId: 4,
      nextHouseholdId: 2,
      fieldPatches: [{ id: 1, kind: "forestry", buildingId: 1, x: 100, y: 70, r: 9.5, phase: "depleted", progress: 0, at: 0 }],
    };

    const life = computeLife(sim, 1);
    const forestWorkers = life.rests.filter((r) => r.work?.at && !r.work.station);
    expect(forestWorkers.length).toBe(2);
    expect(forestWorkers.some((r) => r.work?.task === "felling")).toBe(true);
    expect(forestWorkers.some((r) => r.work?.task === "planting")).toBe(true);
    expect(life.trips.some((t) => t.midday && t.carry && t.carryCargo === "logs")).toBe(true);
    expect(life.trips.some((t) => t.midday && t.carry && t.carryCargo === "saplings")).toBe(true);
    expect(life.trips.some((t) => t.midday && !t.carry)).toBe(true);
  });
});

describe("fieldWork simulation (fishing & boats)", () => {
  it("filters water candidates, depletes and recovers fishing spots, and preserves yield floor", () => {
    const pier = makeBuilding("fisher", 1, 100, 10, { forest: 0, water: 0.7, rock: 0 });
    let sim = makeSim([pier]);
    const cands = fieldWorkCandidates(pier);
    const terrain: Record<string, TerrainInfo> = {};
    for (const [x, y] of cands) {
      terrain[qkey(x, y)] = { land: y > 25 ? "water" : "meadow", slope: 0 };
    }
    sim = {
      ...sim,
      zones: { ...sim.zones, terrain },
    };

    const spots = validFieldSpots(sim, pier);
    expect(spots.length).toBeGreaterThan(0);
    for (const [, y] of spots) expect(y).toBeGreaterThan(25);

    const residents: Record<number, Resident> = {};
    const members: number[] = [];
    for (let i = 1; i <= 4; i++) {
      residents[i] = {
        id: i,
        first: "Пётр",
        last: "Рыбаков",
        sex: "m",
        born: sim.gameMinutes - 28 * YEAR_MIN,
        household: 1,
        spouse: null,
        job: 1,
        commute: 4,
        idleDays: 0,
        literate: false,
        school: 0,
      };
      members.push(i);
    }
    sim = {
      ...sim,
      residents,
      households: { 1: { id: 1, last: "Рыбаков", home: null, members, arrived: 0, founder: true, mood: 70 } },
      nextPersonId: 5,
      nextHouseholdId: 2,
    };

    for (let t = 0; t < 20; t++) sim = produceStep(sim, 1);
    expect(sim.fieldPatches.some((p) => p.kind === "fishing")).toBe(true);
    const stats = fieldWorkStats(sim, pier);
    expect(stats.kind).toBe("fishing");
    expect(stats.yieldFactor).toBeGreaterThanOrEqual(0.75);
    expect(stats.yieldFactor).toBeLessThanOrEqual(1);

    for (let t = 0; t < 14; t++) sim = produceStep(sim, 1);
    expect(sim.fieldPatches.some((p) => p.kind === "fishing" && p.phase === "recovering")).toBe(true);

    let cur: SimState = {
      ...sim,
      fieldPatches: sim.fieldPatches.map((p) => ({ ...p, phase: "recovering" as const, progress: 0.35 })),
    };
    for (let d = 0; d < 12; d++) {
      cur = dailyEconomy({ ...cur, gameMinutes: cur.gameMinutes + DAY_MIN });
    }
    expect(cur.fieldPatches).toHaveLength(0);
  });

  it("schedules boat trips on open water and switches to ice-fishing walks when water freezes", () => {
    const house = makeBuilding("izba", 2, 20, 12, { forest: 0, water: 0, rock: 0 });
    const pier = makeBuilding("fisher", 1, 100, 10, { forest: 0, water: 0.7, rock: 0 });
    let sim = makeSim([pier, house]);
    const cands = fieldWorkCandidates(pier);
    const terrain: Record<string, TerrainInfo> = {};
    for (const [x, y] of cands) {
      terrain[qkey(x, y)] = { land: y > 25 ? "water" : "meadow", slope: 0 };
    }
    const residents: Record<number, Resident> = {};
    const members: number[] = [];
    for (let i = 1; i <= 3; i++) {
      residents[i] = {
        id: i,
        first: "Никита",
        last: "Волгин",
        sex: "m",
        born: sim.gameMinutes - 30 * YEAR_MIN,
        household: 1,
        spouse: null,
        job: 1,
        commute: 4,
        idleDays: 0,
        literate: false,
        school: 0,
      };
      members.push(i);
    }
    sim = {
      ...sim,
      zones: { ...sim.zones, terrain },
      residents,
      households: { 1: { id: 1, last: "Волгин", home: house.id, members, arrived: 0, founder: true, mood: 70 } },
      nextPersonId: 4,
      nextHouseholdId: 2,
      fieldPatches: [{ id: 1, kind: "fishing", buildingId: 1, x: 100, y: 65, r: 6.5, phase: "depleted", progress: 0, at: 0 }],
    };

    // Open water: boat rests & boat trips; road walk commutes stay on land (ending at pier door, never water)
    const summer = computeLife({ ...sim, weather: { ...sim.weather, ice: 0 } }, 1);
    const boatWorkers = summer.rests.filter((r) => r.work?.boat);
    expect(summer.rests.map(r => r.work?.fishing)).toEqual([0, 1, 2].map(index => ({ index, reach: 100 })));
    expect(boatWorkers.length).toBe(2);
    const boatTrips = summer.trips.filter((t) => t.kind === "boat");
    expect(boatTrips.length).toBeGreaterThanOrEqual(4); // launch + midday + dock per boat worker
    const landCommutes = summer.trips.filter((t) => t.kind === "walk" && !t.midday);
    expect(landCommutes.length).toBeGreaterThan(0);
    for (const w of landCommutes) {
      for (const pt of w.pts) expect(pt[1]).toBeLessThanOrEqual(25);
    }

    // Thick ice: switches to walking out onto the ice without boats
    const winter = computeLife({ ...sim, weather: { ...sim.weather, ice: 0.8 } }, 1);
    expect(winter.rests.some((r) => r.work?.boat)).toBe(false);
    expect(winter.rests.some(r => r.work?.fishing)).toBe(false);
    expect(winter.trips.some((t) => t.kind === "boat")).toBe(false);
    expect(winter.trips.some((t) => t.kind === "walk" && t.midday)).toBe(true);
  });
});

// A live oracle: the pre-cache computation, using the current rules for both trades.
function uncachedSpots(s: SimState, b: Building): [number, number][] {
  const p = b.template === "fisher" ? FIELD_WORK_PROFILES.fishing : FIELD_WORK_PROFILES.forestry;
  const clear = fieldWorkCandidates(b).filter(([x, y]) => p.isClearSpot(s, x, y));
  return clear.some(([x, y]) => s.zones.terrain[qkey(x, y)])
    ? clear.filter(([x, y]) => p.isTerrainSpot(s, x, y)) : clear.slice(0, p.fallbackSpotCap(b));
}

describe("candidate geometry, independent of production and save state", () => {
  it("observes construction, demolition, rotation, road width and moved road endpoints, even in place", () => {
    const s = makeSim(), b = s.buildings[1];
    const check = () => { const pts = validFieldSpots(s, b); expect(pts).toEqual(uncachedSpots(s,b)); return pts; };
    const [x,y] = check()[0], target = [x,y];
    const blocker = makeBuilding("izba", 2, x, y);
    s.buildings[2] = blocker; expect(check()).not.toContainEqual(target);
    blocker.lot.angle = .75; blocker.lot.w += 2; blocker.lot.cx += 7; check();
    delete s.buildings[2]; expect(check()).toContainEqual(target);
    const road = addRoad(s.roads, [[x-12,y],[x+12,y]], "dirt", 1, [0]);
    if (!road.ok) throw Error(road.reason);
    s.roads = road.graph; expect(check()).not.toContainEqual(target);
    const e = s.roads.edges[road.added[0]]; e.kind = "stone"; check();
    s.roads.nodes[e.a].y += 52; s.roads.nodes[e.b].y += 52; expect(check()).toContainEqual(target);
    delete s.roads.edges[e.id]; check();
  });

  it("tracks fields and completed clearings, but never caches the terrain verdict or a site fallback", () => {
    const s=makeSim(), b=s.buildings[1], f=makeBuilding("fisher", 3, 100,20,{forest:0,water:.7,rock:0});
    const check=()=>{ for(const z of [b,f]) expect(validFieldSpots(s,z)).toEqual(uncachedSpots(s,z)); };
    const [x,y]=validFieldSpots(s,b)[0];
    const pts: [number,number][]=[[x-5,y-5],[x+5,y-5],[x+5,y+5],[x-5,y+5]];
    s.zones.fields.push({id:83,pts,area:100}); check();
    pts[0][0]-=20; check(); s.zones.fields.pop(); check();
    const c={id:803,pts,area:100,forest:1,done:0,labor:10};
    s.clearings.push(c);check(); c.done=10; check(); s.clearings.pop();check();
    s.zones.terrain[qkey(x,y)]={land:"forest",slope:0};check();
    s.zones.terrain[qkey(x,y)].land="water";check();s.zones.terrain={};
    b.site={forest:.15,water:0,rock:0};check();
  });

  it("does not share mutable output, confuse cities, or store cache data in saves", () => {
    const s=makeSim(), other=makeSim(), b=s.buildings[1];
    other.zones.fields=s.zones.fields; other.buildings[2]=makeBuilding("izba",2,120,40);
    const untouched=JSON.stringify(s),expected=uncachedSpots(s,b);
    validFieldSpots(s,b)[0][0]+=999;
    expect(validFieldSpots(other,other.buildings[1])).toEqual(uncachedSpots(other,other.buildings[1]));
    expect(validFieldSpots(s,b)).toEqual(expected); expect(JSON.stringify(s)).toBe(untouched);
    const restored=parseSave(JSON.parse(JSON.stringify({version:4,city,sim:s})),NOW)!.sim;
    expect(validFieldSpots(restored,restored.buildings[1])).toEqual(uncachedSpots(restored,restored.buildings[1]));
  });
});
