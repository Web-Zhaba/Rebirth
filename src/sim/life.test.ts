import {makeFrame} from "../world/frame";
import type {Region} from "./region";
import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import { emptyGrowth } from "./growth";
import { Handler, type Storage } from "./handler";
import { CAMP_CLEAR, CART_SPEED, computeLife, LOAD, MAX_CARTS, MAX_ERRANDS, MAX_WALKERS, scheduleOf } from "./life";
import { OFFROAD_SPEED } from "./footRoutes";
import { rebalanceJobs } from "./people";
import { makeWildland, WILD_SIDE } from "./wildland";
import { shelterDoor } from "./shelters";
import { emptyLevers } from "./levers";
import { WALK_SPEED } from "./walkNet";
import type { FromWorker } from "./protocol";
import { addRoad, emptyRoads } from "./roads";
import { START_MINUTE_OF_DAY, YEAR_MIN } from "./time";
import type { Building, City, Household, Resident, RoadGraph, SimState, TerrainInfo } from "./types";
import { emptyZones, pointInPolygon, qkey, regenerateCells } from "./zones";
import type { Trip } from "../map/life";

const NOW = 1_800_000_000_000;
// the normal workday: off to work at 06-07, at work 07-19, home from 19
const { toWork: TO_WORK, workFrom: WORK_FROM, workTo: WORK_TO, homeAt: HOME_AT } = scheduleOf(emptyLevers());
const GM = 1080;

const lay = (g: RoadGraph, pts: [number, number][], labor = 0): RoadGraph => {
  const r = addRoad(g, pts, "dirt", 1, pts.slice(1).map(() => labor));
  if (!r.ok) throw new Error(r.reason);
  return r.graph;
};
// A built road along the x axis with a node every 100 m.
const roadAlong = (len = 3000): RoadGraph => lay(emptyRoads(), Array.from({ length: len / 100 + 1 }, (_, i): [number, number] => [i * 100, 0]));
// A built grid of n x n streets, 100 m apart.
function grid(n: number): RoadGraph {
  let g = emptyRoads();
  for (let i = 0; i < n; i++) {
    g = lay(g, [[0, i * 100], [(n - 1) * 100, i * 100]]);
    g = lay(g, [[i * 100, 0], [i * 100, (n - 1) * 100]]);
  }
  return g;
}

// A building whose door (lot front) is at (x, y + 3).
function building(id: number, template: string, x: number, y = 0, state: Building["state"] = "active"): Building {
  const t = BUILDINGS[template];
  return {
    id,
    template,
    zone: t.zone,
    lot: { cx: x, cy: y + 3 + 4 * t.d, angle: 0, w: t.w, d: t.d },
    side: 1,
    footprint: [[x, y + 5], [x + 1, y + 5], [x + 1, y + 6], [x, y + 6]],
    height: t.height,
    state,
    labor: t.labor,
    done: state === "active" ? t.labor : 0,
    created: 0,
    paid: true,
    level: 1,
    streak: 0,
  };
}

interface Home {
  home: number | null;
  jobs: (number | null)[]; // one adult per entry
}

function town(bs: Building[], homes: Home[], roads: RoadGraph = roadAlong()): SimState {
  const buildings: Record<number, Building> = {};
  for (const b of bs) buildings[b.id] = b;
  const residents: Record<number, Resident> = {};
  const households: Record<number, Household> = {};
  let pid = 1;
  homes.forEach((sp, i) => {
    const members: number[] = [];
    for (const job of sp.jobs) {
      const id = pid++;
      residents[id] = { id, first: "Иван", last: "Тестов", sex: "m", born: GM - 30 * YEAR_MIN, household: i + 1, spouse: null, job, commute: job === null ? null : 5, idleDays: 0, literate: false, school: 0 };
      members.push(id);
    }
    households[i + 1] = { id: i + 1, last: "Тестов", home: sp.home, members, arrived: 0, founder: false, mood: 60 };
  });
  return {
    realTime: NOW,
    gameMinutes: GM,
    roads,
    zones: emptyZones(),
    ...emptyGrowth(7, GM),
    buildings,
    nextBuildingId: bs.length + 1,
    residents,
    households,
    nextPersonId: pid,
    nextHouseholdId: homes.length + 1,
    events: [],
  };
}

