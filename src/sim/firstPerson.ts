import {navigationRoads} from "./navigationRoads";
import { L } from "../i18n";
import { aimAtEntrance, canStandInRoom, fixtureFor, fixtureInReach, interiorLayout } from "../buildings/interior";
import { BUILDINGS, isFarm, levelHeight, materialsOf, recipeOf, upgradeMaterials } from "./buildings";
import { isCleared } from "./clearing";
import { shelterDoor } from "./shelters";
import { refreshServices } from "./coverage";
import { completeExcavations } from "./digging";
import { growDig, isDig, radiusOf } from "./excavation";
import { withAvatarNeeds as withNeeds } from "./lifeResidents";
import {
  assignFields,
  bears,
  FIELD,
  fieldCentroid,
  idleWorkplaces,
  remainingHours,
  sowCredit,
  windowAt,
  workOf,
} from "./fields";
import { PACE, handHours } from "./production";
import { advanceClearings, releaseSites, reportBuilt } from "./growth";
import {
  advanceFieldWork,
  extractPatchAt,
  FIELD_WORK_PROFILES,
  fieldWorkProfileOf,
  fieldWorkReach,
  fieldWorkYieldFactor,
  isFieldWorkBuilding,
  tendPatch,
} from "./fieldWork";
import {
  fullNeeds,
  MOOD_NEUTRAL,
  needMoveFactor,
  needProblems,
  needsOf,
  needWorkFactor,
  residentWorkFactor,
} from "./needs";
import {
  ageOf,
  buildingCentre,
  burningStructures,
  constructionWork,
  fullName,
  isAdultAge,
  isFinishedHouse,
  lotFront,
  MAX_EVENTS,
  rebalanceJobs,
  roleOf,
} from "./people";
import { completeRestorations } from "./restore";
import { finishedRoadsChanged } from "./roads";
import { Ledger } from "./storage";
import { cropOf, workshopMul } from "./tech";
import { calendar, dayOf } from "./time";
import { foodInReach, forageFuel, wildFoodKg, wildFoodName } from "./forage";
import { brushwoodAimMatches, brushwoodInReach, type BrushwoodTarget } from "./brushwood";
import type { Building, Field, Needs, Resident, SimState, Stock } from "./types";
import { orchardQuality, workFactor } from "./weatherEffects";

const EPS = 1e-9;

export type FavorStatus = "active" | "ready";
export const MAX_ACTIVE_FAVORS = 4;

export interface PlayerFavor {
  id: number;
  fromId: number;
  fromName: string;
  fromRole: string;
  kind: "build" | "food" | "wood" | "work" | "tend";
  targetId?: number;
  targetPos?: [number, number];
  goal: number;
  progress: number;
  status: FavorStatus;
  text: string;
  what: string;
  where: string;
}

export interface FirstPersonFavorView extends PlayerFavor {
  fromHomeId: number | null;
  fromJobId: number | null;
  turnInPos: [number, number];
  turnInPlace: string;
}

export const FP_COOLDOWN_KEYS = ["eat", "rest", "sleep", "warm", "socialize", "well"] as const;
export type FpCooldownKey = (typeof FP_COOLDOWN_KEYS)[number];
export type FpCooldowns = Partial<Record<FpCooldownKey, number>>; // key -> gameMinutes when ready again

export const FP_COOLDOWN_MIN: Record<FpCooldownKey, number> = {
  eat: 180,
  rest: 120,
  sleep: 180,
  warm: 60,
  socialize: 240,
  well: 120,
};

export const FP_FULL_THRESHOLD = {
  eat: 85,
  rest: 90,
  sleepDay: 85,
  warm: 90,
  socialize: 90,
} as const;

export interface FpActionBlock {
  reason: string;
  tag: string;
}

interface FpInterior {
  id: number;
  outside: [number, number];
  outward: number;
}

export interface FirstPersonState {
  interior?: FpInterior;
  residentId: number;
  active: boolean;
  x: number;
  y: number;
  heading: number; // degrees clockwise from north
  relations: Record<number, number>; // resident id -> 0..100 familiarity
  talkedToday: Record<number, number>; // resident id -> dayOf(gameMinutes)
  cheeredToday?: Record<number, number>; // resident id -> dayOf(gameMinutes)
  cooldowns?: FpCooldowns;
  shiftsDone: number;
  favorsDone: number;
  favors: PlayerFavor[];
  nextFavorId?: number;
  lastCollapse?: string;
}

export interface FirstPersonView {
  interiorId?: number;
  active: boolean;
  residentId: number;
  name: string;
  age: number;
  sex: "m" | "f";
  role: string;
  homeId: number | null;
  jobId: number | null;
  x: number;
  y: number;
  heading: number;
  needs: Needs;
  problems: string[];
  mood: number;
  workFactor: number;
  moveFactor: number;
  nearHearth: boolean;
  shiftsDone: number;
  favorsDone: number;
  favors: FirstPersonFavorView[];
  cooldowns: FpCooldowns;
  lastCollapse?: string;
}

export type FpWorkTarget =
  | { kind: "building"; id: number }
  | { kind: "road"; id: number }
  | { kind: "clearing"; id: number }
  | { kind: "field"; id: number }
  | { kind: "fieldExtract"; buildingId: number; x: number; y: number }
  | { kind: "fieldTend"; patchId: number }
  | { kind: "forage"; patchId: number }
  | ({ kind: "brushwood" } & BrushwoodTarget);

export type FpNeedAction =
  | { kind: "eat"; buildingId?: number }
  | { kind: "rest"; buildingId?: number }
  | { kind: "sleep"; buildingId?: number }
  | { kind: "warm"; buildingId?: number }
  | { kind: "socialize"; buildingId: number };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const clamp100 = (v: number): number => clamp(v, 0, 100);
const round2 = (v: number): number => Math.round(v * 100) / 100;

export function fpCooldownRemaining(cooldowns: FpCooldowns | undefined, key: FpCooldownKey, gameMinutes: number): number {
  const until = cooldowns?.[key];
  if (typeof until !== "number" || !Number.isFinite(until)) return 0;
  return Math.max(0, until - gameMinutes);
}

export function formatFpCooldown(remMin: number): string {
  const mins = Math.max(1, Math.ceil(remMin));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return L(`${h} ч ${m} мин`, `${h} h ${m} min`);
  if (h > 0) return L(`${h} ч`, `${h} h`);
  return L(`${m} мин`, `${m} min`);
}

