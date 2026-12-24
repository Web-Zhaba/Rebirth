import { ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import type { SimState } from "./types";
import { isWildlifeGround, wildlifeLineClear, type WildAnimal } from "./wildlife";

type Point = { x: number; y: number };
type CombatGround = Pick<SimState, "wildland" | "buildings">;
export interface CombatTarget extends Point {
  id: number;
  hunter: boolean;
  player?: true;
  hp?: number;
  respond?: boolean;
  prey?: number; // assigned hunter's explicit strike target
}
export interface CombatEncounter {
  hp: number;
  target?: number;
  phase: "charge" | "attack" | "flee" | "cooldown";
  cooldown: number;
}
export type CombatEncounters = Record<number, CombatEncounter>;
export interface CombatAttack {
  animalId: number;
  residentId: number;
  damage: number;
  kind: "animal" | "defense";
}
export interface CombatResult {
  animals: WildAnimal[];
  encounters: CombatEncounters;
  attacks: CombatAttack[];
  defeated: number[];
  fallen: WildAnimal[];
}
interface CombatProfile {
  hp: number;
  damage: number;
  reach: number;
  interval: number;
  speed: number; // metres / game minute
  leash: number;
  courage: number;
}
const predators: Partial<Record<AnimalKind, CombatProfile>> = {
  wolf: { hp: 66, damage: 17, reach: 2.5, interval: 13, speed: 1.24, leash: 93, courage: .26 },
  bear: { hp: 135, damage: 32, reach: 3.2, interval: 17, speed: 1.02, leash: 86, courage: .14 },
  arcticFox: { hp: 30, damage: 8, reach: 1.65, interval: 16, speed: 1.1, leash: 66, courage: .35 },
  fox: { hp: 38, damage: 10, reach: 1.8, interval: 15, speed: 1.21, leash: 70, courage: .34 },
  snowLeopard: { hp: 78, damage: 21, reach: 2.55, interval: 12, speed: 1.38, leash: 100, courage: .24 },
  lion: { hp: 115, damage: 28, reach: 3.05, interval: 13, speed: 1.45, leash: 104, courage: .20 },
  jaguar: { hp: 88, damage: 23, reach: 2.6, interval: 12, speed: 1.43, leash: 91, courage: .22 },
  crocodile: { hp: 115, damage: 31, reach: 3.15, interval: 18, speed: .77, leash: 68, courage: .14 },
};

export function animalHealth(kind: AnimalKind): number {
  return predators[kind]?.hp ?? Math.round(32 + ANIMALS[kind].kg * 7);
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const disengage = (a: WildAnimal): WildAnimal => a.state === "charge" || a.state === "flee" ? { ...a, state:"idle" } : a;
const openLine = wildlifeLineClear;

function move(s: CombatGround, a: WildAnimal, heading: number, step: number, leash: number, state: "charge" | "flee"): WildAnimal {
  if (step < .1) return { ...a, heading, state: "idle" };
  const away = Math.hypot(a.x - a.homeX, a.y - a.homeY);
  for (const fraction of [1, .45]) for (const turn of [0, .48, -.48, .95, -.95, 1.4, -1.4]) {
    const h = heading + turn, length = step * fraction;
    const x = a.x + Math.cos(h) * length, y = a.y + Math.sin(h) * length;
    if (Math.hypot(x - a.homeX, y - a.homeY) > Math.max(leash, away) + .01) continue;
    if (openLine(s, a, { x, y })) return { ...a, heading: h, x, y, state };
  }
  return { ...a, heading, state: "idle" };
}

const CELL = 32;
const cell = (x: number) => Math.floor(x / CELL);
const key = (x: number, y: number) => x + ":" + y;
const HOME_RECOVERY = 45;
const AGGRO_GRACE = 12;
const DEFENSE_REACH = 4;
const HUNTER_REACH = 7;
const SHOT_REACH = 8;

export function combatStep(
  s: CombatGround, animals: readonly WildAnimal[], targets: readonly CombatTarget[],
  previous: Readonly<CombatEncounters>, minutes: number,
): CombatResult {
  const dt = Math.max(0, Math.min(20, minutes));
  const result: CombatResult = { animals: [], encounters: {}, attacks: [], defeated: [], fallen: [] };
  if (!dt) return { ...result, animals: [...animals], encounters: { ...previous } };

  const cells = new Map<string, CombatTarget[]>(), byId = new Map<number, CombatTarget>(), hp = new Map<number, number>();
  for (const t of targets) {
    if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || byId.has(t.id)) continue;
    const health = t.hp ?? 100;
    if (!(health > 0)) continue;
    hp.set(t.id, health);
    byId.set(t.id, t);
    const k = key(cell(t.x), cell(t.y));
    const list = cells.get(k);
    if (list) list.push(t); else cells.set(k, [t]);
  }
  const near = (a: Point, r: number): CombatTarget[] => {
    const list: CombatTarget[] = [];
    for (let j = cell(a.y - r); j <= cell(a.y + r); j++) for (let i = cell(a.x - r); i <= cell(a.x + r); i++) {
      for (const t of cells.get(key(i, j)) ?? []) {
        if ((hp.get(t.id) ?? 0) > 0 && dist(a, t) <= r) list.push(t);
      }
    }
    return list;
  };
  // Each resident can help against one predator per decision, never against every predator simultaneously.
  const defended = new Set<number>();
  const fall = (a: WildAnimal) => { result.defeated.push(a.id); result.fallen.push(a); };
  const shootPrey = (a: WildAnimal, health: number): number => {
    const shooters = near(a, SHOT_REACH)
      .filter(t => t.hunter && t.prey === a.id && !t.player && t.respond !== false && !defended.has(t.id))
      .sort((v, w) => v.id - w.id);
    for (const hunter of shooters) {
      if (!openLine(s, hunter, a)) continue;
      const damage = Math.max(1, Math.round(32 * Math.min(dt, 10) / 10));
      result.attacks.push({ animalId: a.id, residentId: hunter.id, damage, kind: "defense" });
      defended.add(hunter.id);
      health -= damage;
      if (health <= 0) break;
    }
    return health;
  };
  for (const a of animals) {
    const p = predators[a.kind], old = previous[a.id];
    const cooldown = Math.max(0, (old?.cooldown ?? 0) - dt);
    const health = old && !(old.phase === "cooldown" && cooldown === 0)
      ? Math.min(animalHealth(a.kind), old.hp) : animalHealth(a.kind);
    if (health <= 0) { fall(a); continue; }
    if (!p) {
      const remaining = shootPrey(a, health);
      if (remaining <= 0) { fall(a); continue; }
      // Keep using advanceWildlife's roaming/fleeing positions for peaceful creatures.
      result.animals.push(a);
      const time = remaining < health ? HOME_RECOVERY : cooldown;
      if (remaining < animalHealth(a.kind) && time > 0) result.encounters[a.id] = { hp: remaining, phase: "flee", cooldown: time };
      continue;
    }

    if (old?.phase === "cooldown" && cooldown > 0) {
      const remaining = shootPrey(a, health);
      if (remaining <= 0) { fall(a); continue; }
      result.animals.push(disengage(a));
      result.encounters[a.id] = { hp: remaining, phase: "cooldown", cooldown: remaining < health ? HOME_RECOVERY : cooldown };
      continue;
    }

    const notice = ANIMALS[a.kind].notice;
    const leashDistance = Math.hypot(a.x - a.homeX, a.y - a.homeY);
    const enemy = old?.target === undefined ? undefined : byId.get(old.target);
    const followed = enemy && (hp.get(enemy.id) ?? 0) > 0 && dist(a, enemy) <= notice + AGGRO_GRACE
      && Math.hypot(enemy.x - a.homeX, enemy.y - a.homeY) <= p.leash && isWildlifeGround(s, enemy.x, enemy.y)
      ? enemy : undefined;
    const candidates = followed ? [] : near(a, notice).filter(t => Math.hypot(t.x - a.homeX, t.y - a.homeY) <= p.leash);
    candidates.sort((v, w) => dist(v, a) - dist(w, a) || v.id - w.id);
    // Initial aggro requires vision on surveyed dry terrain; existing aggro can navigate around a corner.
    const target = followed ?? candidates.find(t => openLine(s, a, t));
    const fleeing = (old?.phase === "flee" && cooldown > 0) || (health < p.hp * p.courage && !!target);
    if (fleeing || leashDistance > p.leash) {
      const remaining = shootPrey(a, health);
      if (remaining <= 0) { fall(a); continue; }
      const threat = fleeing ? target : undefined;
      const heading = threat ? Math.atan2(a.y - threat.y, a.x - threat.x) : Math.atan2(a.homeY - a.y, a.homeX - a.x);
      const time = old?.phase === "flee" ? cooldown : HOME_RECOVERY;
      if (time <= 0) {
        result.animals.push({ ...a, state: "idle" });
        result.encounters[a.id] = { hp: remaining, phase: "cooldown", cooldown: HOME_RECOVERY };
      } else {
        result.animals.push(move(s, a, heading, Math.min(17, p.speed * dt), p.leash, "flee"));
        result.encounters[a.id] = { hp: remaining, target: threat?.id, phase: "flee", cooldown: time };
      }
      continue;
    }

    if (!target) {
      // A disengaged predator recovers in one bounded cooldown; untouched animals allocate no state.
      result.animals.push(disengage(a));
      if (old && old.phase !== "cooldown" && health < p.hp)
        result.encounters[a.id] = { hp: health, phase: "cooldown", cooldown: HOME_RECOVERY };
      continue;
    }

    const currentHealth = health;
    const heading = Math.atan2(target.y - a.y, target.x - a.x);
    const remaining = dist(a, target);
    let at = a;
    if (remaining > p.reach) {
      at = move(s, a, heading, Math.min(17, p.speed * dt, remaining - p.reach * .65), p.leash, "charge");
    }
    const contact = dist(at, target) <= p.reach && openLine(s, at, target);
    let nextAttack = cooldown;
    if (contact && cooldown === 0) {
      result.attacks.push({ animalId: a.id, residentId: target.id, damage: p.damage, kind: "animal" });
      hp.set(target.id, (hp.get(target.id) ?? 0) - p.damage);
      nextAttack = p.interval;
    }

    let remainingHealth = currentHealth;
    // Defenders close enough to either threatened resident or predator may help, but
    // must also have reach and a clear route to hit. The player opts out of auto-hits.
    const helpers = near(at, SHOT_REACH)
      .filter(t => !defended.has(t.id) && t.respond !== false && (!t.player || t.respond === true)
        && dist(at, t) <= (t.hunter ? t.prey === a.id ? SHOT_REACH : HUNTER_REACH : DEFENSE_REACH))
      .sort((v, w) => Number(w.hunter) - Number(v.hunter) || v.id - w.id);
    for (const helper of helpers) {
      if (!openLine(s, helper, at)) continue;
      const damage = Math.max(1, Math.round((helper.hunter ? helper.prey === a.id ? 32 : 19 : 6) * Math.min(dt, 10) / 10));
      result.attacks.push({ animalId: a.id, residentId: helper.id, damage, kind: "defense" });
      remainingHealth -= damage;
      defended.add(helper.id);
      if (remainingHealth <= 0) break;
    }
    if (remainingHealth <= 0) {
      fall(at);
    } else {
      if ((hp.get(target.id) ?? 0) <= 0) {
        // Do not keep a corpse targeted (or an attack pose) until the next worker tick.
        result.animals.push(disengage(at));
        result.encounters[a.id] = { hp: remainingHealth, phase:"cooldown", cooldown:Math.max(nextAttack, 1) };
      } else {
        const moving = at.x !== a.x || at.y !== a.y;
        result.animals.push({ ...at, state:contact || moving ? "charge" : "idle", ...(contact && { heading: Math.atan2(target.y - at.y, target.x - at.x) }) });
        result.encounters[a.id] = { hp: remainingHealth, target: target.id, phase: contact ? "attack" : "charge", cooldown: nextAttack };
      }
    }
  }
  return result;
}