const walks = (trips: Trip[]) => trips.filter((t) => t.kind === "walk" && !t.midday);
const errands = (trips: Trip[]) => trips.filter((t) => t.kind === "walk" && t.purpose === "errand");
const carts = (trips: Trip[]) => trips.filter((t) => t.kind === "cart");
const edgeBetween = (g: RoadGraph, x0: number, x1: number) =>
  Object.values(g.edges).find((e) => [g.nodes[e.a].x, g.nodes[e.b].x].sort((p, q) => p - q).join() === [x0, x1].join())!.id;

describe("walkers", () => {
  it("uses the actual inherited road between two built feeder branches, not an off-road teleport",()=>{
    const f=makeFrame(56,37),a=f.toLngLat(200,-800),b=f.toLngLat(200,800);
    const region:Region={origin:[37,56],neighbors:[{id:"a",name:["A","A"],lng:a[0],lat:a[1],population:24,form:"republic"},{id:"b",name:["B","B"],lng:b[0],lat:b[1],population:32,form:"republic"}],links:[{from:"a",to:"b",level:"stone",sections:[{bridge:false,points:[a,b]}]}]};
    const g=lay(lay(emptyRoads(),[[0,0],[200,0]]),[[200,450],[0,450]]);
    const s={...town([building(1,"izba",20),building(2,"smithy",20,450)],[{home:1,jobs:[2]}],g),region};
    const trips=walks(computeLife(s).trips).filter(t=>t.purpose==="work"||t.purpose==="home");
    expect(trips.length).toBeGreaterThan(0);
    expect(trips.some(t=>t.pts.some(([x,y])=>Math.abs(x-200)<8&&y<10)&&t.pts.some(([x,y])=>Math.abs(x-200)<8&&y>440))).toBe(true);
    expect(walks(computeLife({...s,region:{...region,links:[]}}).trips).some(t=>t.pts.some(([x,y])=>Math.abs(x-200)<8&&y>440))).toBe(false);
  });

  it("arrive by 07:00 and leave from 19:00", () => {
    const bs = [...Array.from({ length: 30 }, (_, i) => building(i + 1, "izba", 100 + i * 100)), building(100, "smithy", 3000), building(101, "shop", 2000)];
    const s = town(bs, Array.from({ length: 30 }, (_, i) => ({ home: i + 1, jobs: [i % 2 ? 100 : 101] })));
    const w = walks(computeLife(s).trips);
    expect(w).toHaveLength(60);
    for (const t of w) {
      expect(t.speed).toBeCloseTo(WALK_SPEED, 9);
      const len = t.pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - t.pts[i][0], p[1] - t.pts[i][1]), 0);
      if (t.id % 2 === 0) {
        expect(t.depart).toBeGreaterThanOrEqual(TO_WORK);
        expect(t.depart).toBeLessThan(TO_WORK + 60);
        expect(t.depart + len / t.speed).toBeLessThanOrEqual(WORK_FROM + 1e-6);
      } else {
        expect(t.depart).toBeGreaterThanOrEqual(HOME_AT);
        expect(t.depart).toBeLessThan(HOME_AT + 60);
      }
    }
    // the way back is the way there reversed
    const out = w.find((t) => t.id === 2)!;
    const back = w.find((t) => t.id === 3)!;
    expect(back.pts).toEqual([...out.pts].reverse());
    expect(out.pts[0][1]).toBeCloseTo(3, 6); // starts at the door
  });
  it("tags walkers with the resident they are and where they are heading", () => {
    const bs = [building(1, "izba", 100), building(2, "izba", 500), building(10, "tavern", 800), building(11, "smithy", 2000)];
    const s = town(bs, [{ home: 1, jobs: [10, 11] }, { home: 2, jobs: [11] }]);
    const w = walks(computeLife(s).trips);
    expect(w.length).toBeGreaterThan(0);
    for (const t of w) expect(typeof t.who).toBe("number");
    for (const t of w) expect([t.sex, typeof t.age]).toEqual([s.residents[t.who!].sex, "number"]); // what the figure is drawn from
    expect(w.some((t) => t.purpose === "work")).toBe(true);
    expect(w.some((t) => t.purpose === "home")).toBe(true);
    expect(w.filter((t) => t.who === 1).length).toBeGreaterThan(0);
  });
  it("sends at most 300 commuters but counts them all in the traffic", () => {
    const bs = [...Array.from({ length: 100 }, (_, i) => building(i + 1, "izba", 100 + (i % 20) * 100)), building(200, "smithy", 2500)];
    const s = town(bs, Array.from({ length: 100 }, (_, i) => ({ home: i + 1, jobs: [200, 200, 200, 200] })));
    const l = computeLife(s);
    expect(walks(l.trips)).toHaveLength(MAX_WALKERS * 2);
    expect(new Set(walks(l.trips).map((t) => t.id >> 1)).size).toBe(MAX_WALKERS);
    // all 400 commuters pass the last edge before the smithy, from every home
    expect(l.traffic[edgeBetween(s.roads, 2400, 2500)]).toBe(400);
  });
  it("keep the work hours of the «Долгий день»: off at 04-05, home from 21:00", () => {
    const bs = [building(1, "izba", 100), building(2, "smithy", 1000)];
    const s = town(bs, [{ home: 1, jobs: [2] }]);
    const long = { ...s, levers: { ...s.levers, strada: true } };
    const w = walks(computeLife(long).trips);
    const sch = scheduleOf(long);
    expect(sch).toEqual({ toWork: 4 * 60, workFrom: 5 * 60, workTo: 21 * 60, homeAt: 21 * 60 });
    expect(w.find((t) => t.purpose === "work")!.depart).toBeGreaterThanOrEqual(sch.toWork);
    expect(w.find((t) => t.purpose === "work")!.depart).toBeLessThan(sch.workFrom);
    expect(w.find((t) => t.purpose === "home")!.depart).toBeGreaterThanOrEqual(sch.homeAt);
    expect(computeLife(long).rests[0].work).toEqual({ at: null, from: sch.workFrom, to: sch.workTo, task: "forging" });
  });
  it("a pupil in class does not commute", () => {
    const s = town([building(1, "izba", 100), building(2, "smithy", 1000)], [{ home: 1, jobs: [2] }]);
    s.residents[1].inClass = true;
    expect(walks(computeLife(s).trips)).toHaveLength(0);
  });
  it("skips commuters without a finished home", () => {
    const bs = [building(1, "izba", 100), building(2, "izba", 200, 0, "building"), building(3, "smithy", 1000)];
    const s = town(bs, [{ home: 1, jobs: [3, null] }, { home: 2, jobs: [3] }, { home: null, jobs: [3] }]);
    expect(walks(computeLife(s).trips).map((t) => t.who).sort()).toEqual([1, 1, 2, 2]);
  });
});

