import {advanceCaravans} from "./caravans";
import { needsAt, TOOL_WEAR, TOOLLESS } from "./goods";
import { makeFrame } from "../world/frame";
import type { Neighbor } from "./region";
import { startNeighborEconomy } from "./neighborEconomy";
import { setTrade } from "./leverCmds";
import { ADMIN, adminOf, overload } from "./governance";
import { goodsTotal } from "./goods";
import { allUnlocked, cropOf } from "./tech";
import { describe, expect, it } from "vitest";
import { advanceTo, BASE_TICK, calendar, step } from "./clock";
import { BARN_CAP, BUILDINGS, CAMP_STORE, foodCapacity, FOOD_CAMP_CAP, FOUNDING_STOCK } from "./buildings";
import { assignFields, FIELD, FOOD_RATE, HARVEST_END_DAY, jobsOf, windowAt } from "./fields";
import { canPlace, emptyGrowth, placeBuilding, reconcile } from "./growth";
import { applyDelta } from "./delta";
import { Handler, type Storage } from "./handler";
import { builderCount, dailyStep, foodPerDay, immigrationStep, lotFront, peopleStats, queryBuilding, RATES } from "./people";
import { workLength } from "./levers";
import { dailyEconomy, economyStats, foodIncome, foodMakers, FULL_TEXT, HAND_HOURS, handHours, PACE, payMaterials, produceStep } from "./production";
import { recipeOf } from "./buildings";
import type { FromWorker } from "./protocol";
import { massText } from "./units";
import { addRoad, emptyRoads } from "./roads";
import { parseSave } from "./save";
import { haulHours, haulMetres, Ledger, settleStores, spreadStores, withStock } from "./storage";
import { DAYS_PER_SEASON, YEAR_DAYS, YEAR_MIN } from "./time";
import type { Building, City, Field, Household, Resident, RoadGraph, SaveV4, SimState, Site, TerrainInfo } from "./types";
import { qkey, regenerateCells } from "./zones";
import { makeWildland, WILD_SIDE } from "./wildland";
import { hunterViews } from "./hunting";
import { wildlifeFightStep } from "./wildlifeFight";
import { ANIMALS } from "../world/wildlifeCatalog";

const LOGS = recipeOf("woodcutter")!.perHour; // m3 per worker-hour

const NOW = 1_800_000_000_000;
const meadow: TerrainInfo = { land: "meadow", slope: 0 };
const NO_SITE: Site = { forest: 0, water: 0, rock: 0 };
// The share of a producer's work left after it carts its output to the camp (storage.ts): `perHour` units a work hour.
const carted = (s: SimState, id: number, g: keyof SimState["stock"], perHour: number) => 1 / (1 + perHour * haulHours(g, 1, haulMetres(s.roads, [0, 0], lotFront(s.buildings[id]))));

// gameMinutes of `hour`:00 on day-of-year `day` (1..YEAR_DAYS) of year `year`.
const at = (day: number, hour = 0, year = 1) => ((year - 1) * YEAR_DAYS + day - 1) * 1440 + hour * 60 - 360;
const NOON = at(12, 12); // summer
const SPRING_NOON = at(4, 12);
const HARVEST_NOON = at(18, 12);
const WINTER_NOON = at(28, 12);

const road = (pts: [number, number][], labor = 0): RoadGraph => {
  const r = addRoad(emptyRoads(), pts, "dirt", 1, pts.slice(1).map(() => labor));
  if (!r.ok) throw new Error(r.reason);
  return r.graph;
};
const roadAlong = (len = 2000, labor = 0): RoadGraph => road(Array.from({ length: Math.floor(len / 100) + 1 }, (_, i): [number, number] => [i * 100, 0]), labor);

function bld(id: number, template: string, x: number, state: Building["state"] = "active", site?: Site): Building {
  const t = BUILDINGS[template];
  const b: Building = {
    id,
    template,
    zone: t.zone,
    lot: { cx: x, cy: 3 + 4 * t.d, angle: 0, w: t.w, d: t.d },
    side: 1,
    footprint: [[x, 5], [x + 1, 5], [x + 1, 6], [x, 6]],
    height: t.height,
    state,
    labor: t.labor,
    done: state === "active" ? t.labor : 0,
    created: 0,
    paid: state !== "planned",
    level: 1,
    streak: 0,
  };
  if (site) b.site = site;
  return b;
}

const rect = (id: number, x0: number, y0: number, x1: number, y1: number): Field => ({
  id,
  pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
  area: (x1 - x0) * (y1 - y0),
});
const FIELD10 = (id = 1, x0 = 100) => rect(id, x0, 60, x0 + 200, 560); // 10 ha

function town(bs: Building[], opts: { gm?: number; fields?: Field[]; roads?: RoadGraph; terrain?: (key: string) => TerrainInfo } = {}): SimState {
  const gm = opts.gm ?? NOON;
  const roads = opts.roads ?? roadAlong();
  const fields = opts.fields ?? [];
  const terrain: Record<string, TerrainInfo> = {};
  for (const c of regenerateCells(roads, fields, {})) terrain[qkey(c.cx, c.cy)] = opts.terrain ? opts.terrain(qkey(c.cx, c.cy)) : meadow;
  const cells = regenerateCells(roads, fields, terrain);
  const buildings: Record<number, Building> = {};
  for (const b of bs) buildings[b.id] = b;
  return {
    realTime: NOW,
    gameMinutes: gm,
    roads,
    zones: { cells, fields, terrain, rev: 1 },
    ...emptyGrowth(7, gm),
    progress: allUnlocked(),
    stock: { food: 1750, logs: 0, planks: 0, stone: 0, clothes: 20, dishes: 20, furniture: 20, tools: 20 }, // a bare camp, not the founding stock
    buildings,
    nextBuildingId: bs.length + 1,
  };
}

interface HSpec {
  home: number | null;
  adults?: number;
  kids?: number;
  job?: number; // workplace of every adult
  mood?: number;
}

// Replaces the founders with exactly these households (adults 30, children 5).
function folk(s: SimState, specs: HSpec[]): SimState {
  const residents: Record<number, Resident> = {};
  const households: Record<number, Household> = {};
  let pid = 1;
  specs.forEach((sp, i) => {
    const hid = i + 1;
    const members: number[] = [];
    const add = (age: number, job: number | null) => {
      const id = pid++;
      residents[id] = {
        id,
        first: "Иван",
        last: "Тестов",
        sex: "m",
        born: s.gameMinutes - age * YEAR_MIN,
        household: hid,
        spouse: null,
        job,
        commute: job === null ? null : 5,
        idleDays: 0,
        literate: false,
        school: 0,
      };
      members.push(id);
    };
    for (let k = 0; k < (sp.adults ?? 1); k++) add(30, sp.job ?? null);
    for (let k = 0; k < (sp.kids ?? 0); k++) add(5, null);
    households[hid] = { id: hid, last: "Тестов", home: sp.home, members, arrived: 0, founder: false, mood: sp.mood ?? 60 };
  });
  return { ...s, residents, households, nextPersonId: pid, nextHouseholdId: specs.length + 1, events: [] };
}

const work = (s: SimState, dt = 1) => produceStep(s, dt);
// An unfinished house far away: construction work exists, so jobless adults are builders, not idle.
const busy = (s: SimState): SimState => ({ ...s, buildings: { ...s.buildings, 900: bld(900, "izba", 1900, "planned") } });

describe("storage", () => {
  it("food capacity is 3 t plus 30 t per finished barn", () => {
    expect(foodCapacity({})).toBe(FOOD_CAMP_CAP);
    expect(foodCapacity({ 1: bld(1, "barn", 0), 2: bld(2, "barn", 50), 3: bld(3, "barn", 90, "building") })).toBe(FOOD_CAMP_CAP + 2 * BARN_CAP);
  });
  it("surplus food rots, with one event a day", () => {
    let s = folk(town([bld(1, "fisher", 50)]), [{ home: null, adults: 2, job: 1 }]);
    s = { ...s, stock: { ...s.stock, food: FOOD_CAMP_CAP - 0.1 } };
    s = work(s);
    expect(s.stock.food).toBe(FOOD_CAMP_CAP);
    s = work(s);
    s = work(s);
    expect(s.prod.flags.rot).toBeCloseTo(1.2 * 3 - 0.1);
    expect(s.events).toHaveLength(0);
    s = { ...s, prod: { ...s.prod, flags: { ...s.prod.flags, rot: 480 } } };
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    expect(d.events.filter((e) => e.text.startsWith("Пропало"))).toHaveLength(1);
    expect(d.events[0].text).toContain("480 кг");
    expect(d.prod.flags.rot).toBe(0);
    // a barn raises the capacity: nothing rots
    let b = folk(town([bld(1, "fisher", 50), bld(2, "barn", 90)]), [{ home: null, adults: 2, job: 1 }]);
    b = work({ ...b, stock: { ...b.stock, food: FOOD_CAMP_CAP } });
    expect(b.stock.food).toBeCloseTo(FOOD_CAMP_CAP + 1.2);
    expect(b.prod.flags.rot).toBe(0);
  });
  it("daily rot trims food above capacity (a barn was demolished)", () => {
    let s = folk(town([]), [{ home: null, adults: 1 }]);
    s = withStock(s, { ...s.stock, food: 5000 }); // kept at the camp beyond its room
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    expect(d.stock.food).toBe(FOOD_CAMP_CAP);
    expect(d.events[0].text).toContain("не хватает складов");
  });
});