export function fpNeedBlock(
  action: FpNeedAction["kind"],
  needs: Needs,
  cooldowns: FpCooldowns | undefined,
  gameMinutes: number,
  stock: Pick<Stock, "food" | "logs">,
  temp: number,
): FpActionBlock | null {
  if (action === "eat") {
    if (needs.food >= FP_FULL_THRESHOLD.eat) {
      return { reason: L("Вы уже сыты", "You are already full"), tag: L("сыты", "full") };
    }
    const rem = fpCooldownRemaining(cooldowns, "eat", gameMinutes);
    if (rem > 0) {
      const t = formatFpCooldown(rem);
      return { reason: L(`Вы недавно ели — подождите ${t}`, `You ate recently — wait ${t}`), tag: t };
    }
    if (stock.food < 0.35 - EPS) {
      return {
        reason: L("На складе нет еды — добудьте провизию или соберите дикоросы", "No food in store — produce food or forage in the wild"),
        tag: L("нет еды", "no food"),
      };
    }
    return null;
  }
  if (action === "rest") {
    if (needs.rest >= FP_FULL_THRESHOLD.rest) {
      return { reason: L("Вы полны сил", "You are already well rested"), tag: L("бодры", "rested") };
    }
    const rem = fpCooldownRemaining(cooldowns, "rest", gameMinutes);
    if (rem > 0) {
      const t = formatFpCooldown(rem);
      return { reason: L(`Вы недавно отдыхали — подождите ${t}`, `You rested recently — wait ${t}`), tag: t };
    }
    return null;
  }
  if (action === "sleep") {
    const hour = calendar(gameMinutes).hour;
    const night = hour >= 20 || hour < 5;
    if (!night && needs.rest >= FP_FULL_THRESHOLD.sleepDay) {
      return { reason: L("Спать пока рано — вы не устали", "Too early to sleep — you are not tired"), tag: L("бодры", "rested") };
    }
    const rem = fpCooldownRemaining(cooldowns, "sleep", gameMinutes);
    if (!night && rem > 0) {
      const t = formatFpCooldown(rem);
      return { reason: L(`Вы недавно проснулись — подождите ${t}`, `You woke up recently — wait ${t}`), tag: t };
    }
    return null;
  }
  if (action === "warm") {
    if (needs.warmth >= FP_FULL_THRESHOLD.warm) {
      return { reason: L("Вам уже тепло", "You are already warm"), tag: L("тепло", "warm") };
    }
    const rem = fpCooldownRemaining(cooldowns, "warm", gameMinutes);
    if (rem > 0) {
      const t = formatFpCooldown(rem);
      return { reason: L(`Вы недавно грелись — подождите ${t}`, `You warmed up recently — wait ${t}`), tag: t };
    }
    if (temp < 15 && stock.logs < 0.02 - EPS) {
      return {
        reason: L("Нет дров — нарубите леса или наберите хвороста", "No firewood — chop timber or gather brushwood"),
        tag: L("нет дров", "no logs"),
      };
    }
    return null;
  }
  if (action === "socialize") {
    if (needs.social >= FP_FULL_THRESHOLD.socialize) {
      return { reason: L("Вы уже вдоволь пообщались", "You have had enough company for now"), tag: L("достаточно", "satisfied") };
    }
    const rem = fpCooldownRemaining(cooldowns, "socialize", gameMinutes);
    if (rem > 0) {
      const t = formatFpCooldown(rem);
      return { reason: L(`Вы недавно общались — подождите ${t}`, `You socialized recently — wait ${t}`), tag: t };
    }
    return null;
  }
  return null;
}

export function fpWellBlock(cooldowns: FpCooldowns | undefined, gameMinutes: number): FpActionBlock | null {
  const rem = fpCooldownRemaining(cooldowns, "well", gameMinutes);
  if (rem > 0) {
    const t = formatFpCooldown(rem);
    return { reason: L(`Вы недавно пили у колодца — подождите ${t}`, `You drank at the well recently — wait ${t}`), tag: t };
  }
  return null;
}

function activeCooldowns(cooldowns: FpCooldowns | undefined, gameMinutes: number): FpCooldowns {
  const out: FpCooldowns = {};
  if (!cooldowns) return out;
  for (const key of FP_COOLDOWN_KEYS) {
    const until = cooldowns[key];
    if (typeof until === "number" && Number.isFinite(until) && until > gameMinutes) {
      out[key] = until;
    }
  }
  return out;
}

function withCooldown(sim: SimState, key: FpCooldownKey): SimState {
  if (!sim.fp) return sim;
  const next = activeCooldowns(sim.fp.cooldowns, sim.gameMinutes);
  next[key] = sim.gameMinutes + FP_COOLDOWN_MIN[key];
  return { ...sim, fp: { ...sim.fp, cooldowns: next } };
}

function nudgeHouseholdMood(sim: SimState, householdId: number, delta: number): SimState {
  const h = sim.households[householdId];
  if (!h) return sim;
  const mood = clamp100(h.mood + delta);
  if (mood === h.mood) return sim;
  return { ...sim, households: { ...sim.households, [householdId]: { ...h, mood } } };
}

// Prefer the town's head if adult and alive; otherwise the first working-age adult, then anyone alive.
export function pickDefaultAvatar(sim: SimState): Resident | null {
  const headId = sim.gov?.head;
  if (headId && sim.residents[headId]) return sim.residents[headId];
  const all = Object.values(sim.residents);
  for (const r of all) {
    if (isAdultAge(ageOf(r.born, sim.gameMinutes))) return r;
  }
  return all[0] ?? null;
}

// Outside a safe house door or the family's shelter, otherwise beside the founding camp hearth.
export function spawnPointFor(sim: SimState, r: Resident): [number, number] {
  const hh = sim.households[r.household];
  const home = hh && hh.home !== null ? sim.buildings[hh.home] : undefined;
  if (isFinishedHouse(home) && !burningStructures(sim.weather.fire)?.has(home.id)) {
    const [fx, fy] = lotFront(home);
    const [cx, cy] = buildingCentre(home);
    const dx = fx - cx;
    const dy = fy - cy;
    const len = Math.hypot(dx, dy);
    if (len > 1e-4) return [round2(fx + (dx / len) * 2), round2(fy + (dy / len) * 2)];
    return [round2(fx), round2(fy)];
  }
  const shelter = shelterDoor(hh);
  return shelter ? [round2(shelter[0]), round2(shelter[1])] : [3, 0];
}

// Near a lit hearth: camp fire at [0, 0], an occupied/heated house, tavern, or craft workshop.
export function isNearHearth(sim: SimState, x: number, y: number): boolean {
  const hasLogs = sim.stock.logs > 0.01;
  const mild = sim.weather.now.temp >= 10;
  if (Math.hypot(x, y) <= 12 && (hasLogs || mild)) return true;
  const unsafe = burningStructures(sim.weather.fire);
  for (const b of Object.values(sim.buildings)) {
    if (b.state !== "active" || unsafe?.has(b.id)) continue;
    const t = BUILDINGS[b.template];
    if (!t) continue;
    const d = Math.hypot(x - b.lot.cx, y - b.lot.cy);
    if (d > 14) continue;
    if (t.evenings || t.group === "crafts") return true;
  }
  return false;
}

export function enterFirstPerson(
  sim: SimState,
  residentId?: number,
  pos?: [number, number],
  heading?: number,
): { ok: true; sim: SimState } | { ok: false; reason: string } {
  const candidate =
    residentId !== undefined
      ? sim.residents[residentId]
      : (sim.fp && sim.residents[sim.fp.residentId]) || pickDefaultAvatar(sim);
  if (!candidate) {
    return { ok: false, reason: L("В поселении нет ни одного жителя", "There are no residents in the settlement") };
  }
  const prev = sim.fp;
  const same = prev && prev.residentId === candidate.id;
  const [sx, sy] =
    pos && Number.isFinite(pos[0]) && Number.isFinite(pos[1])
      ? [round2(pos[0]), round2(pos[1])]
      : same
        ? [prev.x, prev.y]
        : spawnPointFor(sim, candidate);
  const fp: FirstPersonState = {
    residentId: candidate.id,
    active: true,
    x: sx,
    y: sy,
    heading: heading !== undefined && Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : same ? prev.heading : 0,
    relations: prev?.relations ? { ...prev.relations } : {},
    talkedToday: prev?.talkedToday ? { ...prev.talkedToday } : {},
    cheeredToday: prev?.cheeredToday ? { ...prev.cheeredToday } : {},
    cooldowns: prev?.cooldowns ? { ...prev.cooldowns } : {},
    shiftsDone: prev?.shiftsDone ?? 0,
    favorsDone: prev?.favorsDone ?? 0,
    favors: prev?.favors ? [...prev.favors] : [],
    nextFavorId: prev?.nextFavorId ?? 1,
  };
  let next: SimState = { ...sim, fp };
  if (!candidate.needs) next = withNeeds(next, candidate.id, fullNeeds());
  return { ok: true, sim: next };
}

export function exitFirstPerson(sim: SimState, pos?: [number, number], heading?: number): SimState {
  if (!sim.fp) return sim;
  const fp = leaveInterior(sim.fp);
  if (sim.fp.interior) { pos = undefined; heading = undefined; }
  const nextFp: FirstPersonState = {
    ...fp,
    active: false,
    ...(pos && Number.isFinite(pos[0]) && Number.isFinite(pos[1]) ? { x: round2(pos[0]), y: round2(pos[1]) } : {}),
    ...(typeof heading === "number" && Number.isFinite(heading) ? { heading: ((heading % 360) + 360) % 360 } : {}),
  };
  return { ...sim, fp: nextFp };
}

