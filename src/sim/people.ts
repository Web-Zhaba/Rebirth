import { discardOwner, inventoryView, type Inv } from "./residentInventory";
import { BUILDINGS, familyCapacity, foodCapacity, homesOf, recipeOf } from "./buildings";
import { buildFloor, buildingPriority, capacityOf, worksFromCamp } from "./jobs";
import { isCleared } from "./clearing";
import { assignFields, bears, expectedKg, FIELD, foodKgHour, idleGumnos, idleOrchards, haOf, HARVEST_END_DAY, idleFarmers, idleWorkers, idleWorkplaces, jobsOf, workOf } from "./fields";
import { nextRandom } from "./rng";
import { residentJobCounts } from "./residentJobs";
import { settleShelters, shelterDoor } from "./shelters";
import { countServices, covers, SERVICE, SERVICE_IDS, servicesIn } from "./services";
import { attractionOf, inflowPerDay } from "./attraction";
import { attractMul, headClerk } from "./government";
import { workableEdges } from "./roads";
import { rationFood, tolokaActive, workLength, type Levers } from "./levers";
import { calendar, DAYS_PER_SEASON, dayOf, dayStart, YEAR_DAYS, YEAR_MIN } from "./time";
import { birthFactor, deathChanceFromNeeds, fullNeeds, leaveRisk, MOOD_NEUTRAL, needProblems, needsOf, needsStats, residentMoveFactor, residentWorkFactor, satisfaction } from "./needs";
import type { Building, BuildingQuery, Clearing, Household, Incoming, PeopleState, PeopleStats, Resident, ResidentQuery, RoadGraph, SimState, Stock, EventKind } from "./types";
import { cropOf } from "./tech";
import { foodNeedFactor, mortalityFactor, orchardQuality } from "./weatherEffects";
import type { WeatherState } from "./weather";
import { CELL_SIZE } from "./zones";
import { isEn, L } from "../i18n";
import { MAX_COMMUTE, snapToRoad, spotTree, walkMetres, WALK_SPEED, type Spot } from "./walkNet";
import { roadNet } from "./roadNetCache";
import { navigationRoads } from "./navigationRoads";
import { footRoutes, OFFROAD_SPEED } from "./footRoutes";

export const FOUNDERS = 14;
export const ADULT_MIN = 16;
export const ADULT_MAX = 60;
export const MAX_EVENTS = 50;

export const RATES = {
  birthYear: 0.3,
  marriageDay: 0.02,
  maxMarriagesPerDay: 3,
  moodLeaveDay: 0.1,
};
export const MOOD_START = 60;
export const MOOD_LEAVE = 35;
export const FOOD = { adult: 0.7, child: 0.45, immigrantDays: 60 };

const DEATH_BANDS: [number, number][] = [
  [5, 0.03],
  [15, 0.005],
  [50, 0.008],
  [60, 0.02],
  [70, 0.05],
  [Infinity, 0.15],
];
export const deathRate = (age: number): number => DEATH_BANDS.find(([max]) => age < max)![1];

// ---------- names ----------

export const MALE_NAMES = isEn
  ? [
  "John", "Thomas", "Peter", "William", "Henry", "George", "David", "Samuel", "Edward", "Andrew",
  "Simon", "Michael", "Timothy", "Jacob", "Matthew", "Owen", "Robert", "Lawrence", "Arthur", "Walter",
  "Hugh", "Ralph", "Martin", "Nathan", "Frank", "Silas", "Isaac", "Abel",
]
  : [
  "Иван", "Фёдор", "Пётр", "Василий", "Степан", "Григорий", "Дмитрий", "Никита", "Алексей", "Андрей",
  "Семён", "Михаил", "Тимофей", "Яков", "Матвей", "Егор", "Кузьма", "Лаврентий", "Прохор", "Трофим",
  "Ермолай", "Артемий", "Макар", "Назар", "Ефим", "Силантий", "Игнат", "Харитон",
];
export const FEMALE_NAMES = isEn
  ? [
  "Mary", "Agnes", "Alice", "Anna", "Edith", "Margaret", "Catherine", "Ellen", "Grace", "Martha",
  "Dora", "Susan", "Rose", "Emma", "Ruth", "Clara", "Ada", "Lucy", "Esther", "Hannah",
  "Elsie", "Barbara", "Sarah", "Irene", "Ivy", "Mabel", "Lydia",
]
  : [
  "Марья", "Аграфена", "Пелагея", "Анна", "Евдокия", "Прасковья", "Татьяна", "Ульяна", "Фекла", "Матрёна",
  "Дарья", "Ксения", "Акулина", "Домна", "Устинья", "Василиса", "Агафья", "Настасья", "Авдотья", "Аксинья",
  "Марфа", "Варвара", "Степанида", "Ирина", "Улита", "Федосья", "Лукерья",
];
export const SURNAMES = isEn
  ? [
  "Smith", "Miller", "Baker", "Turner", "Carter", "Cooper", "Fletcher", "Mason", "Wright", "Walker",
  "Fisher", "Hunter", "Thatcher", "Shepherd", "Taylor", "Weaver", "Porter", "Brooks", "Hill", "Wood",
  "Field", "Marsh", "Ford", "Stone", "Green", "Bell", "Lane", "Moore", "Hayes", "Reed",
  "Webb", "Hall", "Ward", "Price", "Dale", "Wells", "Grant", "Long", "Young", "Short",
  "Glover", "Archer", "Sawyer", "Potter", "Gardner", "Chapman", "Harper", "Mills", "Banks", "Rivers",
  "Gray", "Black", "White", "Brown",
]
  : [
  "Смирнов", "Кузнецов", "Попов", "Васильев", "Петров", "Соколов", "Михайлов", "Новиков", "Фёдоров", "Морозов",
  "Волков", "Алексеев", "Лебедев", "Семёнов", "Егоров", "Павлов", "Козлов", "Степанов", "Николаев", "Орлов",
  "Андреев", "Макаров", "Никитин", "Захаров", "Зайцев", "Соловьёв", "Борисов", "Яковлев", "Григорьев", "Романов",
  "Воробьёв", "Сергеев", "Кузьмин", "Фролов", "Александров", "Дмитриев", "Королёв", "Гусев", "Ильин", "Максимов",
  "Поляков", "Сорокин", "Белов", "Медведев", "Антонов", "Тарасов", "Жуков", "Баранов", "Комаров", "Давыдов",
  "Седых", "Черных", "Долгих", "Рыжих",
];

