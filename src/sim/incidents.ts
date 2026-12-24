import { depotCallsOf, depotReturnsAfter, MAX_DEPOT_RETURN, type DepotCall } from "./fireDepotDuty";
import { validFireDepotRadius } from "./fireDepotRadius";
import type { Evacuee } from "./evacuation";
import { L } from "../i18n";
import { unit } from "../map/life";
import { addChronicle } from "./chronicle";
import { fieldWorkCandidates, fieldWorkReach, nextFieldPatchId } from "./fieldWork";
import { dispatchBuckets, planBuckets, type BucketTrip } from "./bucketCrew";
import { damageBuilding } from "./structureFire";
import { fireDamage, flammable, type FireOrigin, fireGround, isCutter, SPREAD, spread, type BurnTrail } from "./fireSpread";
import { sheetInterval, type WeatherFront } from "./phenomena";
import { say } from "./production";
import { isNum, isRecord, nonNegInt } from "./saveChecks";
import type { SimState } from "./types";
import { TUNING, type WeatherState } from "./weather";
import { wildCandidates, WILD_STEP } from "./wildland";
import { qkey, qpoint, TERRAIN_GRID } from "./zones";

interface Stand {
  x: number;
  y: number;
  buildingId: number; // 0 for woodland outside the reach of a logging crew
  at: number;
}

export interface GroundStrike extends Stand {
  id: number;
}

export interface FirePoint extends Stand {
  hit?: true; // already counted in this incident’s loss report
  structureId?: number; // burning lot, independent of the responding woodcutter
  phase: "smoulder" | "burning";
  intensity: number;
}

// The oldest active tree is also the focus of the alert. Legacy single-tree saves
// are already valid. No nested fire objects are stored when the focus moves.
export interface ForestFire extends FirePoint {
  neighbors?: FirePoint[];
  direction?: number;
  trail?: BurnTrail; // resolved points, including rescued trees, cannot ignite twice
  lost?: number;
  origin?: FireOrigin;
  exposed?: number[]; // including saved roofs, each eligible only once
  damaged?: number;
  priority?: number;
  evacuees?: Evacuee[]; // snapshot only, derived from fire and occupied addresses
  depotCalls?: DepotCall[]; // durable accepted alarms, routes validated anew at each tick
  buckets?: BucketTrip[]; // transient routes, recomputed on the next step
}

const FIRE = {
  dryIgnition: 0.55,
  wetIgnition: 0.4,
  arrival: 20,
  lifetime: 150,
  growth: 0.41,
  rain: 1.25,
  crew: 0.76,
};

function stillStanding(s: SimState, ground: ReturnType<typeof fireGround>, p: Stand): boolean {
  const b = s.buildings[p.buildingId];
  return (!p.buildingId || (isCutter(b) && (p.x - b.lot.cx) ** 2 + (p.y - b.lot.cy) ** 2 <= fieldWorkReach(b) ** 2))
    && ground.valid(p.x, p.y);
}

// Freeze one candidate at the start of the episode. No retries on a late terrain load.
function planStrike(s: SimState, front: WeatherFront): GroundStrike | undefined {
  const site = s.weather.site;
  if (!site || site.biome === "ice") return;
  const seed = site.seed ^ front.start;
  const ground = fireGround(s);
  const gaps = Math.max(1, Math.floor((front.peakEnd - front.peakStart) / sheetInterval));
  const leading = !front.dry && unit(seed, 173) < 0.45;
  const at = leading ? front.peakStart - 3 * TUNING.tickMin
    : front.peakStart + Math.floor(unit(seed, 171) * gaps) * sheetInterval + 2 * TUNING.tickMin;
  let best = 1;
  let target: GroundStrike | undefined;
  function consider(x: number, y: number, buildingId?: number) {
    const score = unit(seed ^ Math.imul(x, 73856093), y);
    if (score >= best || !ground.valid(x, y)) return;
    best = score;
    target = { x, y, buildingId: buildingId ?? ground.owner(x, y), at, id: front.start };
  }
  // Alternate which pool gets first refusal. A large logging industry should not
  // absorb all strikes just because it has more surveyed sample points.
  const wildFirst = unit(seed, 174) < 0.6;
  const woodland = wildCandidates(s.wildland, seed);
  if (wildFirst) for (const [x, y] of woodland) consider(x, y);
  if (!target) {
    for (const b of ground.cutters) {
      for (const [x, y] of fieldWorkCandidates(b)) consider(x, y, b.id);
    }
  }
  if (!target && !wildFirst) for (const [x, y] of woodland) consider(x, y);
  // Offline / legacy towns can still have isolated surveyed forest samples.
  if (!target && !s.wildland) {
    for (const key in s.zones.terrain) {
      if (s.zones.terrain[key].land === "forest") consider(...qpoint(key));
    }
  }
  return target;
}