describe("food", () => {
  it("adults eat 0.7 kg and children 0.45 kg a day", () => {
    let s = busy(folk(town([]), [{ home: null, adults: 2, kids: 2 }]));
    expect(foodPerDay(s.residents, s.gameMinutes)).toBeCloseTo(2.3);
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    expect(d.stock.food).toBeCloseTo(s.stock.food - 2.3);
    expect(d.prod.flags.hungry).toBe(false);
  });
  it("a shortage feeds everyone the same fraction and says so once", () => {
    let s = folk(town([]), [{ home: 1, adults: 1 }, { home: null, adults: 1, kids: 2 }]);
    s = busy({ ...s, buildings: { 1: bld(1, "izba", 0) } });
    s = { ...s, stock: { ...s.stock, food: 1 } }; // needs 0.7 + 0.7 + 0.9 = 2.3
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    expect(d.stock.food).toBe(0);
    expect(d.events.map((e) => e.text)).toEqual(["Еда закончилась, люди голодают"]);
    // fed = 1 / 2.3: both households move a quarter of the way towards 10 + 45 fed (+10 with a house)
    const fed = 1 / 2.3;
    expect(d.households[1].mood).toBeCloseTo(60 + (10 + 45 * fed + 10 - 60) / 4);
    expect(d.households[2].mood).toBeCloseTo(60 + (10 + 45 * fed - 60) / 4);
    const again = dailyEconomy({ ...d, gameMinutes: at(14) });
    expect(again.events.filter((e) => e.text === "Еда закончилась, люди голодают")).toHaveLength(1);
    expect(again.prod.flags.hungry).toBe(true);
  });
  it("a day without food leaves the residents hungry and the second day marks them as starving", () => {
    let s = busy(folk(town([bld(1, "izba", 0)]), [{ home: 1, adults: 2 }]));
    s = { ...s, stock: { ...s.stock, food: 0 } };
    const d1 = dailyEconomy({ ...s, gameMinutes: at(13) });
    expect(d1.residents[1].needs?.food).toBeCloseTo(45);
    expect(d1.prod.flags.starving).toBeUndefined();
    const d2 = dailyEconomy({ ...d1, gameMinutes: at(14) });
    expect(d2.residents[1].needs?.food).toBe(0);
    expect(d2.prod.flags.starving).toBe(true);
    expect(d2.events.some((e) => e.text === "Люди истощены: голод подрывает силы")).toBe(true);
    // the next day the mood is already below the old hunger-only target
    expect(d2.households[1].mood).toBeLessThan(60);
  });
  it("files yesterday's output", () => {
    let s = folk(town([bld(1, "woodcutter", 50, "active", { forest: 1, water: 0, rock: 0 })]), [{ home: null, adults: 2, job: 1 }]);
    s = work(s);
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    expect(d.prod.today).toEqual({});
    const k = carted(s, 1, "logs", LOGS * PACE);
    expect(d.prod.yesterday[1]).toBeCloseTo(2 * LOGS * PACE * k);
    expect(economyStats(d).yesterday.logs).toBeCloseTo(2 * LOGS * PACE * k);
  });
});

describe("food balance", () => {
  const SOWN10 = FIELD.sowHoursHa * 10; // the hours a field of 10 ha takes in spring
  // 10 ha under one gumno (4 farmers) and the fishers given, on a spring noon
  const settle = (fishers: number, gm = SPRING_NOON) =>
    folk(town([bld(1, "gumno", 200), bld(2, "fisher", 400)], { gm, fields: [FIELD10()] }), [
      { home: null, adults: 4, job: 1 },
      ...(fishers > 0 ? [{ home: null, adults: fishers, job: 2 }] : []),
    ]);
  const sown = (s: SimState, gm: number) => ({ ...s, gameMinutes: gm, prod: { ...s.prod, fields: { 1: { year: 1, sowH: SOWN10, harvH: 0, reaped: 0 } } } });

  it("counts a maker's year, not the day it happens to be", () => {
    const rate = FOOD_RATE.fisher;
    const yearly = 2 * rate.kgHour * workLength() * DAYS_PER_SEASON * rate.season.reduce((m, f) => m + f, 0);
    const s = settle(2);
    expect(foodMakers(s)).toBeCloseTo(yearly);
    expect(foodIncome(s).makers).toBeCloseTo(yearly / YEAR_DAYS);
    // nothing made on the plain day the balance is read: the figure does not depend on the hour, nor on the season
    const winter = { ...s, gameMinutes: WINTER_NOON };
    expect(foodIncome(winter).makers).toBeCloseTo(yearly / YEAR_DAYS);
  });

  it("counts the fields by what the year gives a day: the land in spring, the sowing afterwards", () => {
    const s = settle(0);
    const year = FIELD.yieldKgHa * 10 * cropOf(s);
    expect(foodIncome(s).fields).toBeCloseTo(year / YEAR_DAYS); // spring: the land is still to be sown
    expect(foodIncome(sown(s, at(13, 12))).fields).toBeCloseTo(year / YEAR_DAYS);
    // a spring missed: at midsummer the fields promise nothing, and the balance says so
    expect(foodIncome({ ...s, gameMinutes: at(13, 12) }).fields).toBe(0);
    // half sown: half the grain a day
    const half = { ...s, gameMinutes: at(13, 12), prod: { ...s.prod, fields: { 1: { year: 1, sowH: SOWN10 / 2, harvH: 0, reaped: 0 } } } };
    expect(foodIncome(half).fields).toBeCloseTo(year / 2 / YEAR_DAYS);
  });

  it("a town that sows and fishes shows a gain every day of the year", () => {
    const s = sown(settle(2), SPRING_NOON);
    for (let day = 1; day <= YEAR_DAYS; day++) {
      const eco = economyStats({ ...s, gameMinutes: at(day, 12) });
      expect(eco.foodPerDay).toBeGreaterThan(0);
      expect(eco.foodIn.total - eco.foodPerDay).toBeGreaterThan(0);
    }
  });

  it("counts the idle adults' foraging, and nothing else, when there are no fields and no makers", () => {
    const s = folk(town([]), [{ home: null, adults: 3 }]);
    const eco = economyStats(s);
    expect(eco.foodIn).toMatchObject({ fields: 0, makers: 0 });
    expect(eco.foodIn.forage).toBeCloseTo(3 * 1.2); // FORAGE.day a hand
    expect(eco.foodIn.total).toBeCloseTo(eco.foodIn.forage);
    expect(eco.forage).toBeCloseTo(eco.foodIn.forage);
  });
});

