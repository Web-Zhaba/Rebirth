import { L } from "../i18n";
import { GOODS, WARES_SPLIT } from "./goods";
import { LANDS } from "../world/landcover";
import { BUILDINGS, FLOOR, homesOf, isPriority, JOB_KEYS, levelHeight, maxLevel, recipeOf, startLevel } from "./buildings";
import { CHRONICLE_CAP } from "./chronicle";
import { parseArticles } from "./articles";
import { EXCAVATION } from "./digging";
import { DIG, parseFinds } from "./excavation";
import { pruneFieldWork } from "./fields";
import { emptyGrowth, seedOf } from "./growth";
import { parseProgress } from "./research";
import { MAX_TRADE_SLOTS, migrateProgress } from "./tech";
import { savedFireDepotRadius } from "./saveMigrations";
import { emptyLevers, type Levers } from "./levers";
import { migrateText } from "./legacyText";
import { parseGov, parseHistory } from "./government";
import { createFounders, isFinishedHouse, isWorkplace, MAX_EVENTS, MOOD_START } from "./people";
import { emptyFlags, emptyProd, emptyStock } from "./production";
import { emptyRoads, ROAD_KINDS } from "./roads";
import { spreadStores, type Stores } from "./storage";
import { strokeTemplate } from "./stroke";
import { NO_ATTRACTION, type Attraction } from "./attraction";
import { cleanOrder, isTradeOrder, STALL_NAME_MAX, tradePair, type TradeSwap } from "./trade";
import { DAY_MIN, YEAR_MIN } from "./time";
import { isNum, isPoint, isRecord, nonNegInt, parseCity } from "./saveChecks";
import { savedPersonalInventory, fromV3, migrateFavorKind, migrateFavors, migrateLegacyForestry, migrateLegacyForestryAcc, oldTrade, savedBiome, savedRegion, savedDurability, savedForageUntil, savedFront, savedWildland, savedShelter, savedHunting, savedWildlifeTaken, savedWildlifeCombat } from "./saveMigrations";
import { restoreWildlife } from "./wildlife";
import { parseIncidents } from "./incidents";
import { FP_COOLDOWN_KEYS, type FpCooldownKey, type FpCooldowns } from "./firstPerson";
import type {
  Building,
  ChronicleEntry,
  Clearing,
  City,
  DaySummary,
  EventKind,
  Field,
  FieldPatch,
  FieldWork,
  FirstPersonState,
  Household,
  Incoming,
  Needs,
  PeopleState,
  PlayerFavor,
  ProdFlags,
  ProdState,
  Resident,
  RoadEdge,
  RoadGraph,
  RoadHouses,
  RoadNode,
  SaveV4,
  Site,
  Stock,
  SummaryLine,
  TerrainInfo,
  TownEvent,
  Upgrade,
  ZoneBlock,
  LotCell,
  ZoneState,
  ZoneType,
} from "./types";
import { emptyWeather, type DayStats, type Weather, type WeatherSite, type WeatherState } from "./weather";
import { emptyZones } from "./zones";

// The city check, the old localStorage migration and the format history live in saveChecks.ts / saveMigrations.ts;
// re-exported so the handler's imports stay in one place.
export { parseCity } from "./saveChecks";
export { migrateLegacy } from "./saveMigrations";

// Saves from before roads existed have no `roads`: that is an empty graph, not an error.
export function parseRoads(v: unknown): RoadGraph | null {
  if (v === undefined) return emptyRoads();
  if (!isRecord(v) || !isRecord(v.nodes) || !isRecord(v.edges)) return null;
  if (!Number.isInteger(v.nextId) || (v.nextId as number) < 1) return null;
  const nextId = v.nextId as number;
  const nodes: Record<number, RoadNode> = {};
  for (const [key, raw] of Object.entries(v.nodes)) {
    if (!isRecord(raw) || !Number.isInteger(raw.id) || String(raw.id) !== key) return null;
    if (!isNum(raw.x) || !isNum(raw.y)) return null;
    const id = raw.id as number;
    if (id < 1 || id >= nextId) return null;
    nodes[id] = { id, x: raw.x, y: raw.y };
  }
  const edges: Record<number, RoadEdge> = {};
  for (const [key, raw] of Object.entries(v.edges)) {
    if (!isRecord(raw) || !Number.isInteger(raw.id) || String(raw.id) !== key) return null;
    const id = raw.id as number;
    if (id < 1 || id >= nextId || id in nodes) return null;
    if (!Number.isInteger(raw.a) || !Number.isInteger(raw.b) || raw.a === raw.b) return null;
    if (!((raw.a as number) in nodes) || !((raw.b as number) in nodes)) return null;
    if (typeof raw.kind !== "string" || !Object.hasOwn(ROAD_KINDS, raw.kind)) return null;
    if (!isNum(raw.length) || raw.length <= 0) return null;
    if (!isNum(raw.labor) || raw.labor < 0) return null;
    if (!isNum(raw.done) || raw.done < 0 || raw.done > raw.labor) return null;
    // `stone`: absent in saves from before stone roads and once the stone is taken
    if (raw.stone !== undefined && (!isNum(raw.stone) || raw.stone < 0)) return null;
    const upgrade = parseRoadUpgrade(raw.upgrade);
    edges[id] = {
      id,
      a: raw.a as number,
      b: raw.b as number,
      kind: raw.kind as RoadEdge["kind"],
      length: raw.length,
      labor: raw.labor,
      done: raw.done,
      ...(raw.stone !== undefined ? { stone: raw.stone } : {}),
      ...(upgrade ? { upgrade } : {}),
      ...(Number.isInteger(raw.curve) && (raw.curve as number)>0 && (raw.curve as number)<nextId && {curve:raw.curve as number}),
    };
  }
  return { nodes, edges, nextId };
}

// A rebuilding under way on a road edge; a malformed one is dropped (the road stays as it is), not the save.
function parseRoadUpgrade(v: unknown): RoadEdge["upgrade"] | null {
  if (!isRecord(v) || typeof v.kind !== "string" || !Object.hasOwn(ROAD_KINDS, v.kind)) return null;
  if (!isNum(v.labor) || v.labor < 0 || !isNum(v.done) || v.done < 0 || v.done > v.labor) return null;
  if (v.stone !== undefined && (!isNum(v.stone) || v.stone < 0)) return null;
  return { kind: v.kind as RoadEdge["kind"], labor: v.labor, done: v.done, ...(v.stone !== undefined ? { stone: v.stone } : {}) };
}

const BLOCKS = ["road", "overlap", "field", "water", "steep", "pending"];