function impact(s: SimState, strike: GroundStrike): SimState {
  const { pendingStrike: _, ...weather } = s.weather;
  if (!stillStanding(s, fireGround(s), strike)) return { ...s, weather };
  const { x, y, buildingId, at, id } = strike;
  const moisture = weather.surface ?? weather.soil;
  const dry = Math.min(1, Math.max(0, (0.8 - moisture) / 0.5));
  const rain = Math.max(0, 1 - weather.now.precip);
  const chance = dry * rain * (weather.front?.dry ? FIRE.dryIgnition : FIRE.wetIgnition);
  if (weather.snowpack > 0.005 || weather.now.snow || unit(weather.site!.seed ^ id, 172) >= chance) {
    return { ...s, weather: { ...weather, strike } };
  }
  const fire: ForestFire = {
    x, y, buildingId, at, phase: "smoulder", intensity: 0.22 + 0.13 * dry,
    direction: weather.front!.direction, origin: { x, y, at },
  };
  const text = buildingId
    ? L("Молния попала в дерево. На делянке тлеет ствол.", "Lightning struck a tree. The trunk is smouldering.")
    : L("Молния подожгла дерево в диком лесу.", "Lightning set a tree on fire in the wild forest.");
  return dispatchBuckets({ ...s, weather: { ...weather, strike, fire }, events: say(s.events, at, "clearing", text, [x, y]) });
}

type Response = number | ReadonlyMap<number, number>;