export function leaveInterior(fp: FirstPersonState): FirstPersonState {
  const { interior, ...outside } = fp;
  return interior ? { ...outside, x: interior.outside[0], y: interior.outside[1], heading: interior.outward } : fp;
}

export function useFpDoor(sim: SimState, id: number): { ok: true; sim: SimState } | { ok: false; reason: string } {
  const fp = sim.fp;
  if (!fp?.active) return { ok: false, reason: L("Режим от первого лица не включён", "First-person mode is not active") };
  const b = sim.buildings[id];
  const room = interiorLayout(b);
  const closed = { ok: false, reason: L("Сюда пока нельзя войти.", "You cannot enter this building yet.") } as const;
  const reach = { ok: false, reason: L("Подойдите ближе и посмотрите на дверь.", "Move closer and look at the door.") } as const;
  if (fp.interior) {
    if (id !== fp.interior.id) return reach;
    if (room && !fixtureInReach(room, "door", fp)) return reach;
    return { ok: true, sim: { ...sim, fp: leaveInterior(fp) } };
  }
  if (!room || b.upgrade) return closed;
  if (burningStructures(sim.weather.fire)?.has(id)) {
    return { ok: false, reason: L("Здание горит. Вход опасен.", "This building is on fire. Do not enter.") };
  }
  if (aimAtEntrance(room, fp) === null) return reach;
  const [x, y] = room.spawn;
  const interior = { id, outside: room.outside, outward: (room.inward + 180) % 360 };
  return { ok: true, sim: { ...sim, fp: { ...fp, x, y, heading: room.inward, interior } } };
}

export function syncFirstPerson(sim: SimState): SimState {
  if (!sim.fp) return sim;
  if (!sim.residents[sim.fp.residentId]) {
    const { fp: _gone, ...rest } = sim;
    return rest;
  }
  const favors = sim.fp.favors ?? [];
  const kept = favors.filter((f) => {
    if (!sim.residents[f.fromId]) return false;
    if (f.status === "active" && (f.kind === "build" || f.kind === "work" || f.kind === "tend") && f.targetId !== undefined) {
      const b = sim.buildings[f.targetId];
      if (!b) return false;
      if (f.kind === "build" && b.state === "active" && !b.upgrade) return false;
    }
    return true;
  });
  const fp = sim.fp.interior && !interiorLayout(sim.buildings[sim.fp.interior.id]) ? leaveInterior(sim.fp) : sim.fp;
  if (fp === sim.fp && kept.length === favors.length) return sim;
  return { ...sim, fp: { ...fp, favors: kept } };
}

export function updateFpMove(
  sim: SimState,
  x: number,
  y: number,
  heading: number,
  dist: number,
  sprint: boolean,
): SimState {
  if (!sim.fp?.active) return sim;
  const r = sim.residents[sim.fp.residentId];
  if (!r) return syncFirstPerson(sim);
  if (![x, y, heading, dist].every(Number.isFinite)) return sim;
  if (sim.fp.interior) {
    const room = interiorLayout(sim.buildings[sim.fp.interior.id]);
    if (!room) return syncFirstPerson(sim);
    if (!canStandInRoom(room, [x, y], .025)) return sim;
    sprint = false;
  }
  const d = clamp(dist, 0, 40);
  const n = needsOf(r);
  const nextNeeds: Needs = {
    ...n,
    rest: clamp100(n.rest - d * (sprint ? 0.09 : 0.015)),
    food: clamp100(n.food - d * (sprint ? 0.03 : 0.005)),
  };
  const fp: FirstPersonState = {
    ...sim.fp,
    x: round2(x),
    y: round2(y),
    heading: ((heading % 360) + 360) % 360,
    ...(sim.fp.lastCollapse ? { lastCollapse: undefined } : {}),
  };
  return withNeeds({ ...sim, fp }, r.id, nextNeeds);
}

export function stepFirstPerson(sim: SimState, dtMinutes: number, sleeping = false): SimState {
  if (!sim.fp?.active || dtMinutes <= 0) return sim;
  const r = sim.residents[sim.fp.residentId];
  if (!r) return syncFirstPerson(sim);
  const dtHours = dtMinutes / 60;
  const n = needsOf(r);
  const temp = sim.weather.now.temp;
  const indoors = sim.fp.interior !== undefined;
  const wind = indoors ? 0 : sim.weather.now.wind;
  const wet = !indoors && sim.weather.now.precip > 0.2;
  const hearth = indoors ? !burningStructures(sim.weather.fire)?.has(sim.fp.interior!.id) : isNearHearth(sim, sim.fp.x, sim.fp.y);

  let warmth = n.warmth;
  if (hearth && (sim.stock.logs > 0.01 || temp >= 10)) {
    warmth += 6 * dtHours;
  } else if (temp < 15) {
    const coldRate = Math.max(0.5, (15 - temp) * 0.35) + (wet ? 2.0 : 0) + wind * 0.08;
    warmth -= coldRate * dtHours;
  } else if (temp >= 18) {
    warmth += 3 * dtHours;
  }

  let food = clamp100(n.food - 3.2 * dtHours);
  let rest = clamp100(n.rest - (sleeping ? 0 : 2.2 * dtHours));
  const social = clamp100(n.social - 1.4 * dtHours);
  warmth = clamp100(warmth);

  // Collapse recovery: if food, rest or warmth hits 0, the resident is brought home / to the camp fire.
  let collapseMsg: string | undefined;
  let kind: "food" | "order" = "order";
  let clearKeys: FpCooldownKey[] = [];
  if (food <= 0) {
    food = 25;
    kind = "food";
    clearKeys = ["eat"];
    collapseMsg = L(
      `${fullName(r)} обессилел от голода и вернулся к очагу`,
      `${fullName(r)} collapsed from hunger and was brought back to the hearth`,
    );
  } else if (warmth <= 0) {
    warmth = 25;
    clearKeys = ["warm"];
    collapseMsg = L(
      `${fullName(r)} сильно продрог и вернулся к теплу`,
      `${fullName(r)} froze and was brought back to warmth`,
    );
  } else if (rest <= 0) {
    rest = 25;
    clearKeys = ["rest", "sleep"];
    collapseMsg = L(
      `${fullName(r)} свалился от усталости и перевёл дух`,
      `${fullName(r)} collapsed from exhaustion and recovered`,
    );
  }

  let next = withNeeds(sim, r.id, { food, rest, social, warmth });
  if (collapseMsg) {
    const [sx, sy] = spawnPointFor(next, r);
    let nextCooldowns = next.fp!.cooldowns;
    if (nextCooldowns && clearKeys.length > 0) {
      nextCooldowns = { ...nextCooldowns };
      for (const k of clearKeys) delete nextCooldowns[k];
    }
    next = {
      ...next,
      fp: {
        ...next.fp!,
        interior: undefined,
        x: sx,
        y: sy,
        lastCollapse: collapseMsg,
        ...(nextCooldowns ? { cooldowns: nextCooldowns } : {}),
      },
      events: [...next.events, { at: next.gameMinutes, kind, text: collapseMsg, pos: [sx, sy] as [number, number] }].slice(-MAX_EVENTS),
    };
    next = nudgeHouseholdMood(next, r.household, -5);
  }
  return next;
}

function advanceFavors(
  sim: SimState,
  kinds: readonly PlayerFavor["kind"][],
  amount: number,
  targetId?: number,
): { sim: SimState; ready: PlayerFavor[] } {
  const fp = sim.fp;
  const favors = fp?.favors;
  if (!fp || !favors || favors.length === 0) return { sim, ready: [] };
  let changed = false;
  const ready: PlayerFavor[] = [];
  const nextFavors = favors.map((f) => {
    if (f.status !== "active" || !kinds.includes(f.kind)) return f;
    if (f.targetId !== undefined && targetId !== undefined && f.targetId !== targetId) return f;
    changed = true;
    const progress = Math.min(f.goal, f.progress + amount);
    if (progress >= f.goal - EPS) {
      const doneFavor: PlayerFavor = { ...f, progress: f.goal, status: "ready" };
      ready.push(doneFavor);
      return doneFavor;
    }
    return { ...f, progress: round2(progress) };
  });
  if (!changed) return { sim, ready };
  return { sim: { ...sim, fp: { ...fp, favors: nextFavors } }, ready };
}