// Saves from before the lot cells have no `zones`: that is an empty state, not an error.
export function parseZones(v: unknown): ZoneState | null {
  if (v === undefined) return emptyZones();
  if (!isRecord(v) || !Array.isArray(v.cells) || !Array.isArray(v.fields) || !isRecord(v.terrain)) return null;
  if (!Number.isInteger(v.rev) || (v.rev as number) < 0) return null;
  const cells: LotCell[] = [];
  for (const raw of v.cells) {
    if (!isRecord(raw) || typeof raw.key !== "string") return null;
    if (!Number.isInteger(raw.edge) || !Number.isInteger(raw.i) || (raw.i as number) < 0) return null;
    if (raw.side !== 1 && raw.side !== -1) return null;
    if (!Number.isInteger(raw.depth) || (raw.depth as number) < 0 || (raw.depth as number) > 3) return null;
    if (!isNum(raw.cx) || !isNum(raw.cy) || !isNum(raw.angle)) return null;
    if (raw.block !== null && (typeof raw.block !== "string" || !BLOCKS.includes(raw.block))) return null;
    cells.push({
      key: raw.key,
      edge: raw.edge as number,
      side: raw.side,
      i: raw.i as number,
      depth: raw.depth as number,
      cx: raw.cx,
      cy: raw.cy,
      angle: raw.angle,
      block: raw.block as ZoneBlock | null,
    });
  }
  const fields: Field[] = [];
  for (const raw of v.fields) {
    if (!isRecord(raw) || !Number.isInteger(raw.id) || (raw.id as number) < 1) return null;
    if (!Array.isArray(raw.pts) || raw.pts.length < 3 || !raw.pts.every(isPoint)) return null;
    if (!isNum(raw.area) || raw.area <= 0) return null;
    fields.push({ id: raw.id as number, pts: (raw.pts as [number, number][]).map((p) => [p[0], p[1]]), area: raw.area });
  }
  const terrain: Record<string, TerrainInfo> = {};
  for (const [key, raw] of Object.entries(v.terrain)) {
    if (!isRecord(raw) || typeof raw.land !== "string" || !(LANDS as readonly string[]).includes(raw.land) || !isNum(raw.slope)) return null;
    terrain[key] = { land: raw.land as TerrainInfo["land"], slope: raw.slope };
  }
  return { cells, fields, terrain, rev: v.rev as number };
}

const STATES = ["planned", "building", "active"];

export function parseBuildings(v: unknown, nextId: unknown): Record<number, Building> | null {
  if (!isRecord(v) || !Number.isInteger(nextId) || (nextId as number) < 1) return null;
  const out: Record<number, Building> = {};
  for (const [key, raw] of Object.entries(v)) {
    if (!isRecord(raw) || !Number.isInteger(raw.id) || String(raw.id) !== key) return null;
    const id = raw.id as number;
    if (id < 1 || id >= (nextId as number)) return null;
    if (typeof raw.template !== "string" || !Object.hasOwn(BUILDINGS, raw.template)) return null;
    if (raw.zone !== BUILDINGS[raw.template].zone) return null;
    if (raw.side !== 1 && raw.side !== -1) return null;
    const lot = raw.lot;
    if (!isRecord(lot) || !isNum(lot.cx) || !isNum(lot.cy) || !isNum(lot.angle)) return null;
    // A building on an old foundation (sim/foundationLots.ts) has the real ring as its footprint and a lot that is a
    // free-sized box. Saves from before foundations set the building held a restoration ordered apart as `siteId`.
    const idOk = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;
    const isSite = idOk(raw.siteId);
    const ringShaped = isSite || idOk(raw.foundationId);
    if (ringShaped ? !isNum(lot.w) || !isNum(lot.d) || (lot.w as number) <= 0 || (lot.d as number) <= 0 : !Number.isInteger(lot.w) || !Number.isInteger(lot.d) || (lot.w as number) < 1 || (lot.d as number) < 1) return null;
    if (!Array.isArray(raw.footprint) || (ringShaped ? raw.footprint.length < 3 || raw.footprint.length > 64 : raw.footprint.length !== 4) || !raw.footprint.every(isPoint)) return null;
    if (!isNum(raw.height) || raw.height <= 0) return null;
    if (typeof raw.state !== "string" || !STATES.includes(raw.state)) return null;
    if (!isNum(raw.labor) || raw.labor <= 0 || !isNum(raw.done) || raw.done < 0 || raw.done > raw.labor) return null;
    if (!isNum(raw.created)) return null;
    let site: Site | undefined;
    if (raw.site !== undefined) {
      const q = raw.site;
      const share = (v: unknown): v is number => isNum(v) && v >= 0 && v <= 1;
      if (!isRecord(q) || !share(q.forest) || !share(q.water) || !share(q.rock)) return null;
      site = { forest: q.forest, water: q.water, rock: q.rock };
    }
    out[id] = {
      id,
      template: raw.template,
      zone: raw.zone as ZoneType,
      lot: { cx: lot.cx, cy: lot.cy, angle: lot.angle, w: lot.w as number, d: lot.d as number },
      side: raw.side,
      footprint: (raw.footprint as [number, number][]).map((p) => [p[0], p[1]]),
      height: raw.height,
      state: raw.state as Building["state"],
      labor: raw.labor,
      done: raw.done,
      created: raw.created,
      // Saves from before production: finished and started buildings were built without materials.
      paid: typeof raw.paid === "boolean" ? raw.paid : raw.state !== "planned",
      level: 1, // a house's is read below, once its scale is known

      streak: nonNegInt(raw.streak) ? raw.streak : 0,
    };
    const durability = savedDurability(raw.durability, out[id]);
    if (durability !== undefined) {
      out[id].durability = durability;
      if (isNum(raw.weathered) && raw.weathered > 0) out[id].weathered = Math.min(raw.weathered, 100 - durability);
    }
    if (site) out[id].site = site;
    // Saves from before excavation: a dig site starts at its first radius.
    if (raw.template === DIG.template) out[id].radius = isNum(raw.radius) && raw.radius >= DIG.startRadius ? Math.min(DIG.maxRadius, raw.radius) : DIG.startRadius;
    if (ringShaped) {
      const t = BUILDINGS[raw.template as string];
      out[id].foundationId = (isSite ? raw.siteId : raw.foundationId) as string;
      // A restoration of the old order counted in full, whatever its mode: it stays "as it was".
      if (isSite || raw.asItWas === true) out[id].asItWas = true;
      if ((isSite || raw.asItWas === true) && isNum(raw.restoreWeight) && raw.restoreWeight > 0) out[id].restoreWeight = Math.min(1000, raw.restoreWeight);
      if (raw.asItWas === true && raw.landmark === true) out[id].landmark = true;
      if (raw.template === EXCAVATION && typeof raw.then === "string" && Object.hasOwn(BUILDINGS, raw.then)) out[id].then = raw.then;
      if (raw.awaitsRoad === true && out[id].state === "planned") out[id].awaitsRoad = true;
      if (Array.isArray(raw.exhibits) && raw.exhibits.length <= 8 && raw.exhibits.every((x) => x === null || (typeof x === "string" && x.length <= 300))) out[id].exhibits = raw.exhibits as (string | null)[];
      // The ring's area against the template's footprint: saved, or measured on the ring (a restoration had none).
      const ringArea = Math.abs(out[id].footprint.reduce((a, p, i, r) => a + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2);
      out[id].scale = isNum(raw.scale) && raw.scale > 0 && raw.scale <= 10_000 ? raw.scale : Math.max(0.01, Math.round((ringArea / (t.along * t.deep)) * 100) / 100);
      if (Number.isInteger(raw.floors) && (raw.floors as number) >= 1 && (raw.floors as number) <= 99) out[id].floors = raw.floors as number;
      if (isPoint(raw.door)) out[id].door = [raw.door[0], raw.door[1]];
      const m = raw.materials;
      if (isRecord(m) && isNum(m.logs) && isNum(m.planks) && isNum(m.stone) && m.logs >= 0 && m.planks >= 0 && m.stone >= 0) out[id].materials = { logs: m.logs, planks: m.planks, stone: m.stone };
    }
    // Saves from before services have no level (1), no streak. Saves from before house levels
    // had level 2 only for the house and a large house of level 1 holding two families: a house is at least at the
    // level its template starts at, at most at the highest its area allows.
    const level = Number.isInteger(raw.level) ? (raw.level as number) : 1;
    if (ringShaped) {
      const b = out[id];
      if (b.floors !== undefined) b.level = Math.min(b.floors, Math.max(1, level));
      else {
        // Saves from before floors: a level counted families, the highest one being the upper floor of the rebuild. The
        // building keeps one floor, or two when its families no longer fit one.
        b.level = 1;
        if (b.zone === "res" && level > homesOf(b)) b.level = 2;
        b.floors = b.level;
        if (b.level === 2 && b.height < BUILDINGS[b.template].height + FLOOR.height) b.height = Math.round((b.height + levelHeight(b)) * 100) / 100;
      }
    } else if (out[id].zone === "res") out[id].level = Math.min(maxLevel(out[id]), Math.max(startLevel(out[id].template), level));
    if (isNum(raw.hand) && raw.hand > 0) out[id].hand = raw.hand;
    if (isNum(raw.haul) && raw.haul > 0) out[id].haul = raw.haul;
    if (recipeOf(out[id].template)?.ripens && isNum(raw.ripe)) out[id].ripe = raw.ripe; // planted trees
    if (BUILDINGS[raw.template]?.fireDepot) out[id].fireRadius = savedFireDepotRadius(raw.fireRadius);
    if (nonNegInt(raw.staff)) out[id].staff = Math.min(raw.staff, 99); // hiring limit of a workplace
    const up = raw.upgrade;
    if (up !== undefined && raw.state === "active" && isRecord(up) && isNum(up.labor) && up.labor > 0 && isNum(up.done) && up.done >= 0 && up.done <= up.labor) {
      const upgrade: Upgrade = { labor: up.labor, done: up.done, paid: up.paid === true };
      out[id].upgrade = upgrade;
    }
  }
  return out;
}

// Personal needs, 0..100. A missing or broken block (saves before the needs system) reads as fully satisfied.
function parseNeeds(v: unknown): Needs | undefined {
  if (!isRecord(v)) return undefined;
  const keys = ["food", "rest", "social", "warmth"] as const;
  if (!keys.every((k) => isNum(v[k]) && (v[k] as number) >= 0 && (v[k] as number) <= 100)) return undefined;
  return { food: v.food as number, rest: v.rest as number, social: v.social as number, warmth: v.warmth as number };
}
const EVENT_KINDS = ["birth", "death", "marriage", "arrival", "departure", "movein", "farm", "food", "clearing", "built", "shortage", "order", "goal", "unlock", "tech", "era", "heritage", "discovery", "head"];

// A position of two finite numbers, else undefined (the event is kept without it).
const parsePos = (v: unknown): [number, number] | undefined => (Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]) ? [v[0], v[1]] : undefined);