describe("producers", () => {
  const staffed = (template: string, n: number, site?: Site, gm = NOON) => folk(town([bld(1, template, 50, "active", site)], { gm }), [{ home: null, adults: n, job: 1 }]);
  it("woodcutter: its rate in m3 per hour x PACE x forest share", () => {
    const s = staffed("woodcutter", 2, { forest: 0.6, water: 0, rock: 0 });
    expect(work(s).stock.logs).toBeCloseTo(2 * LOGS * PACE * 0.6 * carted(s, 1, "logs", LOGS * PACE * 0.6));
    expect(work(staffed("woodcutter", 2, NO_SITE)).stock.logs).toBe(0);
  });
  it("quarry: 0.15 t per hour x PACE, with or without rock nearby", () => {
    const k = carted(staffed("quarry", 3), 1, "stone", 0.15 * PACE);
    expect(work(staffed("quarry", 3, { forest: 0, water: 0, rock: 0.5 })).stock.stone).toBeCloseTo(3 * 0.15 * PACE * k);
    expect(work(staffed("quarry", 3, NO_SITE)).stock.stone).toBeCloseTo(3 * 0.15 * PACE * k);
  });
  it("a hungry or exhausted worker gives fewer hours", () => {
    const s = folk(town([bld(1, "quarry", 50)]), [{ home: null, adults: 2, job: 1 }]);
    const fed = work(s).stock.stone;
    const residents = Object.fromEntries(
      Object.entries(s.residents).map(([k, r]) => [k, { ...r, needs: { food: 0, rest: 100, social: 100, warmth: 100 } }]),
    );
    const hungry = work({ ...s, residents }).stock.stone;
    expect(hungry).toBeCloseTo(fed * 0.6);
    const tired = work({ ...s, residents: Object.fromEntries(Object.entries(s.residents).map(([k, r]) => [k, { ...r, needs: { food: 100, rest: 0, social: 100, warmth: 100 } }])) }).stock.stone;
    expect(tired).toBeCloseTo(fed * 0.7);
  });
  it("a low mood costs work even when every need is met", () => {
    const s = folk(town([bld(1, "quarry", 50)]), [{ home: null, adults: 2, job: 1 }]);
    const full = work(s).stock.stone;
    const sad = work({ ...s, households: { 1: { ...s.households[1], mood: 35 } } }).stock.stone;
    expect(sad).toBeCloseTo(full * (0.6 + (0.4 * 35) / 55));
  });
  it("fisher: 0.6 kg per hour, halved in winter", () => {
    expect(work(staffed("fisher", 2, { forest: 0, water: 1, rock: 0 })).stock.food - 1750).toBeCloseTo(1.2);
    expect(work(staffed("fisher", 2, { forest: 0, water: 1, rock: 0 }, WINTER_NOON)).stock.food - 1750).toBeCloseTo(0.6);
  });
  it("garden: 0.2 kg per hour in the growing seasons, nothing in winter", () => {
    expect(work(staffed("garden", 3, NO_SITE)).stock.food - 1750).toBeCloseTo(0.6);
    expect(work(staffed("garden", 3, NO_SITE, WINTER_NOON)).stock.food - 1750).toBeCloseTo(0);
  });
  it("hunters do not conjure food without real prey", () => {
    expect(work(staffed("hunter", 2, NO_SITE)).stock.food).toBe(1750);
    expect(work(staffed("hunter", 2, NO_SITE, WINTER_NOON)).stock.food).toBe(1750);
  });
  const deer = { id: 1, kind: "deer", x: 124, y: 7, heading: 0, homeX: 124, homeY: 7, state: "idle" } as const;
  const huntingTown = (cells: Uint8Array, hunters = 2): SimState => {
    const s = staffed("hunter", hunters, NO_SITE);
    return { ...s, wildland: makeWildland(cells, true), wildlife: [deer], stores: { 0: { food: s.stock.food } }, hunting: { 1: { effort: 10 } } };
  };
  it("a hunt reserves game, takes it once and credits food only once it reaches storage", () => {
    let s = huntingTown(new Uint8Array(WILD_SIDE ** 2).fill(2));
    const phases: string[] = [];
    for (let i = 0; i < 17; i++) {
      s = wildlifeFightStep(work(s, 1 / 6), 10);
      const h = hunterViews(s)[0];
      if (h) {
        phases.push(h.phase);
        expect(s.stock.food).toBe(1750);
      }
      if (h?.phase === "carry") {
        expect(s.wildlifeTaken?.[deer.id]).toBeGreaterThan(s.gameMinutes);
        const roundtrip = parseSave({ version: 4, city: { lat: 60, lng: 30, name: "Test", foundedAt: NOW }, sim: s }, NOW);
        expect(roundtrip?.sim.hunting?.[1].outing).toEqual(s.hunting?.[1].outing);
        expect(roundtrip?.sim.wildlifeTaken).toEqual(s.wildlifeTaken);
      }
      s = { ...s, gameMinutes: s.gameMinutes + 10 };
    }
    expect(phases).toEqual(expect.arrayContaining(["search", "stalk", "fight", "carry"]));
    expect(s.stock.food).toBe(1750 + ANIMALS.deer.kg);
    expect(s.stores[0].food).toBe(s.stock.food);
    expect(s.prod.today[1]).toBe(ANIMALS.deer.kg);
    expect(s.events).toHaveLength(1);
  });
  it("a water barrier blocks the hunt rather than producing virtual food", () => {
    const cells = new Uint8Array(WILD_SIDE ** 2).fill(2);
    for (let y = 0; y < WILD_SIDE; y++) cells.fill(0, y * WILD_SIDE + 105, y * WILD_SIDE + 111);
    let s = huntingTown(cells);
    for (let i = 0; i < 16; i++) s = { ...work(s, 1 / 6), gameMinutes: s.gameMinutes + 10 };
    expect(s.stock.food).toBe(1750);
    expect(s.wildlifeTaken).toBeUndefined();
  });
  it("a charging predator can drive a lone hunter back without a catch", () => {
    let s = huntingTown(new Uint8Array(WILD_SIDE ** 2).fill(2), 1);
    s = work(s, 1 / 6);
    const h = hunterViews(s)[0];
    const predator = { ...deer, id: 2, kind: "wolf" as const, x: h.x + 2, y: h.y, state: "charge" as const };
    s = work({ ...s, wildlife: [deer, predator], wildlifeHealth: { [h.id]: 18 }, gameMinutes: s.gameMinutes + 10 }, 1 / 6);
    expect(hunterViews(s)[0].phase).toBe("retreat");
    expect(s.stock.food).toBe(1750);
  });
  it("an ambushed hunter can die and drops carried game instead of depositing it", () => {
    const s = huntingTown(new Uint8Array(WILD_SIDE ** 2).fill(2), 1);
    const hunter = Object.values(s.residents)[0].id;
    const ambush = { ...deer, id:2, kind:"bear" as const, x:122, y:7, homeX:122, homeY:7 };
    const after = wildlifeFightStep({ ...s, wildlife:[ambush], wildlifeHealth:{ [hunter]: 25 },
      hunting:{ 1:{ effort:0, outing:{ hunter, phase:"carry", prey:deer.id, kind:deer.kind, x:124, y:7, heading:Math.PI,
        cargo: ANIMALS.deer.kg, drop:[0,0], until:s.gameMinutes+120 } } },
    },10);
    expect(after.residents[hunter]).toBeUndefined();
    expect(after.stock.food).toBe(s.stock.food);
    expect(after.wildlifeLoot?.[deer.id]).toMatchObject({ kg:ANIMALS.deer.kg, x:124, y:7 });
  });
  it("sawpit: 0.02 m3 per hour x PACE, 1.6 m3 of logs per m3; stops without logs", () => {
    let s = staffed("sawpit", 2);
    s = { ...s, stock: { ...s.stock, logs: 10 } };
    const a = work(s);
    expect(a.stock.planks).toBeCloseTo(2 * 0.02 * PACE);
    expect(a.stock.logs).toBeCloseTo(10 - 2 * 0.02 * PACE * 1.6);
    const none = work({ ...s, stock: { ...s.stock, logs: 0 } });
    expect(none.stock.planks).toBe(0);
    expect(none.prod.today[1]).toBeUndefined();
    const part = work({ ...s, stock: { ...s.stock, logs: 0.16 } }); // enough for 0.1 m3 of planks only
    expect(part.stock.planks).toBeCloseTo(0.1);
    expect(part.stock.logs).toBeCloseTo(0);
  });
  it("workshops: pottery and weaving need nothing, smithy eats logs, carpentry eats planks", () => {
    expect(work(staffed("pottery", 3)).stock.dishes - 20).toBeCloseTo(3 * 0.025);
    expect(work(staffed("weaver", 3)).stock.clothes - 20).toBeCloseTo(3 * 0.02);
    let sm = staffed("smithy", 3);
    expect(work(sm).stock.tools).toBe(20); // no logs, no tools
    sm = { ...sm, stock: { ...sm.stock, logs: 5 } };
    const a = work(sm);
    expect(a.stock.tools - 20).toBeCloseTo(3 * 0.015);
    expect(a.stock.logs).toBeCloseTo(5 - 3 * 0.015 * 0.05);
    let c = staffed("carpentry", 4);
    expect(work(c).stock.furniture).toBe(20);
    c = { ...c, stock: { ...c.stock, planks: 2 } };
    const b = work(c);
    expect(b.stock.furniture - 20).toBeCloseTo(4 * 0.015);
    expect(b.stock.planks).toBeCloseTo(2 - 4 * 0.015 * 0.03);
  });
  it("tools wear out with the work; without them a place works at half rate; the smithy needs none", () => {
    const s = staffed("pottery", 3);
    const a = work(s);
    expect(a.stock.tools).toBeCloseTo(20 - 3 * TOOL_WEAR);
    const bare = work({ ...s, stock: { ...s.stock, tools: 0 } });
    expect(bare.stock.dishes - 20).toBeCloseTo((a.stock.dishes - 20) * TOOLLESS);
    const short = (x: SimState) => x.events.filter((e) => e.kind === "shortage" && e.text.includes("Инструменты кончились")).length;
    expect(short(bare)).toBe(1);
    expect(short(work(bare))).toBe(1); // once a game day
    const last = work({ ...s, stock: { ...s.stock, tools: 3 * TOOL_WEAR * 0.5 } }); // runs out in this tick
    expect(last.stock.tools).toBe(0);
    expect(short(last)).toBe(1);
    const sm = staffed("smithy", 3);
    expect(work({ ...sm, stock: { ...sm.stock, logs: 5, tools: 0 } }).stock.tools).toBeCloseTo(3 * 0.015);
  });
  it("only employed workers produce, and only during work hours", () => {
    const s = folk(town([bld(1, "pottery", 50)]), [{ home: null, adults: 3 }]);
    expect(work(s).stock.dishes).toBe(20); // nobody employed
    const w = folk(town([bld(1, "pottery", 50)], { gm: at(12, 12) }), [{ home: null, adults: 3, job: 1 }]);
    expect(step(w).stock.dishes).toBeGreaterThan(20);
    const night = { ...w, gameMinutes: at(12, 22) };
    expect(step(night).stock.dishes).toBe(20);
  });
});