function burn(s: SimState, fire: ForestFire, response: Response, buckets: BucketTrip[]): SimState {
  const calls = depotCallsOf(buckets);
  const returning = depotReturnsAfter(s, fire.depotCalls, calls, fire.buckets);
  const w = returning || s.weather.depotReturns ? { ...s.weather, depotReturns: returning } : s.weather;
  const { neighbors, trail: past, lost: losses, direction: previous, origin, exposed: priorIds, damaged: damage, priority, buckets: _routes, depotCalls: _orders, ...primary } = fire;
  const points = neighbors ? [primary, ...neighbors] : [primary];
  const beforeDamage = s;
  const ground = fireGround(s, points);
  const direction = w.front?.direction ?? previous ?? 0;
  const living: FirePoint[] = [];
  const water = new Map<number, number>();
  const treeWater = new Map<string, number>();
  for (const t of buckets) {
    const delivered = t.water * (t.arrival === undefined ? 1 : Math.max(0, Math.min(1, (s.gameMinutes - t.arrival) / TUNING.tickMin)));
    if (!t.structureId && t.call) {
      const k = qkey(t.call.x, t.call.y);
      treeWater.set(k, (treeWater.get(k) ?? 0) + delivered);
    } else water.set(t.structureId, (water.get(t.structureId) ?? 0) + delivered);
  }
  const source = origin ?? { x: primary.x, y: primary.y, at: primary.at };
  const exposed = priorIds?.slice() ?? [];
  for (const p of points) if (p.structureId && !exposed.includes(p.structureId)) exposed.push(p.structureId);
  let damaged = damage ?? 0;
  let trail = past ?? [];
  function retire(p: FirePoint) {
    if (p.structureId) return;
    if (trail === past) trail = trail.slice();
    trail.push([p.x, p.y]);
  }
  const h = TUNING.tickMin / 60;
  const fuel = 1 - (w.surface ?? w.soil);
  const rain = FIRE.rain * w.now.precip * h;
  let lost = losses ?? 0;
  let patches = s.fieldPatches;
  let nextId = 0;
  let helped = false;
  // A logging crew works on forest stands only. Roofs require water.
  const loads = new Map<number, number>();
  const crewKey = (id: number) => typeof response === "number" ? 0 : id;
  for (const p of points) {
    if (p.structureId || !p.buildingId || s.gameMinutes - p.at <= FIRE.arrival) continue;
    const key = crewKey(p.buildingId);
    loads.set(key, (loads.get(key) ?? 0) + 1);
  }
  for (const p of points) {
    const { x, y, buildingId, structureId } = p;
    const b = structureId ? s.buildings[structureId] : undefined;
    if (structureId ? !flammable(b) || b.lot.cx !== x || b.lot.cy !== y : !stillStanding(beforeDamage, ground, p)) {
      retire(p);
      continue;
    }
    const age = s.gameMinutes - p.at;
    let crew = 0;
    if (!structureId && buildingId && age > FIRE.arrival && w.fireResponse !== false) {
      const hours = typeof response === "number" ? response : response.get(buildingId) ?? 0;
      const served = loads.get(crewKey(buildingId)) ?? 0;
      if (hours > 0 && served > 0) {
        crew = FIRE.crew * hours / served;
        helped = true;
      }
    }
    const doused = structureId ? water.get(structureId) ?? 0 : treeWater.get(qkey(x, y)) ?? 0;
    const intensity = p.intensity + FIRE.growth * fuel * h - rain - crew - doused;
    if (intensity <= 0 || w.now.snow || w.snowpack > 0.005) {
      retire(p);
      continue;
    }
    if (structureId && b) {
      s = damageBuilding(s, structureId, fireDamage(b, intensity));
      if (!p.hit) damaged++;
      if (s.buildings[structureId].state !== "active" || intensity >= 1 || age >= FIRE.lifetime) continue;
    } else if (intensity >= 1 || age >= FIRE.lifetime) {
      if (patches === s.fieldPatches) {
        patches = patches.slice();
        nextId = nextFieldPatchId(patches);
      }
      patches.push({
        id: nextId++, kind: "forestry", x, y, buildingId, at: s.gameMinutes, burned: true,
        r: SPREAD.radius, phase: "depleted", progress: 0,
      });
      lost++;
      retire(p);
      continue;
    }
    living.push({ ...p, ...(structureId && { hit: true as const }), intensity, phase: age >= FIRE.arrival ? "burning" : "smoulder" });
  }
  if (living.length) {
    spread(s, ground, living, trail, direction, source, exposed);
    // A damaged logging camp loses its crew, not the fire burning around it.
    if (s.buildings !== beforeDamage.buildings) {
      for (const point of living) if (point.buildingId && !isCutter(s.buildings[point.buildingId])) point.buildingId = 0;
    }
    const next: ForestFire = { ...living[0], direction, origin: source };
    if (damaged) next.damaged = damaged;
    if (priority && living.some(p => p.structureId === priority)) next.priority = priority;
    if (calls.length) next.depotCalls = calls;
    if (buckets.length) next.buckets = buckets;
    if (exposed.length) next.exposed = exposed;
    if (living.length > 1) next.neighbors = living.slice(1);
    if (trail.length) next.trail = trail;
    if (lost) next.lost = lost;
    const updated = { ...s, fieldPatches: patches, weather: { ...w, fire: next } };
    const newRoof = exposed.length > (priorIds?.length ?? 0);
    const resolved = points.some(p => p.structureId && !living.some(q => q.structureId === p.structureId));
    const released = calls.some(c => !living.some(p => (p.structureId ?? 0) === c.structureId && p.x === c.x && p.y === c.y));
    return newRoof || resolved || released ? dispatchBuckets(updated) : updated;
  }
  // One event and chronicle entry per incident, even for a whole grove.
  const { fire: _, ...lastWeather } = w;
  const returns = depotReturnsAfter({ ...s, weather: w }, calls, [], buckets);
  const weather = returns || w.depotReturns ? { ...lastWeather, depotReturns: returns } : lastWeather;
  const area = lost * WILD_STEP ** 2;
  const text = lost || damaged ? L(
    `Пожар закончился. Выгорело леса: ${area} м². Повреждено зданий: ${damaged}.`,
    `The fire ended. Woodland burned: ${area} m². Buildings damaged: ${damaged}.`)
    : exposed.length ? L("Огонь на крышах погас. Здания уцелели.", "The roof fires are out. The buildings survived.")
    : helped ? L("Лесорубы потушили огонь и спасли деревья.", "The woodcutters saved the trees.")
    : rain > 0 ? L("Дождь погасил огонь в лесу.", "Rain put out the forest fire.")
    : L("Огонь в лесу погас.", "The forest fire died out.");
  return {
    ...s, weather, fieldPatches: patches,
    events: say(s.events, s.gameMinutes, "clearing", text, [fire.x, fire.y]),
    chronicle: addChronicle(s.chronicle, s.gameMinutes, "forestFire", `${text} (${fire.x}, ${fire.y})`),
  };
}