describe("rests", () => {
  it("every resident has one: indoors in a finished house, else in the camp; at work in work hours", () => {
    const bs = [building(1, "izba", 100), building(2, "izba", 200, 0, "building"), building(3, "smithy", 1000), building(4, "garden", 1500)];
    const s = town(bs, [{ home: 1, jobs: [3, null, 4] }, { home: 2, jobs: [null] }, { home: null, jobs: [null, null] }], emptyRoads());
    const l = computeLife(s);
    expect(l.trips).toHaveLength(0); // no roads, no walks, yet everyone is there
    expect(l.rests.map((r) => r.who).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    const by = (id: number) => l.rests.find((r) => r.who === id)!;
    expect(by(1).home).toBeNull(); // in the house, out of sight
    expect(by(1).work).toEqual({ at: null, from: WORK_FROM, to: WORK_TO, task: "forging" }); // the smithy is worked indoors
    expect(by(2).work).toBeUndefined(); // no surveyed approach to the construction site
    expect([by(1).sex, typeof by(1).age]).toEqual(["m", "number"]);
    for (const id of [4, 5, 6]) {
      const d = Math.hypot(...by(id).home!);
      expect(d).toBeGreaterThanOrEqual(CAMP_CLEAR - 0.01); // the unfinished house and the tents: about the camp, clear of its middle
      expect(d).toBeLessThan(CAMP_CLEAR + 5);
    }
  });
  it("builders work on the construction sites in work hours, the jobless rest only while there is none", () => {
    const site = building(2, "izba", 300, 0, "building");
    const s = { ...town([building(1, "izba", 100), site, building(3, "smithy", 200)], [{ home: 1, jobs: [null, null, 3] }], emptyRoads()),
      wildland: makeWildland(new Uint8Array(WILD_SIDE * WILD_SIDE).fill(2), true) };
    s.residents[2].born = GM - 5 * YEAR_MIN; // a child: no builder
    const by = (l: ReturnType<typeof computeLife>, id: number) => l.rests.find((r) => r.who === id)!;
    const l = computeLife(s);
    const at = by(l, 1).work!.at!;
    const [out, back] = walks(l.trips).filter((t) => t.who === 1);
    expect(out.pts[0]).toEqual(by(l, 1).homeDoor);
    expect(out.pts.at(-1)).toEqual(at);
    expect(back.pts).toEqual([...out.pts].reverse());
    expect(back.depart).toBeGreaterThanOrEqual(WORK_TO);
    expect(by(l, 1).work!.build).toBe(true); // what the follow card calls a building site
    expect(by(l, 2).work).toBeUndefined();
    expect(by(l, 3).work!.at).toBeNull(); // the smith stays at the forge
    expect(by(l, 3).work!.build).toBeUndefined();
    const done = computeLife({ ...s, buildings: { ...s.buildings, 2: { ...site, state: "active" } } });
    expect(by(done, 1).work).toBeUndefined();
  });
  it("road builders leave and return on foot; a long site starts at the accessible end", () => {
    const roads = lay(emptyRoads(), [[-245, 0], [0, 0]], 98);
    const s = town([], [{ home: null, jobs: [null] }], roads);
    s.wildland = makeWildland(new Uint8Array(WILD_SIDE * WILD_SIDE).fill(2), true);
    const l = computeLife(s);
    const [out, back] = walks(l.trips);
    expect(out.pts[0]).toEqual(l.rests[0].home);
    expect(out.pts.at(-1)).toEqual(l.rests[0].work!.at);
    expect(out.pts.at(-1)![0]).toBeGreaterThanOrEqual(-24);
    expect(back.pts).toEqual([...out.pts].reverse());
    expect(l.rests[0].sleep).toBeUndefined(); // not indoors if there is no shelter
  });
  it("routes sheltered builders from outside their tent and back", () => {
    const s = town([building(1, "izba", 38, 0, "building")], [{ home: null, jobs: [null, null] }], emptyRoads());
    s.households[1].shelter = { x: 0, y: 0, angle: Math.PI / 2, kind: "tent" };
    s.wildland = makeWildland(new Uint8Array(WILD_SIDE * WILD_SIDE).fill(2), true);
    const door = shelterDoor(s.households[1])!;
    const l = computeLife(s);
    for (const rest of l.rests) {
      expect(rest.homeDoor).toEqual(door);
      expect(rest.home![0]).toBeGreaterThan(door[0]); // further outside along the door normal
      const [out, back] = walks(l.trips).filter((t) => t.who === rest.who);
      expect(out?.pts[0]).toEqual(rest.home);
      expect(back?.pts.at(-1)).toEqual(rest.home);
    }
  });

  it("marks the saw crew only while the workshop can run", () => {
    const s = town([building(1, "izba", 100), building(2, "sawpit", 200)], [{ home: 1, jobs: [2] }]);
    expect(computeLife(s).rests[0].work?.task).toBe("sawing");
    s.stock = { ...s.stock, logs: 0 };
    expect(computeLife(s).rests[0].work?.task).toBeUndefined();
  });
  it("open-air workers stand on their plot, each at a spot of their own", () => {
    const bs = [building(1, "izba", 100), building(4, "garden", 1500)];
    const s = town(bs, [{ home: 1, jobs: [4, 4, 4] }], emptyRoads());
    const crews = computeLife(s).rests.map((r) => r.work!);
    const spots = crews.map((r) => r.at!);
    for (const [x, y] of spots) expect(pointInPolygon(x, y, s.buildings[4].footprint)).toBe(true);
    expect(new Set(spots.map((p) => p.join())).size).toBe(3);
    expect(crews.map((r) => r.station)).toEqual([0, 1, 2].map((index) => ({ building: 4, index })));
  });
});

describe("traffic", () => {
  it("counts commuters per edge, both directions, each once", () => {
    const bs = [building(1, "izba", 100), building(2, "izba", 200), building(3, "smithy", 1000), building(4, "shop", 100), building(5, "izba", 1000)];
    // A: 100 -> 1000, B: 200 -> 1000, C: 1000 -> 100 (the other way)
    const s = town(bs, [{ home: 1, jobs: [3] }, { home: 2, jobs: [3] }, { home: 5, jobs: [4] }]);
    const { traffic } = computeLife(s);
    const e = (a: number, b: number) => traffic[edgeBetween(s.roads, a, b)] ?? 0;
    expect(e(100, 200)).toBe(2); // A and C
    expect(e(200, 300)).toBe(3); // A, B and C
    expect(e(900, 1000)).toBe(3);
    expect(e(1000, 1100)).toBe(0);
    expect(e(0, 100)).toBe(0);
  });
  it("ignores unbuilt edges", () => {
    const g = lay(roadAlong(300), [[300, 0], [400, 0]], 50);
    const s = town([building(1, "izba", 100), building(2, "smithy", 400)], [{ home: 1, jobs: [2] }], g);
    const { traffic } = computeLife(s);
    expect(edgeBetween(g, 300, 400) in traffic).toBe(false);
    expect(Object.keys(traffic)).toHaveLength(2); // 100..200 and 200..300; the work door steps onto node 300
  });
});

describe("carts", () => {
  const withMade = (id: number, template: string, made: number, x = 500): SimState => {
    const s = town([building(id, template, x)], []);
    return { ...s, prod: { ...s.prod, yesterday: { [id]: made } } };
  };
  it("one cart per load, producer to camp at 3 km/h", () => {
    const cases: [string, number, number, string][] = [
      ["woodcutter", 11, 3, "logs"],
      ["sawpit", 4, 2, "planks"],
      ["quarry", 9.5, 4, "stone"],
      ["fisher", 501, 2, "food"],
      ["pottery", 20, 1, "goods"],
      ["smithy", 41, 3, "goods"],
    ];
    for (const [template, made, n, cargo] of cases) {
      const t = carts(computeLife(withMade(1, template, made)).trips);
      expect(t, template).toHaveLength(n);
      for (const c of t) {
        expect(c.speed).toBeCloseTo(CART_SPEED, 9);
        expect(c.cargo).toBe(cargo);
        expect(c.depart).toBeGreaterThanOrEqual(WORK_FROM);
        expect(c.depart).toBeLessThan(WORK_TO);
        expect(c.pts[0][0]).toBe(500);
        expect(c.pts[c.pts.length - 1]).toEqual([0, 0]);
      }
    }
    expect(LOAD).toEqual({ logs: 5, planks: 2, stone: 3, food: 500, clothes: 20, dishes: 20, furniture: 6, tools: 15 });
  });
  it("caps at 6 carts a producer and sends none when nothing was made", () => {
    expect(carts(computeLife(withMade(1, "woodcutter", 10_000)).trips)).toHaveLength(MAX_CARTS);
    expect(carts(computeLife(withMade(1, "woodcutter", 0)).trips)).toHaveLength(0);
    expect(carts(computeLife(withMade(1, "barn", 100)).trips)).toHaveLength(0); // stores, makes nothing
    expect(carts(computeLife(withMade(1, "gumno", 1200)).trips)).toHaveLength(3); // harvest: 3 loads of grain
  });
  it("departures are spread over the work hours", () => {
    const d = carts(computeLife(withMade(1, "woodcutter", 30)).trips).map((c) => c.depart);
    expect(d).toEqual([WORK_FROM + 60, WORK_FROM + 180, WORK_FROM + 300, WORK_FROM + 420, WORK_FROM + 540, WORK_FROM + 660]);
  });
});

describe("lights", () => {
  it("only occupied houses and staffed workplaces", () => {
    const bs = [
      building(1, "izba", 100), // occupied
      building(2, "izba", 200), // vacant
      building(3, "izba", 300, 0, "building"), // household, but not finished
      building(4, "smithy", 400), // staffed
      building(5, "shop", 500), // nobody works there
    ];
    const s = town(bs, [{ home: 1, jobs: [4] }, { home: 3, jobs: [null] }, { home: null, jobs: [null] }]);
    const { lights } = computeLife(s);
    expect(lights.filter((l) => l.kind === "house")).toEqual([{ id: expect.any(Number), x: 100.5, y: 5.5, kind: "house" }]);
    expect(lights.filter((l) => l.kind === "work")).toEqual([{ id: expect.any(Number), x: 400.5, y: 5.5, kind: "work" }]);
  });
});

describe("cost and purity", () => {
  it("2000 residents are routed well under 100 ms and the state is untouched", () => {
    const n = 20;
    const homes: Building[] = [];
    const jobs: Building[] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if ((i + j) % 2 === 0) homes.push(building(homes.length + 1, "izba", j * 100, i * 100));
    for (let k = 0; k < 20; k++) jobs.push(building(1000 + k, "smithy", ((k * 7) % n) * 100, ((k * 3) % n) * 100));
    const specs: Home[] = homes.map((b, i) => ({ home: b.id, jobs: Array.from({ length: i < 100 ? 10 : 0 }, (_, k) => jobs[(i + k) % jobs.length].id) }));
    const more = town([...homes, ...jobs], specs, grid(n));
    expect(Object.keys(more.residents)).toHaveLength(1000);
    const big = town([...homes, ...jobs], [...specs, ...specs.map((p, i) => ({ ...p, home: homes[(i + 1) % homes.length].id }))], grid(n));
    expect(Object.keys(big.residents)).toHaveLength(2000);
    const before = JSON.stringify(big);
    computeLife(big); // warm up
    let best = Infinity;
    let life = computeLife(big);
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      life = computeLife(big);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(100);
    expect(JSON.stringify(big)).toBe(before);
    expect(walks(life.trips).length).toBe(MAX_WALKERS * 2);
    console.log(`life: ${best.toFixed(1)} ms, ${life.trips.length} trips, ~${Math.round(JSON.stringify(life).length / 1024)} KiB json`);
  });
  it("is deterministic", () => {
    const s = town([building(1, "izba", 100), building(2, "smithy", 900)], [{ home: 1, jobs: [2, 2, 2] }]);
    expect(computeLife(s)).toEqual(computeLife(s));
  });
});

describe("daytime errands and strolls", () => {
  it("sends idle residents and workers on short errands along roads without altering traffic", () => {
    const bs = [
      building(1, "izba", 100),
      building(2, "izba", 200),
      building(3, "well", 300),
      building(4, "smithy", 400),
    ];
    const s = town(bs, [
      { home: 1, jobs: [null, 4] },
      { home: 2, jobs: [4, null] },
    ]);
    const life = computeLife(s);
    const err = errands(life.trips);
    expect(err.length).toBeGreaterThan(0);
    for (const t of err) {
      expect(t.midday).toBe(true);
      expect(t.purpose).toBe("errand");
      if (t.carry) expect(t.carryCargo).toBeTruthy();
    }
    expect(err.some((t) => t.carry && t.carryCargo === "water")).toBe(true);
    // Without the idle residents and without errands, traffic comes solely from the two smithy commuters (100->400, 200->400)
    const noRoadsErrandTraffic = life.traffic;
    expect(noRoadsErrandTraffic[edgeBetween(s.roads, 0, 100)] ?? 0).toBe(0);
    expect(noRoadsErrandTraffic[edgeBetween(s.roads, 100, 200)]).toBe(1);
    expect(noRoadsErrandTraffic[edgeBetween(s.roads, 200, 300)]).toBe(2);
    expect(noRoadsErrandTraffic[edgeBetween(s.roads, 300, 400)]).toBe(2);
  });

  it("skips pupils in class and respects MAX_ERRANDS", () => {
    const bs = [
      ...Array.from({ length: 40 }, (_, i) => building(i + 1, "izba", 100 + (i % 3) * 100)),
      building(100, "well", 200),
    ];
    const s = town(bs, Array.from({ length: 40 }, (_, i) => ({ home: i + 1, jobs: [null, null] })));
    s.residents[1].inClass = true;
    const err = errands(computeLife(s).trips);
    expect(err.some((t) => t.who === 1)).toBe(false);
    expect(new Set(err.map((t) => t.who)).size).toBeLessThanOrEqual(MAX_ERRANDS);
  });
});

describe("handler: life message", () => {
  const city: City = { name: "Череповец", lat: 59.12, lng: 37.9, foundedAt: NOW - 1000 };
  function setup(initial?: unknown) {
    let stored: unknown = initial;
    const storage: Storage = { get: async () => stored, put: async (s) => void (stored = s), clear: async () => void (stored = undefined) };
    const out: FromWorker[] = [];
    return { h: new Handler(storage, (m) => out.push(m)), out, get: () => stored as { sim: Record<string, unknown> } };
  }
  const lives = (out: FromWorker[]) => out.filter((m) => m.t === "life");

  it("moves the visual crew to the next site when a road job is cancelled while paused", async () => {
    let roads = lay(emptyRoads(), [[0, 0], [100, 0]], 98);
    roads = lay(roads, [[0, 0], [0, 100]], 98);
    const first = Object.values(roads.edges).find((e) => roads.nodes[e.b].x === 100)!;
    const sim = town([], [{ home: null, jobs: [null] }], roads);
    sim.gameMinutes = 300; // 11:00, no day transition and no work-hour change
    sim.wildland = makeWildland(new Uint8Array(WILD_SIDE * WILD_SIDE).fill(2), true);
    const { h, out } = setup({ version: 4, city, sim });
    await h.handle({ t: "load", legacy: null, now: NOW });
    await h.handle({ t: "speed", speed: 0, now: NOW });
    expect(lives(out).at(-1)?.rests[0]?.work?.at?.[0]).toBeGreaterThan(0);
    await h.handle({ t: "cmd", id: 1, cmd: { type: "removeRoad", edgeId: first.id } });
    expect(out).toContainEqual({ t: "cmdResult", id: 1, ok: true });
    expect(lives(out)).toHaveLength(2);
    const after = lives(out).at(-1)!;
    expect(after.rests[0]?.work?.at?.[0]).toBe(0);
    expect(after.rests[0]?.work?.at?.[1]).toBeGreaterThan(0);
    expect(walks(after.trips).find((t) => t.purpose === "work")?.pts.at(-1)).toEqual(after.rests[0]?.work?.at);
  });

  it("posts immediately on founding and after load, refreshes each day, and stays out of saves", async () => {
    const { h, out, get } = setup();
    await h.handle({ t: "found", city, now: NOW });
    expect(lives(out)).toHaveLength(1);
    expect(lives(out)[0]).toMatchObject({ day: 0, rests: expect.arrayContaining([expect.objectContaining({ who: 1 })]) });
    h.tick(NOW + 2500);
    expect(lives(out)).toHaveLength(1);
    h.tick(NOW + 5000);
    expect(lives(out)).toHaveLength(1); // same day
    for (let k = 3; k <= 104; k++) h.tick(NOW + k * 2500); // crosses 00:00 of day 2 (18 h after the 06:00 start, 247.5 s at 1x)
    expect(lives(out)).toHaveLength(2);
    expect((lives(out)[1] as Extract<FromWorker, { t: "life" }>).day).toBe(1);
    await h.handle({ t: "flush" });
    expect(Object.keys(get().sim)).not.toContain("life");
    expect(Object.keys(get().sim)).not.toContain("trips");

    const again = setup(get());
    await again.h.handle({ t: "load", legacy: null, now: NOW + 1_300_000 });
    const msgs = again.out.map((m) => m.t);
    expect(msgs.indexOf("loaded")).toBe(0);
    expect(msgs).toContain("life");
    expect(msgs.indexOf("life")).toBeGreaterThan(msgs.indexOf("loaded"));
  });
});

describe("families on their way", () => {
  const len = (t: Trip) => t.pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - t.pts[i][0], p[1] - t.pts[i][1]), 0);
  it("a cart drives from the farthest built node to the promised house and arrives with the family", () => {
    const arrive = GM + 600;
    const s = { ...town([building(1, "izba", 500)], []), incoming: [{ house: 1, arrive }] };
    const c = carts(computeLife(s).trips);
    expect(c).toHaveLength(1);
    expect(c[0].speed).toBeCloseTo(CART_SPEED, 9);
    expect(c[0].cargo).toBe("settlers");
    expect(c[0].pts[0]).toEqual([3000, 0]);
    expect(c[0].pts.at(-1)![1]).toBeCloseTo(3, 6); // the door
    const mod = (m: number) => ((m % 1440) + 1440) % 1440;
    expect(mod(c[0].depart + len(c[0]) / c[0].speed)).toBeCloseTo(mod(arrive + START_MINUTE_OF_DAY), 3);
  });
  it("no cart for a house that is not finished, nor without a road", () => {
    const planned = { ...town([building(1, "izba", 500, 0, "building")], []), incoming: [{ house: 1, arrive: GM + 600 }] };
    expect(carts(computeLife(planned).trips)).toHaveLength(0);
    const bare = { ...town([building(1, "izba", 500)], [], emptyRoads()), incoming: [{ house: 1, arrive: GM + 600 }] };
    expect(carts(computeLife(bare).trips)).toHaveLength(0);
  });
  it("the handler posts the life again when the families on their way change", async () => {
    const out: FromWorker[] = [];
    const city: City = { name: "Череповец", lat: 59.12, lng: 37.9, foundedAt: NOW - 1000 };
    const base = town([building(1, "izba", 500)], []);
    const terrain: Record<string, TerrainInfo> = {};
    for (const c of regenerateCells(base.roads, [], {})) terrain[qkey(c.cx, c.cy)] = { land: "meadow", slope: 0 };
    const cells = regenerateCells(base.roads, [], terrain);
    const s = { ...base, zones: { ...emptyZones(), cells, terrain, rev: 1 }, realTime: NOW, gameMinutes: 300, attraction: { food: 1, mood: 1, jobs: 1, services: 1, score: 1, cap: 1e6 } }; // mid-day, no daily step in sight
    const mem: Storage = { get: async () => ({ version: 4, city, sim: JSON.parse(JSON.stringify(s)) }), put: async () => {}, clear: async () => {} };
    const h = new Handler(mem, (m) => out.push(m));
    await h.handle({ t: "load", legacy: null, now: NOW });
    out.length = 0;
    h.tick(NOW + 2500); // the vacant house gets a family (a family comes at once)
    expect(out.map((m) => m.t)).toEqual(["snapshot", "life"]);
    const snap = out[0] as Extract<FromWorker, { t: "snapshot" }>;
    expect(snap.sim.incoming).toHaveLength(1);
    expect(carts((out[1] as Extract<FromWorker, { t: "life" }>).trips)).toHaveLength(1);
    out.length = 0;
    h.tick(NOW + 5000); // nothing changed, same day
    expect(out.map((m) => m.t)).toEqual(["snapshot"]);
  });
});