describe("fields", () => {
  const farm = (gm: number, farmers = 4, extra: Building[] = []) =>
    folk(town([bld(1, "gumno", 200), bld(2, "barn", 500), ...extra], { gm, fields: [FIELD10()] }), [{ home: null, adults: farmers, job: 1 }]);

  it("sowing, harvest and the remainder lost", () => {
    const SOW = FIELD.sowHoursHa * 10; // person-hours of sowing for the 10 ha
    const HARV = FIELD.harvestHoursHa * 10;
    const YIELD = FIELD.yieldKgHa * 10; // reaped at 2 kg per hour, so HARV hours
    let s = farm(SPRING_NOON);
    s = work(s, SOW / 8); // 4 farmers x SOW / 8 h = half sown
    expect(s.events.map((e) => e.text)).toEqual(["Начался сев"]);
    expect(economyStats(s).fields.sown).toBeCloseTo(0.5);
    expect(economyStats(s).fields.expected).toBeCloseTo(YIELD / 2);
    s = work(s, SOW / 8);
    expect(economyStats(s).fields.sown).toBeCloseTo(1);
    s = work(s, SOW / 8); // nothing left to sow
    expect(s.prod.fields[1].sowH).toBeCloseTo(SOW);
    expect(s.events).toHaveLength(1);
    // harvest: half of it in the first go
    s = { ...s, gameMinutes: HARVEST_NOON };
    const food0 = s.stock.food;
    s = work(s, HARV / 8); // 4 farmers x HARV / 8 h
    expect(s.stock.food - food0).toBeCloseTo(YIELD / 2);
    expect(s.prod.fields[1].reaped).toBeCloseTo(YIELD / 2);
    expect(s.events.map((e) => e.text)).toEqual(["Начался сев", "Началась уборка урожая"]);
    // the window ends with half the grain still standing
    const lost = dailyEconomy({ ...s, gameMinutes: at(HARVEST_END_DAY + 1) });
    expect(lost.events.at(-1)!.text).toBe(`Зерно осталось в поле и пропало: ${massText(YIELD / 2)}`);
    expect(lost.prod.flags.closed).toBe(true);
    expect(dailyEconomy({ ...lost, gameMinutes: at(HARVEST_END_DAY + 2) }).events).toHaveLength(lost.events.length); // told once
    // finish instead: done event with the amount
    const done = work(s, HARV / 8);
    expect(done.prod.fields[1].reaped).toBeCloseTo(YIELD);
    expect(done.events.at(-1)!.text).toBe(`Урожай собран: ${massText(YIELD)}`);
    expect(work(done, HARV / 8).events).toHaveLength(done.events.length);
    expect(dailyEconomy({ ...done, gameMinutes: at(HARVEST_END_DAY + 1) }).events).toHaveLength(done.events.length); // nothing lost
    expect(done.prod.today[1]).toBeCloseTo(YIELD);
  });
  it("a field sown in the first spring is harvested in the first autumn: 35.6 kg per sown hectare", () => {
    // founding at spring day 1; the harvest window is days 17-20
    let s = farm(at(1, 12));
    expect(calendar(s.gameMinutes)).toMatchObject({ season: 0, dayOfSeason: 1 });
    s = work(s, 12); // one work day of 4 farmers (48 h) covers the 44.4 h of sowing
    expect(s.prod.fields[1].sowH).toBeCloseTo(FIELD.sowHoursHa * 10);
    const food0 = s.stock.food;
    for (let day = 17; day <= HARVEST_END_DAY; day++) {
      expect(windowAt(at(day, 12))).toBe("harvest");
      s = work({ ...s, gameMinutes: at(day, 12) }, 12);
    }
    expect(windowAt(at(HARVEST_END_DAY + 1, 12))).toBeNull();
    expect(s.prod.fields[1].reaped).toBeCloseTo((400 * 32 / 360) * 10);
    expect(s.stock.food - food0).toBeCloseTo(s.prod.fields[1].reaped);
    expect(s.events.at(-1)!.text).toBe("Урожай собран: 356 кг");
  });
  it("what was not sown cannot be harvested, and progress starts over each year", () => {
    let s = farm(HARVEST_NOON);
    s = work(s, 250);
    expect(s.stock.food).toBe(1750);
    expect(s.prod.fields[1]?.reaped ?? 0).toBe(0);
    s = farm(SPRING_NOON);
    s = work(s, 200);
    const next = { ...s, gameMinutes: at(4, 12, 2) };
    expect(economyStats(next).fields.sown).toBe(0);
    expect(dailyEconomy({ ...next, gameMinutes: at(4, 0, 2) }).prod.fields).toEqual({});
  });
  it("farmers work only inside the windows; otherwise they join the artel", () => {
    const people = (gm: number) => farm(gm, 4);
    // two jobless adults on top
    const withJobless = (gm: number) => {
      const s = people(gm);
      return folk({ ...s, residents: {}, households: {} }, [{ home: null, adults: 4, job: 1 }, { home: null, adults: 2 }]);
    };
    const mk = (gm: number) => {
      const s = people(gm);
      const f = withJobless(gm);
      // an unfinished building keeps the artel busy, so its hands count as builders
      return { ...s, residents: f.residents, households: f.households, buildings: { ...s.buildings, 9: bld(9, "izba", 700, "planned") } };
    };
    expect(builderCount(mk(SPRING_NOON))).toBe(3); // 2 jobless + 1 drafted: the artel has at least 3
    expect(builderCount(mk(at(14, 12)))).toBe(6); // mid-summer, after the late sowing days: the land has no work
    expect(builderCount(mk(HARVEST_NOON))).toBe(6); // nothing was sown, so nothing to reap
    const sown = (s: SimState) => ({ ...s, prod: { ...s.prod, fields: { 1: { year: 1, sowH: 500, harvH: 0, reaped: 0 } } } });
    expect(builderCount(sown(mk(HARVEST_NOON)))).toBe(3);
    const reaped = { ...mk(HARVEST_NOON) };
    expect(builderCount({ ...reaped, prod: { ...reaped.prod, fields: { 1: { year: 1, sowH: 500, harvH: 2000, reaped: 4000 } } } })).toBe(6); // harvest done
    expect(builderCount(mk(at(22, 12)))).toBe(6); // after the first 45 days of autumn
    expect(builderCount(mk(WINTER_NOON))).toBe(6);
    expect(peopleStats(mk(at(14, 12))).builders).toBe(6);
    expect(peopleStats(mk(SPRING_NOON)).builders).toBe(3);
  });
  it("gumno jobs: one per 2.5 ha, at most 16, none without fields", () => {
    const g = (fields: Field[]) => {
      const s = town([bld(1, "gumno", 200)], { fields });
      return jobsOf(s.buildings[1], s);
    };
    expect(g([])).toBe(0);
    expect(g([FIELD10()])).toBe(4);
    expect(g([rect(1, 100, 60, 150, 100)])).toBe(1); // 0.2 ha
    expect(g([rect(1, 100, 60, 300, 160), rect(2, 100, 200, 300, 300)])).toBe(2); // 2 + 2 ha
    expect(g([rect(1, -300, 60, 700, 260), rect(2, -300, 260, 700, 460), rect(3, -300, -460, 700, -260)])).toBe(16); // 60 ha
    // not finished: no jobs, no fields
    const s = town([bld(1, "gumno", 200, "building")], { fields: [FIELD10()] });
    expect(jobsOf(s.buildings[1], s)).toBe(0);
  });
  it("a field goes to the nearest gumno within 400 m", () => {
    const f = [FIELD10(1, 100), FIELD10(2, 1100)];
    const s = town([bld(1, "gumno", 200), bld(2, "gumno", 1200), bld(3, "gumno", 1050)], { fields: f });
    expect(assignFields(s.zones.fields, s.buildings)).toEqual(new Map([[1, 1], [2, 2]])); // field 2 centre (1200, 310): gumno 2 is nearer
    const far = town([bld(1, "gumno", 900)], { fields: [FIELD10(1, 100)] });
    expect(assignFields(far.zones.fields, far.buildings).size).toBe(0);
    const tie = town([bld(2, "gumno", 100), bld(1, "gumno", 300)], { fields: [FIELD10(1, 100)] });
    expect(assignFields(tie.zones.fields, tie.buildings).get(1)).toBe(1);
  });
  it("the daily job step fills a gumno up to its dynamic capacity", () => {
    const homes = [3, 4, 5, 6, 7, 8].map((id) => bld(id, "izba", 600 + 40 * id));
    let s = farm(SPRING_NOON, 0, homes);
    s = folk(s, homes.map((b) => ({ home: b.id, adults: 1 })));
    const d = dailyStep({ ...s, gameMinutes: at(31) }, { only: [] });
    expect(Object.values(d.residents).filter((r) => r.job === 1)).toHaveLength(4);
    const q = queryBuilding(d, 1);
    expect(q).toMatchObject({ kind: "workplace", capacity: 4 });
    // fields removed: the farmers lose their jobs
    const bare = dailyStep({ ...d, zones: { ...d.zones, fields: [] } }, { only: [] });
    expect(Object.values(bare.residents).filter((r) => r.job === 1)).toHaveLength(0);
    // fewer hectares: surplus workers are released
    const half = dailyStep({ ...d, zones: { ...d.zones, fields: [rect(1, 100, 60, 300, 360)] } }, { only: [] }); // 6 ha: 3 jobs
    expect(Object.values(half.residents).filter((r) => r.job === 1)).toHaveLength(3);
  });
});

describe("construction materials", () => {
  const planned = (template = "izba") => ({ 1: bld(1, template, 50, "planned") });
  it("takes the materials from the stock when work starts", () => {
    const M = BUILDINGS.izba.materials;
    const stock = { food: 0, logs: 30, planks: 5, stone: 4, clothes: 0, dishes: 0, furniture: 0, tools: 0 };
    const r = payMaterials(planned(), stock, 1);
    expect(r.stock).toEqual({ food: 0, logs: 30 - M.logs, planks: 5 - M.planks, stone: 4 - M.stone, clothes: 0, dishes: 0, furniture: 0, tools: 0 });
    expect(r.buildings[1].paid).toBe(true);
    expect(r.buildings[1].labor).toBe(BUILDINGS.izba.labor); // nothing missing
    // paid once only
    expect(payMaterials(r.buildings, r.stock, 1).stock).toEqual(r.stock);
    // no hours, no purchase
    expect(payMaterials(planned(), stock, 0).stock).toEqual(stock);
  });
  it("makes the shortfall by hand and adds it to the labor", () => {
    const M = BUILDINGS.izba.materials;
    const stock = { food: 0, logs: M.logs - 5, planks: 0, stone: M.stone + 3, clothes: 0, dishes: 0, furniture: 0, tools: 0 };
    const r = payMaterials(planned(), stock, 1);
    // short by 5 m3 of logs and all the planks; the stone is there
    const hand = 5 * HAND_HOURS.logs + M.planks * HAND_HOURS.planks;
    expect(r.buildings[1].labor).toBeCloseTo(BUILDINGS.izba.labor + hand);
    expect(r.stock).toEqual({ food: 0, logs: 0, planks: 0, stone: 3, clothes: 0, dishes: 0, furniture: 0, tools: 0 });
    expect(r.buildings[1].hand).toBeCloseTo(hand); // kept for the building panel
    expect(handHours(BUILDINGS.izba.materials, stock)).toBeCloseTo(r.buildings[1].hand!);
    expect(payMaterials(planned(), { food: 0, logs: 30, planks: 5, stone: 4, clothes: 0, dishes: 0, furniture: 0, tools: 0 }, 1).buildings[1]).not.toHaveProperty("hand");
    expect(HAND_HOURS).toEqual({ logs: 4, planks: 12, stone: 2 });
  });
  it("only the building that really receives hours pays", () => {
    const two = { 1: bld(1, "izba", 50, "planned"), 2: bld(2, "izba", 90, "planned") };
    const r = payMaterials(two, { food: 0, logs: 100, planks: 10, stone: 10, clothes: 0, dishes: 0, furniture: 0, tools: 0 }, 5);
    expect(r.buildings[1].paid).toBe(true);
    expect(r.buildings[2].paid).toBe(false);
    const both = payMaterials(two, { food: 0, logs: 100, planks: 10, stone: 10, clothes: 0, dishes: 0, furniture: 0, tools: 0 }, BUILDINGS.izba.labor + 1);
    expect(both.buildings[2].paid).toBe(true);
  });
  it("a work tick pays and builds", () => {
    let s = folk(town(Object.values(planned()), { gm: NOON }), [{ home: null, adults: 6 }]);
    const M = BUILDINGS.izba.materials;
    s = { ...s, stock: { ...s.stock, logs: M.logs, planks: M.planks, stone: M.stone } };
    const a = step(s);
    expect(a.stock).toMatchObject({ logs: 0, planks: 0, stone: 0 });
    expect(a.buildings[1].paid).toBe(true);
    expect(a.buildings[1].done).toBeCloseTo(1); // 6 adults x 10 min
    expect(a.buildings[1].haul).toBeGreaterThan(0); // the materials were carted from the camp
    expect(a.buildings[1].labor).toBeCloseTo(BUILDINGS.izba.labor + a.buildings[1].haul!);
    const b = step(a);
    expect(b.stock).toMatchObject({ logs: 0, planks: 0, stone: 0 });
  });
});