const FEM_SUFFIX = /(ов|ев|ёв|ин|ын)$/;
export const surnameFor = (last: string, sex: "m" | "f"): string => (sex === "f" && FEM_SUFFIX.test(last) ? `${last}а` : last);
export const familyGenitive = (last: string): string => (FEM_SUFFIX.test(last) ? `${last}ых` : last);
export const fullName = (r: Pick<Resident, "first" | "last">): string => `${r.first} ${r.last}`;

// ---------- working copy ----------

type Rand = () => number;

interface W extends PeopleState {
  inventory?: Inv;
  now: number;
}

const pick = <T>(arr: readonly T[], rand: Rand): T => arr[Math.min(arr.length - 1, Math.floor(rand() * arr.length))];

export const ageOf = (born: number, now: number): number => (now - born) / YEAR_MIN;
export const isAdultAge = (age: number): boolean => age >= ADULT_MIN && age < ADULT_MAX;

export const emptyPeople = (): PeopleState => ({ residents: {}, households: {}, nextPersonId: 1, nextHouseholdId: 1, events: [] });

// Arrivals and isolated deaths only add or remove entries. Existing records stay
// shared unless the death changes the surviving family or spouse.
function copyRoster(s: PeopleState & {inventory?: Inv}, now: number): W {
  return { inventory:s.inventory, residents: { ...s.residents }, households: { ...s.households }, nextPersonId: s.nextPersonId, nextHouseholdId: s.nextHouseholdId, events: s.events.slice(), now };
}

// The daily rules can change any family and resident, including their membership.
function cloneW(s: PeopleState & {inventory?: Inv}, now: number): W {
  const residents: Record<number, Resident> = {};
  for (const r of Object.values(s.residents)) residents[r.id] = { ...r };
  const households: Record<number, Household> = {};
  for (const h of Object.values(s.households)) households[h.id] = { ...h, members: h.members.slice() };
  return { inventory:s.inventory, residents, households, nextPersonId: s.nextPersonId, nextHouseholdId: s.nextHouseholdId, events: s.events.slice(), now };
}

const homePos = (b: { lot: { cx: number; cy: number } } | undefined): [number, number] | undefined => (b ? [b.lot.cx, b.lot.cy] : undefined);

function say(w: W, kind: EventKind, text: string, pos?: [number, number]): void {
  w.events.push(pos ? { at: w.now, kind, text, pos } : { at: w.now, kind, text });
}

function addPerson(w: W, first: string, last: string, sex: "m" | "f", age: number, household: number): Resident {
  const id = w.nextPersonId++;
  const r: Resident = { id, first, last, sex, born: w.now - age * YEAR_MIN, household, spouse: null, job: null, commute: null, idleDays: 0, literate: false, school: 0, needs: fullNeeds() };
  w.residents[id] = r;
  return r;
}

function makeFamily(w: W, rand: Rand, ageMin: number, ageMax: number, kids: number, home: number | null, founder = false): Household {
  const last = pick(SURNAMES, rand);
  const id = w.nextHouseholdId++;
  const h: Household = { id, last, home, members: [], arrived: w.now, founder, mood: MOOD_START };
  w.households[id] = h;
  const hAge = ageMin + rand() * (ageMax - ageMin);
  const wAge = ageMin + rand() * (ageMax - ageMin);
  const husband = addPerson(w, pick(MALE_NAMES, rand), last, "m", hAge, id);
  const wife = addPerson(w, pick(FEMALE_NAMES, rand), surnameFor(last, "f"), "f", wAge, id);
  husband.spouse = wife.id;
  wife.spouse = husband.id;
  h.members.push(husband.id, wife.id);
  const maxKid = Math.max(0, Math.min(14, wAge - 18));
  for (let k = 0; k < kids; k++) {
    const sex = rand() < 0.5 ? "m" : "f";
    const kid = addPerson(w, pick(sex === "m" ? MALE_NAMES : FEMALE_NAMES, rand), surnameFor(last, sex), sex, rand() * maxKid, id);
    kid.mother = wife.id;
    kid.father = husband.id;
    h.members.push(kid.id);
  }
  return h;
}

const FOUNDER_KIDS = [[2, 2, 1, 1], [1, 2, 2, 1], [2, 1, 1, 2], [1, 1, 2, 2], [2, 2, 2, 0], [0, 2, 2, 2], [2, 0, 2, 2], [2, 2, 0, 2]];

export function createFounders(rng: number, now: number): { people: PeopleState; rng: number } {
  let state = rng;
  const rand: Rand = () => {
    const [v, n] = nextRandom(state);
    state = n;
    return v;
  };
  const w: W = { ...emptyPeople(), now };
  const kids = pick(FOUNDER_KIDS, rand);
  for (let i = 0; i < 4; i++) makeFamily(w, rand, 20, 40, kids[i], null, true);
  const { now: _now, ...people } = w;
  return { people, rng: state };
}

export function lotFront(b: Building): [number, number] {
  if (b.door) return b.door;
  const { cx, cy, angle, d } = b.lot;
  const vx = -Math.sin(angle) * b.side;
  const vy = Math.cos(angle) * b.side;
  const front = (CELL_SIZE * d) / 2;
  return [cx - vx * front, cy - vy * front];
}

// Where a building stands: the centroid of its footprint, in local metres.
export function buildingCentre(b: Pick<Building, "footprint">): [number, number] {
  const n = b.footprint.length;
  if (n === 0) return [0, 0];
  let x = 0;
  let y = 0;
  for (const p of b.footprint) {
    x += p[0];
    y += p[1];
  }
  return [x / n, y / n];
}

// ---------- buildings and houses ----------

export const isFinishedHouse = (b: Building | undefined): b is Building => !!b && b.zone === "res" && b.state === "active";
export const isWorkplace = (b: Building | undefined): b is Building => !!b && b.zone !== "res" && b.state === "active";
const houseCap = (b: Building): number => familyCapacity(b);

// A burning house keeps its tenants until structural failure but cannot receive a family.
export function burningStructures(fire?: WeatherState["fire"]): ReadonlySet<number> | undefined {
  if (!fire) return;
  let ids: Set<number> | undefined;
  if (fire.structureId) ids = new Set([fire.structureId]);
  if (fire.neighbors) for (const p of fire.neighbors) if (p.structureId) (ids ??= new Set()).add(p.structureId);
  return ids;
}