// Structurally broken people data gives null (the caller starts over with founders). References to
// buildings that do not exist are repaired instead: such households need a shelter site, such workers
// lose the job. Missing people data (older saves) also gives null.
export function parsePeople(sim: Record<string, unknown>, buildings: Record<number, Building>): PeopleState | null {
  const { residents: rawR, households: rawH } = sim;
  if (!isRecord(rawR) || !isRecord(rawH)) return null;
  if (!Number.isInteger(sim.nextPersonId) || (sim.nextPersonId as number) < 1) return null;
  if (!Number.isInteger(sim.nextHouseholdId) || (sim.nextHouseholdId as number) < 1) return null;
  const nextPerson = sim.nextPersonId as number;
  const nextHouse = sim.nextHouseholdId as number;
  const residents: Record<number, Resident> = {};
  for (const [key, r] of Object.entries(rawR)) {
    if (!isRecord(r) || !Number.isInteger(r.id) || String(r.id) !== key) return null;
    const id = r.id as number;
    if (id < 1 || id >= nextPerson) return null;
    if (typeof r.first !== "string" || typeof r.last !== "string" || r.first === "" || r.last === "") return null;
    if (r.sex !== "m" && r.sex !== "f") return null;
    if (!isNum(r.born)) return null;
    if (!Number.isInteger(r.household) || (r.spouse !== null && !Number.isInteger(r.spouse))) return null;
    if (r.job !== null && !Number.isInteger(r.job)) return null;
    if (r.commute !== null && (!isNum(r.commute) || r.commute < 0)) return null;
    if (!nonNegInt(r.idleDays)) return null;
    const needs = parseNeeds(r.needs);
    residents[id] = {
      id,
      first: r.first,
      last: r.last,
      sex: r.sex,
      born: r.born,
      household: r.household as number,
      spouse: r.spouse as number | null,
      job: r.job as number | null,
      commute: r.commute as number | null,
      idleDays: r.idleDays,
      literate: r.literate === true,
      school: isNum(r.school) ? Math.min(100, Math.max(0, r.school)) : 0,
      ...(r.inClass === true ? { inClass: true } : {}),
      ...(needs ? { needs } : {}),
      ...(Number.isInteger(r.mother) && (r.mother as number) > 0 ? { mother: r.mother as number } : {}),
      ...(Number.isInteger(r.father) && (r.father as number) > 0 ? { father: r.father as number } : {}),
    };
  }
  const households: Record<number, Household> = {};
  const homes = new Map<number, number>(); // house id -> families placed in it
  const seen = new Set<number>();
  for (const [key, h] of Object.entries(rawH)) {
    if (!isRecord(h) || !Number.isInteger(h.id) || String(h.id) !== key) return null;
    const id = h.id as number;
    if (id < 1 || id >= nextHouse) return null;
    if (typeof h.last !== "string" || h.last === "" || !isNum(h.arrived)) return null;
    if (!Array.isArray(h.members) || h.members.length === 0) return null;
    const members: number[] = [];
    for (const m of h.members) {
      if (!Number.isInteger(m) || !residents[m as number] || residents[m as number].household !== id || seen.has(m as number)) return null;
      seen.add(m as number);
      members.push(m as number);
    }
    let home: number | null = null;
    if (h.home !== null) {
      if (!Number.isInteger(h.home)) return null;
      const n = homes.get(h.home as number) ?? 0;
      // up to the highest level: saves from before house levels may hold more families than the level (raised below)
      const hb = buildings[h.home as number];
      // a house on an old foundation takes them all: its floors are raised to fit below
      if (isFinishedHouse(hb) && (hb.foundationId || n < maxLevel(hb))) {
        home = h.home as number;
        homes.set(home, n + 1);
      }
    }
    const mood = isNum(h.mood) ? Math.min(100, Math.max(0, h.mood)) : MOOD_START;
    // Saves from before the flag: the founding households arrived at minute 0.
    const founder = typeof h.founder === "boolean" ? h.founder : h.arrived === 0;
    const shelter = home === null ? savedShelter(h.shelter) : undefined;
    households[id] = { id, last: h.last, home, members, arrived: h.arrived, founder, mood, ...(shelter && { shelter }), ...(h.cold === true ? { cold: true as const } : {}), ...(isNum(h.served) && h.served >= 0 && h.served <= 1 ? { served: h.served } : {}) };
  }
  if (seen.size !== Object.keys(residents).length) return null; // a resident in no household
  // A house holds as many families as its level: one with more (saved before house levels) is raised to them, so no family is evicted.
  for (const [id, n] of homes) {
    const b = buildings[id];
    if (n <= homesOf(b)) continue;
    if (!b.foundationId) buildings[id] = { ...b, level: n, height: b.height + levelHeight(b) * (n - b.level) };
    else {
      let level = b.level;
      while (homesOf({ ...b, level }) < n) level++;
      buildings[id] = { ...b, level, floors: Math.max(b.floors ?? 1, level), height: Math.round((b.height + levelHeight(b) * (level - b.level)) * 100) / 100 };
    }
  }
  for (const r of Object.values(residents)) {
    if (!households[r.household]) return null;
    if (r.spouse !== null) {
      const sp = residents[r.spouse];
      if (!sp || sp.spouse !== r.id || sp.household !== r.household) return null;
    }
    if (r.job !== null && !isWorkplace(buildings[r.job])) {
      r.job = null;
      r.commute = null;
    }
  }
  // Saves from before parents: a household's younger members are the children of its married couple.
  for (const h of Object.values(households)) {
    const pa = h.members.map((m) => residents[m]).find((r) => r.spouse !== null && h.members.includes(r.spouse) && r.sex === "f");
    if (!pa) continue;
    const pb = residents[pa.spouse!];
    for (const m of h.members) {
      const r = residents[m];
      if (r === pa || r === pb || r.mother !== undefined || r.father !== undefined) continue;
      if (r.born >= Math.max(pa.born, pb.born) + 15 * YEAR_MIN) Object.assign(r, { mother: pa.id, father: pb.id });
    }
  }
  const events: TownEvent[] = [];
  if (Array.isArray(sim.events)) {
    for (const e of sim.events) {
      if (isRecord(e) && isNum(e.at) && typeof e.kind === "string" && EVENT_KINDS.includes(e.kind) && typeof e.text === "string") {
        const pos = parsePos(e.pos);
        const ev: TownEvent = pos ? { at: e.at, kind: e.kind as EventKind, text: migrateText(e.text), pos } : { at: e.at, kind: e.kind as EventKind, text: migrateText(e.text) };
        if (typeof e.site === "string" && e.site.length <= 200) ev.site = e.site;
        events.push(ev);
      }
    }
  }
  return { residents, households, nextPersonId: nextPerson, nextHouseholdId: nextHouse, events: events.slice(-MAX_EVENTS) };
}