function completeConstructionSite(before: SimState, after: SimState, physical?:FpResourcePort): SimState {
  let next = after;
  next = { ...next, events: reportBuilt(before.buildings, next.buildings, next.events, next.gameMinutes) };
  next = completeRestorations(completeExcavations(next,physical?(at,stone)=>{physical.store(next,"raw.stone").put("stone",stone,at)}:undefined));
  next = refreshServices(rebalanceJobs(next));
  return next;
}

export type FpStore = Pick<Ledger,"stock"|"stores"|"put"|"take">;
export interface FpResourcePort {
  store:(s:SimState,output?:string)=>FpStore;
  reap:(s:SimState,f:Field,kg:number)=>{foodQ:number;fibreQ:number;rot:number};
  construction:(s:SimState,b:Building,m:NonNullable<ReturnType<typeof materialsOf>>)=>{b:Building;hand:number;haul:number}|null;
  work:(s:SimState,b:Building,h:number,season:number,field:number,wild:number,ripe:boolean)=>{ok:boolean;detail:string;made:number};
}
function workOnField(
  sim: SimState,
  f: Field,
  hours: number,
  ledger: FpStore,
  physical?: FpResourcePort,
): { sim: SimState; detail: string; foodMade: number; blocked?:boolean } {
  const cal = calendar(sim.gameMinutes);
  const win = windowAt(sim.gameMinutes);
  if (win === null) {
    if(physical)return {sim,blocked:true,detail:L("Сейчас нет сезонных работ","No seasonal work is due"),foodMade:0};
    ledger.put("food", 0.4, fieldCentroid(f));
    return {
      sim: { ...sim, stock: { ...ledger.stock }, stores: ledger.stores },
      detail: L("Пропололи и подготовили поле (+0.4 кг припасов)", "Tended and weeded the field (+0.4 kg food)"),
      foodMade: 0.4,
    };
  }
  const w = workOf(sim.prod.fields, f.id, cal.year);
  const crop = cropOf(sim);
  const rem = remainingHours(f, w, win, crop);
  if (rem <= EPS) {
    if(physical)return {sim,blocked:true,detail:L("Поле уже обработано","Field work already complete"),foodMade:0};
    ledger.put("food", 0.3, fieldCentroid(f));
    return {
      sim: { ...sim, stock: { ...ledger.stock }, stores: ledger.stores },
      detail: L("Поле уже обработано на этот срок (+0.3 кг)", "This field is already finished for the season (+0.3 kg)"),
      foodMade: 0.3,
    };
  }
  const use = Math.min(win === "sowing" ? hours * sowCredit(sim.gameMinutes) : hours, rem);
  const fields = { ...sim.prod.fields };
  let flags = sim.prod.flags;
  let foodMade = 0;
  if (win === "sowing") {
    fields[f.id] = { ...w, sowH: w.sowH + use };
    if (!flags.sowing) flags = { ...flags, sowing: true };
    const next: SimState = { ...sim, prod: { ...sim.prod, fields, flags } };
    return {
      sim: next,
      detail: L(`Засеяно поле (+${round2(use)} ч работы)`, `Sowed the field (+${round2(use)} h of work)`),
      foodMade: 0,
    };
  }
  const kg = use * FIELD.reapKgHour;
  fields[f.id] = { ...w, harvH: w.harvH + use, reaped: w.reaped + kg };
  const landed = physical?.reap(sim,f,kg);
  const rot = landed ? landed.rot : kg - ledger.put("food", kg, fieldCentroid(f)).stored;
  foodMade = landed ? landed.foodQ / 1000 : kg;
  flags = { ...flags, harvest: true, rot: flags.rot + rot };
  const next: SimState = {
    ...sim,
    stock: { ...ledger.stock },
    stores: ledger.stores,
    prod: { ...sim.prod, fields, flags },
  };
  return {
    sim: next,
    detail: landed ? [
      landed.foodQ && L(`Зерно: +${landed.foodQ/1000} кг`,`Grain: +${landed.foodQ/1000} kg`),
      landed.fibreQ && L(`Волокно: +${landed.fibreQ/1000} кг`,`Fibre: +${landed.fibreQ/1000} kg`),
    ].filter(Boolean).join(" · ") || L("Урожай собран, на складе нет места","Harvested, no room in storage")
      : L(`Сжато зерно: +${round2(kg)} кг`, `Reaped grain: +${round2(kg)} kg`),
    foodMade,
  };
}