// Free homes of the finished houses: a house id once per family it still has room for (a large house holds several).
export function vacantHouses(buildings: Record<number, Building>, households: Record<number, Household>, fire?: WeatherState["fire"]): number[] {
  const unsafe = burningStructures(fire);
  const taken = new Map<number, number>();
  for (const h of Object.values(households)) if (h.home !== null) taken.set(h.home, (taken.get(h.home) ?? 0) + 1);
  const out: number[] = [];
  for (const b of Object.values(buildings)) {
    if (!isFinishedHouse(b) || unsafe?.has(b.id)) continue;
    for (let k = homesOf(b) - (taken.get(b.id) ?? 0); k > 0; k--) out.push(b.id);
  }
  return out;
}

// The free homes no family on its way has been promised.
export function freeHomes(buildings: Record<number, Building>, households: Record<number, Household>, incoming: readonly Pick<Incoming, "house">[], fire?: WeatherState["fire"]): number[] {
  const promised = new Map<number, number>();
  for (const f of incoming) promised.set(f.house, (promised.get(f.house) ?? 0) + 1);
  return vacantHouses(buildings, households, fire).filter((id) => {
    const n = promised.get(id) ?? 0;
    if (n === 0) return true;
    promised.set(id, n - 1);
    return false;
  });
}

export function constructionWork(buildings: Record<number, Building>, roads: RoadGraph, clearings: readonly Clearing[] = [], stock?: Pick<Stock, "stone">): boolean {
  for (const b of Object.values(buildings)) if ((b.state !== "active" && !b.awaitsRoad) || b.upgrade) return true;
  if (clearings.some((c) => !isCleared(c))) return true;
  return workableEdges(roads, stock).length > 0;
}

// ---------- aggregates ----------

interface Counts {
  pop: number;
  adults: number;
  children: number;
  employed: number;
  jobless: number;
  inClass: number;
  commuteSum: number;
  literate: number;
}

const countCache = new WeakMap<object, { day: number; c: Counts }>();

export function countResidents(residents: Record<number, Resident>, now: number): Counts {
  const day = dayOf(now);
  const hit = countCache.get(residents);
  if (hit && hit.day === day) return hit.c;
  const at = dayStart(now);
  const c: Counts = { pop: 0, adults: 0, children: 0, employed: 0, jobless: 0, inClass: 0, commuteSum: 0, literate: 0 };
  for (const r of Object.values(residents)) {
    c.pop++;
    const age = ageOf(r.born, at);
    if (age < ADULT_MIN) c.children++;
    else if (age < ADULT_MAX) {
      c.adults++;
      c.literate += r.school / 100;
      if (r.inClass) c.inClass++;
      else if (r.job !== null) {
        c.employed++;
        c.commuteSum += r.commute ?? 0;
      } else c.jobless++;
    }
  }
  countCache.set(residents, { day, c });
  return c;
}

export const FORAGE = { day: 1.2, winter: 0.4 };
export const forageRate = (gameMinutes: number): number => (calendar(gameMinutes).season === 3 ? FORAGE.winter : FORAGE.day);

function forEachIdle(s: ArtelState, visit: (r: Resident) => void): void {
  if (constructionWork(s.buildings, navigationRoads(s), s.clearings, s.stock)) return;
  const farmless = idleGumnos(s);
  const orchards = idleOrchards(s);
  for (const r of Object.values(s.residents)) {
    if (!isAdultAge(ageOf(r.born, s.gameMinutes)) || r.inClass) continue;
    if (r.job === null || farmless.has(r.job) || orchards.has(r.job)) visit(r);
  }
}

export function idleResidents(s: ArtelState): Set<number> {
  const out = new Set<number>();
  forEachIdle(s, (r) => out.add(r.id));
  return out;
}

// A hungry, tired or unhappy adult gathers less: the day's forage is the sum of their strength, not a head count.
export function forageKg(s: ArtelState): number {
  let hands = 0;
  forEachIdle(s, (r) => {
    hands += residentWorkFactor(r, s.households?.[r.household]?.mood ?? MOOD_NEUTRAL);
  });
  return hands * forageRate(s.gameMinutes);
}

type ArtelState = Pick<SimState, "residents" | "buildings" | "roads" | "gameMinutes" | "zones" | "prod" | "stock"> & { clearings?: Clearing[]; levers?: Levers; households?: Record<number, Household> };

export function artel(s: ArtelState): { hands: number; drafted: number; employed: number } {
  const c = countResidents(s.residents, s.gameMinutes);
  const idle = idleWorkers(s);
  const hands = c.jobless + idle;
  let drafted = 0;
  if (constructionWork(s.buildings, navigationRoads(s), s.clearings, s.stock)) {
    const min = buildFloor(c.adults, s.levers);
    drafted = Math.max(0, Math.min(min - hands, c.employed - idle));
  }
  return { hands, drafted, employed: c.employed };
}

export const builderCount = (s: ArtelState): number => {
  if (tolokaActive(s.levers, s.gameMinutes)) {
    const c = countResidents(s.residents, s.gameMinutes);
    return c.adults - c.inClass;
  }
  const a = artel(s);
  return a.hands + a.drafted;
};

export function productionScales(s: ArtelState): [number, number, number, number] {
  if (tolokaActive(s.levers, s.gameMinutes)) return [0, 0, 0, 0];
  const a = artel(s);
  const out: [number, number, number, number] = [1, 1, 1, 1];
  if (a.drafted <= 0) return out;
  const idle = idleWorkplaces(s);
  const n = [0, 0, 0, 0];
  for (const r of Object.values(s.residents)) {
    const b = r.job === null || idle.has(r.job) ? undefined : s.buildings[r.job];
    if (b) n[buildingPriority(b, s.levers)]++;
  }
  let need = a.drafted;
  for (let p = 0; p < 4 && need > 0; p++) {
    const take = Math.min(need, n[p]);
    if (n[p] > 0) out[p] = 1 - take / n[p];
    need -= take;
  }
  return out;
}

export function productionScale(s: ArtelState): number {
  if (tolokaActive(s.levers, s.gameMinutes)) return 0;
  const a = artel(s);
  return a.employed > 0 ? 1 - a.drafted / a.employed : 1;
}