describe("goods by house level", () => {
  it("a family in a level 2 house needs clothing and dishes; served is kept on the household", () => {
    const home = { ...bld(2, "izba", 100), level: 2 };
    let s = busy(folk(town([bld(1, "shop", 50), home]), [{ home: null, adults: 1, job: 1 }, { home: 2, adults: 2 }]));
    s = withStock(s, { ...s.stock, clothes: 100, dishes: 0.01, furniture: 100 });
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    const fam = Object.values(d.households).find((h) => h.home === 2)!;
    // wants 2 x 0.03 clothing and 2 x 0.015 dishes, gets all the clothing and 0.01 of the dishes
    expect(fam.served).toBeCloseTo((0.06 + 0.01) / (0.06 + 0.03));
    expect(d.stock.furniture).toBe(100); // furnishings come with level 3
    expect(needsAt(1)).toEqual(["clothes"]);
    expect(needsAt(3)).toEqual(["clothes", "dishes", "furniture"]);
  });
});

describe("mood", () => {
  it("moves a quarter of the way to 10 + 45 fed + 10 goods + 10 house", () => {
    let s = busy(folk(town([bld(1, "izba", 0)]), [{ home: 1, adults: 2 }, { home: null, adults: 2 }]));
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    expect(d.households[1].mood).toBeCloseTo(60 + (65 - 60) / 4);
    expect(d.households[2].mood).toBeCloseTo(60 + (55 - 60) / 4);
  });
  it("settles the regional market into both physical ledgers and reloads the same order and receipt", () => {
    const roads = roadAlong(200);
    const city: City = { lat: 55, lng: 36, name: "Тест", foundedAt: NOW };
    const [lng, lat] = makeFrame(city.lat, city.lng).toLngLat(200, 0);
    const neighbor: Neighbor = { id: "farm", name: ["Ферма", "Farm"], form: "republic", population: 40, lng, lat };
    neighbor.economy = startNeighborEconomy(neighbor, "farm");
    const s = busy(folk(town([bld(1, "market", 30)], { roads }), [{ home: null, adults: 2, job: 1 }]));
    const shared = { ...s, stock: { ...s.stock, logs: 100 }, region: { origin: [city.lng, city.lat] as [number, number], neighbors: [neighbor] } };
    const configured = setTrade(shared, [{ partnerId: "farm", give: "logs", get: "food", keep: 10 }]);
    expect(configured.ok).toBe(true);
    if (!configured.ok) return;
    expect(setTrade(shared, [{ partnerId: "missing", give: "logs", get: "food" }]).ok).toBe(false);
    expect(setTrade(shared, [{ partnerId: "farm", give: "logs", get: "tools" }]).ok).toBe(false);
    const control = dailyEconomy(shared);
    const day = dailyEconomy(configured.sim);
    const transfer = day.region?.caravans?.[0];
    expect(transfer?.to).toBe("farm");
    expect(transfer!.gave).toBeGreaterThan(0);
    expect(day.stock.logs - control.stock.logs).toBeCloseTo(-transfer!.gave);
    expect(day.stock.food).toBeCloseTo(control.stock.food);
    const landed=advanceCaravans({...day,gameMinutes:day.gameMinutes+20},day.gameMinutes);
    expect(landed.stock.food-control.stock.food).toBeCloseTo(transfer!.got);
    expect(day.region!.neighbors[0].economy!.stock.food - control.region!.neighbors[0].economy!.stock.food).toBeCloseTo(-transfer!.got);
    expect(day.region!.neighbors[0].economy!.stock.logs).toBeCloseTo(control.region!.neighbors[0].economy!.stock.logs);
    expect(landed.region!.neighbors[0].economy!.stock.logs - control.region!.neighbors[0].economy!.stock.logs).toBeCloseTo(transfer!.gave);
    const durable = parseSave({ version: 4, city, sim: day } satisfies SaveV4, NOW + 100);
    expect(durable?.sim.levers.trade).toEqual(day.levers.trade);
    expect(durable?.sim.prod.trade).toEqual(day.prod.trade);
    expect(durable?.sim.region).toEqual(day.region);
  });

  it("goods from trade workers lift it: 12 households a day per trader, the clothing of a tent 0.03 per person", () => {
    const specs: HSpec[] = [{ home: null, adults: 1, job: 1 }, ...Array.from({ length: 13 }, () => ({ home: null, adults: 2, kids: 2 }))];
    let s = busy(folk(town([bld(1, "shop", 50)]), specs));
    s = { ...s, stock: { ...s.stock, clothes: 100 } };
    const d = dailyEconomy({ ...s, gameMinutes: at(13) });
    // one trader serves 12 of the 14 households
    const took = s.stock.clothes - d.stock.clothes; // the one-person household is served on some days only
    expect(took).toBeGreaterThanOrEqual(0.03 + 0.12 * 11 - 1e-9);
    expect(took).toBeLessThanOrEqual(0.12 * 12 + 1e-9);
    expect(d.stock.dishes).toBe(s.stock.dishes); // tents need clothing only
    expect(Object.values(d.households).filter((h) => h.served === 1)).toHaveLength(12); // kept for the house upgrade
    const lifted = Object.values(d.households).filter((h) => h.mood > 59);
    expect(lifted).toHaveLength(12);
    // no goods: nothing is handed out
    const dry = dailyEconomy({ ...s, stock: { ...s.stock, clothes: 0, dishes: 0, furniture: 0, tools: 0 }, gameMinutes: at(13) });
    expect(dry.stock.clothes).toBe(0);
    expect(Object.values(dry.households).every((h) => Math.abs(h.mood - 58.75) < 1e-9)).toBe(true);
    // the next day starts from another household
    const d2 = dailyEconomy({ ...s, gameMinutes: at(14) });
    const a = Object.values(d.households).filter((h) => h.mood > 59).map((h) => h.id).join();
    const b = Object.values(d2.households).filter((h) => h.mood > 59).map((h) => h.id).join();
    expect(a).not.toBe(b);
  });
  it("households in houses with mood below 35 leave, 10 % a day; tents never", () => {
    const s = folk(town([bld(1, "izba", 0)]), [{ home: 1, adults: 2, mood: 20 }, { home: null, adults: 2, mood: 20 }, { home: 1, adults: 1, mood: 50 }]);
    const t = { ...s, households: { ...s.households, 3: { ...s.households[3], home: 1 } } };
    // household 3 shares nothing with 1 here only for the test: give it its own house
    const two = { ...t, buildings: { 1: bld(1, "izba", 0), 2: bld(2, "izba", 50) }, households: { ...t.households, 3: { ...t.households[3], home: 2 } } };
    const out = dailyStep(two, { rand: () => 0.05, only: ["emigration"] });
    expect(Object.keys(out.households).map(Number).sort()).toEqual([2, 3]);
    expect(out.events.at(-1)!.kind).toBe("departure");
    const stay = dailyStep(two, { rand: () => 0.15, only: ["emigration"] });
    expect(Object.keys(stay.households)).toHaveLength(3);
    expect(RATES.moodLeaveDay).toBe(0.1);
  });
  it("hunger alone drives a housed household below 35 and out", () => {
    let s = busy(folk(town([bld(1, "izba", 0), bld(2, "izba", 50)]), [{ home: 1, adults: 2 }, { home: 2, adults: 2 }]));
    s = { ...s, stock: { ...s.stock, food: 0 } };
    let m = s.households[1].mood;
    for (let d = 0; d < 12; d++) {
      s = dailyEconomy({ ...s, gameMinutes: at(13 + d) });
      expect(s.households[1].mood).toBeLessThan(m); // moving towards a target far below 35: hunger and empty needs
      m = s.households[1].mood;
    }
    expect(m).toBeLessThan(35);
    expect(m).toBeGreaterThanOrEqual(0);
    const out = dailyStep(s, { rand: () => 0.05, only: ["emigration"] });
    expect(Object.keys(out.households)).toHaveLength(0);
  });
  it("a departing household takes its share of the food", () => {
    let s = folk(town([bld(1, "izba", 0)]), [{ home: 1, adults: 2, kids: 1, mood: 10 }, { home: null, adults: 2, kids: 3 }]);
    s = { ...s, stock: { ...s.stock, food: 800 } };
    const out = dailyStep(s, { rand: () => 0.05, only: ["emigration"] });
    expect(Object.keys(out.households)).toEqual(["2"]);
    expect(out.stock.food).toBeCloseTo(800 * (1 - 3 / 8));
    const stay = dailyStep(s, { rand: () => 0.5, only: ["emigration"] });
    expect(stay.stock.food).toBe(800);
  });
  it("attractiveness is scaled by the food outlook and by mood", () => {
    const base = folk(town([bld(1, "izba", 0), bld(2, "izba", 50), bld(3, "izba", 90, "planned")]), [{ home: 1, adults: 2, mood: 100 }]);
    const need = foodPerDay(base.residents, base.gameMinutes) * YEAR_DAYS; // a full year, no harvest or fishers
    // stock for an outlook of o: (stock / need - 0.9) / 0.3 = o
    const run = (o: number, mood = 100) => {
      const s = { ...base, stock: { ...base.stock, food: need * (0.9 + 0.3 * o) }, households: { 1: { ...base.households[1], mood } } };
      return dailyStep(s, { rand: () => 0.5, only: [] }).attraction.score; // food x (0.4 mood + 0.3 jobs + 0.3 services)
    };
    expect(run(1)).toBeCloseTo(0.7); // a house is being built: nobody counts as jobless; no services
    expect(run(0.5)).toBeCloseTo(0.35);
    expect(run(1, 50)).toBeCloseTo(0.5);
    expect(run(0.8, 50)).toBeCloseTo(0.4);
    expect(run(0, 100)).toBe(0); // below 90 % of the need: nobody comes
  });
  it("immigrants bring 60 days of their food, up to the capacity", () => {
    const base = folk(town([bld(1, "izba", 0), bld(2, "izba", 50), bld(3, "izba", 90, "planned")]), [{ home: 1, adults: 2, mood: 100 }]);
    const s = { ...base, attract: 0, incoming: [{ house: 2, arrive: base.gameMinutes }], stock: { ...base.stock, food: 1000 } };
    const d = immigrationStep(s, BASE_TICK);
    const added = d.stock.food - 1000;
    const newcomers = Object.values(d.residents).filter((r) => r.household === 2);
    expect(added).toBeGreaterThanOrEqual(2 * 0.7 * 60 - 1e-9);
    expect(added).toBeCloseTo(newcomers.reduce((m, r) => m + (r.born > d.gameMinutes - 16 * YEAR_MIN ? 0.45 : 0.7), 0) * 60);
    const full = immigrationStep({ ...s, stock: { ...s.stock, food: FOOD_CAMP_CAP - 10 } }, BASE_TICK);
    expect(full.stock.food).toBe(FOOD_CAMP_CAP);
  });
});

