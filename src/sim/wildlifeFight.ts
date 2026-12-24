import { L } from "../i18n";
import { ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import { recipeOf } from "./buildings";
import { syncFirstPerson } from "./firstPerson";
import { computeLife, lifeLayoutChanged, type LifeData } from "./life";
import { fieldWorkSig } from "./fieldWork";
import { placeAt, standAt, type Trip } from "../map/life";
import { ageOf, fullName, isAdultAge, killResident } from "./people";
import { say } from "./production";
import { Ledger } from "./storage";
import { dayOf, DAY_MIN, START_MINUTE_OF_DAY } from "./time";
import type { SimState } from "./types";
import { massText } from "./units";
import { animalHealth, combatStep, type CombatTarget } from "./wildlifeCombat";
import { isWildlifeGround, wildlifeLineClear, type WildAnimal } from "./wildlife";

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

const route = wildlifeLineClear;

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

// Reuse the same daily walk/rest plan as the figures on screen: an indoor
// resident must never materialize outside their house when a predator arrives.
// Local towns advance in an interleaved tick. Keep the existing daily-plan
// invalidation per immutable road graph instead of evicting every other
// town on each wildlife step. Obsolete topologies are weakly held.
type PlannedLife = { state: SimState; life: LifeData; walks: Map<number, Trip[]>; field: string };
const plans = new WeakMap<SimState["roads"], PlannedLife>();
function planFor(s: SimState) {
  let planned = plans.get(s.roads);
  const prev = planned?.state, day = dayOf(s.gameMinutes), field = fieldWorkSig(s);
  const rosterChanged = !prev || (prev.residents !== s.residents && (
    Object.keys(prev.residents).length !== Object.keys(s.residents).length || Object.values(s.residents).some(r => {
      const old = prev.residents[r.id];
      return !old || old.job !== r.job || old.household !== r.household || old.inClass !== r.inClass;
    })));
  const homesChanged = !prev || (prev.households !== s.households && Object.values(s.households).some(h => {
    const old = prev.households[h.id];
    return !old || old.home !== h.home || old.shelter !== h.shelter;
  }));
  if (!planned || !prev || planned.life.day !== day || prev.levers !== s.levers || prev.incoming !== s.incoming ||
      prev.wildland !== s.wildland || prev.zones.terrain !== s.zones.terrain || rosterChanged || homesChanged || field !== planned.field || lifeLayoutChanged(prev,s)) {
    const life = computeLife(s, day);
    const walks = new Map<number, Trip[]>();
    for (const w of life.trips) if (w.who !== undefined) {
      const list = walks.get(w.who);
      if (list) list.push(w); else walks.set(w.who,[w]);
    }
    planned = { state:s, life, walks, field };
    plans.set(s.roads, planned);
  }
  return planned;
}

export function wildlifeOutdoorTargets(s: SimState): CombatTarget[] {
  const out: CombatTarget[] = [];
  const occupied = new Set<number>();
  if (s.fp?.active) {
    const { residentId: id, x, y } = s.fp;
    occupied.add(id);
    if (!s.fp.interior && s.residents[id]) out.push({ id, x, y, hunter: townHunter(s,id), player:true, respond:false, hp:hpOf(s,id) });
  }
  for (const [k,p] of Object.entries(s.hunting ?? {})) {
    const o = p.outing;
    const r = o && s.residents[o.hunter];
    if (!o || !r || occupied.has(r.id) || r.job !== Number(k) || s.buildings[Number(k)]?.state !== "active") continue;
    occupied.add(r.id);
    out.push({ id:r.id, x:o.x, y:o.y, hunter:true, hp:hpOf(s,r.id), ...(o.phase === "strike" && { prey:o.prey }) });
  }
  // Alerted villagers already drawn in the world keep their actual fight
  // position, not a scheduled doorway position. Ignore stale/dead beasts.
  const beasts = new Set((s.wildlife ?? []).map(a => a.id));
  for (const [k,d] of Object.entries(s.wildlifeDefense ?? {})) {
    const id = Number(k);
    if (!s.residents[id] || occupied.has(id) || !beasts.has(d.beast) ||
        !["charge","attack"].includes(s.combatAnimals?.[d.beast]?.phase ?? "") || !isWildlifeGround(s,d.x,d.y)) continue;
    occupied.add(id);
    out.push({id,x:d.x,y:d.y,hunter:townHunter(s,id),hp:hpOf(s,id)});
  }
  const { life, walks } = planFor(s), minute = s.gameMinutes + START_MINUTE_OF_DAY;
  for (const r of life.rests) {
    if (!s.residents[r.who] || occupied.has(r.who)) continue;
    const trips = walks.get(r.who) ?? [];
    const active = trips.map(w => ({ w, pose:placeAt(w,minute) })).find(w => w.pose);
    if (active?.w.kind === "boat") continue;
    const stand = active?.pose ?? standAt(r,trips,minute);
    if (!stand || ("boat" in stand && stand.boat)) continue;
    const [x,y] = stand.at;
    if (!isWildlifeGround(s,x,y)) continue;
    out.push({ id:r.who, x, y, hunter:townHunter(s,r.who), hp:hpOf(s,r.who) });
  }
  return out;
}

function participants(s: SimState, animals: readonly WildAnimal[], minutes: number, outdoors: readonly CombatTarget[]): {
  targets: CombatTarget[]; defenders: Record<number, WildlifeDefense>;
} {
  const preds = animals.filter(a => ANIMALS[a.kind].hostile && !["flee","cooldown"].includes(s.combatAnimals?.[a.id]?.phase ?? ""));
  const active = new Set<number>();
  for (const [k,p] of Object.entries(s.hunting ?? {})) {
    const r = p.outing && s.residents[p.outing.hunter];
    if (r && r.job === Number(k) && s.buildings[Number(k)]?.state === "active") active.add(r.id);
  }
  const targets = outdoors.filter(t => t.player || active.has(t.id));
  const defenders: Record<number, WildlifeDefense> = {};
  if (!preds.length) return { targets, defenders };
  const possible = outdoors.filter(t => !t.player && !active.has(t.id) && isAdultAge(ageOf(s.residents[t.id].born,s.gameMinutes)));
  const ambient = possible.filter(t => preds.some(a => d2(a,t) <= (VILLAGER_REACH+20)**2));
  const all = [...targets,...ambient];
  const ambushed = new Set(preds.filter(a => all.some(t =>
    (s.combatAnimals?.[a.id]?.target === t.id || d2(a,t) <= ANIMALS[a.kind].notice**2) && route(s,a,t))).map(a=>a.id));
  for (const r of ambient) {
    const old = s.wildlifeDefense?.[r.id];
    const at = old && isWildlifeGround(s,old.x,old.y) ? old : r;
    let best: WildAnimal | undefined, range = VILLAGER_REACH**2;
    for (const a of preds) {
      if (!ambushed.has(a.id)) continue;
      const dd = d2(at,a);
      if (dd <= range && route(s,at,a)) { range=dd; best=a; }
    }
    if (best) {
      const home = old ? { x:old.homeX,y:old.homeY } : r;
      const next = advanceDefender(s,at,best,Math.min(20,minutes*1.7));
      defenders[r.id] = { ...next, heading:Math.atan2(best.y-next.y,best.x-next.x), homeX:home.x, homeY:home.y, beast:best.id, phase:"defend" };
      targets.push({ ...r,...next });
    } else targets.push(r);
  }
  return { targets, defenders };
}
export function droppedGame(a: WildAnimal, now: number): WildlifeLoot {
  return { id: a.id, kind: a.kind, x: a.x, y: a.y, heading: a.heading, kg: ANIMALS[a.kind].kg, until: now + LOOT_LIFE };
}

export function wildlifeFightStep(s: SimState, minutes: number, outdoors: readonly CombatTarget[] = wildlifeOutdoorTargets(s)): SimState {
  if (!s.wildlife && !s.wildlifeLoot && !s.wildlifeHealth) return s;
  const animals = s.wildlife ?? [];
  const { targets, defenders } = participants(s, animals, minutes, outdoors);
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

export function playerWildlife(s: SimState, id: number, action: FightFocus["action"], land?: (kg:number,at:[number,number])=>number): { ok: true; sim: SimState; detail: string } | { ok: false; reason: string } {
  const fp = s.fp;
  if (!fp?.active || !s.residents[fp.residentId]) return { ok: false, reason: L("Нет управляемого жителя", "No controlled resident") };
  if (fp.interior) return { ok: false, reason: L("Сначала выйдите из дома.", "Leave the house first.") };
  const t = wildlifeFocus(s,fp);
  if (!t || t.id !== id || t.action !== action) return { ok: false, reason: L("Цель больше не перед вами", "The target is no longer in reach") };
  const [ru,en] = ANIMALS[t.kind].name;
  if (action === "collect") {
    const item = s.wildlifeLoot?.[id];
    if (!item || item.until <= s.gameMinutes) return { ok: false, reason: L("Добыча больше недоступна", "The game is no longer available") };
    const ledger = land ? null : new Ledger(s);
    const stored = land ? land(item.kg,[fp.x,fp.y]) : ledger!.put("food",item.kg,[fp.x,fp.y]).stored;
    if (stored <= 1e-8) return { ok: false, reason: L("Нет места для добычи", "There is no room in the stores") };
    const wildlifeLoot = { ...s.wildlifeLoot };
    if (stored >= item.kg - 1e-8) delete wildlifeLoot[id];
    else wildlifeLoot[id] = { ...item, kg: item.kg - stored };
    const detail = L(`Добыча: ${ru.toLowerCase()} · +${massText(stored)}`, `Game: ${en.toLowerCase()} · +${massText(stored)}`);
    return { ok: true, detail, sim: { ...s, ...(ledger && {stock:ledger.stock,stores:ledger.stores}), wildlifeLoot,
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