export function foodOutlook(s: ArtelState & { households: SimState["households"] } & Partial<Pick<SimState, "weather">>, income?: { forage: number; workers: ReadonlyMap<number, number> }): number {
  const need = foodPerDay(s.residents, s.gameMinutes, s.levers);
  if (need <= 0) return 1;
  const cal = calendar(s.gameMinutes);
  const days = YEAR_DAYS;
  let projected = s.stock.food;
  const open = cal.dayOfYear <= HARVEST_END_DAY;
  const assign = assignFields(s.zones.fields, s.buildings);
  const crop = cropOf(s);
  for (const f of s.zones.fields) {
    if (!assign.has(f.id)) continue;
    const w = workOf(s.prod.fields, f.id, cal.year);
    if (!open) projected += FIELD.yieldKgHa * haOf(f);
    else if (w.sowH <= 0) projected += FIELD.yieldKgHa * haOf(f) * crop;
    else projected += Math.max(0, expectedKg(f, w, crop) - w.reaped);
  }
  const workers = income?.workers ?? residentJobCounts(s.residents);
  let daily = 0;
  for (const [id, n] of workers) {
    const b = s.buildings[id];
    if (!b || b.state !== "active") continue;
    const p = recipeOf(b.template);
    if (p?.ripens) {
      if (bears(b, s.gameMinutes)) projected += n * p.perHour * workLength(s.levers) * DAYS_PER_SEASON * orchardQuality(s.prod.orchard);
    } else daily += n * foodKgHour(b.template, cal.season) * workLength(s.levers);
  }
  projected += (daily + (income?.forage ?? forageKg(s))) * days;
  return Math.min(1, Math.max(0, (projected / (need * days) - 0.9) / 0.3));
}

export function foodPerDay(residents: Record<number, Resident>, now: number, levers?: Levers, weather?: WeatherState): number {
  const c = countResidents(residents, now);
  return (c.adults * FOOD.adult + c.children * FOOD.child) * rationFood(levers) * foodNeedFactor(weather);
}

export function peopleStats(s: ArtelState & Pick<SimState, "households">): PeopleStats {
  const c = countResidents(s.residents, s.gameMinutes);
  const work = constructionWork(s.buildings, navigationRoads(s), s.clearings, s.stock);
  const farmers = idleFarmers(s);
  const blocked = idleWorkers(s) - farmers;
  let tents = 0;
  let households = 0;
  for (const h of Object.values(s.households)) {
    households++;
    if (h.home === null) tents++;
  }
  return {
    pop: c.pop,
    adults: c.adults,
    children: c.children,
    employed: c.employed,
    builders: work ? c.jobless + farmers + blocked + artel(s).drafted : 0,
    unemployed: work ? 0 : c.jobless + farmers,
    inClass: c.inClass,
    tents,
    avgCommute: c.employed > 0 ? c.commuteSum / c.employed : 0,
    households,
    needs: needsStats(s.residents, s.households, s.gameMinutes),
  };
}

// ---------- daily step ----------

export type Rule = "death" | "birth" | "marriage" | "emigration";

export interface RuleOpts {
  suppliedCare?: boolean; // V5 only, requires a staffed clinic that spent actual supplies
  estate?: (resident:number,heir:number|null,reason:"death"|"departure")=>void;
  rand?: Rand;
  only?: Rule[];
}

function removePerson(w: W, r: Resident): void {
  const h = w.households[r.household];
  if (h) {
    h.members = h.members.filter((m) => m !== r.id);
    if (h.members.length === 0) delete w.households[h.id];
  }
  if (r.spouse !== null) {
    const sp = w.residents[r.spouse];
    if (sp) sp.spouse = null;
  }
  w.inventory = discardOwner(w.inventory, r.id);
  delete w.residents[r.id];
}

export function killResident(s: SimState, id: number, cause?: { text: string; pos: [number, number] }): SimState {
  const r = s.residents[id];
  if (!r) return s;
  const w = copyRoster(s, s.gameMinutes);
  const family = w.households[r.household];
  if (family) w.households[family.id] = { ...family };
  if (r.spouse !== null && w.residents[r.spouse]) w.residents[r.spouse] = { ...w.residents[r.spouse] };
  if (cause) say(w, "death", cause.text, cause.pos);
  else say(w, "death", L(`${r.sex === "m" ? "Умер" : "Умерла"} ${fullName(r)}`, `${fullName(r)} died`), homePos(s.buildings[s.households[r.household]?.home ?? -1]));
  removePerson(w, w.residents[id]);
  return { ...s, inventory:w.inventory, residents: w.residents, households: w.households, events: w.events.slice(-MAX_EVENTS) };
}

function canLeave(w: W, r: Resident): boolean {
  const h = w.households[r.household];
  if (!h) return true;
  const others = h.members.filter((m) => m !== r.id);
  if (others.length === 0) return true;
  return others.some((m) => ageOf(w.residents[m].born, w.now) >= ADULT_MIN);
}

function detach(w: W, r: Resident): void {
  const h = w.households[r.household];
  if (!h) return;
  h.members = h.members.filter((m) => m !== r.id);
  if (h.members.length === 0) delete w.households[h.id];
}

const JOB_ROUNDS = 4;

interface JobCand {
  id: number;
  m: number;
}