// ---------- placement ----------

describe("placement", () => {
  const edgeId = (s: SimState) => Number(Object.keys(s.roads.edges)[0]);
  const base = () => town([], { roads: road([[0, 0], [160, 0]]) });
  const t = (id: string) => BUILDINGS[id];

  it("accepts a free lot beside a built road", () => {
    const s = base();
    expect(canPlace(s, t("barn"), edgeId(s), 1, 3, NO_SITE)).toEqual({ ok: true });
    expect(canPlace(s, t("gumno"), edgeId(s), -1, 3, NO_SITE)).toEqual({ ok: true }); // 1 x 2 cells
  });
  it("rejects bad edges, unbuilt roads and lots running off the road; a house fits a lot (strokes lay houses)", () => {
    const s = base();
    const e = edgeId(s);
    expect(canPlace(s, t("barn"), 999, 1, 0, NO_SITE)).toMatchObject({ ok: false, reason: "Нет такой дороги" });
    expect(canPlace(s, t("barn"), e, 1, 99, NO_SITE)).toMatchObject({ ok: false, reason: "Не хватает места вдоль дороги" });
    expect(canPlace(s, t("izba"), e, 1, 3, NO_SITE)).toEqual({ ok: true });
    const slow = town([], { roads: road([[0, 0], [160, 0]], 50) });
    expect(canPlace(slow, t("barn"), edgeId(slow), 1, 3, NO_SITE)).toMatchObject({ ok: false, reason: "Дорога ещё не построена" });
  });
  it("rejects blocked cells (water, steep, field, pending)", () => {
    const s = base();
    const e = edgeId(s);
    const water = (c: { cx: number; cy: number }) => ({ ...s.zones, terrain: { ...s.zones.terrain, [qkey(c.cx, c.cy)]: { land: "water", slope: 0 } as TerrainInfo } });
    const cell = s.zones.cells.find((c) => c.edge === e && c.side === 1 && c.i === 3 && c.depth === 0)!;
    const zones = water(cell);
    const wet = { ...s, zones: { ...zones, cells: regenerateCells(s.roads, [], zones.terrain) } };
    expect(canPlace(wet, t("barn"), e, 1, 3, NO_SITE)).toMatchObject({ ok: false, reason: "Здесь вода" });
    const unknown = { ...s, zones: { ...s.zones, cells: regenerateCells(s.roads, [], {}) } };
    expect(canPlace(unknown, t("barn"), e, 1, 3, NO_SITE)).toMatchObject({ ok: false, reason: "Местность ещё изучается" });
  });
  it("rejects lots under another building and accepts the neighbouring one", () => {
    let s = base();
    const e = edgeId(s);
    s = placeBuilding(s, t("barn"), e, 1, 3, NO_SITE);
    expect(canPlace(s, t("barn"), e, 1, 3, NO_SITE)).toMatchObject({ ok: false, reason: "Место занято зданием" });
    expect(canPlace(s, t("barn"), e, 1, 5, NO_SITE)).toEqual({ ok: true }); // the barn is two cells wide
    expect(canPlace(s, t("gumno"), e, 1, 3, NO_SITE)).toMatchObject({ ok: false });
  });
  it("site thresholds: woodcutter forest >= 10 %, fisher water >= 5 %, quarry not on water or wetland", () => {
    const s = base();
    const e = edgeId(s);
    expect(canPlace(s, t("woodcutter"), e, 1, 3, { forest: 0.09, water: 0, rock: 0 })).toMatchObject({ ok: false });
    expect(canPlace(s, t("woodcutter"), e, 1, 3, { forest: 0.1, water: 0, rock: 0 })).toEqual({ ok: true });
    expect(canPlace(s, t("fisher"), e, 1, 3, { forest: 0, water: 0.04, rock: 0 })).toMatchObject({ ok: false });
    expect(canPlace(s, t("fisher"), e, 1, 3, { forest: 0, water: 0.05, rock: 0 })).toEqual({ ok: true });
    expect(canPlace(s, t("quarry"), e, 1, 3, NO_SITE)).toEqual({ ok: true });
    const cell = s.zones.cells.find((c) => c.edge === e && c.side === 1 && c.i === 3 && c.depth === 1)!;
    const terrain = { ...s.zones.terrain, [qkey(cell.cx, cell.cy)]: { land: "wetland", slope: 0 } as TerrainInfo };
    const wet = { ...s, zones: { ...s.zones, terrain } };
    expect(canPlace(wet, t("quarry"), e, 1, 3, NO_SITE)).toMatchObject({ ok: false });
    expect(canPlace(wet, t("barn"), e, 1, 3, NO_SITE)).toEqual({ ok: true }); // a barn may stand on wet ground
  });
  it("forager needs 20 % forest; orchard and apiary stay off water and wetland", () => {
    const s = base();
    const e = edgeId(s);
    expect(canPlace(s, t("forager"), e, 1, 3, { forest: 0.19, water: 0, rock: 0 })).toMatchObject({ ok: false });
    expect(canPlace(s, t("forager"), e, 1, 3, { forest: 0.2, water: 0, rock: 0 })).toEqual({ ok: true });
    const cell = s.zones.cells.find((c) => c.edge === e && c.side === 1 && c.i === 3 && c.depth === 0)!;
    const wet = { ...s, zones: { ...s.zones, terrain: { ...s.zones.terrain, [qkey(cell.cx, cell.cy)]: { land: "wetland", slope: 0 } as TerrainInfo } } };
    for (const id of ["orchard", "apiary"]) {
      expect(canPlace(s, t(id), e, 1, 3, NO_SITE)).toEqual({ ok: true });
      expect(canPlace(wet, t(id), e, 1, 3, NO_SITE)).toMatchObject({ ok: false });
    }
  });
  it("placing adds a planned building on its lot", () => {
    const s = base();
    const e = edgeId(s);
    const placed = placeBuilding(s, t("gumno"), e, 1, 3, { forest: 0.2, water: 0.1, rock: 0 });
    const b = placed.buildings[1];
    expect(b).toMatchObject({ template: "gumno", zone: "placed", state: "planned", paid: false, done: 0, labor: BUILDINGS.gumno.labor, site: { forest: 0.2, water: 0.1, rock: 0 } });
    expect(b.lot).toMatchObject({ w: 2, d: 2 });
    expect(placed.nextBuildingId).toBe(2);
    expect(placed.zones).toBe(s.zones); // the cells are ground, not paint: placing leaves them as they are
    expect(canPlace(placed, t("well"), e, 1, 4, NO_SITE)).toMatchObject({ ok: false }); // the lot is taken
  });
  it("reconcile keeps placed buildings unless their road goes", () => {
    let s = base();
    const e = edgeId(s);
    s = placeBuilding(s, t("barn"), e, 1, 3, NO_SITE);
    expect(reconcile(s.buildings, s.roads)).toBe(s.buildings);
    expect(reconcile(s.buildings, { ...s.roads, edges: {} })).toEqual({});
  });
});