describe("walking without an available road", () => {
  const dry = () => makeWildland(new Uint8Array(WILD_SIDE * WILD_SIDE).fill(2), true);
  it("hires and walks a route on dry ground before there are roads", () => {
    const b = [building(1, "izba", 12), building(2, "smithy", 72)];
    const s = { ...town(b, [{ home: 1, jobs: [null] }], emptyRoads()), wildland: dry() };
    const hired = rebalanceJobs(s);
    expect(hired.residents[1].job).toBe(2);
    const life = computeLife(hired);
    const trip = life.trips.find(t => t.purpose === "work");
    expect(trip?.pts).toEqual([[12, 3], [72, 3]]);
    expect(trip?.speed).toBeCloseTo(WALK_SPEED * OFFROAD_SPEED);
    expect(life.traffic).toEqual({});
    expect(carts(life.trips)).toEqual([]);
  });

  it("prefers finished roads and keeps road traffic and their speed", () => {
    const b = [building(1, "izba", 12), building(2, "smithy", 72)];
    const s = { ...town(b, [{ home: 1, jobs: [2] }], roadAlong(100)), wildland: dry() };
    const life = computeLife(s);
    expect(life.trips.find(t => t.purpose === "work")?.speed).toBeCloseTo(WALK_SPEED);
    expect(Object.values(life.traffic)).toEqual([1]);
  });
});
