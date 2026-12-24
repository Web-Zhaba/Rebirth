import { describe, expect, it } from "vitest";
import { planBuckets } from "./bucketCrew";
import { BUILDINGS } from "./buildings";
import { step } from "./clock";
import { evacuationOrders } from "./evacuation";
import { enterFirstPerson, performFpNeed, spawnPointFor } from "./firstPerson";
import { emptyGrowth } from "./growth";
import { toSnapshot } from "./handler";
import { incidentStep } from "./incidents";
import { callBlock } from "./leverCmds";
import { dailyStep, immigrationStep, lotFront } from "./people";
import { addRoad, emptyRoads } from "./roads";
import { parseSave } from "./save";
import type { Building, SimState } from "./types";
import { emptyZones } from "./zones";

const city = { name: "Woodland", lat: 23, lng: 13, foundedAt: 1_800_000_000_000 };

function building(id: number, x: number, template: string): Building {
  const t = BUILDINGS[template];
  const cy = 3 + t.d * 4;
  return { id, template, zone: t.zone, state: "active", paid: true, level: 1, streak: 0,
    lot: { cx: x, cy, angle: 0, w: t.w, d: t.d }, side: 1,
    footprint: [[x-4,cy-4],[x+4,cy-4],[x+4,cy+4],[x-4,cy+4]],
    height: t.height, labor: t.labor, done: t.labor, created: 0 };
}

function town(): SimState {
  const road = addRoad(emptyRoads(), [[0, 0], [100, 0]], "dirt", 1, [0]);
  if (!road.ok) throw new Error(road.reason);
  const a = emptyGrowth(1, 180);
  const house = building(1, 60, "izba");
  a.weather.site = { lat: 23, lng: 13, seed: 1, phase: 0, elev: 100, biome: "steppe" };
  a.weather.fire = { x: 60, y: house.lot.cy, at: 160, phase: "burning", intensity: 0.6, structureId: 1, buildingId: 0 };
  a.weather.surface = 0;
  a.weather.now = { temp: 30, wind: 3, cloud: 0, precip: 0, snow: false };
  return { ...a, gameMinutes: 180, realTime: city.foundedAt, nextBuildingId: 3,
    roads: road.graph, zones: emptyZones(), buildings: { 1: house, 2: building(2, 44, "well") } };
}

describe("house fire evacuation", () => {
  it("shares a road route with children first, preserving the address through reload and rescue", () => {
    const s = town();
    const h = Object.values(s.households).find(h => h.members.length >= 3)!;
    h.home = 1;
    s.weather.fireResponse = false;
    const orders = toSnapshot(s).weather.fire!.evacuees!;
    expect(orders.map(o => o.residentId).sort()).toEqual(h.members.slice().sort());
    expect(orders[0].child).toBe(true);
    expect(orders.at(-1)?.child).toBe(false);
    expect(orders.every(o => o.pts === orders[0].pts)).toBe(true);
    expect(orders[0].pts[0]).toEqual(lotFront(s.buildings[1]));
    expect(orders[0].pts.at(-1)?.[1]).toBe(0);
    expect(s.weather.fire!.evacuees).toBeUndefined();
    const loaded = parseSave(JSON.parse(JSON.stringify({ version: 4, city, sim: s })), city.foundedAt)!.sim;
    expect(evacuationOrders(loaded)).toEqual(orders);
    loaded.weather.now.precip = 5;
    const rescued = incidentStep(loaded);
    expect(rescued.weather.fire).toBeUndefined();
    expect(rescued.households[h.id].home).toBe(1);
    expect(evacuationOrders(rescued)).toEqual([]);
  });

  it("avoids a street blocked by burning woodland and a dangerous gathering point", () => {
    const s = town();
    s.households[1].home = 1;
    s.weather.fire!.neighbors = [{ x: 72, y: 0, buildingId: 0, at: 160, phase: "burning", intensity: 0.9 }];
    const pts = evacuationOrders(s)[0].pts;
    expect(pts.at(-1)![0]).toBeLessThan(60);
    expect(pts.at(-1)![1]).toBe(0);
  });

  it("keeps evacuees off the work and water rosters and releases the family on closure", () => {
    const s = town();
    const h = s.households[1];
    h.home = 1;
    s.buildings[3] = building(3, 92, "woodcutter");
    s.buildings[3].site = { forest: 1, rock: 0, water: 0 };
    s.residents[h.members[0]].job = 3;
    expect(planBuckets(s).map(t => t.residentId).some(id => h.members.includes(id))).toBe(false);
    s.weather.fireResponse = false;
    const a = step(s);
    expect(a.residents[h.members[0]].job).toBe(3);
    expect(a.stock.logs).toBe(s.stock.logs);
    s.buildings[1].durability = 11;
    const closed = incidentStep(s);
    expect(closed.households[1].home).toBeNull();
    expect(evacuationOrders(closed)).toEqual([]);
  });

  it("excludes unsafe vacancies from the HUD, new arrivals, daily settlement and calls", () => {
    const s = town();
    expect(toSnapshot(s).people.housing.free).toBe(0);
    expect(callBlock(s)).toContain("дома");
    expect(Object.values(dailyStep(s, { only: [] }).households).every(h => h.home === null)).toBe(true);
    s.incoming = [{ house: 1, arrive: s.gameMinutes }];
    const arrivals = immigrationStep(s, 10);
    expect(Object.values(arrivals.households).every(h => h.home === null)).toBe(true);
  });

  it("avoids a second avatar and denies shelter at a burning home even without roads", () => {
    const s = town();
    s.roads = emptyRoads();
    s.households[1].home = 1;
    const id = s.households[1].members[0];
    const entered = enterFirstPerson(s, id);
    if (!entered.ok) throw new Error(entered.reason);
    const orders = evacuationOrders(entered.sim);
    expect(orders.some(o => o.residentId === id)).toBe(false);
    expect(orders[0].pts).toHaveLength(2);
    expect(spawnPointFor(s, s.residents[id])).toEqual([3, 0]);
    expect(performFpNeed(entered.sim, { kind: "rest", buildingId: 1 }).ok).toBe(false);
  });
});