// A stock with any broken figure gives back the founding stock. Saves from before goods groups
// carry one `wares` figure: it is split by WARES_SPLIT.
function parseStock(v: unknown): Stock {
  const ok = (k: string) => isRecord(v) && isNum(v[k]) && (v[k] as number) >= 0;
  if (!isRecord(v) || !["food", "logs", "planks", "stone"].every(ok)) return emptyStock();
  const base = { food: v.food as number, logs: v.logs as number, planks: v.planks as number, stone: v.stone as number };
  if (GOODS.every(ok)) return { ...base, clothes: v.clothes as number, dishes: v.dishes as number, furniture: v.furniture as number, tools: v.tools as number };
  if (!ok("wares")) return emptyStock();
  const w = v.wares as number;
  return { ...base, clothes: w * WARES_SPLIT.clothes, dishes: w * WARES_SPLIT.dishes, furniture: w * WARES_SPLIT.furniture, tools: w * WARES_SPLIT.tools };
}

// Saves from before immigration by attractiveness have none: the founding party's (`fallback`) until the next midnight sets it.
function parseAttraction(v: unknown, fallback: Attraction): Attraction {
  if (!isRecord(v)) return fallback;
  const out = { ...NO_ATTRACTION };
  for (const k of Object.keys(NO_ATTRACTION) as (keyof Attraction)[]) if (isNum(v[k]) && (v[k] as number) >= 0) out[k] = k === "cap" ? (v[k] as number) : Math.min(1, v[k] as number);
  return out;
}

// What each store holds; saves from before the stores spread their stock over the stores they
// have. A record that does not add up to the stock is set right by the next tick (storage.ts Ledger.sync).
function parseStores(v: unknown, stock: Stock, buildings: Record<number, Building>): Stores {
  if (!isRecord(v)) return spreadStores({ stock, buildings, roads: emptyRoads() });
  const out: Stores = {};
  for (const [k, h] of Object.entries(v)) {
    const id = Number(k);
    if (!Number.isInteger(id) || id < 0 || !isRecord(h)) continue;
    const held: Partial<Stock> = {};
    for (const g of Object.keys(stock) as (keyof Stock)[]) if (isNum(h[g]) && (h[g] as number) > 0) held[g] = h[g] as number;
    out[id] = held;
  }
  return out;
}

const numRecord = (v: unknown): Record<number, number> => {
  const out: Record<number, number> = {};
  if (!isRecord(v)) return out;
  for (const [k, n] of Object.entries(v)) if (Number.isInteger(Number(k)) && isNum(n) && n >= 0) out[Number(k)] = n;
  return out;
};