describe("handler: placeBuilding and demolish", () => {
  const city: City = { name: "Череповец", lat: 59.12, lng: 37.9, foundedAt: NOW - 1000 };
  async function boot(s: SimState) {
    const save: SaveV4 = { version: 4, city, sim: { ...s, realTime: NOW } };
    let stored: unknown = save;
    const storage: Storage = { get: async () => stored, put: async (v) => void (stored = v), clear: async () => void (stored = undefined) };
    const out: FromWorker[] = [];
    const h = new Handler(storage, (m) => out.push(m));
    await h.handle({ t: "load", legacy: null, now: NOW });
    const loaded = (out.find((m) => m.t === "loaded") as Extract<FromWorker, { t: "loaded" }>).save!.sim;
    out.length = 0;
    return { h, out, loaded, get: () => stored as SaveV4 };
  }
  const spec = { template: "barn", side: 1 as const, i: 3, site: NO_SITE };

  it("places, persists and rejects", async () => {
    const s = town([], { roads: road([[0, 0], [160, 0]]), gm: 0 });
    const e = Number(Object.keys(s.roads.edges)[0]);
    const { h, out, get } = await boot(s);
    await h.handle({ t: "cmd", id: 1, cmd: { type: "placeBuilding", edge: e, ...spec } });
    expect(out.map((m) => m.t)).toEqual(["snapshot", "life", "cmdResult"]);
    expect(out[2]).toEqual({ t: "cmdResult", id: 1, ok: true });
    expect(Object.values(get().sim.buildings)).toHaveLength(1);
    expect(Object.values(get().sim.buildings)[0]).toMatchObject({ template: "barn", state: "planned", zone: "placed" });
    out.length = 0;
    const bad = async (cmd: unknown) => {
      await h.handle({ t: "cmd", id: 2, cmd: cmd as never });
      return out.splice(0);
    };
    expect(await bad({ type: "placeBuilding", edge: e, ...spec })).toEqual([{ t: "cmdResult", id: 2, ok: false, reason: "Место занято зданием" }]);
    expect((await bad({ type: "placeBuilding", edge: e, ...spec, template: "izba" }))[0]).toMatchObject({ ok: false });
    expect((await bad({ type: "placeBuilding", edge: e, ...spec, template: "nope" }))[0]).toMatchObject({ ok: false });
    expect((await bad({ type: "placeBuilding", edge: e, ...spec, i: 1.5 }))[0]).toMatchObject({ ok: false });
    expect((await bad({ type: "placeBuilding", edge: e, ...spec, side: 0 }))[0]).toMatchObject({ ok: false });
    expect((await bad({ type: "placeBuilding", edge: e, ...spec, i: 5, site: { forest: 2, water: 0, rock: 0 } }))[0]).toMatchObject({ ok: false });
    expect((await bad({ type: "placeBuilding", edge: e, ...spec, i: 5, site: null }))[0]).toMatchObject({ ok: false });
    expect(Object.values(get().sim.buildings)).toHaveLength(1);
  });
  it("demolish removes any building; workers lose the job and households their house", async () => {
    let s = town([bld(1, "woodcutter", 50), bld(2, "izba", 90)], { roads: road([[0, 0], [160, 0]]), gm: 0 });
    s = folk(s, [{ home: 2, adults: 1, job: 1 }]);
    const { h, out, get } = await boot(s);
    expect(Object.values(get().sim.residents)[0].job).toBe(1);
    await h.handle({ t: "cmd", id: 1, cmd: { type: "demolish", id: 1 } });
    expect(out.map((m) => m.t)).toEqual(["snapshot", "life", "cmdResult"]);
    expect(out[1]).toMatchObject({ t: "life", rests: [expect.not.objectContaining({ work: expect.anything() })] });
    expect(out[2]).toEqual({ t: "cmdResult", id: 1, ok: true });
    expect(Object.keys(get().sim.buildings)).toEqual(["2"]);
    expect(Object.values(get().sim.residents)[0].job).toBeNull();
    await h.handle({ t: "cmd", id: 2, cmd: { type: "demolish", id: 2 } });
    expect(Object.keys(get().sim.buildings)).toEqual([]);
    expect(Object.values(get().sim.households)[0].home).toBeNull();
    out.length = 0;
    await h.handle({ t: "cmd", id: 3, cmd: { type: "demolish", id: 2 } });
    expect(out).toEqual([{ t: "cmdResult", id: 3, ok: false, reason: "Здание уже снесено" }]);
  });
  it("snapshots carry the aggregates and the inspector the production", async () => {
    const s = folk(town([bld(1, "gumno", 200), bld(2, "sawpit", 400)], { fields: [FIELD10()], gm: SPRING_NOON }), [{ home: null, adults: 2, job: 2 }]);
    const { h, out, loaded } = await boot(s);
    h.tick(NOW + 10_000);
    const snap = out.find((m) => m.t === "snapshot") as Extract<FromWorker, { t: "snapshot" }>;
    const sim = applyDelta(loaded, snap.sim); // a snapshot carries what changed since the town was loaded
    expect(sim.stock.food).toBeGreaterThan(0);
    expect(sim.economy).toMatchObject({ foodCap: FOOD_CAMP_CAP, fields: { count: 1, ha: 10, assignedHa: 10, window: "sowing" } });
    expect(sim).not.toHaveProperty("prod");
    await h.handle({ t: "query", id: 5, q: { type: "building", id: 1 } });
    const q = out.find((m) => m.t === "queryResult") as Extract<FromWorker, { t: "queryResult" }>;
    expect(q.data).toMatchObject({ kind: "workplace", capacity: 4, production: { good: "food", fields: { count: 1, ha: 10 } } });
    await h.handle({ t: "query", id: 6, q: { type: "building", id: 2 } });
    const q2 = out.filter((m) => m.t === "queryResult")[1] as Extract<FromWorker, { t: "queryResult" }>;
    expect(q2.data).toMatchObject({ kind: "workplace", capacity: BUILDINGS.sawpit.jobs, production: { good: "planks", missing: "брёвна" } });
  });
});

describe("save", () => {
  const city: City = { name: "Череповец", lat: 59.12, lng: 37.9, foundedAt: NOW - 1000 };
  const wrap = (sim: object) => ({ version: 4, city, sim: { realTime: NOW, gameMinutes: 50, ...sim } });
  const full = () => {
    const s = folk(town([bld(1, "barn", 50)], { gm: 50 }), [{ home: null, adults: 2, mood: 73 }]);
    return { ...s, realTime: NOW };
  };

  it("round-trips personal needs and treats old saves as fully fed", () => {
    const s = full();
    s.residents[1].needs = { food: 12, rest: 34, social: 56, warmth: 78 };
    const parsed = parseSave(JSON.parse(JSON.stringify({ version: 4, city, sim: s })), NOW)!;
    expect(parsed.sim.residents[1].needs).toEqual({ food: 12, rest: 34, social: 56, warmth: 78 });
    const old = JSON.parse(JSON.stringify({ version: 4, city, sim: s }));
    delete old.sim.residents[1].needs;
    expect(parseSave(old, NOW)!.sim.residents[1].needs).toBeUndefined();
    const broken = JSON.parse(JSON.stringify({ version: 4, city, sim: s }));
    broken.sim.residents[1].needs = { food: 12, rest: "x", social: 56, warmth: 78 };
    expect(parseSave(broken, NOW)!.sim.residents[1].needs).toBeUndefined();
    const tooHigh = JSON.parse(JSON.stringify({ version: 4, city, sim: s }));
    tooHigh.sim.residents[1].needs = { food: 12, rest: 34, social: 56, warmth: 500 };
    expect(parseSave(tooHigh, NOW)!.sim.residents[1].needs).toBeUndefined();
  });
  it("round-trips stock, mood, progress and placed buildings", () => {
    const s = { ...full(), stock: { food: 5, logs: 6, planks: 7, stone: 8, clothes: 9, dishes: 9, furniture: 9, tools: 9 } };
    s.zones = { ...s.zones, fields: [FIELD10()] };
    s.buildings[1].site = { forest: 0.3, water: 0.2, rock: 0.1 };
    s.prod = { ...s.prod, fields: { 1: { year: 1, sowH: 3, harvH: 0, reaped: 0 } }, today: { 1: 2 }, yesterday: { 1: 3 } };
    const parsed = parseSave(JSON.parse(JSON.stringify({ version: 4, city, sim: s })), NOW)!;
    expect(parsed.sim.stock).toEqual(s.stock);
    expect(parsed.sim.prod).toEqual(s.prod);
    expect(parsed.sim.households[1].mood).toBe(73);
    expect(parsed.sim.buildings[1]).toEqual(s.buildings[1]);
  });
  it("drops crop progress for fields removed from an old save", () => {
    const s = full();
    s.prod = { ...s.prod, fields: { 1: { year: 1, sowH: 3, harvH: 0, reaped: 0 } } };
    expect(parseSave(wrap(s), NOW)!.sim.prod.fields).toEqual({});
  });
  it("round-trips the families on their way and the hand-made hours; older saves have none", () => {
    const s = full();
    s.buildings[1] = { ...s.buildings[1], template: "izba", zone: "res", state: "active", hand: 42 };
    const sim = { ...s, incoming: [{ house: 1, arrive: 400 }], attraction: { food: 1, mood: 0.6, jobs: 1, services: 0.2, score: 0.7, cap: 1.5 } };
    const parsed = parseSave(JSON.parse(JSON.stringify({ version: 4, city, sim })), NOW)!;
    expect(parsed.sim.incoming).toEqual([{ house: 1, arrive: 400 }]);
    expect(parsed.sim.attraction).toEqual(sim.attraction);
    expect(parsed.sim.buildings[1].hand).toBe(42);
    const old = JSON.parse(JSON.stringify({ version: 4, city, sim }));
    delete old.sim.incoming;
    delete old.sim.attraction;
    expect(parseSave(old, NOW)!.sim).toMatchObject({ incoming: [], attraction: emptyGrowth(0).attraction });
    // broken entries and entries for houses that are not finished are dropped
    const bad = JSON.parse(JSON.stringify({ version: 4, city, sim: { ...sim, incoming: [{ house: 1, arrive: 400 }, { house: 9, arrive: 1 }, { house: 1, arrive: "x" }, null, { house: 1, arrive: 5 }] } }));
    expect(parseSave(bad, NOW)!.sim.incoming).toEqual([{ house: 1, arrive: 400 }]);
  });
  it("round-trips an orchard's ripening and its year", () => {
    const s = full();
    s.buildings[1] = { ...s.buildings[1], template: "orchard", zone: "placed", ripe: 1234 };
    const sim = { ...s, prod: { ...s.prod, orchard: { year: 2, frost: 4, stress: 1.5, days: 8, hot: 2 } } };
    const p = parseSave(JSON.parse(JSON.stringify({ version: 4, city, sim })), NOW)!;
    expect(p.sim.buildings[1].ripe).toBe(1234);
    expect(p.sim.prod.orchard).toEqual({ year: 2, frost: 4, stress: 1.5, days: 8, hot: 2 });
    const old = JSON.parse(JSON.stringify({ version: 4, city, sim }));
    delete old.sim.prod.orchard;
    delete old.sim.buildings[1].ripe;
    const q = parseSave(old, NOW)!.sim;
    expect(q.prod.orchard).toEqual({ year: 1, frost: 0, stress: 0, days: 0, hot: 0 });
    expect(q.buildings[1].ripe).toBeUndefined();
  });
  it("older saves get the founding stock, mood 60, empty progress and paid buildings", () => {
    const s = full();
    const old = JSON.parse(JSON.stringify(s));
    delete old.stock;
    delete old.prod;
    for (const h of Object.values<Record<string, unknown>>(old.households)) delete h.mood;
    for (const b of Object.values<Record<string, unknown>>(old.buildings)) delete b.paid;
    old.buildings[1].state = "planned";
    old.buildings[1].done = 0;
    const p = parseSave({ version: 4, city, sim: old }, NOW)!;
    expect(p.sim.stock).toEqual(FOUNDING_STOCK);
    expect(p.sim.prod).toEqual({ fields: {}, flags: { year: 1, sowing: false, harvest: false, done: false, closed: false, hungry: false, rot: 0 }, today: {}, yesterday: {}, orchard: { year: 1, frost: 0, stress: 0, days: 0, hot: 0 } });
    expect(p.sim.households[1].mood).toBe(60);
    expect(p.sim.buildings[1].paid).toBe(false); // still planned
    old.buildings[1].state = "building";
    old.buildings[1].done = 5;
    expect(parseSave({ version: 4, city, sim: old }, NOW)!.sim.buildings[1].paid).toBe(true);
  });
  it("broken stock, progress and mood fall back without losing the town", () => {
    const s = JSON.parse(JSON.stringify(full()));
    s.stock = { food: -1, logs: 0, planks: 0, stone: 0, clothes: 0, dishes: 0, furniture: 0, tools: 0 };
    s.prod = { fields: { 1: { year: 1, sowH: "x" } }, flags: 5, today: { a: 1, 2: -4 }, yesterday: null };
    s.households[1].mood = "high";
    const p = parseSave({ version: 4, city, sim: s }, NOW)!;
    expect(p.sim.stock.food).toBe(3000);
    expect(p.sim.prod.fields).toEqual({});
    expect(p.sim.prod.today).toEqual({});
    expect(p.sim.households[1].mood).toBe(60);
    expect(Object.keys(p.sim.residents)).toHaveLength(2);
    expect(Object.keys(p.sim.buildings)).toEqual(["1"]);
  });
  it("an invalid placed building resets the buildings only", () => {
    const s = JSON.parse(JSON.stringify(full()));
    s.buildings[1].site = { forest: 3, water: 0, rock: 0 };
    const p = parseSave({ version: 4, city, sim: s }, NOW)!;
    expect(p.sim.buildings).toEqual({});
    expect(Object.keys(p.sim.residents)).toHaveLength(2);
    expect(parseSave(wrap({}), NOW)!.sim.stock.food).toBe(3000);
    const bad = JSON.parse(JSON.stringify(full()));
    bad.buildings[1].zone = "res"; // barn is a placed template
    expect(parseSave({ version: 4, city, sim: bad }, NOW)!.sim.buildings).toEqual({});
  });
});