export function performFpWork(
  sim: SimState,
  target: FpWorkTarget,
  quality: number,
  physical?: FpResourcePort,
): { ok: true; sim: SimState; detail: string } | { ok: false; reason: string } {
  if (!sim.fp?.active) return { ok: false, reason: L("Режим от первого лица не включён", "First-person mode is not active") };
  const r = sim.residents[sim.fp.residentId];
  if (!r) return { ok: false, reason: L("Житель не найден", "Resident not found") };

  if (sim.fp.interior) return { ok: false, reason: L("Сначала выйдите из дома.", "Leave the house first.") };
  const q = clamp(Number.isFinite(quality) ? quality : 1, 0.5, 1.5);
  const n = needsOf(r);
  const emergencyForage = target.kind === "forage" && n.food < 15;
  const emergencyWood = target.kind === "brushwood" && n.warmth < 15;
  if (!emergencyForage && !emergencyWood) {
    if (n.food < 10) return { ok: false, reason: L("Слишком голодны для работы — поешьте или соберите дикоросы", "Too hungry to work — eat or forage first") };
    if (n.rest < 10) return { ok: false, reason: L("Слишком устали для работы — отдохните или поспите", "Too exhausted to work — rest or sleep first") };
    if (n.warmth < 10) return { ok: false, reason: L("Слишком холодно для работы — согрейтесь у очага", "Too cold to work — warm up by a hearth first") };
  }

  const eff = needWorkFactor(n);
  const hours = 2.0 * q * Math.max(0.35, eff);
  const nextNeeds: Needs = {
    ...n,
    rest: clamp100(n.rest - 8),
    food: clamp100(n.food - 4.5),
    warmth: clamp100(sim.weather.now.temp < 5 ? n.warmth - 3 : n.warmth),
  };

  let cur: SimState = withNeeds(sim, r.id, nextNeeds);
  cur = { ...cur, fp: { ...cur.fp!, shiftsDone: cur.fp!.shiftsDone + 1 } };
  let detail = "";
  let favorRes: { sim: SimState; ready: PlayerFavor[] } = { sim: cur, ready: [] };

  if (target.kind === "building") {
    const b = cur.buildings[target.id];
    const t = b && BUILDINGS[b.template];
    if (!b || !t) return { ok: false, reason: L("Постройка не найдена", "Building not found") };

    if (b.state !== "active" || b.upgrade) {
      if (b.state !== "active" && b.awaitsRoad) {
        return { ok: false, reason: L("Сначала достройте дорогу к этому участку", "Build the road to this site first") };
      }
      const ledger = physical?.store(cur) ?? new Ledger(cur);
      let workingB = b;
      const up = workingB.state === "active" ? workingB.upgrade : undefined;
      if (up ? !up.paid : !workingB.paid) {
        const m = up ? upgradeMaterials(workingB) : materialsOf(workingB);
        let hand = 0;
        let haul = 0;
        if(m && physical) {
          const paid=physical.construction(cur,workingB,m);if(!paid)return {ok:false,reason:L("Не хватает материала для строительства","Construction material is unavailable")};
          workingB=paid.b;hand=paid.hand;haul=paid.haul;
        } else if (m) {
          hand = handHours(m, ledger.stock);
          for (const g of ["logs", "planks", "stone"] as const) {
            haul += ledger.take(g, Math.min(ledger.stock[g], m[g]), lotFront(workingB)).haul;
          }
        }
        const labor = (up ? up.labor : workingB.labor) + hand + haul;
        workingB = up
          ? { ...workingB, upgrade: { ...up, paid: true, labor } }
          : { ...workingB, paid: true, labor, ...(hand > 0 ? { hand } : {}), ...(haul > 0 ? { haul } : {}) };
      }
      const prevBuildings = cur.buildings;
      if (workingB.state === "active" && workingB.upgrade) {
        const nextDone = workingB.upgrade.done + hours;
        if (nextDone >= workingB.upgrade.labor - EPS) {
          const { upgrade: _u, ...restB } = workingB;
          workingB = {
            ...restB,
            level: workingB.level + 1,
            height: Math.round((workingB.height + levelHeight(workingB)) * 100) / 100,
          };
          detail = L(`Завершена перестройка: ${t.name}`, `Finished rebuild: ${t.name}`);
        } else {
          workingB = { ...workingB, upgrade: { ...workingB.upgrade, done: nextDone } };
          detail = L(`Помощь в перестройке (+${round2(hours)} чел.-ч): ${t.name}`, `Helped rebuild (+${round2(hours)} person-h): ${t.name}`);
        }
      } else {
        const nextDone = workingB.done + hours;
        const done = nextDone >= workingB.labor - EPS;
        workingB = {
          ...workingB,
          done: done ? workingB.labor : nextDone,
          state: done ? "active" : "building",
        };
        detail = done
          ? L(`Достроено: ${t.name}!`, `Finished building: ${t.name}!`)
          : L(`Вклад в стройку (+${round2(hours)} чел.-ч): ${t.name}`, `Built (+${round2(hours)} person-h): ${t.name}`);
      }
      cur = {
        ...cur,
        stock: { ...ledger.stock },
        stores: ledger.stores,
        buildings: { ...cur.buildings, [b.id]: workingB },
      };
      if (workingB.state === "active" && (prevBuildings[b.id].state !== "active" || workingB.level > prevBuildings[b.id].level)) {
        cur = completeConstructionSite({ ...cur, buildings: prevBuildings }, cur, physical);
      }
      favorRes = advanceFavors(cur, ["build"], 1, b.id);
      cur = favorRes.sim;
    } else if (isDig(b)) {
      const r0 = radiusOf(b);
      const r1 = growDig(r0, hours);
      cur = { ...cur, buildings: { ...cur.buildings, [b.id]: { ...b, radius: r1 } } };
      detail = L(`Расширен раскоп (+${round2(hours)} ч работы)`, `Expanded dig survey (+${round2(hours)} h of work)`);
      favorRes = advanceFavors(cur, ["work"], 1, b.id);
      cur = favorRes.sim;
    } else if (isFarm(b.template)) {
      const assign = assignFields(cur.zones.fields, cur.buildings);
      const mine = cur.zones.fields.filter((f) => assign.get(f.id) === b.id);
      const ledger = physical?.store(cur,"food.grain") ?? new Ledger(cur);
      if(physical && !mine.length)return {ok:false,reason:L("Нет закреплённого поля","No assigned field")};
      if (mine.length === 0) {
        ledger.put("food", 0.5, lotFront(b));
        cur = { ...cur, stock: { ...ledger.stock }, stores: ledger.stores };
        detail = L("Помогли с хозяйством на гумне (+0.5 кг провизии)", "Helped around the threshing barn (+0.5 kg food)");
      } else {
        const cal = calendar(cur.gameMinutes);
        const win = windowAt(cur.gameMinutes);
        const crop = cropOf(cur);
        const targetField =
          win !== null
            ? mine.find((f) => remainingHours(f, workOf(cur.prod.fields, f.id, cal.year), win, crop) > EPS) ?? mine[0]
            : mine[0];
        const res = workOnField(cur, targetField, hours, ledger, physical);
        if(res.blocked)return {ok:false,reason:res.detail};
        cur = res.sim;
        detail = res.detail;
      }
      favorRes = advanceFavors(cur, ["food", "work"], 1, b.id);
      cur = favorRes.sim;
    } else if (physical && t.resourceRecipes?.length) {
      const cal=calendar(cur.gameMinutes),mul=isFieldWorkBuilding(b)?fieldWorkYieldFactor(cur,b):1;
      const wild=recipeOf(b.template)?.wildFood;
      const season=wild&&(cur.weather.site?.lat??0)<0?(cal.season+2)%4:cal.season;
      const out=physical.work(cur,b,hours*workFactor(b.template,cur.weather),season,mul,wild?forageFuel(cur,b,t.reach??150):1,bears(b,cur.gameMinutes));
      if(!out.ok)return {ok:false,reason:out.detail};detail=out.detail;
      if(out.made>0){cur={...cur,prod:{...cur.prod,today:{...cur.prod.today,[b.id]:(cur.prod.today[b.id]??0)+out.made}}};
        if(isFieldWorkBuilding(b)){const adv=advanceFieldWork(cur,b,out.made,hours,cur.fieldPatches,cur.prod.fieldWork??{});cur={...cur,fieldPatches:adv.fieldPatches,prod:{...cur.prod,fieldWork:adv.accMap}};}}
      favorRes=advanceFavors(cur,["work"],1,b.id);cur=favorRes.sim;
    } else if (recipeOf(b.template) && !physical) {
      const recipe = recipeOf(b.template)!;
      const cal = calendar(cur.gameMinutes);
      const wf = Math.max(0.25, workFactor(b.template, cur.weather));
      const forestShare = recipe.forest ? Math.max(0.2, b.site?.forest ?? 0) : 1;
      const fieldMul = isFieldWorkBuilding(b) ? fieldWorkYieldFactor(cur, b)
        : recipe.wildFood ? forageFuel(cur, b, t.reach ?? 150) : 1;
      if (recipe.wildFood && fieldMul === 0) return { ok: false, reason: L("Поблизости нет спелых дикоросов", "No ripe wild plants nearby") };
      let rate =
        recipe.perHour *
        (recipe.pace ? PACE : 1) *
        forestShare *
        fieldMul *
        (recipe.season ? Math.max(0.2, recipe.season[recipe.wildFood && (cur.weather.site?.lat ?? 0) < 0 ? (cal.season + 2) % 4 : cal.season]) : 1);
      if (recipe.ripens) rate *= bears(b, cur.gameMinutes) ? orchardQuality(cur.prod.orchard) : 0.15;
      if (b.zone === "craft") rate *= workshopMul(cur.progress);
      let amount = rate * hours * wf;
      const ledger = new Ledger(cur);
      if (recipe.input) {
        const avail = ledger.stock[recipe.input.good] / recipe.input.per;
        if (avail <= 1e-4) {
          return {
            ok: false,
            reason: L(`Не хватает сырья: ${recipe.input.missing}`, `Missing input: ${recipe.input.missing}`),
          };
        }
        amount = Math.min(amount, avail);
        ledger.take(recipe.input.good, amount * recipe.input.per, lotFront(b));
      }
      const { stored } = ledger.put(recipe.good, amount, lotFront(b));
      const made = recipe.good === "food" ? amount : stored;
      if (recipe.good !== "food" && made <= 1e-4) {
        return { ok: false, reason: L("На складах нет места для продукции", "No store room left for output") };
      }
      const today = { ...cur.prod.today, [b.id]: (cur.prod.today[b.id] ?? 0) + made };
      cur = {
        ...cur,
        stock: { ...ledger.stock },
        stores: ledger.stores,
        prod: { ...cur.prod, today },
      };
      if (isFieldWorkBuilding(b)) {
        const adv = advanceFieldWork(cur, b, made, hours, cur.fieldPatches, cur.prod.fieldWork ?? {});
        cur = {
          ...cur,
          fieldPatches: adv.fieldPatches,
          prod: { ...cur.prod, ...(Object.keys(adv.accMap).length > 0 ? { fieldWork: adv.accMap } : {}) },
        };
      }
      const unitLabel =
        recipe.good === "food"
          ? L("кг", "kg")
          : recipe.good === "logs" || recipe.good === "planks"
            ? L("м³", "m³")
            : recipe.good === "stone"
              ? L("т", "t")
              : L("шт", "pcs");
      detail = L(`Произведено в «${t.name}»: +${round2(made)} ${unitLabel}`, `Produced at ${t.name}: +${round2(made)} ${unitLabel}`);
      const favorKinds: PlayerFavor["kind"][] =
        recipe.good === "food"
          ? ["food", "work"]
          : recipe.good === "logs" || recipe.good === "planks"
            ? ["wood", "work"]
            : ["work"];
      favorRes = advanceFavors(cur, favorKinds, 1, b.id);
      cur = favorRes.sim;
    } else if (t.seats) {
      if (!r.literate) {
        const school = Math.min(100, r.school + 15 * q);
        const literate = school >= 100;
        cur = { ...cur, residents: { ...cur.residents, [r.id]: { ...cur.residents[r.id], school, literate } } };
        detail = literate
          ? L("Вы освоили грамоту!", "You have become literate!")
          : L(`Урок в школе: грамотность ${Math.round(school)} %`, `School lesson: literacy ${Math.round(school)}%`);
      } else {
        const rn = needsOf(cur.residents[r.id]);
        cur = withNeeds(cur, r.id, { ...rn, social: clamp100(rn.social + 10) });
        detail = L("Помогли учителю с учениками (+10 к общению)", "Helped the teacher with pupils (+10 company)");
      }
      favorRes = advanceFavors(cur, ["work"], 1, b.id);
      cur = favorRes.sim;
    } else if (t.water) {
      const blocked = fpWellBlock(sim.fp.cooldowns, sim.gameMinutes);
      if (blocked) return { ok: false, reason: blocked.reason };
      const rn = needsOf(cur.residents[r.id]);
      cur = withNeeds(cur, r.id, { ...rn, rest: clamp100(rn.rest + 14), food: clamp100(rn.food + 6) });
      cur = withCooldown(cur, "well");
      detail = L("Напились свежей воды из колодца (+14 отдых)", "Drank fresh well water (+14 rest)");
    } else {
      const rn = needsOf(cur.residents[r.id]);
      cur = withNeeds(cur, r.id, { ...rn, social: clamp100(rn.social + 10) });
      cur = nudgeHouseholdMood(cur, r.household, 1);
      detail = L(`Помогли по хозяйству в здании «${t.name}» (+10 к общению)`, `Helped out at ${t.name} (+10 company)`);
      favorRes = advanceFavors(cur, ["work"], 1, b.id);
      cur = favorRes.sim;
    }
  } else if (target.kind === "road") {
    const e = cur.roads.edges[target.id];
    if (!e) return { ok: false, reason: L("Дорога не найдена", "Road not found") };
    const prevRoads = cur.roads;
    const ledger = physical?.store(cur) ?? new Ledger(cur);
    let nextEdge = e;
    if (e.done < e.labor) {
      if (e.stone !== undefined) {
        if (ledger.stock.stone < e.stone - EPS) {
          return { ok: false, reason: L("Не хватает камня на складе для дороги", "Not enough stone in store for this road") };
        }
        ledger.take("stone", e.stone, [0, 0]);
        const { stone: _s, ...restE } = e;
        nextEdge = restE;
      }
      const done = Math.min(nextEdge.labor, nextEdge.done + hours);
      nextEdge = { ...nextEdge, done: done >= nextEdge.labor - EPS ? nextEdge.labor : done };
      detail = nextEdge.done >= nextEdge.labor ? L("Участок дороги достроен!", "Road section finished!") : L(`Уложено полотно (+${round2(hours)} чел.-ч)`, `Laid road (+${round2(hours)} person-h)`);
    } else if (e.upgrade) {
      let up = e.upgrade;
      if (up.stone !== undefined) {
        if (ledger.stock.stone < up.stone - EPS) {
          return { ok: false, reason: L("Не хватает камня на складе для перестройки дороги", "Not enough stone in store to upgrade the road") };
        }
        ledger.take("stone", up.stone, [0, 0]);
        const { stone: _s, ...restU } = up;
        up = restU;
      }
      const done = up.done + hours;
      if (done >= up.labor - EPS) {
        const { upgrade: _u, ...restE } = e;
        nextEdge = { ...restE, kind: up.kind, labor: e.labor + up.labor, done: e.labor + up.labor };
        detail = L("Перестройка дороги завершена!", "Road upgrade finished!");
      } else {
        nextEdge = { ...e, upgrade: { ...up, done } };
        detail = L(`Перестройка дороги (+${round2(hours)} чел.-ч)`, `Upgrading road (+${round2(hours)} person-h)`);
      }
    } else {
      return { ok: false, reason: L("Дорога уже построена", "This road is already built") };
    }
    const nextRoads = { ...cur.roads, edges: { ...cur.roads.edges, [e.id]: nextEdge } };
    const buildings = releaseSites(cur.buildings, nextRoads);
    cur = { ...cur, stock: { ...ledger.stock }, stores: ledger.stores, roads: nextRoads, buildings };
    if (finishedRoadsChanged(prevRoads, nextRoads)) {
      cur = refreshServices(rebalanceJobs(cur));
    }
    favorRes = advanceFavors(cur, ["build"], 1);
    cur = favorRes.sim;
  } else if (target.kind === "clearing") {
    const c = cur.clearings.find((x) => x.id === target.id);
    if (!c) return { ok: false, reason: L("Вырубка не найдена", "Clearing not found") };
    if (isCleared(c)) return { ok: false, reason: L("Участок уже расчищен", "Clearing is already done") };
    let gained=0;
    if(physical){const l=physical.store(cur,"raw.logs");cur=advanceClearings(cur,new Map([[c.id,hours]]),(at,m3)=>{gained+=l.put("logs",m3,at).stored});}
    else {
    const beforeLogs = cur.stock.logs;
    cur = advanceClearings(cur, new Map([[c.id, hours]]));
    gained = Math.max(0, cur.stock.logs - beforeLogs);
    const ledger = new Ledger({ ...cur, stock: { ...cur.stock, logs: beforeLogs } });
    if (gained > 0) ledger.put("logs", gained, [cur.fp!.x, cur.fp!.y]);
    cur = { ...cur, stock: { ...ledger.stock }, stores: ledger.stores };
    }
    const nowDone = cur.clearings.find((x) => x.id === c.id);
    detail =
      nowDone && isCleared(nowDone)
        ? L(`Вырубка завершена! Брёвен +${round2(gained)} м³`, `Clearing finished! Logs +${round2(gained)} m³`)
        : L(`Нарублено леса: +${round2(gained)} м³`, `Felled timber: +${round2(gained)} m³`);
    favorRes = advanceFavors(cur, ["wood"], 1);
    cur = favorRes.sim;
  } else if (target.kind === "field") {
    const f = cur.zones.fields.find((x) => x.id === target.id);
    if (!f) return { ok: false, reason: L("Поле не найдено", "Field not found") };
    const ledger = physical?.store(cur,"food.grain") ?? new Ledger(cur);
    const res = workOnField(cur, f, hours, ledger, physical);
    if(res.blocked)return {ok:false,reason:res.detail};
    cur = res.sim;
    detail = res.detail;
    const farmId = assignFields(cur.zones.fields, cur.buildings).get(f.id);
    favorRes = advanceFavors(cur, farmId !== undefined ? ["food", "work"] : ["food"], 1, farmId);
    cur = favorRes.sim;
  } else if (target.kind === "fieldExtract") {
    const b = cur.buildings[target.buildingId];
    const profile = isFieldWorkBuilding(b) ? fieldWorkProfileOf(b) : null;
    if (!b || !profile) {
      return { ok: false, reason: L("Рабочий участок не найден", "Work zone not found") };
    }
    if (Math.hypot(target.x - b.lot.cx, target.y - b.lot.cy) > fieldWorkReach(b) + 4) {
      return { ok: false, reason: profile.tooFarReason };
    }
    const res = extractPatchAt(cur, b.id, target.x, target.y);
    if (!res) {
      return { ok: false, reason: profile.fp.extractNoSpotReason };
    }
    const wf = Math.max(0.35, workFactor(b.template, cur.weather));
    const amount = round2(profile.fp.extractBaseRate * q * Math.max(0.35, eff) * wf);
    const ledger = physical?.store(cur,res.patch.kind==="fishing"?"food.fish":"raw.logs") ?? new Ledger(cur);
    const { stored } = ledger.put(profile.fp.extractGood, amount, [res.patch.x, res.patch.y]);
    const made = !physical && profile.fp.extractGood === "food" ? amount : stored;
    if ((physical || profile.fp.extractGood !== "food") && made <= 1e-4) {
      return { ok: false, reason: profile.fp.extractStoreFullReason };
    }
    const today = { ...cur.prod.today, [b.id]: (cur.prod.today[b.id] ?? 0) + made };
    cur = {
      ...cur,
      fieldPatches: res.fieldPatches,
      stock: { ...ledger.stock },
      stores: ledger.stores,
      prod: { ...cur.prod, today },
    };
    detail = profile.fp.extractResultDetail(made);
    favorRes = advanceFavors(cur, [profile.fp.favorKind, "work"], 1, b.id);
    cur = favorRes.sim;
  } else if (target.kind === "fieldTend") {
    const existing = cur.fieldPatches.find((p) => p.id === target.patchId);
    const profile = existing ? FIELD_WORK_PROFILES[existing.kind] : FIELD_WORK_PROFILES.forestry;
    const initial = profile.fp.tendInitialProgress(cur.weather, q);
    const res = tendPatch(cur, target.patchId, initial);
    if (!res) {
      return { ok: false, reason: profile.fp.tendAlreadyDoneReason };
    }
    const rn = needsOf(cur.residents[r.id]);
    cur = withNeeds({ ...cur, fieldPatches: res.fieldPatches }, r.id, {
      ...rn,
      rest: clamp100(rn.rest + profile.fp.tendNeedsDelta.rest),
      food: clamp100(rn.food + profile.fp.tendNeedsDelta.food),
    });
    cur = nudgeHouseholdMood(cur, r.household, 1);
    detail = profile.fp.tendResultDetail;
    favorRes = advanceFavors(cur, ["tend", profile.fp.favorKind, "work"], 1, res.patch.buildingId);
    cur = favorRes.sim;
  } else if (target.kind === "forage") {
    const { x, y, heading } = cur.fp!;
    const plant = foodInReach(cur, x, y, heading, target.patchId);
    if (!plant) return { ok: false, reason: L("Подойдите и наведитесь на созревшее растение", "Move closer and aim at a ripe wild plant") };
    const kg = round2(wildFoodKg(plant.kind) * q);
    const today = dayOf(cur.gameMinutes);
    const forageUntil = Object.fromEntries(Object.entries(cur.forageUntil ?? {}).filter(([, day]) => day > today));
    forageUntil[plant.id] = today + (plant.kind === "mushrooms" ? 2 : 4);
    const ledger = physical?.store(cur,"food.produce") ?? new Ledger(cur);
    // The part eaten on the spot is not also put in the warehouse.
    const snack=physical?Math.min(kg,.1):0;
    const { stored } = ledger.put("food", kg-snack, [x, y]);
    const rn = needsOf(cur.residents[r.id]);
    cur = withNeeds({ ...cur, forageUntil, stock: { ...ledger.stock }, stores: ledger.stores }, r.id, {
      ...rn,
      food: clamp100(rn.food + 12),
    });
    detail = L(`${wildFoodName(plant.kind)}: +${round2(stored)} кг в запас и +12 к сытости`, `${wildFoodName(plant.kind)}: +${round2(stored)} kg to store and +12 food`);
    favorRes = advanceFavors(cur, ["food"], 1);
    cur = favorRes.sim;
  } else if (target.kind === "brushwood") {
    if (!brushwoodInReach(cur, cur.fp!, target) || !brushwoodAimMatches(cur.fp!, target)) {
      return { ok: false, reason: L("Подойдите к дереву в лесу и наведитесь на него", "Move close to a tree in the woods and aim at it") };
    }
    const m3 = round2(0.35 * q);
    const ledger = physical?.store(cur,"raw.logs") ?? new Ledger(cur);
    const { stored } = ledger.put("logs", m3, [cur.fp!.x, cur.fp!.y]);
    cur = { ...cur, stock: { ...ledger.stock }, stores: ledger.stores };
    detail = L(`Собран хворост: +${round2(stored)} м³ брёвен`, `Gathered brushwood: +${round2(stored)} m³ logs`);
    favorRes = advanceFavors(cur, ["wood"], 1);
    cur = favorRes.sim;
  }

  if (favorRes.ready.length > 0) {
    const names = favorRes.ready.map((f) => f.fromName).join(", ");
    detail += ` · ${L(`Поручение готово — сдайте его: ${names}`, `Errand ready — turn in to: ${names}`)}`;
  }
  return { ok: true, sim: cur, detail };
}