// Progress of fields and event flags; whatever is broken starts empty (the fields start the year over).
function parseProd(v: unknown): ProdState {
  const out = emptyProd();
  if (!isRecord(v)) return out;
  if (isRecord(v.fields)) {
    const fields: Record<number, FieldWork> = {};
    for (const [k, raw] of Object.entries(v.fields)) {
      if (!Number.isInteger(Number(k)) || !isRecord(raw)) continue;
      if (!Number.isInteger(raw.year) || !isNum(raw.sowH) || !isNum(raw.harvH) || !isNum(raw.reaped)) continue;
      if (raw.sowH < 0 || raw.harvH < 0 || raw.reaped < 0) continue;
      fields[Number(k)] = { year: raw.year as number, sowH: raw.sowH, harvH: raw.harvH, reaped: raw.reaped };
    }
    out.fields = fields;
  }
  const f = v.flags;
  if (isRecord(f) && Number.isInteger(f.year) && isNum(f.rot) && f.rot >= 0) {
    const flag = (k: string) => f[k] === true;
    const flags: ProdFlags = { ...emptyFlags(f.year as number), sowing: flag("sowing"), harvest: flag("harvest"), done: flag("done"), closed: flag("closed"), hungry: flag("hungry"), rot: f.rot, ...(f.starving === true ? { starving: true } : {}) };
    out.flags = flags;
  }
  out.today = numRecord(v.today);
  out.yesterday = numRecord(v.yesterday);
  // Saves from before the orchard: a year with nothing counted.
  const o = v.orchard;
  if (isRecord(o) && Number.isInteger(o.year)) out.orchard = { year: o.year as number, frost: num(o.frost, 0, 400, 0), stress: num(o.stress, 0, 400, 0), days: num(o.days, 0, 400, 0), hot: num(o.hot, 0, 400, 0) };
  // saves from before several trade orders carry one swap
  const swaps = (Array.isArray(v.trade) ? v.trade : [v.trade]).map(oldTrade).filter((t): t is TradeSwap => isRecord(t) && isTradeOrder(t) && isNum(t.gave) && isNum(t.got) && t.gave >= 0 && t.got >= 0);
  if (swaps.length > 0) out.trade = swaps.map((t) => ({ give: t.give, get: t.get, gave: t.gave, got: t.got, ...(t.partnerId && { partnerId: t.partnerId }), ...(isNum(t.points) && t.points >= 0 && { points: t.points }) }));
  if (isRecord(v.fieldWork)) {
    const fieldWork: Record<number, { extract: number; tend: number }> = {};
    for (const [k, raw] of Object.entries(v.fieldWork)) {
      const id = Number(k);
      if (!Number.isInteger(id) || id < 1 || !isRecord(raw)) continue;
      if (!isNum(raw.extract) || !isNum(raw.tend) || raw.extract < 0 || raw.tend < 0) continue;
      fieldWork[id] = { extract: raw.extract, tend: raw.tend };
    }
    if (Object.keys(fieldWork).length > 0) out.fieldWork = fieldWork;
  } else if (isRecord(v.forestry)) {
    const migrated = migrateLegacyForestryAcc(v.forestry);
    if (Object.keys(migrated).length > 0) out.fieldWork = migrated;
  }
  return out;
}

const SUMMARY_KINDS: readonly string[] = ["built", "arrived", "born", "made", "problem"];

// Levers: every field falls back to its default, so old saves load with all levers off.
function parseLevers(v: unknown): Levers {
  const out = emptyLevers();
  if (!isRecord(v)) return out;
  if (isNum(v.priority) && Number.isInteger(v.priority) && v.priority !== 0) out.priority = v.priority;
  const t = v.toloka;
  if (isRecord(t) && isNum(t.site) && Number.isInteger(t.site) && t.site !== 0 && isNum(t.until)) out.toloka = { site: t.site, until: t.until };
  if (isNum(v.tolokaReady)) out.tolokaReady = v.tolokaReady;
  out.strada = v.strada === true;
  out.adultSchool = v.adultSchool === true;
  if (v.rations === "reduced" || v.rations === "generous") out.rations = v.rations;
  const j = v.jobs;
  if (isRecord(j)) for (const k of JOB_KEYS) if (isPriority(j[k])) out.jobs[k] = j[k];
  // saves from before several trade orders carry one order or null; a broken order is dropped, the rest kept
  const orders = Array.isArray(v.trade) ? v.trade : v.trade ? [v.trade] : [];
  const pairs = new Set<string>();
  for (const o of orders.slice(0, MAX_TRADE_SLOTS).map(oldTrade)) {
    if (!isTradeOrder(o) || pairs.has(tradePair(o))) continue;
    pairs.add(tradePair(o));
    out.trade.push(cleanOrder(o));
  }
  if (Array.isArray(v.stallNames)) out.stallNames = v.stallNames.slice(0, MAX_TRADE_SLOTS).map((n) => (typeof n === "string" ? n.slice(0, STALL_NAME_MAX) : ""));
  return out;
}

// The last day summary; a missing or broken one is null, broken lines are dropped.
function parseSummary(v: unknown): DaySummary | null {
  if (!isRecord(v) || !isNum(v.at) || !Array.isArray(v.lines)) return null;
  const lines: SummaryLine[] = [];
  for (const l of v.lines.slice(0, 40)) {
    if (!isRecord(l) || typeof l.kind !== "string" || !SUMMARY_KINDS.includes(l.kind) || typeof l.text !== "string") continue;
    lines.push({ kind: l.kind as SummaryLine["kind"], text: migrateText(l.text.slice(0, 200)), ...(isPoint(l.pos) ? { pos: [l.pos[0], l.pos[1]] as [number, number] } : {}) });
  }
  return { at: v.at, lines };
}

// Broken entries are dropped, never the whole chronicle.
function parseChronicle(v: unknown): ChronicleEntry[] {
  if (!Array.isArray(v)) return [];
  const out: ChronicleEntry[] = [];
  for (const e of v) {
    if (!isRecord(e) || !isNum(e.at) || typeof e.kind !== "string" || typeof e.text !== "string") continue;
    if (e.kind.startsWith("event:")) continue; // town events with choices, removed from the game
    out.push({ at: e.at, kind: e.kind, text: migrateText(e.text) });
  }
  return out.slice(-CHRONICLE_CAP);
}

// Clearing sites; broken entries are dropped, a missing list is empty.
function parseClearings(v: unknown): Clearing[] {
  if (!Array.isArray(v)) return [];
  const out: Clearing[] = [];
  const seen = new Set<number>();
  for (const c of v) {
    if (!isRecord(c) || !Number.isInteger(c.id) || (c.id as number) < 1 || seen.has(c.id as number)) continue;
    if (!Array.isArray(c.pts) || c.pts.length < 3 || !c.pts.every(isPoint)) continue;
    if (!isNum(c.area) || c.area <= 0 || !isNum(c.forest) || c.forest < 0 || c.forest > 1) continue;
    if (!isNum(c.labor) || c.labor <= 0 || !isNum(c.done) || c.done < 0) continue;
    seen.add(c.id as number);
    out.push({ id: c.id as number, pts: (c.pts as [number, number][]).map((p) => [p[0], p[1]]), area: c.area, forest: c.forest, labor: c.labor, done: Math.min(c.done, c.labor) });
  }
  return out;
}

// Field-work patches (forestry coupes, fishing spots, ...); falls back to legacy `forestry` array when absent.
function parseFieldPatches(rawPatches: unknown, legacyForestry: unknown): FieldPatch[] {
  if (!Array.isArray(rawPatches)) return migrateLegacyForestry(legacyForestry);
  const out: FieldPatch[] = [];
  const seen = new Set<number>();
  for (const p of rawPatches) {
    if (!isRecord(p) || !Number.isInteger(p.id) || (p.id as number) < 1 || seen.has(p.id as number)) continue;
    if (p.kind !== "forestry" && p.kind !== "fishing") continue;
    if (!Number.isInteger(p.buildingId) || (p.buildingId as number) < (p.kind === "forestry" ? 0 : 1)) continue;
    if (!isNum(p.x) || !isNum(p.y) || Math.abs(p.x) >= 1e6 || Math.abs(p.y) >= 1e6) continue;
    if (!isNum(p.r) || p.r <= 0 || p.r > 50) continue;
    if (p.phase !== "depleted" && p.phase !== "recovering") continue;
    if (!isNum(p.progress) || p.progress < 0 || p.progress >= 1) continue;
    if (!isNum(p.at)) continue;
    seen.add(p.id as number);
    out.push({
      id: p.id as number,
      kind: p.kind,
      buildingId: p.buildingId as number,
      x: p.x,
      y: p.y,
      r: p.r,
      phase: p.phase,
      progress: p.phase === "depleted" ? 0 : Math.max(0.05, p.progress),
      at: p.at,
      ...(p.kind === "forestry" && p.burned === true ? { burned: true as const } : {}),
    });
  }
  return out;
}

