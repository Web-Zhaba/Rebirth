import { ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import { BUILDINGS, recipeOf } from "./buildings";
import { lotFront, ageOf } from "./people";
import { advanceWildlife, isWildlifeGround, type WildAnimal } from "./wildlife";
import { wildlifeOutdoorTargets } from "./wildlifeFight";
import type { Building, SimState } from "./types";
import { workHours } from "./levers";
import { calendar } from "./time";

export const HUNT_REACH = 230;
export const HUNT_PHASES = ["search", "stalk", "strike", "carry", "retreat"] as const;
type Phase = typeof HUNT_PHASES[number];
type Point = [number, number];
export interface HuntOuting {
  hunter: number;
  prey: number;
  kind: AnimalKind;
  phase: Phase;
  x: number;
  y: number;
  heading: number;
  until: number;
  cargo?: number;
  drop?: Point;
}
export interface HuntingPost {
  effort: number;
  retry?: number;
  outing?: HuntOuting;
}
export interface HunterView {
  id: number;
  x: number;
  y: number;
  heading: number;
  phase: Phase | "defend" | "fight";
  kind: AnimalKind;
  sex: "m" | "f";
  age: number;
}
const MAX_EFFORT = 38;
// Population recovery is recorded once the common combat system drops the animal.
const DISTANCE_PER_MINUTE = 3.3;
const SHOT_REACH = 8;
const EMPTY_HUNTERS: HunterView[] = [];

export function hunterViews(s: SimState): readonly HunterView[] {
  const out: HunterView[] = [];
  for (const [id, post] of Object.entries(s.hunting ?? {})) {
    const o = post.outing;
    const r = o && s.residents[o.hunter];
    if (!o || !r || r.job !== Number(id) || s.buildings[Number(id)]?.state !== "active") continue;
    if (s.fp?.active && s.fp.residentId === r.id) continue;
    const fighting = s.wildlifeDefense?.[r.id];
    out.push({ id: r.id, x: o.x, y: o.y, heading: fighting?.heading ?? o.heading, phase: fighting?.phase ?? o.phase,
      kind: o.kind, sex: r.sex, age: ageOf(r.born, s.gameMinutes) });
  }
  const occupied = new Set(out.map(h => h.id));
  for (const [k,d] of Object.entries(s.wildlifeDefense ?? {})) {
    const id = Number(k);
    const r = s.residents[id];
    if (!r || occupied.has(id) || (s.fp?.active && s.fp.residentId === id)) continue;
    const kind = s.wildlife?.find(a => a.id === d.beast)?.kind ?? s.wildlifeLoot?.[d.beast]?.kind ?? "wolf";
    out.push({ id, x: d.x, y: d.y, heading: d.heading, phase: d.phase, kind, sex: r.sex, age: ageOf(r.born,s.gameMinutes) });
  }
  return out.length ? out : EMPTY_HUNTERS;
}

export function huntingGround(s: Pick<SimState, "wildlife">, b: Building): boolean {
  const reach = BUILDINGS[b.template].reach ?? HUNT_REACH;
  return !!s.wildlife?.some(a => inReach(b, a, reach));
}

function inReach(b: Building, a: WildAnimal, radius: number): boolean {
  const dx = a.x - b.lot.cx, dy = a.y - b.lot.cy;
  return dx * dx + dy * dy <= radius * radius;
}

function ray(s: SimState, a: Point, b: Point, edge = false): boolean {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const count = Math.ceil(d / 4);
  for (let i = 1; i <= count; i++) {
    // At gates and store doors the real building can sit on a surveyed cell edge.
    if (edge && (i <= 2 || count - i <= 2)) continue;
    const t = i / count;
    if (!isWildlifeGround(s, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) return false;
  }
  return true;
}

// The direct route or a short detour around a wet cell/obstacle; never take an unverified shortcut.
function route(s: SimState, from: Point, to: Point, edge = false): Point | undefined {
  if (ray(s, from, to, edge)) return to;
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const d = Math.hypot(dx, dy);
  if (d <= 1) return;
  for (const offset of [16, -16, 32, -32, 54, -54]) {
    const mid: Point = [from[0] + dx / 2 - dy / d * offset, from[1] + dy / 2 + dx / d * offset];
    if (isWildlifeGround(s, ...mid) && ray(s, from, mid, edge) && ray(s, mid, to, edge)) return mid;
  }
}

function walk(o: HuntOuting, pt: Point, distance: number): HuntOuting {
  const dx = pt[0] - o.x, dy = pt[1] - o.y;
  const d = Math.hypot(dx, dy);
  if (d <= 1e-6) return o;
  const part = Math.min(1, distance / d);
  return { ...o, x: o.x + dx * part, y: o.y + dy * part, heading: Math.atan2(dy, dx) };
}

function minCrew(kind: AnimalKind): number {
  return ANIMALS[kind].hostile ? 2 : 1;
}

interface HuntResult {
  post?: HuntingPost;
  claimed?: number; // pick up one defeated animal, never a living target
  delivery?: { kg: number; kind: AnimalKind; at: Point };
}

export function huntStep(
  s: SimState, b: Building, ids: readonly number[], work: number, minutes: number, reserved: ReadonlySet<number>,
  previous: HuntingPost | undefined, storeAt: () => Point | undefined,
): HuntResult {
  const animals = s.wildlife;
  if (!animals?.length && !previous?.outing) return previous ? { post: previous } : {};
  const rule = recipeOf(b.template);
  if (!rule?.hunting) return {};
  const now = s.gameMinutes;
  if (!ids.length && !previous?.outing) return previous ? { post: previous } : {};
  const prior = previous ?? { effort: 0 };
  const cal = calendar(now);
  const season = (cal.season + ((s.weather.site?.lat ?? 0) < 0 ? 2 : 0)) % 4;
  const eff = work * rule.perHour * (rule.season?.[season] ?? 1);
  const effort = Math.min(MAX_EFFORT, prior.effort + eff);
  const door = lotFront(b);
  let outing = prior.outing;
  if (outing && !ids.includes(outing.hunter)) outing = undefined; // death, reassignment, or the player took over
  const next = (o?: HuntOuting, retry?: number): HuntResult => ({
    post: previous && effort === previous.effort && o === previous.outing && retry === previous.retry
      ? previous : { effort, ...(o && { outing: o }), ...(retry !== undefined && { retry }) },
  });
  if (!outing) {
    if (effort < 0.6 || (prior.retry ?? 0) > now || cal.hour * 60 + cal.minute > workHours(s).end * 60 - 235) return next(undefined, prior.retry);
    const hunter = ids[0];
    if (!hunter) return next();
    const nearby = (animals ?? []).filter(a => inReach(b, a, BUILDINGS[b.template].reach ?? HUNT_REACH) && !reserved.has(a.id) && (s.wildlifeTaken?.[a.id] ?? 0) <= now && effort >= Math.min(5, ANIMALS[a.kind].kg * 0.4) && ids.length >= minCrew(a.kind));
    nearby.sort((a, b) => Number(ANIMALS[a.kind].hostile) - Number(ANIMALS[b.kind].hostile) || Math.hypot(a.x - door[0], a.y - door[1]) - Math.hypot(b.x - door[0], b.y - door[1]));
    for (const a of nearby.slice(0, 7)) {
      if (!route(s, door, [a.x, a.y], true)) continue;
      return next({ hunter, prey: a.id, kind: a.kind, x: door[0], y: door[1], heading: Math.atan2(a.y - door[1], a.x - door[0]), phase: "search", until: now + 135 });
    }
    return next(undefined, now + 40);
  }

  const here: Point = [outing.x, outing.y];
  const abandoned = () => next({ ...outing!, phase: "retreat", until: now + 100 });
  if (outing.phase === "carry" || outing.phase === "retreat") {
    const carrying = outing.phase === "carry";
    const drop = carrying ? outing.drop ?? door : door;
    let at = route(s, here, drop, true);
    // Construction during an outing can invalidate a route. Try home instead of crossing water.
    if (!at && carrying && drop !== door) at = route(s, here, door, true);
    if (!at || now > outing.until) return next(undefined, now + 60);
    const travelled = walk(outing, at, minutes * DISTANCE_PER_MINUTE * (carrying ? 0.78 : 1));
    if (Math.hypot(travelled.x - drop[0], travelled.y - drop[1]) < 0.25 || (at === door && Math.hypot(travelled.x - door[0], travelled.y - door[1]) < 0.25)) {
      return { ...next(undefined, now + 40), ...(carrying && outing.cargo && { delivery: { kind: outing.kind, kg: outing.cargo, at: [travelled.x, travelled.y] } }) };
    }
    return next(travelled);
  }

  const carcass = s.wildlifeLoot?.[outing.prey];
  if (carcass && carcass.until > now) {
    const target: Point = [carcass.x,carcass.y];
    const pt = route(s,here,target);
    if (!pt || now > outing.until + 25) return abandoned();
    const moved = walk(outing,pt,minutes * DISTANCE_PER_MINUTE);
    if (Math.hypot(moved.x - carcass.x, moved.y - carcass.y) > 2) return next({ ...moved, phase: "stalk" });
    const store = storeAt();
    const drop = store && route(s,target,store,true) ? store : door;
    return {
      post: { effort: effort - carcass.kg, outing: { ...moved, phase: "carry", cargo: carcass.kg, drop, until: now + 180 } },
      claimed: carcass.id,
    };
  }
  const prey = animals?.find(a => a.id === outing!.prey);
  if (!prey || (s.wildlifeTaken?.[prey.id] ?? 0) > now || now > outing.until || !inReach(b, prey, HUNT_REACH + 55)) return abandoned();
  const danger = animals?.some(a => a.state === "charge" && Math.hypot(a.x - outing!.x, a.y - outing!.y) < 14);
  if (danger && (s.wildlifeHealth?.[outing.hunter] ?? 100) < 23 && outing.phase !== "strike") return abandoned();
  const distance = Math.hypot(prey.x - outing.x, prey.y - outing.y);
  const pt = route(s, here, [prey.x, prey.y], outing.phase === "search");
  if (!pt) return abandoned();
  if (distance <= SHOT_REACH) return next({ ...outing, phase: "strike", heading: Math.atan2(prey.y - outing.y, prey.x - outing.x) });
  const step = Math.min(distance - SHOT_REACH * 0.55, minutes * DISTANCE_PER_MINUTE);
  const moved = walk(outing, pt, step);
  const close = Math.hypot(prey.x - moved.x, prey.y - moved.y) <= SHOT_REACH;
  return next({ ...moved, phase: close ? "strike" : "stalk" });
}

export function wildlifeStep(s: SimState, outdoors?: readonly { id: number; x: number; y: number }[]): SimState {
  if (!s.wildland || !s.weather.site?.biome) return s;
  // Combat and fleeing share one outdoor sample per tick. Ignore residents
  // killed in that combat, and account for a defender's just-updated position.
  const people = (outdoors ?? (s.wildlife?.length ? wildlifeOutdoorTargets(s) : [])).flatMap<{x: number; y: number}>(t => {
    if (!s.residents[t.id]) return [];
    if (s.fp?.active && s.fp.residentId === t.id) return s.fp.interior ? [] : [s.fp];
    return [s.wildlifeDefense?.[t.id] ?? t];
  });
  const wildlife = advanceWildlife(s, people);
  let wildlifeTaken = s.wildlifeTaken;
  for (const [k, until] of Object.entries(s.wildlifeTaken ?? {})) {
    if (until > s.gameMinutes) continue;
    if (wildlifeTaken === s.wildlifeTaken) wildlifeTaken = { ...wildlifeTaken };
    delete wildlifeTaken![Number(k)];
  }
  let hunting = s.hunting;
  for (const [k, post] of Object.entries(s.hunting ?? {})) {
    const id = Number(k);
    const b = s.buildings[id];
    if (b && recipeOf(b.template)?.hunting && b.state === "active") {
      const o = post.outing;
      const r = o && s.residents[o.hunter];
      if (!o || (r?.job === id && o.until + 720 >= s.gameMinutes)) continue;
      if (hunting === s.hunting) hunting = { ...hunting };
      hunting![id] = { effort: post.effort };
    } else {
      if (hunting === s.hunting) hunting = { ...hunting };
      delete hunting![id];
    }
  }
  const before = s.wildlife;
  const changed = !before || before.length !== wildlife.length || wildlife.some((a, i) => a !== before[i]);
  return changed || hunting !== s.hunting || wildlifeTaken !== s.wildlifeTaken ? { ...s, wildlife, hunting, wildlifeTaken } : s;
}