function jobsStep(w: Pick<W, "residents" | "households" | "now">, s: SimState, work: boolean | null): void {
  // The daily pass owns its records. A standalone rebalance starts with the
  // saved roster and only copies the dictionary and records on the first edit.
  const edit = (r: Resident): Resident => {
    if (w.residents === s.residents) w.residents = { ...s.residents };
    if (w.residents[r.id] === s.residents[r.id]) w.residents[r.id] = { ...r };
    return w.residents[r.id];
  };
  const clearJob = (r: Resident) => {
    if (r.job === null && r.commute === null) return;
    const next = edit(r);
    next.job = null;
    next.commute = null;
  };
  const setCommute = (r: Resident, commute: number | null) => {
    if (r.commute !== commute) edit(r).commute = commute;
  };
  const { buildings } = s;
  const limit = MAX_COMMUTE * WALK_SPEED;
  const cap = new Map<number, number>();
  const pri = new Map<number, number>();
  const wps: Building[] = [];
  const assign = assignFields(s.zones.fields, buildings);
  for (const b of Object.values(buildings)) {
    if (!isWorkplace(b)) continue;
    wps.push(b);
    cap.set(b.id, capacityOf(b, s, assign));
    pri.set(b.id, buildingPriority(b, s.levers));
  }
  const workers = new Map<number, number>();
  const lose = (r: Resident) => {
    if (r.job !== null) workers.set(r.job, (workers.get(r.job) ?? 1) - 1);
    clearJob(r);
  };
  // The head of the town is a clerk of the town hall whatever their age: kept out of the hiring, their place taken first.
  const clerk = headClerk({ ...s, residents: w.residents });
  const atSeat = clerk && cap.has(clerk.seat);
  if (atSeat) {
    const r = w.residents[clerk.id];
    if (r.job !== clerk.seat || r.inClass !== false) {
      const hired = edit(r);
      hired.job = clerk.seat;
      hired.inClass = false;
    }
    workers.set(clerk.seat, 1);
  }
  const head = clerk ? w.residents[clerk.id] : undefined;
  const pinned = (r: Resident) => atSeat && r.id === head?.id;
  for (const r of Object.values(w.residents)) {
    if (pinned(r)) continue;
    if (!isAdultAge(ageOf(r.born, w.now)) || r.inClass) {
      clearJob(r);
    } else if (r.job !== null) {
      if (cap.has(r.job)) workers.set(r.job, (workers.get(r.job) ?? 0) + 1);
      else clearJob(r);
    }
  }
  if (wps.length === 0) {
    for (const r of Object.values(w.residents)) lose(r);
  } else {
    const walkRoads=navigationRoads(s),net = roadNet(walkRoads);
    const foot = footRoutes({ ...s, households: w.households });
    type Place = { door: [number, number]; spot: Spot | null };
    const spots = new Map<string, Spot | null>();
    const location = (door: [number, number]): Place => {
      const key = door.join(":");
      let spot = spots.get(key);
      if (spot === undefined) {
        spot = foot.roadAccess(walkRoads, door, snapToRoad(net, ...door));
        spots.set(key, spot);
      }
      return { door, spot };
    };
    const workAt = wps.map((b) => ({ id: b.id, ...location(lotFront(b)), camp: worksFromCamp(b) }));
    const origin = location([0, 0]);
    // Keep ids across rounds so a dismissal or a hire is visible on the next pass.
    const groups: (Place & { h: Household; camp: boolean; adults: number[]; cands: JobCand[]; candMap: Map<number, number> })[] = [];
    for (const h of Object.values(w.households)) {
      // Pupils and the town head stay out of normal hiring.
      const adults = h.members.filter((id) => {
        const r = w.residents[id];
        return isAdultAge(ageOf(r.born, w.now)) && !r.inClass && !pinned(r);
      });
      if (adults.length === 0 && h.id !== head?.household) continue;
      const home = h.home === null ? undefined : buildings[h.home];
      const door = isFinishedHouse(home) ? lotFront(home) : shelterDoor(h);
      groups.push({ ...(door ? location(door) : origin), camp: !door, h, adults, cands: [], candMap: new Map() });
    }
    groups.sort((p, q) => (p.spot?.edge.id ?? Infinity) - (q.spot?.edge.id ?? Infinity) || (p.spot?.t ?? 0) - (q.spot?.t ?? 0) || p.h.id - q.h.id);

    // Dijkstra from the smaller side; nearby destinations without a road route use the same pathfinder as animations.
    const treeFor = new Map<Spot, ReturnType<typeof spotTree>>();
    const distance = (a: Place, b: Place) => {
      if (a.spot && b.spot) {
        let tree = treeFor.get(a.spot);
        if (!tree) { tree = spotTree(net, a.spot, limit); treeFor.set(a.spot, tree); }
        const road = walkMetres(tree, a.spot, b.spot);
        if (road <= limit) return road;
      }
      const path = foot.between(a.door, b.door, limit * OFFROAD_SPEED);
      return path ? path.metres / OFFROAD_SPEED : Infinity;
    };
    const fromWork = workAt.length < groups.length;
    // Any connected path costs at least its direct displacement times the
    // smallest stored-length / geometric-length ratio. Older imported roads
    // may store shorter costs, so using plain Euclidean distance would be
    // incorrect. Displacement is also a lower bound for the off-road solver.
    let metreRatio=1;
    for(const edge of net.edges){
      const chord=Math.hypot(edge.dx,edge.dy);
      if(!Number.isFinite(chord)||!Number.isFinite(edge.length)||edge.length<0){metreRatio=0;break;}
      if(chord>0)metreRatio=Math.min(metreRatio,edge.length/chord);
    }
    const reach=limit/Math.max(0,metreRatio*(1-1e-12))+1e-5;
    // Large/odd imported coordinate scales fall back to the original exhaustive
    // search. On normal towns a grid avoids even examining impossible pairs.
    const useGrid=workAt.length>24&&Number.isFinite(reach)&&reach<1e8&&
      workAt.every(p=>p.door.every(v=>Number.isFinite(v)&&Math.abs(v)<1e9))&&groups.every(p=>p.door.every(v=>Number.isFinite(v)&&Math.abs(v)<1e9));
    const bins=new Map<string,typeof workAt>();
    if(useGrid)for(const wk of workAt){
      const key=Math.floor(wk.door[0]/reach)+":"+Math.floor(wk.door[1]/reach);
      const list=bins.get(key);if(list)list.push(wk);else bins.set(key,[wk]);
    }
    const near=(g:Place):typeof workAt=>{
      if(!useGrid)return workAt;
      const bx=Math.floor(g.door[0]/reach),by=Math.floor(g.door[1]/reach),list:typeof workAt=[];
      for(let y=by-1;y<=by+1;y++)for(let x=bx-1;x<=bx+1;x++)for(const wk of bins.get(x+":"+y)??[]){
        if(Math.hypot(wk.door[0]-g.door[0],wk.door[1]-g.door[1])<=reach)list.push(wk);
      }
      return list;
    };
    for (const g of groups) {
      for (const wk of near(g)) {
        if (g.camp && !wk.camp) continue;
        const m = fromWork ? distance(wk, g) : distance(g, wk);
        if (m <= limit) g.cands.push({ id: wk.id, m });
      }
      g.cands.sort((p, q) => p.m - q.m || p.id - q.id);
      g.candMap = new Map(g.cands.map((c) => [c.id, c.m]));
    }
    for (const g of groups) {
      for (const id of g.adults) {
        const r = w.residents[id];
        if (r.job === null) continue;
        const m = g.candMap.get(r.job);
        const t = m === undefined ? Infinity : m / (WALK_SPEED * residentMoveFactor(r));
        if (t <= MAX_COMMUTE) setCommute(r, Math.round(t * 10) / 10);
        else lose(r);
      }
    }

    if (head && atSeat) {
      const m = groups.find((g) => g.h.id === head.household)?.candMap.get(head.job!);
      setCommute(head, m === undefined ? null : Math.round((m / (WALK_SPEED * residentMoveFactor(head))) * 10) / 10);
    }

    const staff = new Map<number, Resident[]>();
    for (const r of Object.values(w.residents)) {
      if (pinned(r) || r.job === null || (workers.get(r.job) ?? 0) <= (cap.get(r.job) ?? 0)) continue;
      const list = staff.get(r.job);
      if (list) list.push(r);
      else staff.set(r.job, [r]);
    }
    for (const [id, list] of staff) {
      list.sort((p, q) => (q.commute ?? 0) - (p.commute ?? 0) || q.id - p.id);
      for (let i = 0; i < list.length && (workers.get(id) ?? 0) > (cap.get(id) ?? 0); i++) lose(list[i]);
    }

    const round = (): boolean => {
      let moved = false;
      for (const g of groups) {
        for (const id of g.adults) {
          const r = w.residents[id];
          const had = r.job !== null;
          let best: JobCand | null = null;
          let bp = had ? pri.get(r.job!)! : -1;
          if (bp >= 3) continue;
          const speed = WALK_SPEED * residentMoveFactor(r);
          for (const c of g.cands) {
            if (c.m / speed > MAX_COMMUTE) break;
            const p = pri.get(c.id)!;
            if (p <= bp || (workers.get(c.id) ?? 0) >= (cap.get(c.id) ?? 0)) continue;
            best = c;
            bp = p;
            if (p >= 3) break;
          }
          if (!best) continue;
          if (had) {
            workers.set(r.job!, (workers.get(r.job!) ?? 1) - 1);
            moved = true;
          }
          workers.set(best.id, (workers.get(best.id) ?? 0) + 1);
          const hired = edit(r);
          hired.job = best.id;
          hired.commute = Math.round((best.m / speed) * 10) / 10;
        }
      }
      return moved;
    };
    for (let i = 0; i < JOB_ROUNDS && round(); i++);
  }
  for (const r of Object.values(w.residents)) {
    if (!isAdultAge(ageOf(r.born, w.now)) || r.inClass) continue;
    if (r.job !== null) {
      if (r.idleDays !== 0) edit(r).idleDays = 0;
    } else if (work === false) edit(r).idleDays++;
  }
}