// Families on their way: entries with a broken shape or without a finished house to come to are dropped.
function parseIncoming(v: unknown, buildings: Record<number, Building>): Incoming[] {
  if (!Array.isArray(v)) return [];
  const out: Incoming[] = [];
  const seen = new Set<number>();
  for (const f of v) {
    if (!isRecord(f) || !Number.isInteger(f.house) || !isNum(f.arrive) || !isFinishedHouse(buildings[f.house as number]) || seen.has(f.house as number)) continue;
    seen.add(f.house as number);
    out.push({ house: f.house as number, arrive: f.arrive });
  }
  return out;
}

// V5 keeps every actual scheduled arrival. V4's migration parser deliberately
// deduplicates by house; that is invalid for a modern multi-family building.
// The runtime reserves one real home per family, so bound promises by the
// current house's actual capacity and reject malformed rows, not distinct
// arrivals to the same finished house.
function validFreshIncoming(v:unknown,buildings:Record<number,Building>):boolean {
  if(!Array.isArray(v))return false;
  const counts=new Map<number,number>();
  for(const entry of v){
    if(!isRecord(entry)||Object.keys(entry).some(k=>k!=="house"&&k!=="arrive")||
      !Number.isSafeInteger(entry.house)||Number(entry.house)<=0||!isNum(entry.arrive)||entry.arrive<0)return false;
    const id=Number(entry.house),home=buildings[id],count=(counts.get(id)??0)+1;
    if(!isFinishedHouse(home)||count>homesOf(home))return false;
    counts.set(id,count);
  }
  return true;
}

const num = (v: unknown, lo: number, hi: number, d: number): number => (isNum(v) ? Math.min(hi, Math.max(lo, v)) : d);

function parseDay(v: unknown, d: DayStats): DayStats {
  if (!isRecord(v)) return d;
  return {
    min: num(v.min, -90, 70, d.min), max: num(v.max, -90, 70, d.max), rain: num(v.rain, 0, 1000, 0),
    ...(isNum(v.gust) && v.gust > 15 ? { gust: Math.min(v.gust, 100) } : {}),
    ...(isNum(v.hazard) && v.hazard > 0 ? { hazard: Math.min(v.hazard, 13) } : {}),
  };
}

function parseWeatherSite(v: unknown): WeatherSite | null {
  if (!isRecord(v) || !isNum(v.lat) || !isNum(v.lng) || !isNum(v.seed)) return null;
  return { lat: num(v.lat, -90, 90, 0), lng: num(v.lng, -180, 180, 0), elev: num(v.elev, -500, 9000, 0), seed: v.seed >>> 0, phase: num(v.phase, 0, 1, 0), biome: savedBiome(v.biome) };
}

// Saves from before the weather have none: the calm state (the handler gives the town a site on load).
function parseWeather(v: unknown, minute: number): WeatherState {
  const d = emptyWeather();
  if (!isRecord(v)) return d;
  const site = parseWeatherSite(v.site);
  if (!site) return d;
  const n = isRecord(v.now) ? v.now : {};
  const now: Weather = { temp: num(n.temp, -90, 70, d.now.temp), cloud: num(n.cloud, 0, 1, 0), precip: num(n.precip, 0, 200, 0), snow: n.snow === true, wind: num(n.wind, 0, 100, 0) };
  const front = savedFront(v.front, minute);
  const offer = v.dustOffer;
  const soil = num(v.soil, 0, 1, d.soil);
  return {
    site,
    now,
    soil,
    surface: num(v.surface, 0, 1, soil),
    front,
    frontReady: isNum(v.frontReady) && v.frontReady > minute && v.frontReady <= minute + 2 * DAY_MIN ? v.frontReady : undefined,
    dustOffer: isRecord(offer) && typeof offer.foundationId === "string" && isNum(offer.expiresAt) && offer.expiresAt > minute && offer.expiresAt <= minute + 2 * DAY_MIN
      ? { foundationId: offer.foundationId, expiresAt: offer.expiresAt } : undefined,
    ...parseIncidents(v, minute, front),
    snowpack: num(v.snowpack, 0, 20, 0),
    frozen: num(v.frozen, 0, 1, 0),
    ice: num(v.ice, 0, 1, 0),
    gdd: num(v.gdd, 0, 20000, 0),
    stress: num(v.stress, 0, 1000, 0),
    stressDays: num(v.stressDays, 0, 1000, 0),
    frost: num(v.frost, 0, 1, 1),
    crop: num(v.crop, 0, 1.2, 1),
    day: parseDay(v.day, d.day),
    yesterday: parseDay(v.yesterday, d.yesterday),
  };
}

// Saves from before growth have none of these fields: defaults, not an error. Broken buildings
// reset the buildings only; a broken generator state or spawn clock is replaced by a default.
// Saves without (or with broken) residents get the founders back.
/** V5 current-state validation for nested rule inputs. Unlike V4 migration,
 * a missing/damaged required part cannot silently replace a simulation body. */
