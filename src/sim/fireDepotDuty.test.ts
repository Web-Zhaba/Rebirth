import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import { dispatchBuckets, planBuckets } from "./bucketCrew";
import { emptyGrowth } from "./growth";
import { incidentStep, parseIncidents } from "./incidents";
import { isAdultAge, ageOf, lotFront } from "./people";
import { addRoad, emptyRoads } from "./roads";
import { emptyZones, qkey } from "./zones";
import { parseSave } from "./save";
import { makeWildland, WILD_SIDE } from "./wildland";
import type { Building, SimState } from "./types";
import { polyLength, WALK_SPEED } from "./walkNet";

declare const process: { cpuUsage(): { user: number; system: number }; cpuUsage(start: { user: number; system: number }): { user: number; system: number } };
const now = 1_800_000_000_000, city = { name: "Test", lat: 45, lng: 1, foundedAt: now };
function b(id: number, x: number, template: string): Building {
  const t = BUILDINGS[template], d = t.d * 4, w = t.w * 4, y = 3 + d;
  return { id, template, zone: t.zone, lot: { cx: x, cy: y, w: t.w, d: t.d, angle: 0 }, side: 1,
    footprint: [[x-w+2,y-d+2],[x+w-2,y-d+2],[x+w-2,y+d-2],[x-w+2,y+d-2]], done: t.labor, labor: t.labor,
    paid: true, height: t.height, state: "active", created: 0, level: 1, streak: 0 };
}
function town(depot: boolean): SimState {
  const gameMinutes = 180, base = emptyGrowth(1, gameMinutes);
  const road = addRoad(emptyRoads(), [[0,0],[100,0],[200,0]], "dirt", 1, [0,0]);
  if (!road.ok) throw Error(road.reason);
  const house = b(2, 90, "izba5");
  const s: SimState = { ...base, roads: road.graph, zones: emptyZones(), realTime: now, gameMinutes,
    buildings: { 1: b(1, 10, depot ? "fireDepot" : "well"), 2: house }, nextBuildingId: 3 };
  s.weather.site = { lat: 45, lng: 1, seed: 1, phase: 0, elev: 100, biome: "steppe" };
  s.weather.fire = { buildingId: 0, structureId: 2, phase: "burning", x: 90, y: house.lot.cy, intensity: 0.72, at: gameMinutes };
  s.weather.now = { temp: 24, wind: 0, cloud: 0, precip: 0, snow: false };
  s.weather.snowpack = 0; s.weather.soil = s.weather.surface = 0.15;
  if (depot) for (const r of Object.values(s.residents).filter(r => isAdultAge(ageOf(r.born, gameMinutes))).slice(0, 3)) r.job = 1;
  return s;
}
const reload = (s: SimState) => parseSave({ version:4, city, sim: JSON.parse(JSON.stringify(s)) }, now)!.sim;
function sampled(s: SimState) {
  const trips = planBuckets(s);
  return incidentStep({ ...s, gameMinutes: s.gameMinutes + 10 }, 0, trips);
}
describe("fire station dispatch", () => {
  it("draws actual assigned adults and sends no water until their first route arrives", () => {
    const s = town(true), trips = planBuckets(s);
    expect(trips).toHaveLength(3);
    for (const t of trips) {
      expect(s.residents[t.residentId].job).toBe(1);
      expect(t.pts).toEqual([[10,3],[10,0],[90,0],[90,3]]);
      expect(t.arrival).toBeGreaterThan(s.gameMinutes);
    }
    const beforeArrival = incidentStep({ ...s, gameMinutes: s.gameMinutes + 1 }, 0, trips);
    const dry = incidentStep({ ...s, gameMinutes: s.gameMinutes + 1 }, 0, []);
    expect(beforeArrival.weather.fire!.intensity).toBe(dry.weather.fire!.intensity);
    expect(sampled(s).weather.fire!.intensity).toBeLessThan(s.weather.fire!.intensity);
  });
  it("shrinking a radius preserves accepted alarms (including across save/load), not future alarms", () => {
    const before = dispatchBuckets(town(true));
    const s = dispatchBuckets({ ...before, buildings: {...before.buildings, 1: {...before.buildings[1], fireRadius:50}} });
    expect(s.weather.fire?.depotCalls).toEqual(before.weather.fire?.depotCalls);
    const parsed = reload(s);
    expect(parsed.weather.fire?.buckets).toBeUndefined();
    expect(parsed.weather.fire?.depotCalls).toEqual(s.weather.fire?.depotCalls);
    expect(planBuckets(parsed)).toEqual(planBuckets(s));
    expect(planBuckets({ ...s, weather: {...s.weather, fire:{...s.weather.fire!, depotCalls: undefined}}})).toEqual([]);
  });
  it("returns from the distant site before a second dispatch, retaining that delay even across reload", () => {
    const s = town(true);
    const road = addRoad(emptyRoads(), [[-300,0],[0,0],[200,0]], "dirt", 1, [0,0]);
    if (!road.ok) throw Error(road.reason);
    s.roads = road.graph;
    s.gameMinutes = 420;
    s.buildings={1:{...b(1,0,"fireDepot"),fireRadius:300},2:b(2,-265,"izba5"),3:b(3,10,"izba5")};
    s.nextBuildingId=4;
    s.weather.soil=s.weather.surface=.9;
    const fire = (structureId:number,intensity:number) => ({ x:s.buildings[structureId].lot.cx, y:s.buildings[structureId].lot.cy,
      structureId, buildingId:0, phase:"burning" as const, intensity, at:s.gameMinutes });
    s.weather.fire={...fire(2,.01),neighbors:[fire(3,.72)],priority:2};
    let cur=dispatchBuckets(s);
    const outbound=planBuckets(cur);
    expect(outbound).toHaveLength(3);
    while(cur.weather.fire?.structureId===2 && cur.gameMinutes<480) cur=sampled(cur);
    const newTrips=planBuckets(cur);
    expect(cur.gameMinutes).toBe(440);
    expect(newTrips).toHaveLength(3);
    for(const t of newTrips) {
      const first=outbound.find(q=>q.residentId===t.residentId)!;
      expect(t.structureId).toBe(3);
      expect(t.call!.readyAt).toBeCloseTo(cur.gameMinutes+polyLength(first.pts)/WALK_SPEED);
      expect(t.arrival! - cur.gameMinutes).toBeGreaterThan(275/WALK_SPEED);
    }
    const loaded=reload(cur);
    expect(planBuckets(loaded)).toEqual(newTrips);
    const resumed=sampled(loaded).weather.fire, continued=sampled(cur).weather.fire;
    expect(resumed?.intensity).toBe(continued?.intensity);
    expect(resumed?.depotCalls).toEqual(continued?.depotCalls);
    expect(resumed?.buckets).toEqual(continued?.buckets);

    // Completing the only incident must not discard the return period.
    let isolated=dispatchBuckets({...s,weather:{...s.weather,fire:fire(2,.01)}});
    while(isolated.weather.fire && isolated.gameMinutes<480) isolated=sampled(isolated);
    expect(isolated.weather.fire).toBeUndefined();
    expect(isolated.weather.depotReturns).toHaveLength(3);
    const saved=reload(isolated);
    expect(saved.weather.depotReturns).toEqual(isolated.weather.depotReturns);
    saved.weather.fire={...fire(3,.72),at:saved.gameMinutes};
    expect(planBuckets(saved).map(t=>t.call?.readyAt)).toEqual(isolated.weather.depotReturns!.map(r=>r.until));
  });
  it("uses accessible roads only; a closed depot, a ruined link, a flooded entrance or unavailable crew sends nobody", () => {
    for (const mode of ["closed","unpaid","lost road","flooded","no staff","no workers","response off","unsafe station","unsafe homes"]) {
      const s = town(true);
      if (mode === "closed" || mode === "unpaid") s.buildings[1].state = mode === "closed" ? "planned" : "building";
      if (mode === "lost road") for (const e of Object.values(s.roads.edges)) e.labor = 20;
      if (mode === "flooded") s.zones.terrain[qkey(10,0)] = { land:"water", slope:0 };
      if (mode === "no staff") s.buildings[1].staff = 0;
      if (mode === "no workers") for (const r of Object.values(s.residents)) r.job = null;
      if (mode === "response off") s.weather.fireResponse = false;
      if (mode === "unsafe station") s.weather.fire!.neighbors = [{...s.weather.fire!, structureId:1, x:10, y:s.buildings[1].lot.cy}];
      if (mode === "unsafe homes") for (const h of Object.values(s.households)) h.home=2;
      expect(planBuckets(s),mode).toEqual([]);
    }
  });
  it("accounts for the commute to a night alarm; exhausted or distant workers do not instantly throw water", () => {
    const s = town(true);
    s.gameMinutes = 1080; s.weather.fire!.at=s.gameMinutes;
    for (const r of Object.values(s.residents)) if (r.job===1) r.commute=20;
    const trips = planBuckets(s);
    expect(trips).toHaveLength(3);
    expect(trips.every(t=>t.arrival! > s.gameMinutes+20)).toBe(true);
    expect(sampled(s).weather.fire?.intensity).toBeGreaterThan(s.weather.fire!.intensity);
  });
  it("chooses the nearer staffed depot and doesn't recruit a member again at a well", () => {
    const s = town(true);
    s.buildings[3] = b(3, 70, "fireDepot"); s.buildings[4] = b(4, 50, "well");
    const adults = Object.values(s.residents).filter(r => isAdultAge(ageOf(r.born, s.gameMinutes)));
    for (const r of adults.slice(3,6)) r.job = 3;
    const trips = planBuckets(s);
    expect(trips.map(t => t.depotId)).toEqual([3,3,3]);
    s.buildings[1].fireRadius = 50; s.buildings[3].fireRadius = 50;
    s.buildings[2] = b(2, 145, "izba5"); s.weather.fire!.x=145;
    expect(planBuckets(s).every(t => s.residents[t.residentId].job !== 1 && s.residents[t.residentId].job !== 3)).toBe(true);
  });
  it("fights an actual woodland incident without a well but never crosses a river on its final footpath", () => {
    const s = town(true);
    s.wildland = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(1), true);
    s.weather.fire = {x: 64, y:-24, buildingId:0, at:s.gameMinutes, phase:"smoulder", intensity:0.22};
    expect(planBuckets(s)).toHaveLength(3);
    expect(planBuckets(s)[0].pts.at(-1)).toEqual([64,-24]);
    const first = sampled(s);
    expect(first.weather.fire!.intensity).toBeLessThan(s.weather.fire.intensity);
    expect(sampled(first).weather.fire).toBeUndefined();
    const terrain = { ...s.zones.terrain };
    for(let x=-260;x<=390;x+=4) terrain[qkey(x,-12)]={land:"water",slope:0};
    expect(planBuckets({...s, zones:{...s.zones,terrain}})).toEqual([]);
  });
  it("rejects fake orders on load; routes and suppression never come from the save", () => {
    const s = dispatchBuckets(town(true)), fire = s.weather.fire!;
    const c = fire.depotCalls![0];
    const old = parseIncidents({fire:{...fire,depotCalls:[{...c,sent:NaN},{...c,x:9999},{...c,limit:9999},{...c,sent: s.gameMinutes+1}]}},s.gameMinutes);
    expect(old.fire?.depotCalls).toBeUndefined();
    const f = parseIncidents({fire:{...fire,depotCalls:[c,c,{...c,residentId:501},{...c,residentId:502,readyAt:1e9}]}},s.gameMinutes).fire!;
    expect(f.depotCalls).toHaveLength(2);
    expect(planBuckets({...s,weather:{...s.weather,fire:f}}).some(t=>t.residentId===501)).toBe(false);
    expect(parseIncidents({depotReturns:[{residentId:1,depotId:1,until:1e9}]},s.gameMinutes).depotReturns).toBeUndefined();
  });
  it("quenches the same roof faster than three volunteers without consuming extra population", () => {
    const run = (depot: boolean) => {
      let s = town(depot);
      const start = s.gameMinutes, people = Object.keys(s.residents);
      while (s.weather.fire && s.gameMinutes-start < 150) s = sampled(s);
      expect(Object.keys(s.residents)).toEqual(people);
      expect(s.weather.fire).toBeUndefined();
      expect(s.buildings[2].state).toBe("active");
      return { minutes:s.gameMinutes-start, damage:100-(s.buildings[2].durability ?? 100) };
    };
    const station = run(true), well = run(false);
    expect(station.minutes).toBeLessThan(well.minutes);
    expect(station.damage).toBeLessThan(well.damage);
    expect(polyLength(planBuckets(town(true))[0].pts)).toBe(86);
    expect(lotFront(town(true).buildings[1])).toEqual(lotFront(town(false).buildings[1]));
    if (import.meta.env.VITE_FIRE_DEPOT_BENCH === "1") console.log("Matched roof, initial heat 0.72, 86 m, 3 adults:",JSON.stringify({well,station}));
  });
  it.runIf(import.meta.env.VITE_FIRE_DEPOT_BENCH === "1")("reports warmed-up dispatch CPU (same town, 7 samples of at least 125 ms)", async () => {
    const cpuUsage = process.cpuUsage.bind(process);
    for (const depot of [false,true]) {
      const s = dispatchBuckets(town(depot));
      for(let i=0;i<200;i++) planBuckets(s);
      const samples:number[] = [];
      for(let j=0;j<7;j++) { const start=cpuUsage(), end=performance.now()+125; let n=0;
        do { for(let i=0;i<100;i++) planBuckets(s); n+=100; } while(performance.now()<end);
        const t=cpuUsage(start); samples.push((t.user+t.system)/n); }
      samples.sort((a,b)=>a-b);
      console.log(depot?"depot":"well", "median CPU us/plan",samples[3],"range",[samples[0],samples[6]]);
    }
  });
});