export function sleepTicksFor(gameMinutes: number): number {
  const hour = calendar(gameMinutes).hour;
  if (hour >= 20 || hour < 5) {
    const hoursUntilMorning = hour >= 20 ? 24 - hour + 6 : 6 - hour;
    return clamp(Math.round(hoursUntilMorning * 6), 12, 48);
  }
  return 36; // 6 hours nap/sleep
}

export function finishFpSleep(sim: SimState, buildingId?: number): { sim: SimState; detail: string } {
  if (!sim.fp?.active) return { sim, detail: "" };
  const r = sim.residents[sim.fp.residentId];
  if (!r) return { sim: syncFirstPerson(sim), detail: "" };
  const b = buildingId !== undefined ? sim.buildings[buildingId] : undefined;
  if (b && BUILDINGS[b.template]?.interior && sim.fp.interior?.id !== b.id) return { sim, detail: "" };
  const inHouse = !!b && b.state === "active" && sim.fp.interior?.id === b.id && !burningStructures(sim.weather.fire)?.has(b.id);
  const heated = inHouse && (sim.stock.logs > 0 || sim.weather.now.temp >= 10);
  const n = needsOf(r);
  const nextNeeds: Needs = {
    ...n,
    rest: heated ? 100 : inHouse ? 85 : 80,
    food: Math.max(15, n.food - 16),
    warmth: heated ? Math.max(n.warmth, 85) : n.warmth,
  };
  const next = withCooldown(withNeeds(sim, r.id, nextNeeds), "sleep");
  return {
    sim: next,
    detail: heated
      ? L("Вы выспались в тёплом доме", "Slept soundly in a warm house")
      : L("Вы выспались, хотя было прохладно", "Slept until rested, though it was chilly"),
  };
}