export function validFreshBodyExtras(raw:Record<string,unknown>,minute:number,buildings:Record<number,Building>,residents:Record<number,Resident>):boolean{
  const w=raw.weather,p=raw.prod,l=raw.levers,f=raw.finds;
  const finiteFields=(v:unknown,keys:readonly string[])=>isRecord(v)&&keys.every(k=>isNum(v[k]));
  const numberTable=(v:unknown)=>isRecord(v)&&Object.entries(v).every(([k,n])=>String(Number(k))===k&&Number.isSafeInteger(Number(k))&&isNum(n)&&n>=0);
  if(!isRecord(w)||!isRecord(w.now)||!finiteFields(w.now,["temp","cloud","precip","wind"])||typeof w.now.snow!=="boolean"||
      !finiteFields(w,["soil","snowpack","frozen","ice","gdd","stress","stressDays","frost","crop"])||
      !finiteFields(w.day,["min","max","rain"])||!finiteFields(w.yesterday,["min","max","rain"]))return false;
  if(w.site!==null){
    const site=parseWeatherSite(w.site);
    if(!site||!isRecord(w.site)||site.lng!==w.site.lng||site.lat!==w.site.lat||site.seed!==w.site.seed||site.elev!==w.site.elev||site.phase!==w.site.phase||site.biome!==w.site.biome)return false;
  }
  const front=savedFront(w.front,minute);if(w.front!==undefined&&!front)return false;
  const incidents=parseIncidents(w,minute,front);
  if(w.fire!==undefined&&!incidents.fire||w.pendingStrike!==undefined&&!incidents.pendingStrike||w.strike!==undefined&&!incidents.strike||
    w.depotReturns!==undefined&&(!Array.isArray(w.depotReturns)||w.depotReturns.length!==(incidents.depotReturns?.length??0)))return false;
  if(w.surface!==undefined&&!isNum(w.surface)||w.frontReady!==undefined&&!isNum(w.frontReady)||w.fireResponse!==undefined&&typeof w.fireResponse!=="boolean")return false;
  if(!isRecord(p)||!isRecord(p.fields)||!isRecord(p.flags)||!numberTable(p.today)||!numberTable(p.yesterday)||!finiteFields(p.orchard,["year","frost","stress","days","hot"]))return false;
  const parsedP=parseProd(p),flags=p.flags;
  if(Object.keys(parsedP.fields).length!==Object.keys(p.fields).length||!isNum(flags.year)||!isNum(flags.rot)||
    !["sowing","harvest","done","closed","hungry"].every(k=>typeof flags[k]==="boolean")||
    p.fieldWork!==undefined&&(!isRecord(p.fieldWork)||Object.keys(parsedP.fieldWork??{}).length!==Object.keys(p.fieldWork).length)||
    p.haul!==undefined&&!numberTable(p.haul)||p.trade!==undefined&&(!Array.isArray(p.trade)||p.trade.length))return false;
  if(!isRecord(l)||typeof l.strada!=="boolean"||typeof l.adultSchool!=="boolean"||!["normal","reduced","generous"].includes(String(l.rations))||
    !isNum(l.tolokaReady)||!isRecord(l.jobs)||!JOB_KEYS.every(k=>isPriority((l.jobs as Record<string,unknown>)[k]))||
    !Array.isArray(l.trade)||l.trade.length!==0||!Array.isArray(l.stallNames)||!l.stallNames.every(s=>typeof s==="string")||
    l.priority!==null&&(!Number.isSafeInteger(l.priority)||l.priority===0)||
    l.toloka!==null&&(!isRecord(l.toloka)||!Number.isSafeInteger(l.toloka.site)||l.toloka.site===0||!isNum(l.toloka.until)))return false;
  if(!isRecord(f)||!isRecord(f.fates)||!["foundations","pois","streets","revealed","features"].every(k=>Array.isArray(f[k])))return false;
  const found=parseFinds(f);
  if(!(["foundations","pois","streets","revealed","features"] as const).every(k=>found[k].length===(f[k] as unknown[]).length)||Object.keys(found.fates).length!==Object.keys(f.fates).length)return false;
  if(!numberTable(raw.coverage)||!numberTable(raw.landValue)||!finiteFields(raw.attraction,["food","mood","jobs","services","score","cap"]))return false;
  if(!Array.isArray(raw.clearings)||parseClearings(raw.clearings).length!==raw.clearings.length||
    !Array.isArray(raw.fieldPatches)||parseFieldPatches(raw.fieldPatches,undefined).length!==raw.fieldPatches.length||
    !validFreshIncoming(raw.incoming,buildings))return false;
  if(!Array.isArray(raw.articles)||parseArticles(raw.articles).length!==raw.articles.length||!Array.isArray(raw.chronicle)||parseChronicle(raw.chronicle).length!==raw.chronicle.length)return false;
  if(raw.summary!==null&&!parseSummary(raw.summary))return false;
  if(raw.gov!==null&&!parseGov(raw.gov)||!Array.isArray(raw.history)||parseHistory(raw.history).length!==raw.history.length)return false;
  if(raw.wildland!==undefined&&!savedWildland(raw.wildland))return false;
  if(raw.wildlife!==undefined&&(!raw.wildland||!Array.isArray(raw.wildlife)||restoreWildlife(raw.wildlife)?.length!==raw.wildlife.length))return false;
  if(raw.wildlifeTaken!==undefined&&!numberTable(raw.wildlifeTaken)||raw.forageUntil!==undefined&&!numberTable(raw.forageUntil))return false;
  if(raw.fp!==undefined&&!parseFirstPerson(raw.fp,residents))return false;
  return true;
}

function parseGrowth(sim: Record<string, unknown>, city: City, gameMinutes: number) {
  const g: ReturnType<typeof emptyGrowth> & { fp?: FirstPersonState; inventory?: import("./residentInventory").Inventory } = emptyGrowth(seedOf(city.foundedAt), gameMinutes);
  if (sim.buildings !== undefined) {
    const b = parseBuildings(sim.buildings, sim.nextBuildingId);
    if (b) {
      g.buildings = b;
      g.nextBuildingId = sim.nextBuildingId as number;
    }
  }
  const rngOk = Number.isInteger(sim.rng) && (sim.rng as number) >= 0 && (sim.rng as number) < 2 ** 32;
  let rng = rngOk ? (sim.rng as number) : seedOf(city.foundedAt);
  let people = parsePeople(sim, g.buildings);
  if (sim.inventory !== undefined) {
    if (!people) return null; // Never attach existing belongings to replacement founders.
    const inventory=savedPersonalInventory(sim.inventory, (id)=>Object.hasOwn(people!.residents,id));
    if(inventory===null)return null;
    if(inventory)g.inventory=inventory;
  }
  if (!people) {
    const f = createFounders(rng, gameMinutes);
    people = f.people;
    rng = f.rng;
  }
  g.rng = rng;
  Object.assign(g, people);
  g.stock = parseStock(sim.stock);
  g.stores = parseStores(sim.stores, g.stock, g.buildings);
  g.prod = parseProd(sim.prod);
  g.coverage = numRecord(sim.coverage); // derived: rebuilt on load and every day
  g.landValue = numRecord(sim.landValue);
  g.incoming = parseIncoming(sim.incoming, g.buildings);
  g.clearings = parseClearings(sim.clearings);
  g.fieldPatches = parseFieldPatches(sim.fieldPatches, sim.forestry);
  g.attraction = parseAttraction(sim.attraction, g.attraction);
  g.chronicle = parseChronicle(sim.chronicle);
  g.summary = parseSummary(sim.summary);
  g.levers = parseLevers(sim.levers);
  g.finds = parseFinds(sim.finds);
  g.articles = parseArticles(sim.articles);
  g.weather = parseWeather(sim.weather, gameMinutes);
  const offer = g.weather.dustOffer;
  if (offer && !g.finds.foundations.some((f) => f.ghost && f.id === offer.foundationId)) delete g.weather.dustOffer;
  g.gov = parseGov(sim.gov);
  g.history = g.gov ? parseHistory(sim.history) : [];
  const fp = parseFirstPerson(sim.fp, g.residents);
  if (fp) g.fp = fp;
  return g;
}