describe("determinism with production", () => {
  it("one call equals many calls", () => {
    let s = folk(
      town([bld(1, "gumno", 200), bld(2, "woodcutter", 300, "active", { forest: 0.5, water: 0, rock: 0 }), bld(3, "sawpit", 400), bld(4, "pottery", 500), bld(5, "izba", 600, "planned")], {
        fields: [FIELD10()],
        gm: at(6, 0),
      }),
      [{ home: null, adults: 4, job: 1 }, { home: null, adults: 2, job: 2 }, { home: null, adults: 2, job: 3 }, { home: null, adults: 2, job: 4 }, { home: null, adults: 3, kids: 2 }],
    );
    s = { ...s, realTime: NOW, stock: { ...s.stock, logs: 20 } };
    let t = NOW;
    let m = s;
    let seed = 11;
    const end = NOW + 6 * 1440 * 1000; // 6 game days
    while (t < end) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      t += (seed % 9000) + 1;
      m = advanceTo(m, t);
    }
    const once = advanceTo(s, t);
    expect(m).toEqual(once);
    expect(calendar(once.gameMinutes).dayOfYear).toBeGreaterThanOrEqual(11);
    expect(goodsTotal(once.stock)).toBeGreaterThan(0);
    expect(Object.keys(once.prod.fields).length).toBe(1);
  });
});

describe("logistics", () => {
  const woods = (extra: Building[] = []) => folk(town([bld(1, "woodcutter", 1500, "active", { forest: 1, water: 0, rock: 0 }), ...extra]), [{ home: null, adults: 2, job: 1 }]);
  it("a producer far from the stores loses hours to carting; a store beside it brings the rate back", () => {
    const far = work(woods());
    const near = work(woods([bld(2, "logyard", 1460)]));
    const full = 2 * LOGS * PACE;
    expect(far.stock.logs).toBeCloseTo(full * carted(woods(), 1, "logs", LOGS * PACE));
    expect(far.stock.logs).toBeLessThan(full * 0.75); // 1.5 km of road to the camp
    expect(near.stock.logs).toBeGreaterThan(full * 0.95);
    expect(near.stores[2].logs).toBeCloseTo(near.stock.logs); // the logs lie in the yard
    expect(near.prod.haul?.[1]).toBeLessThan(0.05);
  });
  it("output with no room in any store is not made, once-a-day notice", () => {
    const s = withStock(woods(), { ...woods().stock, logs: 200 }); // the camp holds 200 m3 of timber
    const a = work(work(s));
    expect(a.stock.logs).toBe(200);
    expect(a.events.filter((e) => e.text === FULL_TEXT.wood)).toHaveLength(1);
  });
  it("a site fetches its materials from the nearest store; the carting is added to its labor", () => {
    const site = bld(1, "izba", 1500, "planned");
    const M = BUILDINGS.izba.materials;
    const stock = { ...town([]).stock, logs: M.logs, planks: M.planks, stone: M.stone };
    const pay = (s: SimState) => {
      const ledger = new Ledger(s);
      return { b: payMaterials(s.buildings, s.stock, 10, Infinity, [], false, undefined, ledger).buildings[1], stores: ledger.stores };
    };
    const camp = pay(withStock(town([site]), stock));
    const yard = { ...bld(2, "logyard", 1460) };
    const s = town([site, yard]);
    const near = pay({ ...s, stock, stores: { 0: { stone: M.stone }, 2: { logs: M.logs, planks: M.planks } } });
    expect(camp.b.haul).toBeGreaterThan(near.b.haul!);
    expect(camp.b.labor).toBeCloseTo(BUILDINGS.izba.labor + camp.b.haul!);
    expect(near.stores[2]).toBeUndefined(); // the yard was emptied
  });
  it("the stores add up to the stock; a demolished store's goods move to the others as far as there is room", () => {
    const s: SimState = { ...town([bld(2, "logyard", 300)]), stock: { ...town([]).stock, logs: 350 }, stores: { 0: { food: 1750, clothes: 20, dishes: 20, furniture: 20, tools: 20 }, 2: { logs: 350 } } };
    expect(settleStores(s)).toBe(s);
    const gone = settleStores({ ...s, buildings: {} });
    expect(gone.stores[2]).toBeUndefined();
    expect(gone.stores[0].logs).toBe(CAMP_STORE.wood);
    expect(gone.stock.logs).toBe(CAMP_STORE.wood);
  });
  it("a save from before the stores keeps its whole stock at the camp and in its stores", () => {
    const stores = spreadStores({ stock: { ...town([]).stock, logs: 900, food: 70_000 }, buildings: { 1: bld(1, "barn", 300) }, roads: emptyRoads() });
    expect(stores[0].logs).toBe(900);
    expect(stores[0].food! + stores[1].food!).toBe(70_000);
    expect(stores[0].food).toBe(FOOD_CAMP_CAP + 70_000 - FOOD_CAMP_CAP - BARN_CAP); // the barn filled first after the camp
  });
});

describe("administration", () => {
  const crowd = (n: number, extra: Building[] = []) => folk(town([bld(1, "quarry", 50), ...extra]), [{ home: null, adults: 2, job: 1 }, { home: null, adults: n - 2 }]);
  it("past what the offices manage every work rate drops gently, never below the floor", () => {
    expect(overload(ADMIN.elders, ADMIN.elders)).toBe(1);
    expect(overload(2 * ADMIN.elders, ADMIN.elders)).toBeCloseTo(1 / (1 + ADMIN.slope));
    expect(overload(100 * ADMIN.elders, ADMIN.elders)).toBe(ADMIN.floor);
  });
  it("the elders manage a hamlet; a town hall adds its room by the share of its clerks at work", () => {
    expect(adminOf(crowd(10)).capacity).toBe(ADMIN.elders);
    const hall = crowd(10, [bld(2, "townhall", 120)]); // no clerks yet
    expect(adminOf(hall).capacity).toBe(ADMIN.elders);
    const two = Object.values(hall.residents).filter((r) => r.job === null).slice(0, 2);
    const staffed = { ...hall, residents: { ...hall.residents, ...Object.fromEntries(two.map((r) => [r.id, { ...r, job: 2 }])) } };
    expect(adminOf(staffed).capacity).toBeCloseTo(ADMIN.elders + BUILDINGS.townhall.manages! / 2); // 2 of 4 clerks
    expect(adminOf(crowd(10, [bld(2, "townhall", 120, "building")])).capacity).toBe(ADMIN.elders);
  });
  it("an overloaded town works slower and is told so once a day", () => {
    const calm = work(crowd(100)).stock.stone;
    const busy = crowd(300);
    expect(adminOf(busy).factor).toBeCloseTo(overload(300, ADMIN.elders));
    expect(work(busy).stock.stone).toBeCloseTo(calm * adminOf(busy).factor);
    expect(economyStats(busy).admin.capacity).toBe(ADMIN.elders);
    expect(dailyEconomy({ ...busy, gameMinutes: at(13) }).events.some((e) => e.text.startsWith("Перегрузка управления"))).toBe(true);
  });
  it("a town has one town hall; district offices are many", () => {
    const s = town([bld(5, "townhall", 900)], { roads: road([[0, 0], [160, 0]]) });
    const e = Number(Object.keys(s.roads.edges)[0]);
    expect(canPlace(s, BUILDINGS.townhall, e, 1, 3, NO_SITE)).toMatchObject({ ok: false });
    expect(canPlace(s, BUILDINGS.office, e, 1, 3, NO_SITE)).toEqual({ ok: true });
  });
});