export function performFpNeed(
  sim: SimState,
  action: FpNeedAction,
  physical?: FpResourcePort,
): { ok: true; sim: SimState; detail: string; sleepTicks?: number } | { ok: false; reason: string } {
  if (!sim.fp?.active) return { ok: false, reason: L("Режим от первого лица не включён", "First-person mode is not active") };
  const r = sim.residents[sim.fp.residentId];
  if (!r) return { ok: false, reason: L("Житель не найден", "Resident not found") };
  const n = needsOf(r);
  const b = action.buildingId !== undefined ? sim.buildings[action.buildingId] : undefined;
  if (b && burningStructures(sim.weather.fire)?.has(b.id)) {
    return { ok: false, reason: L("Здание горит. Отойдите в безопасное место.", "The building is on fire. Move to safety.") };
  }
  const t = b ? BUILDINGS[b.template] : undefined;
  if (sim.fp.interior || t?.interior) {
    const room = interiorLayout(b);
    if (!room || sim.fp.interior?.id !== b?.id || action.kind === "socialize" || !fixtureInReach(room, fixtureFor[action.kind], sim.fp)) {
      return { ok: false, reason: L("Войдите в дом, подойдите к нужному предмету и посмотрите на него.", "Enter the house, move close to the right furnishing and look at it.") };
    }
  }
  const atHomeOrTavern = !!b && b.state === "active" && (sim.fp.interior?.id === b.id || !!t?.evenings);

  const blocked = fpNeedBlock(action.kind, n, sim.fp.cooldowns, sim.gameMinutes, sim.stock, sim.weather.now.temp);
  if (blocked) return { ok: false, reason: blocked.reason };

  if (action.kind === "eat") {
    const ledger = physical?.store(sim) ?? new Ledger(sim);
    if (ledger.stock.food < 0.35 - EPS) {
      return { ok: false, reason: L("На складе нет еды — добудьте провизию или соберите дикоросы", "No food in store — produce food or forage in the wild") };
    }
    ledger.take("food", 0.35, [sim.fp.x, sim.fp.y]);
    const foodGain = atHomeOrTavern ? 52 : 45;
    const nextNeeds: Needs = {
      ...n,
      food: clamp100(n.food + foodGain),
      warmth: clamp100(n.warmth + (atHomeOrTavern ? 8 : 0)),
      social: clamp100(n.social + (t?.evenings ? 8 : atHomeOrTavern ? 4 : 0)),
    };
    const next = withCooldown(
      withNeeds({ ...sim, stock: { ...ledger.stock }, stores: ledger.stores }, r.id, nextNeeds),
      "eat",
    );
    return {
      ok: true,
      sim: next,
      detail: L(`Поели из запасов (−0.35 кг, +${foodGain} сытости)`, `Ate from store (−0.35 kg, +${foodGain} food)`),
    };
  }

  if (action.kind === "rest") {
    const cold = sim.weather.now.temp < 10 && sim.stock.logs <= 0.01;
    const baseGain = b && b.state === "active" && b.zone === "res" ? 38 : t?.service ? 34 : 28;
    const gain = Math.round(baseGain * (cold ? 0.75 : 1));
    const nextNeeds: Needs = {
      ...n,
      rest: clamp100(n.rest + gain),
      warmth: clamp100(n.warmth + (!cold && atHomeOrTavern ? 6 : 0)),
    };
    return {
      ok: true,
      sim: withCooldown(withNeeds(sim, r.id, nextNeeds), "rest"),
      detail: L(`Перевели дух (+${gain} к отдыху)`, `Rested (+${gain} rest)`),
    };
  }

  if (action.kind === "sleep") {
    const sleepTicks = sleepTicksFor(sim.gameMinutes);
    return {
      ok: true,
      sim,
      sleepTicks,
      detail: L("Ложимся спать…", "Going to sleep…"),
    };
  }

  if (action.kind === "warm") {
    const temp = sim.weather.now.temp;
    const ledger = physical?.store(sim) ?? new Ledger(sim);
    if (temp < 15) {
      if (ledger.stock.logs < 0.02 - EPS) {
        return { ok: false, reason: L("Нет дров — нарубите леса или наберите хвороста", "No firewood — chop timber or gather brushwood") };
      }
      ledger.take("logs", 0.02, [sim.fp.x, sim.fp.y]);
    }
    const nextNeeds: Needs = {
      ...n,
      warmth: clamp100(n.warmth + 50),
      rest: clamp100(n.rest + 8),
    };
    return {
      ok: true,
      sim: withCooldown(withNeeds({ ...sim, stock: { ...ledger.stock }, stores: ledger.stores }, r.id, nextNeeds), "warm"),
      detail: L("Согрелись у очага (+50 тепло, +8 отдых)", "Warmed up by the hearth (+50 warmth, +8 rest)"),
    };
  }

  if (action.kind === "socialize") {
    const gain = t?.evenings ? 38 : 30;
    const nextNeeds: Needs = {
      ...n,
      social: clamp100(n.social + gain),
      warmth: clamp100(n.warmth + (t?.evenings ? 12 : 4)),
    };
    let next = withNeeds(sim, r.id, nextNeeds);
    next = nudgeHouseholdMood(next, r.household, 2);
    next = withCooldown(next, "socialize");
    return {
      ok: true,
      sim: next,
      detail: t?.evenings
        ? L("Посидели в таверне (+38 общение)", "Spent time at the tavern (+38 company)")
        : L("Побыли среди людей (+30 общение)", "Spent time among neighbors (+30 company)"),
    };
  }

  return { ok: false, reason: L("Неизвестное действие", "Unknown action") };
}