export function rebalanceJobs(s: SimState): SimState {
  s = settleShelters(s);
  const w = { residents: s.residents, households: s.households, now: s.gameMinutes };
  jobsStep(w, s, null);
  return w.residents === s.residents ? s : { ...s, residents: w.residents };
}

export function resettleShelterJobs(s: SimState): SimState {
  const settled = settleShelters(s);
  return settled === s ? s : rebalanceJobs(settled);
}

export function dailyStep(s: SimState, opts: RuleOpts = {}, provisions?:(kind:"leave"|"arrive",kg:number,at:[number,number])=>Readonly<Stock>): SimState {
  s = settleShelters(s);
  const w = cloneW(s, s.gameMinutes);
  const { buildings } = s;
  let stock = s.stock;
  let rng = s.rng;
  const rand: Rand =
    opts.rand ??
    (() => {
      const [v, n] = nextRandom(rng);
      rng = n;
      return v;
    });
  const on = (r: Rule) => !opts.only || opts.only.includes(r);
  const now = w.now;
  const work = constructionWork(buildings, navigationRoads(s), s.clearings, s.stock);
  const ids = () => Object.keys(w.residents).map(Number);

  if (on("death")) {
    for (const id of ids()) {
      const r = w.residents[id];
      const home = w.households[r.household]?.home;
      const healer = home != null && covers(s.coverage[home], "healer") ? SERVICE.healerDeathFactor : 1;
      const care = healer * (opts.suppliedCare&&healer<1?.95:1) * mortalityFactor(s.weather, w.households[r.household]?.cold);
      const age = ageOf(r.born, now);
      // Starvation, exhaustion and cold add their own chance a day on top of the age table; a healer helps with those too.
      if (rand() < (deathRate(age) * care) / YEAR_DAYS + deathChanceFromNeeds(needsOf(r), age) * healer) {
        say(w, "death", L(`${r.sex === "m" ? "Умер" : "Умерла"} ${fullName(r)}`, `${fullName(r)} died`));
        if(opts.estate){const heir=w.households[r.household]?.members.find(id=>id!==r.id&&!!w.residents[id])??null;opts.estate(r.id,heir,"death");}
        removePerson(w, r);
      }
    }
  }

  if (on("birth")) {
    for (const h of Object.values(w.households)) {
      if (h.home === null) continue;
      const home = buildings[h.home];
      if (!isFinishedHouse(home)) continue;
      const cap = houseCap(home);
      const sat = h.members.length > 0 ? h.members.reduce((a, m) => a + satisfaction(needsOf(w.residents[m])), 0) / h.members.length : 100;
      const chance = (RATES.birthYear / YEAR_DAYS) * birthFactor(h.mood, sat);
      for (const m of h.members.slice()) {
        if (h.members.length >= cap) break;
        const r = w.residents[m];
        const age = ageOf(r.born, now);
        if (r.sex !== "f" || r.spouse === null || age < 18 || age > 42) continue;
        if (rand() < chance) {
          const sex = rand() < 0.5 ? "m" : "f";
          const kid = addPerson(w, pick(sex === "m" ? MALE_NAMES : FEMALE_NAMES, rand), surnameFor(h.last, sex), sex, 0, h.id);
          kid.mother = r.id;
          kid.father = r.spouse;
          h.members.push(kid.id);
          say(w, "birth", L(`${sex === "m" ? "Родился" : "Родилась"} ${fullName(kid)}`, `${fullName(kid)} was born`));
        }
      }
    }
  }

  // homes promised to families on their way stay theirs
  const freeHouses = () => freeHomes(buildings, w.households, s.incoming, s.weather.fire);

  if (on("marriage")) {
    const vacant = freeHouses();
    if (vacant.length > 0) {
      const men: Resident[] = [];
      const women: Resident[] = [];
      for (const r of Object.values(w.residents)) {
        if (r.spouse !== null) continue;
        const age = ageOf(r.born, now);
        if (r.sex === "m" && age >= 18 && age <= 40) men.push(r);
        else if (r.sex === "f" && age >= 17 && age <= 38) women.push(r);
      }
      const used = new Set<number>();
      let pairs = 0;
      for (const woman of women) {
        if (pairs >= RATES.maxMarriagesPerDay || vacant.length === 0) break;
        if (rand() >= RATES.marriageDay) continue;
        if (!canLeave(w, woman)) continue;
        const man = men.find((m) => !used.has(m.id) && m.household !== woman.household && canLeave(w, m));
        if (!man) continue;
        used.add(man.id);
        used.add(woman.id);
        detach(w, man);
        detach(w, woman);
        const home = vacant.shift()!;
        const id = w.nextHouseholdId++;
        w.households[id] = { id, last: man.last, home, members: [man.id, woman.id], arrived: now, founder: false, mood: MOOD_START };
        man.household = id;
        woman.household = id;
        man.spouse = woman.id;
        woman.spouse = man.id;
        woman.last = surnameFor(man.last, "f");
        pairs++;
        say(w, "marriage", L(`Поженились ${fullName(man)} и ${fullName(woman)}`, `${fullName(man)} and ${fullName(woman)} married`));
      }
    }
  }

  {
    const vacant = freeHouses();
    for (const h of Object.values(w.households)) {
      if (h.home !== null || vacant.length === 0) continue;
      const i = vacant.findIndex((b) => houseCap(buildings[b]) >= h.members.length);
      if (i < 0) continue;
      h.home = vacant.splice(i, 1)[0];
      delete h.shelter;
      say(w, "movein", L(`Семья ${familyGenitive(h.last)} (${h.members.length} чел.) заселилась в дом`, `The ${h.last} family (${h.members.length} ${h.members.length === 1 ? "person" : "people"}) moved into a house`), homePos(buildings[h.home]));
    }
  }

  if (on("emigration")) {
    for (const h of Object.values(w.households)) {
      if (h.home === null || h.founder) continue;
      const sat = h.members.length > 0 ? h.members.reduce((a, m) => a + satisfaction(needsOf(w.residents[m])), 0) / h.members.length : 100;
      if (!(h.mood < MOOD_LEAVE) || !(rand() < RATES.moodLeaveDay * leaveRisk(sat))) continue;
      const n = h.members.length;
      const pop = Object.keys(w.residents).length;
      stock = provisions?provisions("leave",stock.food*n/pop,lotFront(buildings[h.home])):{ ...stock, food: stock.food * (1 - n / pop) };
      for (const m of h.members) { opts.estate?.(m,null,"departure");w.inventory = discardOwner(w.inventory,m); delete w.residents[m]; }
      delete w.households[h.id];
      say(w, "departure", L(`Семья ${familyGenitive(h.last)} (${n} чел.) покинула поселение`, `The ${h.last} family (${n} ${n === 1 ? "person" : "people"}) left the settlement`), homePos(buildings[h.home]));
    }
  }

  jobsStep(w, s, work);

  // how attractive the town is to newcomers (attraction.ts), for the day that begins
  const attraction = (() => {
    let adults = 0;
    let jobless = 0;
    for (const r of Object.values(w.residents)) {
      if (!isAdultAge(ageOf(r.born, now))) continue;
      adults++;
      // Jobs opened merely by a temporary shelter are not a draw for newcomers.
      const h = w.households[r.household];
      const job = r.job === null ? undefined : s.buildings[r.job];
      if (!r.inClass && (r.job === null || (h?.shelter && job && !worksFromCamp(job)))) jobless++;
    }
    let moodSum = 0;
    for (const h of Object.values(w.households)) moodSum += h.mood;
    const hs = Object.keys(w.households).length;
    let houses = 0;
    let covered = 0;
    for (const b of Object.values(s.buildings)) {
      if (!isFinishedHouse(b)) continue;
      houses++;
      covered += countServices(s.coverage[b.id]) / SERVICE_IDS.length;
    }
    return attractionOf({
      food: foodOutlook({ ...s, residents: w.residents, households: w.households, stock }),
      mood: hs > 0 ? moodSum / hs : MOOD_START,
      unemployment: adults > 0 && !work ? jobless / adults : 0, // with construction work the jobless are builders
      services: houses > 0 ? covered / houses : 0,
      pop: Object.keys(w.residents).length,
      museum: s.progress?.museumPull ?? 0,
      gov: attractMul(s),
    });
  })();

  return {
    ...s,
    rng,
    stock,
    attraction,
    inventory: w.inventory,
    residents: w.residents,
    households: w.households,
    nextPersonId: w.nextPersonId,
    nextHouseholdId: w.nextHouseholdId,
    events: w.events.slice(-MAX_EVENTS),
  };
}