// The calm path does not construct an index, allocate lists or visit terrain.
export function incidentStep(s: SimState, crew: Response = 0, buckets?: BucketTrip[]): SimState {
  if (s.weather.depotReturns?.some(r => r.until <= s.gameMinutes)) {
    s = { ...s, weather: { ...s.weather, depotReturns: depotReturnsAfter(s) } };
  }
  const w = s.weather;
  if (!w.site) return s;
  const front = w.front?.kind === "thunderstorm" ? w.front : undefined;
  if ((w.strike && w.strike.id !== front?.start) || (w.pendingStrike && w.pendingStrike.id !== front?.start)) {
    const { strike: _, pendingStrike: __, ...weather } = w;
    s = { ...s, weather };
  }
  if (w.fire) return burn(s, w.fire, crew, buckets ?? planBuckets(s));
  if (!front || s.weather.strike) return s;
  const pending = s.weather.pendingStrike;
  if (pending) return pending.at <= s.gameMinutes ? impact(s, pending) : s;
  if (front.start !== s.gameMinutes) return s;
  const pendingStrike = planStrike(s, front);
  return pendingStrike ? { ...s, weather: { ...s.weather, pendingStrike } } : s;
}

const coordinate = (v: unknown): v is number => isNum(v) && v % TERRAIN_GRID === 0 && Math.abs(v) <= 1e6;
function readStand(v: unknown): Stand | undefined {
  if (!isRecord(v) || !nonNegInt(v.at) || !nonNegInt(v.buildingId)) return;
  const { x, y, buildingId, at } = v;
  if (!coordinate(x) || !coordinate(y)) return;
  return { x, y, buildingId, at };
}

function readPoint(v: unknown, minute: number): FirePoint | undefined {
  if (!isRecord(v)) return;
  const structure = v.structureId;
  if (structure !== undefined && (!nonNegInt(structure) || !structure)) return;
  const p = structure && isNum(v.x) && isNum(v.y) && Math.max(Math.abs(v.x), Math.abs(v.y)) <= 1e6 &&
    nonNegInt(v.at) && nonNegInt(v.buildingId)
    ? { x: v.x, y: v.y, at: v.at, buildingId: 0, structureId: structure }
    : structure ? undefined : readStand(v);
  if (!p || !isRecord(v) || p.at > minute || minute - p.at >= FIRE.lifetime) return;
  if ((v.phase !== "smoulder" && v.phase !== "burning") || !isNum(v.intensity) || v.intensity <= 0 || v.intensity >= 1) return;
  return { ...p, ...(structure && v.hit === true ? { hit: true as const } : {}), phase: v.phase, intensity: v.intensity };
}

