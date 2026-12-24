import { L } from "../i18n";
import { ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import { recipeOf } from "./buildings";
import { syncFirstPerson } from "./firstPerson";
import { isWorkHour } from "./levers";
import { ageOf, fullName, isAdultAge, killResident, lotFront } from "./people";
import { say } from "./production";
import { Ledger } from "./storage";
import { calendar, DAY_MIN } from "./time";
import type { SimState } from "./types";
import { massText } from "./units";
import { animalHealth, combatStep, type CombatTarget } from "./wildlifeCombat";
import { isWildlifeGround, type WildAnimal } from "./wildlife";

export const RESIDENT_HP = 100;
export const GAME_RESPAWN = 4 * DAY_MIN;
const LOOT_LIFE = DAY_MIN;
const VILLAGER_REACH = 34; // neighbours who can see or hear a live attack
const PLAYER_REACH = 3.2;
const LOOT_REACH = 3.2;
const PLAYER_RECOVERY = 10;
const MIN_APPROACH = 2.8;
type Point = { x: number; y: number };

export interface WildlifeLoot extends Point {
  id: number;
  kind: AnimalKind;
  kg: number;
  heading: number;
  until: number;
}
export interface WildlifeDefense extends Point {
  beast: number;
  homeX: number;
  homeY: number;
  heading: number;
  phase: "defend" | "fight";
}
export const hpOf = (s: Pick<SimState, "wildlifeHealth">, id: number): number => s.wildlifeHealth?.[id] ?? RESIDENT_HP;
const d2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const townHunter = (s: SimState, id: number) => {
  const b = s.buildings[s.residents[id]?.job ?? -1];
  return b?.state === "active" && recipeOf(b.template)?.hunting === true;
};

function route(s: Pick<SimState, "buildings" | "wildland">, a: Point, b: Point): boolean {
  const n = Math.max(1, Math.ceil(Math.sqrt(d2(a, b)) / 1.75));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    if (!isWildlifeGround(s, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false;
  }
  return true;
}

function advanceDefender(s: SimState, at: Point, to: Point, metres: number): Point {
  const distance = Math.sqrt(d2(at, to));
  if (distance <= MIN_APPROACH) return at;
  const direction = Math.atan2(to.y - at.y, to.x - at.x);
  const step = Math.min(metres, distance - MIN_APPROACH);
  for (const k of [1, .45]) for (const turn of [0, .48, -.48, .9, -.9]) {
    const b = { x: at.x + Math.cos(direction + turn) * step * k, y: at.y + Math.sin(direction + turn) * step * k };
    if (route(s, at, b)) return b;
  }
  return at;
}

function residentBase(s: SimState, id: number, atWork: boolean): Point {
  const r = s.residents[id];
  const home = s.households[r.household]?.home;
  const base = (atWork && r.job !== null ? s.buildings[r.job] : undefined) ?? (home ? s.buildings[home] : undefined);
  const a = (id * 2.39996323) % (2 * Math.PI);
  if (!base) return { x: 4 * Math.cos(a), y: 4 * Math.sin(a) };
  const [x,y] = lotFront(base);
  const p = { x: x + 1.8 * Math.cos(a), y: y + 1.8 * Math.sin(a) };
  if (isWildlifeGround(s, p.x, p.y)) return p;
  return { x, y };
}

function participants(s: SimState, animals: readonly WildAnimal[], minutes: number): {
  targets: CombatTarget[]; defenders: Record<number, WildlifeDefense>;
} {
  const preds = animals.filter(a => ANIMALS[a.kind].hostile);
  const atWork = isWorkHour(calendar(s.gameMinutes).hour, s.levers);
  const defenders: Record<number, WildlifeDefense> = {};
  const targets: CombatTarget[] = [];
  if (s.fp?.active && !s.fp.interior && s.residents[s.fp.residentId]) {
    const { residentId: id, x, y } = s.fp;
    targets.push({ id, x, y, hunter: townHunter(s, id), player: true, respond: false, hp: hpOf(s, id) });
  }
  const position = new Map<number, CombatTarget>();
  for (const [k,p] of Object.entries(s.hunting ?? {})) {
    const o = p.outing;
    const r = o && s.residents[o.hunter];
    if (!o || !r || r.job !== Number(k) || s.buildings[Number(k)]?.state !== "active" || targets[0]?.id === r.id) continue;
    position.set(r.id, { id: r.id, x: o.x, y: o.y, hunter: true, hp: hpOf(s, r.id),
      ...(o.phase === "strike" && { prey: o.prey }) });
  }
  if (!preds.length) return { targets: [...targets, ...position.values()], defenders };
  const ambushed = new Set<number>();
  const possible: CombatTarget[] = [];
  for (const t of [...targets, ...position.values()]) {
    for (const a of preds) {
      if (s.combatAnimals?.[a.id]?.target === t.id || (d2(a,t) <= ANIMALS[a.kind].notice ** 2 && route(s,a,t))) ambushed.add(a.id);
    }
  }
  const playerId = targets[0]?.id;
  for (const r of Object.values(s.residents)) {
    if (r.id === playerId || position.has(r.id) || !isAdultAge(ageOf(r.born,s.gameMinutes))) continue;
    const old = s.wildlifeDefense?.[r.id];
    const p = old ?? residentBase(s, r.id, atWork);
    for (const a of preds) {
      if (d2(a,p) < (VILLAGER_REACH + 20) ** 2) {
        possible.push({ id: r.id, x: p.x, y: p.y, hunter: townHunter(s, r.id), hp: hpOf(s, r.id) });
        break;
      }
    }
  }
  // An unprovoked charge near homes also calls the neighbours. A villager
  // behind a wall or on the opposite bank is not a visible target.
  for (const a of preds) {
    if (ambushed.has(a.id) || ["charge","attack"].includes(s.combatAnimals?.[a.id]?.phase ?? "")) {
      ambushed.add(a.id); continue;
    }
    const notice2 = ANIMALS[a.kind].notice ** 2;
    if (possible.some(t => d2(a,t) <= notice2 && route(s,a,t))) ambushed.add(a.id);
  }
  for (const r of possible) {
    const old = s.wildlifeDefense?.[r.id];
    let best: WildAnimal | undefined;
    let range = VILLAGER_REACH ** 2;
    for (const a of preds) {
      if (!ambushed.has(a.id)) continue;
      const dd = d2(r,a);
      if (dd <= range && route(s,r,a)) { range = dd; best = a; }
    }
    if (best) {
      const home = old ? { x: old.homeX, y: old.homeY } : r;
      const next = advanceDefender(s, r, best, Math.min(20, minutes * 1.7));
      const heading = Math.atan2(best.y - next.y, best.x - next.x);
      defenders[r.id] = { ...next, heading, homeX: home.x, homeY: home.y, beast: best.id, phase: "defend" };
      targets.push({ ...r, ...next });
    } else if (old) {
      const home = { x: old.homeX, y: old.homeY };
      const next = advanceDefender(s,r,home,Math.min(20, minutes * 1.5));
      if (d2(next,home) > 10 && d2(r,next) > .0001) {
        defenders[r.id] = { ...old, ...next, heading: Math.atan2(next.y-r.y,next.x-r.x), phase: "defend" };
        targets.push({ ...r, ...next });
      } else targets.push(r);
    } else targets.push(r);
  }
  targets.push(...position.values());
  return { targets, defenders };
}

export function droppedGame(a: WildAnimal, now: number): WildlifeLoot {
  return { id: a.id, kind: a.kind, x: a.x, y: a.y, heading: a.heading, kg: ANIMALS[a.kind].kg, until: now + LOOT_LIFE };
}

export function wildlifeFightStep(s: SimState, minutes: number): SimState {
  if (!s.wildlife && !s.wildlifeLoot && !s.wildlifeHealth) return s;
  const animals = s.wildlife ?? [];
  const { targets, defenders } = participants(s, animals, minutes);
  const result = combatStep(s, animals, targets, s.combatAnimals ?? {}, minutes);
  let next = s;
  const health = { ...s.wildlifeHealth };
  const lostCargo: WildlifeLoot[] = [];
  const involved = new Set(Object.values(result.encounters).flatMap(e => e.target === undefined ? [] : [e.target]));
  for (const hit of result.attacks) {
    if (hit.kind === "defense") {
      involved.add(hit.residentId);
      const pose = defenders[hit.residentId];
      if (pose) pose.phase = "fight";
      else {
        const h = targets.find(t => t.id === hit.residentId);
        const animal = animals.find(a => a.id === hit.animalId);
        if (h?.hunter && animal) defenders[h.id] = {
          x: h.x, y: h.y, homeX: h.x, homeY: h.y, heading: Math.atan2(animal.y-h.y,animal.x-h.x),
          phase:"fight", beast: hit.animalId,
        };
      }
      continue;
    }
    const r = next.residents[hit.residentId];
    if (!r) continue;
    involved.add(r.id);
    const left = hpOf({ wildlifeHealth: health },r.id) - hit.damage;
    if (left > 0) { health[r.id] = left; continue; }
    delete health[r.id];
    delete defenders[r.id];
    const animal = animals.find(a => a.id === hit.animalId);
    const where = targets.find(t => t.id === r.id);
    const [ru,en] = animal ? ANIMALS[animal.kind].name : ["Зверь","A wild animal"];
    const outing = r.job != null ? s.hunting?.[r.job]?.outing : undefined;
    if (outing?.hunter === r.id && outing.phase === "carry" && outing.cargo && where) lostCargo.push({
      id: outing.prey, kind: outing.kind, x: where.x, y: where.y, kg: outing.cargo,
      heading: outing.heading, until: s.gameMinutes + LOOT_LIFE,
    });
    next = killResident(next,r.id,{
      text: L(`Погиб житель: ${fullName(r)}. Нападение: ${ru.toLowerCase()}`, `${fullName(r)} was killed by ${en.toLowerCase()}`),
      pos: [where?.x ?? 0, where?.y ?? 0],
    });
  }
  for (const [k,v] of Object.entries(health)) {
    const id = Number(k);
    if (!next.residents[id]) delete health[id];
    else if (!involved.has(id)) {
      const recovered = v + minutes * 0.145;
      if (recovered >= RESIDENT_HP) delete health[id];
      else health[id] = recovered;
    }
  }

  let loot = s.wildlifeLoot;
  let taken = s.wildlifeTaken;
  for (const a of result.fallen) {
    if (loot === s.wildlifeLoot) loot = { ...loot };
    if (taken === s.wildlifeTaken) taken = { ...taken };
    loot![a.id] = droppedGame(a,s.gameMinutes);
    taken![a.id] = s.gameMinutes + GAME_RESPAWN;
  }
  if (lostCargo.length) {
    if (loot === s.wildlifeLoot) loot = { ...loot };
    for (const a of lostCargo) loot![a.id] = a;
  }
  for (const [k,a] of Object.entries(loot ?? {})) if (a.until <= s.gameMinutes) {
    if (loot === s.wildlifeLoot) loot = { ...loot };
    delete loot![Number(k)];
  }
  const combatAnimals = Object.keys(result.encounters).length ? result.encounters : undefined;
  const wildlifeHealth = Object.keys(health).length ? health : undefined;
  const wildlifeDefense = Object.keys(defenders).length ? defenders : undefined;
  const wildlife = result.animals.length === animals.length && result.animals.every((a,i) => a === animals[i]) ? s.wildlife : result.animals;
  if (next === s && wildlife === s.wildlife && !combatAnimals && !s.combatAnimals && !wildlifeDefense && !s.wildlifeDefense
    && !s.wildlifeHealth && !wildlifeHealth && loot === s.wildlifeLoot) return s;
  return syncFirstPerson({ ...next, wildlife, combatAnimals, wildlifeHealth, wildlifeDefense, wildlifeLoot: loot, wildlifeTaken: taken });
}

type PlayerAim = { x: number; y: number; heading: number };
type FightFocus = { id: number; kind: AnimalKind; action: "attack" | "collect"; hp?: number; kg?: number };

function aimingAt(a: PlayerAim, t: Point, reach: number): boolean {
  const dx = t.x - a.x, dy = t.y - a.y;
  const d = Math.hypot(dx,dy);
  const angle = a.heading * Math.PI / 180;
  return d <= reach && (d < .5 || dx * Math.sin(angle) + dy * Math.cos(angle) >= d * .82);
}

export function wildlifeFocus(s: Pick<SimState, "wildlife" | "wildlifeLoot" | "combatAnimals" | "wildland" | "buildings">, aim: PlayerAim): FightFocus | undefined {
  let nearest: FightFocus | undefined;
  let range = PLAYER_REACH ** 2;
  for (const a of s.wildlife ?? []) if (d2(aim,a) <= range && aimingAt(aim,a,PLAYER_REACH) && route(s,aim,a)) {
    range = d2(aim,a);
    nearest = { id: a.id, kind: a.kind, action: "attack", hp: s.combatAnimals?.[a.id]?.hp ?? animalHealth(a.kind) };
  }
  for (const a of Object.values(s.wildlifeLoot ?? {})) if (d2(aim,a) <= range && aimingAt(aim,a,LOOT_REACH) && route(s,aim,a)) {
    range = d2(aim,a);
    nearest = { id: a.id, kind: a.kind, action: "collect", kg: a.kg };
  }
  return nearest;
}

export function playerWildlife(s: SimState, id: number, action: FightFocus["action"]): { ok: true; sim: SimState; detail: string } | { ok: false; reason: string } {
  const fp = s.fp;
  if (!fp?.active || !s.residents[fp.residentId]) return { ok: false, reason: L("Нет управляемого жителя", "No controlled resident") };
  if (fp.interior) return { ok: false, reason: L("Сначала выйдите из дома.", "Leave the house first.") };
  const t = wildlifeFocus(s,fp);
  if (!t || t.id !== id || t.action !== action) return { ok: false, reason: L("Цель больше не перед вами", "The target is no longer in reach") };
  const [ru,en] = ANIMALS[t.kind].name;
  if (action === "collect") {
    const item = s.wildlifeLoot?.[id];
    if (!item || item.until <= s.gameMinutes) return { ok: false, reason: L("Добыча больше недоступна", "The game is no longer available") };
    const ledger = new Ledger(s);
    const { stored } = ledger.put("food",item.kg,[fp.x,fp.y]);
    if (stored <= 1e-8) return { ok: false, reason: L("Нет места для добычи", "There is no room in the stores") };
    const wildlifeLoot = { ...s.wildlifeLoot };
    if (stored >= item.kg - 1e-8) delete wildlifeLoot[id];
    else wildlifeLoot[id] = { ...item, kg: item.kg - stored };
    const detail = L(`Добыча: ${ru.toLowerCase()} · +${massText(stored)}`, `Game: ${en.toLowerCase()} · +${massText(stored)}`);
    return { ok: true, detail, sim: { ...s, stock: { ...ledger.stock }, stores: ledger.stores, wildlifeLoot,
      events: say(s.events,s.gameMinutes,"food",detail,[fp.x,fp.y]) } };
  }
  if (s.wildlifePlayerStrike?.id === fp.residentId && s.wildlifePlayerStrike.ready > s.gameMinutes)
    return { ok: false, reason: L("Восстановление после удара", "Recovering from the last strike") };
  const a = s.wildlife!.find(a => a.id === id)!;
  const hp = (t.hp ?? animalHealth(a.kind)) - (townHunter(s,fp.residentId) ? 29 : 14);
  const strike = { id: fp.residentId, ready: s.gameMinutes + PLAYER_RECOVERY };
  if (hp > 0) {
    const old = s.combatAnimals?.[a.id];
    return { ok: true, detail: L(`Попадание: ${ru.toLowerCase()}`, `Hit: ${en.toLowerCase()}`), sim: { ...s, wildlifePlayerStrike: strike,
      combatAnimals: { ...s.combatAnimals, [id]: { hp, target: ANIMALS[a.kind].hostile ? fp.residentId : undefined,
        phase: ANIMALS[a.kind].hostile ? "charge" : "flee", cooldown: old?.cooldown ?? (ANIMALS[a.kind].hostile ? 0 : 45) } } } };
  }
  const combatAnimals = { ...s.combatAnimals };
  delete combatAnimals[id];
  return { ok: true, detail: L("Зверь повержен. Подберите добычу.", "Animal down. Collect the game."), sim: { ...s,
    wildlife: s.wildlife!.filter(b => b.id !== id), combatAnimals, wildlifePlayerStrike: strike,
    wildlifeTaken: { ...s.wildlifeTaken, [id]: s.gameMinutes + GAME_RESPAWN },
    wildlifeLoot: { ...s.wildlifeLoot, [id]: droppedGame(a,s.gameMinutes) } } };
}