// ---------- immigration ----------

const ARRIVE_MIN = 6 * 60;
const ARRIVE_SPAN = 6 * 60;

export function immigrationStep(s: SimState, dt: number,provisions?:(kind:"leave"|"arrive",kg:number,at:[number,number])=>Readonly<Stock>): SimState {
  const now = s.gameMinutes;
  let rng = s.rng;
  const rand: Rand = () => {
    const [v, n] = nextRandom(rng);
    rng = n;
    return v;
  };
  let incoming = s.incoming;
  let w: W | null = null;
  let stock = s.stock;
  if (incoming.some((f) => f.arrive <= now)) {
    const wk = (w = copyRoster(s, now));
    for (const f of incoming) {
      if (f.arrive > now) continue;
      const free = vacantHouses(s.buildings, wk.households, s.weather.fire);
      const house = free.includes(f.house) ? f.house : (freeHomes(s.buildings, wk.households, incoming, s.weather.fire)[0] ?? null);
      const room = house === null ? 3 : Math.max(0, houseCap(s.buildings[house]) - 2);
      const kids = Math.floor(rand() * (Math.min(3, room) + 1));
      const h = makeFamily(wk, rand, 18, 45, kids, house);
      say(wk, "arrival", L(`Семья ${familyGenitive(h.last)} (${h.members.length} чел.) приехала в поселение`, `The ${h.last} family (${h.members.length} ${h.members.length === 1 ? "person" : "people"}) arrived in the settlement`), house === null ? undefined : homePos(s.buildings[house]));
      let eat = 0;
      for (const m of h.members) eat += ageOf(wk.residents[m].born, now) < ADULT_MIN ? FOOD.child : FOOD.adult;
      stock = provisions?provisions("arrive",eat*FOOD.immigrantDays,house===null?[0,0]:lotFront(s.buildings[house])):{ ...stock, food: Math.min(foodCapacity(s.buildings), stock.food + eat * FOOD.immigrantDays) };
    }
    incoming = incoming.filter((f) => f.arrive > now);
  }
  // a family decides to come at the town's rate (attraction.ts), and takes the first free home
  const free = freeHomes(s.buildings, w ? w.households : s.households, incoming, s.weather.fire);
  const p = 1 - Math.exp((-inflowPerDay(s.attraction, free.length) * dt) / 1440);
  if (p > 0 && rand() < p) incoming = [...incoming, { house: free[0], arrive: now + ARRIVE_MIN + rand() * ARRIVE_SPAN } satisfies Incoming];
  if (!w && incoming === s.incoming && rng === s.rng) return s;
  const next = {
    ...s,
    rng,
    stock,
    incoming,
    ...(w && { residents: w.residents, households: w.households, nextPersonId: w.nextPersonId, nextHouseholdId: w.nextHouseholdId, events: w.events.slice(-MAX_EVENTS) }),
  };
  return w ? resettleShelterJobs(next) : next;
}