function turnInLocation(sim: SimState, giver: Resident | undefined): {
  fromHomeId: number | null;
  fromJobId: number | null;
  turnInPos: [number, number];
  turnInPlace: string;
} {
  if (!giver) {
    return {
      fromHomeId: null,
      fromJobId: null,
      turnInPos: [3, 0],
      turnInPlace: L("в поселении", "in the settlement"),
    };
  }
  const gh = sim.households[giver.household];
  const fromHomeId = gh?.home !== null && gh?.home !== undefined && sim.buildings[gh.home] ? gh.home : null;
  const fromJobId = giver.job !== null && sim.buildings[giver.job] ? giver.job : null;
  const jb = fromJobId !== null ? sim.buildings[fromJobId] : undefined;
  if (jb && jb.state === "active") {
    const name = BUILDINGS[jb.template]?.name ?? jb.template;
    return {
      fromHomeId,
      fromJobId,
      turnInPos: [jb.lot.cx, jb.lot.cy],
      turnInPlace: L(`у «${name}»`, `at ${name}`),
    };
  }
  const hb = fromHomeId !== null ? sim.buildings[fromHomeId] : undefined;
  if (hb && hb.state === "active") {
    const name = BUILDINGS[hb.template]?.name ?? hb.template;
    return {
      fromHomeId,
      fromJobId,
      turnInPos: [hb.lot.cx, hb.lot.cy],
      turnInPlace: L(`у дома (${name})`, `by home (${name})`),
    };
  }
  return {
    fromHomeId,
    fromJobId,
    turnInPos: [3, 0],
    turnInPlace: L("у лагеря поселения", "near the settlement camp"),
  };
}

export function fpViewOf(sim: SimState): FirstPersonView | null {
  const fp = sim.fp;
  if (!fp) return null;
  const r = sim.residents[fp.residentId];
  if (!r) return null;
  const hh = sim.households[r.household];
  const mood = Math.round(hh?.mood ?? MOOD_NEUTRAL);
  const age = ageOf(r.born, sim.gameMinutes);
  const work = constructionWork(sim.buildings, navigationRoads(sim), sim.clearings, sim.stock);
  const idle = idleWorkplaces(sim);
  const needs = needsOf(r);
  const favors: FirstPersonFavorView[] = (fp.favors ?? []).map((f) => {
    const giver = sim.residents[f.fromId];
    const loc = turnInLocation(sim, giver);
    return {
      ...f,
      ...loc,
    };
  });
  return {
    active: fp.active,
    residentId: r.id,
    name: fullName(r),
    age: Math.floor(age),
    sex: r.sex,
    role: roleOf(sim, r, age, work, idle),
    homeId: hh?.home ?? null,
    jobId: r.job,
    x: fp.x,
    y: fp.y,
    heading: fp.heading,
    needs,
    problems: needProblems(needs),
    mood,
    workFactor: Math.round(residentWorkFactor(r, mood) * 100) / 100,
    moveFactor: Math.round(needMoveFactor(needs) * 100) / 100,
    nearHearth: fp.interior ? !burningStructures(sim.weather.fire)?.has(fp.interior.id) : isNearHearth(sim, fp.x, fp.y),
    ...(fp.interior ? { interiorId: fp.interior.id } : {}),
    shiftsDone: fp.shiftsDone,
    favorsDone: fp.favorsDone,
    favors,
    cooldowns: activeCooldowns(fp.cooldowns, sim.gameMinutes),
    ...(fp.lastCollapse ? { lastCollapse: fp.lastCollapse } : {}),
  };
}