export function parseFirstPerson(raw: unknown, residents: Record<number, Resident>): FirstPersonState | undefined {
  if (!isRecord(raw) || !Number.isInteger(raw.residentId)) return undefined;
  const residentId = raw.residentId as number;
  if (!residents[residentId]) return undefined;
  // The map is always the initial view on reload. Retain the outdoor threshold, not a position behind solid walls.
  const room = isRecord(raw.interior) ? raw.interior : undefined;
  const door = room && isPoint(room.outside) && room.outside.every(v => Math.abs(v) < 1e6) ? room.outside : null;
  const x = door?.[0] ?? (isNum(raw.x) && Math.abs(raw.x) < 1e6 ? raw.x : 0);
  const y = door?.[1] ?? (isNum(raw.y) && Math.abs(raw.y) < 1e6 ? raw.y : 0);
  const angle = door && isNum(room?.outward) ? room.outward : raw.heading;
  const heading = isNum(angle) ? ((angle % 360) + 360) % 360 : 0;
  const relations: Record<number, number> = {};
  if (isRecord(raw.relations)) {
    for (const [k, v] of Object.entries(raw.relations)) {
      const id = Number(k);
      if (Number.isInteger(id) && residents[id] && isNum(v)) relations[id] = Math.min(100, Math.max(0, v));
    }
  }
  const talkedToday: Record<number, number> = {};
  if (isRecord(raw.talkedToday)) {
    for (const [k, v] of Object.entries(raw.talkedToday)) {
      const id = Number(k);
      if (Number.isInteger(id) && residents[id] && nonNegInt(v)) talkedToday[id] = v;
    }
  }
  const cheeredToday: Record<number, number> = {};
  if (isRecord(raw.cheeredToday)) {
    for (const [k, v] of Object.entries(raw.cheeredToday)) {
      const id = Number(k);
      if (Number.isInteger(id) && residents[id] && nonNegInt(v)) cheeredToday[id] = v;
    }
  }
  const cooldowns: FpCooldowns = {};
  if (isRecord(raw.cooldowns)) {
    for (const key of FP_COOLDOWN_KEYS) {
      const v = raw.cooldowns[key];
      if (isNum(v) && v >= 0 && v < 1e12) cooldowns[key as FpCooldownKey] = v;
    }
  }
  const favors: PlayerFavor[] = [];
  let maxFavorId = 0;
  const rawFavors = migrateFavors(raw);
  const kinds = ["build", "food", "wood", "work", "tend"];
  for (const rf of rawFavors) {
    if (!isRecord(rf)) continue;
    const fKind = migrateFavorKind(rf.kind);
    if (
      Number.isInteger(rf.fromId) &&
      residents[rf.fromId as number] &&
      typeof rf.fromName === "string" &&
      typeof fKind === "string" &&
      kinds.includes(fKind) &&
      isNum(rf.goal) &&
      rf.goal > 0 &&
      isNum(rf.progress) &&
      rf.progress >= 0 &&
      typeof rf.text === "string"
    ) {
      const id = Number.isInteger(rf.id) && (rf.id as number) >= 1 ? (rf.id as number) : maxFavorId + 1;
      maxFavorId = Math.max(maxFavorId, id);
      const progress = Math.min(rf.goal, rf.progress);
      const status = rf.status === "ready" || progress >= rf.goal - 1e-9 ? "ready" : "active";
      const targetPos = isPoint(rf.targetPos) ? rf.targetPos : undefined;
      const text = rf.text.slice(0, 200);
      const what = typeof rf.what === "string" && rf.what.trim() ? rf.what.slice(0, 200) : text;
      const where = typeof rf.where === "string" && rf.where.trim() ? rf.where.slice(0, 200) : L("В поселении", "In the settlement");
      const fromRole = typeof rf.fromRole === "string" && rf.fromRole.trim() ? rf.fromRole.slice(0, 80) : L("Житель", "Resident");
      favors.push({
        id,
        fromId: rf.fromId as number,
        fromName: rf.fromName.slice(0, 80),
        fromRole,
        kind: fKind as PlayerFavor["kind"],
        ...(Number.isInteger(rf.targetId) ? { targetId: rf.targetId as number } : {}),
        ...(targetPos ? { targetPos } : {}),
        goal: rf.goal,
        progress,
        status,
        text,
        what,
        where,
      });
    }
  }
  const nextFavorId = Number.isInteger(raw.nextFavorId) && (raw.nextFavorId as number) > maxFavorId ? (raw.nextFavorId as number) : maxFavorId + 1;
  return {
    residentId,
    active: false, // saves always reopen on the settlement map; avatar, friendships and favor persist
    x,
    y,
    heading,
    relations,
    talkedToday,
    cheeredToday,
    cooldowns,
    shiftsDone: nonNegInt(raw.shiftsDone) ? raw.shiftsDone : 0,
    favorsDone: nonNegInt(raw.favorsDone) ? raw.favorsDone : 0,
    favors,
    nextFavorId,
  };
}

function parseRoadHouses(raw: unknown, roads: RoadGraph): RoadHouses[] {
  if (!Array.isArray(raw)) return [];
  const requests: RoadHouses[] = [];
  for (const row of raw) {
    if (!isRecord(row) || !Array.isArray(row.edges)) continue;
    const template = strokeTemplate(row.template);
    if (!template) continue;
    const edges = [...new Set(row.edges.filter((id): id is number => Number.isInteger(id) && Object.hasOwn(roads.edges, id)))];
    if (edges.length) requests.push({ edges, template: template.id, only: row.only === true });
  }
  return requests;
}

export function parseSave(value: unknown, now: number): SaveV4 | null {
  if (typeof value !== "object" || value === null) return null;
  let v = value as Record<string, unknown>;
  if (v.version === 3) v = fromV3(v);
  if (v.version !== 4) return null;
  const city = parseCity(v.city);
  if (!city) return null;
  const sim = v.sim as Record<string, unknown> | null | undefined;
  if (typeof sim !== "object" || sim === null) return null;
  if (!isNum(sim.realTime) || sim.realTime <= 0) return null;
  if (!isNum(sim.gameMinutes) || sim.gameMinutes < 0) return null;
  const roads = parseRoads(sim.roads);
  if (!roads) return null;
  // Cells are rebuilt from roads on load, so broken cell data never costs the whole town (a rejected save would send
  // the player back to founding). Saves from before strokes replaced the zones carry painted zones and a lastSpawn record:
  // both are left out, and the buildings the zones grew stay where they stand.
  const zones = parseZones(sim.zones) ?? emptyZones();
  const wildland = savedWildland(sim.wildland);
  let badRegionalInventory=false;
  const region = savedRegion(sim.region, city,()=>{badRegionalInventory=true;});
  if(badRegionalInventory)return null;
  const forageUntil = savedForageUntil(sim.forageUntil, sim.gameMinutes);
  const growth = parseGrowth(sim, city, sim.gameMinutes);
  if (!growth) return null;
  const wildlife = wildland && restoreWildlife(sim.wildlife);
  const wildlifeTaken = wildland && savedWildlifeTaken(sim.wildlifeTaken, sim.gameMinutes);
  const hunting = wildland && savedHunting(sim.hunting, growth, sim.gameMinutes);
  growth.prod.fields = pruneFieldWork(zones.fields, growth.prod.fields);
  // A save without progress is an existing town: it gets the techs its old goals and buildings prove, silently.
  growth.progress = parseProgress(sim.progress) ?? migrateProgress(growth, sim.goals);
  const roadHouses = parseRoadHouses(v.roadHouses, roads);
  return { version: 4, city, sim: { realTime: Math.min(sim.realTime, now), gameMinutes: sim.gameMinutes, roads, zones, ...(region && { region }), ...(wildland && { wildland }), ...(forageUntil && { forageUntil }), ...(wildlife && { wildlife }), ...(wildlifeTaken && { wildlifeTaken }), ...(hunting && { hunting }), ...savedWildlifeCombat(sim,growth,wildlife,sim.gameMinutes), ...growth }, ...(roadHouses.length ? { roadHouses } : {}) };
}
