import { describe, expect, it } from "vitest";
import { tripLength } from "../map/life";
import { BUCKETS, planBuckets } from "./bucketCrew";
import { step } from "./clock";
import { BUILDINGS } from "./buildings";
import { emptyGrowth } from "./growth";
import { addRoad, emptyRoads } from "./roads";
import type { Building, SimState } from "./types";
import { emptyZones } from "./zones";

function building(id: number, x: number, template = "izba5", y = 0): Building {
  const t = BUILDINGS[template];
  return { id, template, zone: t.zone, lot: { cx: x, cy: y + 3 + t.d * 4, angle: 0, w: t.w, d: t.d },
    side: 1, footprint: [], height: t.height, state: "active", labor: t.labor, done: t.labor,
    created: 0, paid: true, level: 1, streak: 0 };
}

function town(x = 80): SimState {
  const result = addRoad(emptyRoads(), [[0, 0], [100, 0], [200, 0]], "dirt", 1, [0, 0]);
  if (!result.ok) throw new Error(result.reason);
  const a = emptyGrowth(1);
  const house = building(2, x);
  a.weather.fire = { x, y: house.lot.cy, at: 0, structureId: 2, buildingId: 0, phase: "burning", intensity: 0.6 };
  return { ...a, gameMinutes: 1080, realTime: 0, zones: emptyZones(), roads: result.graph,
    buildings: { 1: building(1, 10, "well"), 2: house } };
}

describe("resident bucket crews", () => {
  it("diverts real workers during a shift, delivers water and keeps every resident", () => {
    const s = town();
    s.gameMinutes = 180; // 09:00
    s.weather.site = { lat: 23, lng: 13, seed: 1, phase: 0, elev: 100, biome: "steppe" };
    s.weather.fire!.at = s.gameMinutes - 20;
    s.weather.surface = 0;
    s.buildings[3] = building(3, 60, "woodcutter");
    s.buildings[3].site = { forest: 1, water: 0, rock: 0 };
    for (const t of planBuckets(s)) s.residents[t.residentId].job = 3;
    const noResponse = step({ ...s, weather: { ...s.weather, fireResponse: false } });
    const response = step(s);
    expect(response.weather.fire?.buckets).toHaveLength(3);
    expect(response.weather.fire!.intensity).toBeLessThan(noResponse.weather.fire!.intensity);
    expect(response.residents).toEqual(s.residents);
    expect(response.stock.logs).toBeLessThan(noResponse.stock.logs);
  });

  it("uses the shortest finished walk, including both door legs, with less water on longer runs", () => {
    const s = town(120);
    const trips = planBuckets(s);
    expect(trips).toHaveLength(BUCKETS.perRoof);
    expect(trips[0].pts).toEqual([[10, 3], [10, 0], [100, 0], [120, 0], [120, 3]]);
    expect(tripLength(trips[0].pts)).toBe(116);
    expect(trips[0].water).toBeLessThan(planBuckets(town(30))[0].water);
    expect(planBuckets(town(160))).toEqual([]);
    expect(planBuckets(s)).toEqual(trips);
  });

  it("ignores unbuilt connections, disabled response and burning or unfinished wells", () => {
    const s = town(120);
    const edge = Object.values(s.roads.edges)[1];
    edge.labor = 10;
    expect(planBuckets(s)).toEqual([]);
    const a = town();
    a.weather.fireResponse = false;
    expect(planBuckets(a)).toEqual([]);
    a.weather.fireResponse = true;
    a.buildings[1].state = "building";
    expect(planBuckets(a)).toEqual([]);
    a.buildings[1].state = "active";
    a.weather.fire!.neighbors = [{ ...a.weather.fire!, structureId: 1 }];
    expect(planBuckets(a)).toEqual([]);
  });

  it("reserves each adult once and shares limited well capacity between fires in urgency order", () => {
    const s = town();
    s.buildings[3] = building(3, 60);
    s.weather.fire!.neighbors = [{ ...s.weather.fire!, x: 60, structureId: 3, intensity: 0.95 }];
    const trips = planBuckets(s);
    expect(trips.map(t => t.structureId)).toEqual([3, 3, 3, 2]);
    expect(new Set(trips.map(t => t.residentId)).size).toBe(BUCKETS.perWell);
    s.buildings[4] = building(4, 90, "well");
    expect(planBuckets(s).map(t => t.wellId)).toEqual([4, 4, 4, 4, 1, 1]);
  });

  it("excludes children, pupils, diverted loggers and homes beyond muster range", () => {
    const s = town();
    const [a, b, c] = planBuckets(s).map(t => t.residentId);
    const d = 4;
    for (const r of Object.values(s.residents)) r.inClass = true;
    s.residents[a].inClass = false;
    s.residents[a].born = 0;
    s.residents[b].inClass = false;
    s.residents[b].job = 3;
    s.buildings[3] = building(3, 80, "woodcutter");
    s.weather.fire!.neighbors = [{ x: 60, y: 30, at: 0, buildingId: 3, phase: "burning", intensity: 0.6 }];
    s.residents[c].inClass = false;
    expect(planBuckets(s).map(t => t.residentId)).toEqual([c]);
    s.buildings[d] = building(d, 650);
    s.households[s.residents[c].household].home = d;
    expect(planBuckets(s)).toEqual([]);
  });
});