function readFire(v: unknown, minute: number): ForestFire | undefined {
  const fire: ForestFire | undefined = readPoint(v, minute);
  if (!fire || !isRecord(v)) return;
  if (isNum(v.direction) && v.direction >= 0 && v.direction <= Math.PI * 2) fire.direction = v.direction;
  const o = v.origin;
  if (isRecord(o) && coordinate(o.x) && coordinate(o.y) && nonNegInt(o.at) && o.at <= fire.at)
    fire.origin = { x: o.x, y: o.y, at: o.at };
  const ids = new Set<number>();
  const used = new Set<string>();
  function accept(p: FirePoint) {
    if (p.structureId) {
      if (ids.size >= SPREAD.structures || ids.has(p.structureId)) return false;
      ids.add(p.structureId);
    } else {
      const key = qkey(p.x, p.y);
      if (used.has(key)) return false;
      used.add(key);
    }
    return true;
  }
  accept(fire);
  if (Array.isArray(v.neighbors)) {
    for (const raw of v.neighbors.slice(0, SPREAD.active - 1)) {
      const p = readPoint(raw, minute);
      if (!p || !accept(p)) continue;
      (fire.neighbors ??= []).push(p);
    }
  }
  if (Array.isArray(v.depotCalls)) {
    const live = [fire, ...(fire.neighbors ?? [])], residents = new Set<number>();
    for (const c of v.depotCalls.slice(0, 24)) {
      if (!isRecord(c) || !nonNegInt(c.residentId) || !c.residentId || residents.has(c.residentId) || !nonNegInt(c.depotId) || !c.depotId
        || !nonNegInt(c.structureId) || !isNum(c.x) || !isNum(c.y) || !nonNegInt(c.sent) || c.sent > minute
        || !validFireDepotRadius(c.limit)) continue;
      const sent = c.sent;
      if (c.readyAt !== undefined && (!isNum(c.readyAt) || c.readyAt < sent || c.readyAt > sent + MAX_DEPOT_RETURN)) continue;
      if (!live.some(p => p.x === c.x && p.y === c.y && (p.structureId ?? 0) === c.structureId && p.at <= sent)) continue;
      residents.add(c.residentId);
      (fire.depotCalls ??= []).push({ residentId: c.residentId, depotId: c.depotId, x: c.x, y: c.y, structureId: c.structureId, sent: c.sent, limit: c.limit, ...(isNum(c.readyAt) && { readyAt: c.readyAt }) });
    }
  }
  if (nonNegInt(v.priority) && ids.has(v.priority)) fire.priority = v.priority;
  const exposed = new Set<number>();
  if (Array.isArray(v.exposed)) for (const id of v.exposed.slice(0, SPREAD.structures)) {
    if (nonNegInt(id) && id && (ids.has(id) || ids.size < SPREAD.structures)) {
      ids.add(id);
      exposed.add(id);
    }
  }
  for (const id of ids) exposed.add(id);
  if (exposed.size) fire.exposed = [...exposed];
  if (nonNegInt(v.damaged) && v.damaged && exposed.size) fire.damaged = Math.min(v.damaged, exposed.size);
  if (Array.isArray(v.trail)) {
    for (const pair of v.trail.slice(0, SPREAD.total - used.size)) {
      if (!Array.isArray(pair) || !coordinate(pair[0]) || !coordinate(pair[1]) || used.has(qkey(pair[0], pair[1]))) continue;
      used.add(qkey(pair[0], pair[1]));
      (fire.trail ??= []).push([pair[0], pair[1]]);
    }
  }
  if (nonNegInt(v.lost) && v.lost && fire.trail) fire.lost = Math.min(v.lost, fire.trail.length);
  return fire;
}

// Reject malformed or stale records individually. Never replay a strike whose cue has already passed.
export function parseIncidents(raw: Record<string, unknown>, minute: number, front?: WeatherFront): Pick<WeatherState, "fireResponse" | "fire" | "strike" | "pendingStrike" | "depotReturns"> {
  const out: ReturnType<typeof parseIncidents> = {};
  if (typeof raw.fireResponse === "boolean") out.fireResponse = raw.fireResponse;
  if (Array.isArray(raw.depotReturns)) {
    const seen = new Set<number>();
    for (const r of raw.depotReturns.slice(0, 96)) {
      if (!isRecord(r) || !nonNegInt(r.residentId) || !r.residentId || seen.has(r.residentId) || !nonNegInt(r.depotId) || !r.depotId
        || !isNum(r.until) || r.until <= minute || r.until > minute + MAX_DEPOT_RETURN) continue;
      seen.add(r.residentId);
      (out.depotReturns ??= []).push({ residentId: r.residentId, depotId: r.depotId, until: r.until });
    }
  }
  const fire = readFire(raw.fire, minute);
  if (fire) out.fire = fire;
  if (front?.kind !== "thunderstorm") return out;
  for (const key of ["strike", "pendingStrike"] as const) {
    const v = raw[key];
    const stand = readStand(v);
    if (!stand || !isRecord(v) || v.id !== front.start || stand.at < front.start || stand.at >= front.peakEnd) continue;
    if (key === "strike" ? stand.at > minute : stand.at <= minute || out.fire) continue;
    out[key] = { ...stand, id: front.start };
    break;
  }
  return out;
}