export function syncPeople<T extends Pick<SimState, "buildings" | "residents" | "households">>(s: T): T {
  let households = s.households;
  let residents = s.residents;
  const taken = new Map<number, number>(); // house id -> families living there
  for (const h of Object.values(s.households)) {
    if (h.home === null) continue;
    const n = taken.get(h.home) ?? 0;
    if (isFinishedHouse(s.buildings[h.home]) && n < homesOf(s.buildings[h.home])) taken.set(h.home, n + 1);
    else {
      if (households === s.households) households = { ...households };
      households[h.id] = { ...h, home: null };
    }
  }
  for (const r of Object.values(s.residents)) {
    if (r.job === null || isWorkplace(s.buildings[r.job])) continue;
    if (residents === s.residents) residents = { ...residents };
    residents[r.id] = { ...r, job: null, commute: null };
  }
  return households === s.households && residents === s.residents ? s : { ...s, households, residents };
}

// ---------- inspector ----------

export function roleOf(s: Pick<SimState, "buildings">, r: Resident, age: number, work: boolean, idle: ReadonlySet<number>): string {
  if (age < ADULT_MIN) return r.inClass ? L("школьник", "pupil") : L("ребёнок", "child");
  if (age >= ADULT_MAX) return r.sex === "m" ? L("старик", "old man") : L("старуха", "old woman");
  if (r.inClass) return L("учится в школе", "studies at school");
  if (r.job !== null && idle.has(r.job)) return work ? L("на стройке", "at a building site") : L("без работы", "without work");
  if (r.job !== null) {
    const b = s.buildings[r.job];
    const t = b && BUILDINGS[b.template];
    if (b && t) return t.job ?? L(`работает — ${t.name}`, `works — ${t.name}`);
  }
  return work ? L("на стройке", "at a building site") : L("без работы", "without work");
}

export function queryBuilding(s: SimState, id: number): BuildingQuery | null {
  const b = s.buildings[id];
  const t = b && BUILDINGS[b.template];
  if (!b || !t) return null;
  const now = s.gameMinutes;
  if (b.zone === "res") {
    const work = constructionWork(s.buildings, navigationRoads(s), s.clearings, s.stock);
    const idle = idleWorkplaces(s);
    const households = Object.values(s.households)
      .filter((h) => h.home === id)
      .map((h) => ({
        id: h.id,
        last: h.last,
        mood: Math.round(h.mood),
        people: h.members
          .map((m) => s.residents[m])
          .filter((r): r is Resident => !!r)
          .map((r) => {
            const age = ageOf(r.born, now);
            const person = { id: r.id, name: fullName(r), age: Math.floor(age), sex: r.sex, role: roleOf(s, r, age, work, idle), literate: r.literate, learn: Math.round(r.school) };
            if (!r.needs) return person; // a resident of an old save before the first daily step
            return {
              ...person,
              needs: r.needs,
              problems: needProblems(r.needs),
              mood: Math.round(h.mood),
              work: Math.round(residentWorkFactor(r, h.mood) * 100) / 100,
            };
          }),
      }));
    return {
      kind: "house",
      households,
      level: b.level,
      landValue: s.landValue[id] ?? 0,
      services: servicesIn(s.coverage[id]),
      upgrading: !!b.upgrade,
    };
  }
  const idle = idleWorkplaces(s).has(id);
  const workers = Object.values(s.residents)
    .filter((r) => r.job === id)
    .map((r) => {
      const worker = { id: r.id, name: fullName(r), age: Math.floor(ageOf(r.born, now)), commute: r.commute, idle };
      if (!r.needs) return worker;
      const mood = s.households[r.household]?.mood ?? MOOD_NEUTRAL;
      return { ...worker, needs: r.needs, problems: needProblems(r.needs), mood: Math.round(mood), work: Math.round(residentWorkFactor(r, mood) * 100) / 100 };
    });
  return { kind: "workplace", capacity: jobsOf(b, s), workers };
}

// One resident by id: what the follow mode needs to keep the camera on a person.
export function queryResident(s: SimState, id: number): ResidentQuery | null {
  const r = s.residents[id];
  if (!r) return null;
  const age = ageOf(r.born, s.gameMinutes);
  const work = constructionWork(s.buildings, navigationRoads(s), s.clearings, s.stock);
  const idle = idleWorkplaces(s);
  const mood = s.households[r.household]?.mood ?? MOOD_NEUTRAL;
  return {
    kind: "resident",
    inventory: inventoryView(s.inventory,id),
    id,
    name: fullName(r),
    age: Math.floor(age),
    sex: r.sex,
    role: roleOf(s, r, age, work, idle),
    home: s.households[r.household]?.home ?? null,
    ...(s.households[r.household]?.shelter && { shelter: s.households[r.household].shelter }),
    job: r.job,
    commute: r.commute,
    idle: r.job !== null && idle.has(r.job),
    ...(r.needs
      ? { needs: r.needs, problems: needProblems(r.needs), mood: Math.round(mood), work: Math.round(residentWorkFactor(r, mood) * 100) / 100 }
      : {}),
  };
}
