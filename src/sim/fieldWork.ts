import { isCleared } from "./clearing";
import { makeIdentityCache } from "./memo";
import { BUILDINGS } from "./buildings";
import {
  FIELD_WORK_PROFILES,
  isSpotClearOfTown,
  type ClearOpts,
  type FieldWorkFpProfile,
  type FieldWorkProfile,
  type FieldWorkSlot,
  type FieldWorkStats,
  type FieldWorkTransport,
} from "./fieldWorkProfiles";
import { DAY_MIN } from "./time";
import type { Building, FieldPatch, FieldPatchPhase, FieldWorkKind, SimState } from "./types";
import { SIGNS } from "./weatherSigns";
import { qkey, qpoint } from "./zones";

export {
  FIELD_WORK_PROFILES,
  isSpotClearOfTown,
  type ClearOpts,
  type FieldWorkFpProfile,
  type FieldWorkProfile,
  type FieldWorkSlot,
  type FieldWorkStats,
  type FieldWorkTransport,
};

const GOLDEN_ANGLE = 2.399963229728653;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const round2 = (v: number): number => Math.round(v * 100) / 100;

function hash2d(x: number, y: number): number {
  let h = (Math.imul(Math.round(x), 73856093) ^ Math.imul(Math.round(y), 19349663)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Returns the field-work kind configured on `b`'s template, or undefined. */
export function fieldWorkKindOf(b: Pick<Building, "template"> | undefined): FieldWorkKind | undefined {
  return b ? BUILDINGS[b.template]?.fieldWork : undefined;
}

/** Returns true when `b` is an active field-work building (e.g. woodcutter, fisher). */
export function isFieldWorkBuilding(b: Building | undefined): b is Building {
  return !!b && b.state === "active" && !!fieldWorkKindOf(b);
}

/** Returns the profile for `b`'s field-work kind, or null when `b` has none. */
export function fieldWorkProfileOf(b: Pick<Building, "template"> | undefined): FieldWorkProfile | null {
  const kind = fieldWorkKindOf(b);
  return kind ? FIELD_WORK_PROFILES[kind] : null;
}

/** Action radius in metres of a field-work building. */
export function fieldWorkReach(b: Pick<Building, "template">): number {
  const p = fieldWorkProfileOf(b);
  return BUILDINGS[b.template]?.reach ?? p?.defaultReach ?? 150;
}

/** Deterministic patch radius in `[min, min + span]` m for coordinates `(x, y)`. */
export function patchRadiusFor(profile: Pick<FieldWorkProfile, "patchRadiusMin" | "patchRadiusSpan">, x: number, y: number): number {
  return round2(profile.patchRadiusMin + ((hash2d(x, y) % 1001) / 1000) * profile.patchRadiusSpan);
}

/** Deterministic candidate patch centres around a field-work building, snapped to `TERRAIN_GRID`. */
export function fieldWorkCandidates(b: Pick<Building, "template" | "lot">): [number, number][] {
  const profile = fieldWorkProfileOf(b);
  if (!profile) return [];
  const reach = fieldWorkReach(b);
  const minR = Math.min(profile.minRadius, reach * 0.5);
  const maxR = Math.max(minR + 6, reach - profile.radiusMargin);
  const out: [number, number][] = [];
  const seen = new Set<string>();
  const n = profile.candidateCount;
  for (let i = 0; i < n; i++) {
    const r = minR + (maxR - minR) * Math.sqrt((i + 0.5) / n);
    const angle = i * GOLDEN_ANGLE;
    const rawX = b.lot.cx + Math.cos(angle) * r;
    const rawY = b.lot.cy + Math.sin(angle) * r;
    const k = qkey(rawX, rawY);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(qpoint(k));
  }
  return out;
}

/** Unique terrain keys around active/building field-work buildings that are not sampled yet. */
export function pendingFieldWorkKeys(sim: Pick<SimState, "buildings" | "zones">): string[] {
  const keys = new Set<string>();
  for (const b of Object.values(sim.buildings)) {
    if (b.state !== "active" && b.state !== "building") continue;
    if (!fieldWorkKindOf(b)) continue;
    for (const [x, y] of fieldWorkCandidates(b)) {
      const k = qkey(x, y);
      if (!sim.zones.terrain[k]) keys.add(k);
    }
  }
  return [...keys];
}

type SpotState = Pick<SimState, "roads" | "buildings" | "zones" | "clearings">;
type SpotEntry = { template: string; cx: number; cy: number; points: [number, number][] };
type SpotLayout = { signature: string; byLot: WeakMap<Building["lot"], SpotEntry> };
// A weak owner only scopes storage: equality of the geometry, not object identity,
// decides reuse. Neither old worlds nor demolished workplaces are retained.
const spotLayouts = new WeakMap<SimState["zones"]["fields"], SpotLayout>();

function spotLayout(sim: SpotState):SpotLayout {
  // The exact inputs of isSpotClearOfTown. Do not rely on zones.rev: it does not
  // cover buildings or every road edit. Keep terrain, site caps and live patches out.
  const signature = JSON.stringify([
    Object.values(sim.roads.edges).map(e => {
      const a = sim.roads.nodes[e.a], z = sim.roads.nodes[e.b];
      return [e.kind, a.x, a.y, z.x, z.y];
    }),
    Object.values(sim.buildings).map(({ lot }) => [lot.cx, lot.cy, lot.angle, lot.w, lot.d]),
    sim.zones.fields.map(f => f.pts), sim.clearings.filter(isCleared).map(c => c.pts),
  ]);
  let layout = spotLayouts.get(sim.zones.fields);
  if (!layout || layout.signature !== signature) {
    layout = { signature, byLot: new WeakMap() };
    spotLayouts.set(sim.zones.fields, layout);
  }
  return layout;
}
// Inside a production call the physical roads, lots, cleared paths and fields
// are fixed; only live field patches change. The caller creates a fresh scope
// per call and never carries it across a command or a geometry edit.
export type FieldWorkScope=()=>SpotLayout;
export function fieldWorkScope(sim:SpotState):FieldWorkScope {
  let layout:SpotLayout|undefined;
  return ()=>layout??=spotLayout(sim);
}
function clearCandidates(sim: SpotState, b: Pick<Building,"lot"|"template">,profile:FieldWorkProfile,scope?:FieldWorkScope):[number,number][] {
  const layout=scope?scope():spotLayout(sim);
  const { cx, cy } = b.lot;
  const entry = layout.byLot.get(b.lot);
  if (entry && entry.template === b.template && entry.cx === cx && entry.cy === cy) return entry.points;
  const points = fieldWorkCandidates(b).filter(([x, y]) => profile.isClearSpot(sim, x, y));
  layout.byLot.set(b.lot, { template: b.template, cx, cy, points });
  return points;
}


/** Candidate spots around `b` that pass town-clearance and terrain checks (when sampled). */
export function validFieldSpots(
  sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings">,
  b: Pick<Building, "template" | "lot" | "site">,
  scope?:FieldWorkScope,
): [number, number][] {
  const profile = fieldWorkProfileOf(b);
  if (!profile) return [];
  const clear = clearCandidates(sim, b, profile,scope);
  const hasTerrain = clear.some(([x, y]) => Boolean(sim.zones.terrain[qkey(x, y)]));
  const spots = hasTerrain ? clear.filter(([x, y]) => profile.isTerrainSpot(sim, x, y)) : clear.slice(0, profile.fallbackSpotCap(b));
  // Public callers receive independent coordinates, not writable aliases into the cache.
  return spots.map(([x, y]) => [x, y]);
}

/** Live field-work stats and yield factor for a field-work building. */
export function fieldWorkStats(
  sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings" | "fieldPatches">,
  b: Pick<Building, "id" | "template" | "lot" | "site">,
  scope?:FieldWorkScope,
): FieldWorkStats {
  const profile = fieldWorkProfileOf(b);
  const kind: FieldWorkKind = profile?.kind ?? "forestry";
  let depleted = 0;
  let recovering = 0;
  let immature = 0;
  for (const p of sim.fieldPatches) {
    if (p.buildingId !== b.id || p.kind !== kind) continue;
    if (p.phase === "depleted") {
      depleted++;
      immature += 1;
    } else {
      recovering++;
      immature += Math.max(0, 1 - p.progress);
    }
  }
  if (depleted === 0 && recovering === 0) {
    return {
      kind,
      depleted: 0,
      recovering: 0,
      totalSpots: 0,
      healthShare: 1,
      yieldFactor: profile ? profile.yieldFactor(1) : 1,
    };
  }
  const totalSpots = Math.max(12, validFieldSpots(sim, b,scope).length, depleted + recovering);
  const healthShare = clamp(1 - immature / totalSpots, 0, 1);
  return {
    kind,
    depleted,
    recovering,
    totalSpots,
    healthShare,
    yieldFactor: profile ? profile.yieldFactor(healthShare) : 1,
  };
}

/** Production yield multiplier from the health of `b`'s surrounding field patches. */
export function fieldWorkYieldFactor(
  sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings" | "fieldPatches">,
  b: Pick<Building, "id" | "template" | "lot" | "site">,
  scope?:FieldWorkScope,
): number {
  return fieldWorkStats(sim, b,scope).yieldFactor;
}

export const nextFieldPatchId = (patches: readonly FieldPatch[]): number =>
  patches.reduce((m, p) => Math.max(m, p.id), 0) + 1;

/** True when any existing patch of `kind` overlaps `(x, y)`. */
export function isOccupiedByFieldPatch(
  patches: readonly FieldPatch[],
  kind: FieldWorkKind,
  x: number,
  y: number,
  patchRadius = FIELD_WORK_PROFILES[kind].patchRadius,
  pad = FIELD_WORK_PROFILES[kind].overlapPad,
): boolean {
  for (const p of patches) {
    if (p.kind !== kind) continue;
    const minDist = ((p.r + patchRadius) * 0.5) * pad;
    const dx = p.x - x, dy = p.y - y;
    if (dx * dx + dy * dy < minDist * minDist) return true;
  }
  return false;
}

type ExtractionState = Pick<SimState, "roads" | "buildings" | "zones" | "clearings" | "fieldPatches" | "weather">;

function overlapsFire(profile: FieldWorkProfile, x: number, y: number, radius: number, point: { x: number; y: number }): boolean {
  const minDist = 0.5 * (radius + patchRadiusFor(profile, point.x, point.y)) * profile.overlapPad;
  return (x - point.x) ** 2 + (y - point.y) ** 2 < minDist ** 2;
}

/** Automatic felling, walking crews and first-person work all respect the same reserved stands. */
function freeSpot(sim: ExtractionState, profile: FieldWorkProfile, x: number, y: number): boolean {
  const reserved = sim.weather.fire ?? sim.weather.pendingStrike;
  if (reserved && profile.kind === "forestry") {
    const radius = patchRadiusFor(profile, x, y);
    if (overlapsFire(profile, x, y, radius, reserved)) return false;
    const neighbors = sim.weather.fire?.neighbors;
    if (neighbors) for (const point of neighbors) if (overlapsFire(profile, x, y, radius, point)) return false;
  }
  return !isOccupiedByFieldPatch(sim.fieldPatches, profile.kind, x, y);
}

export function fireDuty(w: SimState["weather"], buildingId: number): boolean {
  if (buildingId <= 0 || !w.fire || w.fireResponse === false) return false;
  return w.fire.buildingId === buildingId || !!w.fire.neighbors?.some((point) => point.buildingId === buildingId);
}

/** Picks the next unoccupied valid spot for `b`, either nearest to `near` or expanding outward organically. */
export function pickExtractSpot(
  sim: ExtractionState,
  b: Pick<Building, "template" | "lot" | "site">,
  near?: [number, number],
  scope?:FieldWorkScope,
): [number, number] | null {
  const profile = fieldWorkProfileOf(b);
  if (!profile) return null;
  const free = validFieldSpots(sim, b,scope).filter(([x, y]) => freeSpot(sim, profile, x, y));
  if (free.length === 0) return null;
  let best = free[0];
  let bestScore = Infinity;
  for (const pt of free) {
    const score = near
      ? Math.hypot(pt[0] - near[0], pt[1] - near[1])
      : Math.hypot(pt[0] - b.lot.cx, pt[1] - b.lot.cy) + (hash2d(pt[0], pt[1]) % 17);
    if (score < bestScore) {
      bestScore = score;
      best = pt;
    }
  }
  return best;
}

/** Nearest unoccupied valid spot of `b` within `maxDist` of `(x, y)`. */
export function nearestFreshSpot(
  sim: ExtractionState,
  b: Pick<Building, "template" | "lot" | "site">,
  x: number,
  y: number,
  maxDist = 28,
): [number, number] | null {
  const profile = fieldWorkProfileOf(b);
  if (!profile) return null;
  let best: [number, number] | null = null;
  let bestD = maxDist;
  for (const pt of validFieldSpots(sim, b)) {
    if (!freeSpot(sim, profile, pt[0], pt[1])) continue;
    const d = Math.hypot(pt[0] - x, pt[1] - y);
    if (d <= bestD) {
      bestD = d;
      best = pt;
    }
  }
  return best;
}

/** Nearest existing field patch (optionally filtered by kind, phase, buildingId) within `maxDist` of `(x, y)`. */
export function nearestFieldPatch(
  patches: readonly FieldPatch[],
  x: number,
  y: number,
  maxDist: number,
  opts?: { kind?: FieldWorkKind; phase?: FieldPatchPhase; buildingId?: number },
): { patch: FieldPatch; dist: number } | null {
  let best: { patch: FieldPatch; dist: number } | null = null;
  for (const patch of patches) {
    if (opts?.kind && patch.kind !== opts.kind) continue;
    if (opts?.phase && patch.phase !== opts.phase) continue;
    if (opts?.buildingId !== undefined && patch.buildingId !== opts.buildingId) continue;
    const dist = Math.hypot(patch.x - x, patch.y - y);
    if (dist <= maxDist && (!best || dist < best.dist)) {
      best = { patch, dist };
    }
  }
  return best;
}

/** Depletes/extracts a patch around `(x, y)` belonging to `buildingId`, snapping to the nearest fresh spot if available. */
export function extractPatchAt(
  sim: SimState,
  buildingId: number,
  x: number,
  y: number,
): { fieldPatches: FieldPatch[]; patch: FieldPatch } | null {
  const b = sim.buildings[buildingId];
  const profile = isFieldWorkBuilding(b) ? fieldWorkProfileOf(b) : null;
  if (!b || !profile) return null;
  const reach = fieldWorkReach(b);
  if (Math.hypot(x - b.lot.cx, y - b.lot.cy) > reach + 4) return null;

  let spot = nearestFreshSpot(sim, b, x, y, Math.max(28, profile.fp.extractSearchMax + 4));
  if (!spot) {
    const snapped = qpoint(qkey(x, y));
    if (
      Math.hypot(snapped[0] - b.lot.cx, snapped[1] - b.lot.cy) <= reach &&
      profile.isClearSpot(sim, snapped[0], snapped[1]) &&
      freeSpot(sim, profile, snapped[0], snapped[1])
    ) {
      const info = sim.zones.terrain[qkey(snapped[0], snapped[1])];
      if (!info || profile.isTerrainSpot(sim, snapped[0], snapped[1])) {
        spot = snapped;
      }
    }
  }
  if (!spot) return null;

  const patch: FieldPatch = {
    id: nextFieldPatchId(sim.fieldPatches),
    kind: profile.kind,
    buildingId,
    x: spot[0],
    y: spot[1],
    r: patchRadiusFor(profile, spot[0], spot[1]),
    phase: "depleted",
    progress: 0,
    at: sim.gameMinutes,
  };
  return { fieldPatches: [...sim.fieldPatches, patch], patch };
}

/** Tends an existing `"depleted"` patch `patchId`, turning it into `"recovering"`. */
export function tendPatch(
  sim: SimState,
  patchId: number,
  initialProgress = 0.08,
): { fieldPatches: FieldPatch[]; patch: FieldPatch } | null {
  const idx = sim.fieldPatches.findIndex((p) => p.id === patchId && p.phase === "depleted");
  if (idx < 0) return null;
  const nextPatch: FieldPatch = {
    ...sim.fieldPatches[idx],
    phase: "recovering",
    progress: round2(clamp(initialProgress, 0.05, 0.4)),
    at: sim.gameMinutes,
  };
  const fieldPatches = sim.fieldPatches.slice();
  fieldPatches[idx] = nextPatch;
  return { fieldPatches, patch: nextPatch };
}

/** Advances automatic extraction (as units accumulate) and tending (by crew work hours) for `b`. */
export function advanceFieldWork(
  sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings" | "weather" | "gameMinutes">,
  b: Building,
  unitsMade: number,
  workHours: number,
  patches: FieldPatch[],
  accMap: Record<number, { extract: number; tend: number }>,
  scope?:FieldWorkScope,
): { fieldPatches: FieldPatch[]; accMap: Record<number, { extract: number; tend: number }> } {
  const profile = isFieldWorkBuilding(b) ? fieldWorkProfileOf(b) : null;
  if (!profile) return { fieldPatches: patches, accMap };
  const prev = accMap[b.id] ?? { extract: 0, tend: 0 };
  let extractAcc = prev.extract + Math.max(0, unitsMade);
  let tendAcc = prev.tend;
  let nextPatches = patches;
  let nextId = nextFieldPatchId(nextPatches);

  while (extractAcc >= profile.unitsPerPatch) {
    const spot = pickExtractSpot({ ...sim, fieldPatches: nextPatches }, b,undefined,scope);
    if (!spot) {
      extractAcc = profile.unitsPerPatch;
      break;
    }
    if (nextPatches === patches) nextPatches = patches.slice();
    nextPatches.push({
      id: nextId++,
      kind: profile.kind,
      buildingId: b.id,
      x: spot[0],
      y: spot[1],
      r: patchRadiusFor(profile, spot[0], spot[1]),
      phase: "depleted",
      progress: 0,
      at: sim.gameMinutes,
    });
    extractAcc -= profile.unitsPerPatch;
  }

  const depletedIndices: number[] = [];
  for (let i = 0; i < nextPatches.length; i++) {
    if (nextPatches[i].buildingId === b.id && nextPatches[i].kind === profile.kind && nextPatches[i].phase === "depleted") {
      depletedIndices.push(i);
    }
  }
  if (depletedIndices.length > 0 && workHours > 0) {
    tendAcc += workHours * profile.tendRate(depletedIndices.length, sim.weather);
    depletedIndices.sort((a, c) => nextPatches[a].at - nextPatches[c].at || nextPatches[a].id - nextPatches[c].id);
    while (tendAcc >= profile.tendHours && depletedIndices.length > 0) {
      const idx = depletedIndices.shift()!;
      if (nextPatches === patches) nextPatches = patches.slice();
      nextPatches[idx] = {
        ...nextPatches[idx],
        phase: "recovering",
        progress: 0.08,
        at: sim.gameMinutes,
      };
      tendAcc -= profile.tendHours;
    }
  }

  const nextExtract = round2(extractAcc);
  const nextTend = round2(tendAcc);
  if (nextExtract === prev.extract && nextTend === prev.tend && nextPatches === patches) {
    return { fieldPatches: patches, accMap };
  }
  return {
    fieldPatches: nextPatches,
    accMap: { ...accMap, [b.id]: { extract: nextExtract, tend: nextTend } },
  };
}

/** Daily patch recovery and natural recovery of orphaned depleted patches. */
export function dailyFieldWork(
  sim: Pick<SimState, "fieldPatches" | "buildings" | "weather" | "gameMinutes">,
): FieldPatch[] {
  if (sim.fieldPatches.length === 0) return sim.fieldPatches;
  let changed = false;
  const out: FieldPatch[] = [];
  for (const p of sim.fieldPatches) {
    const profile = FIELD_WORK_PROFILES[p.kind];
    if (p.phase === "recovering") {
      changed = true;
      const g = round2(p.progress + profile.dailyStep(sim));
      if (g < 1) out.push({ ...p, progress: g });
    } else if (
      !isFieldWorkBuilding(sim.buildings[p.buildingId]) &&
      sim.gameMinutes - p.at >= profile.naturalRecoverDays * DAY_MIN
    ) {
      changed = true;
      out.push({ ...p, phase: "recovering", progress: profile.naturalInitialProgress, at: sim.gameMinutes });
    } else {
      out.push(p);
    }
  }
  return changed ? out : sim.fieldPatches;
}

/** Removes any field patches overlapped by roads, buildings, fields, or finished clearings (per profile rules). */
export function pruneFieldPatches(
  sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings" | "fieldPatches">,
): FieldPatch[] {
  if (sim.fieldPatches.length === 0) return sim.fieldPatches;
  const kept = sim.fieldPatches.filter((p) => FIELD_WORK_PROFILES[p.kind].keepPatch(sim, p));
  return kept.length === sim.fieldPatches.length ? sim.fieldPatches : kept;
}

/** Assigns crew slots of a field-work building between the yard, tending depleted patches, and extracting fresh spots. */
export function fieldWorkWorkerAssignments(
  sim: Pick<SimState, "roads" | "buildings" | "zones" | "clearings" | "fieldPatches" | "weather">,
  b: Building,
  workerCount: number,
): FieldWorkSlot[] {
  const profile = fieldWorkProfileOf(b);
  if (!profile || workerCount <= 0) return [];
  const fire = sim.weather.fire;
  if (fire && profile.kind === "forestry" && fireDuty(sim.weather, b.id)) {
    const targets = [fire, ...(fire.neighbors ?? [])].filter((point) => point.buildingId === b.id);
    return Array.from({ length: workerCount }, (_, i) => {
      const angle = 2 * Math.PI * i / workerCount;
      const point = targets[i % targets.length];
      return { kind: "tend", at: [point.x + 5 * Math.cos(angle), point.y + 5 * Math.sin(angle)], transport: "walk" };
    });
  }
  const depleted = sim.fieldPatches
    .filter((p) => p.buildingId === b.id && p.kind === profile.kind && p.phase === "depleted")
    .sort((p, q) => p.at - q.at || p.id - q.id);
  const freshSpots = validFieldSpots(sim, b).filter(([x, y]) => freeSpot(sim, profile, x, y));
  return profile.assignWorkers(sim, b, workerCount, depleted, freshSpots);
}

const hasFishing = makeIdentityCache((buildings: SimState["buildings"]) =>
  Object.values(buildings).some((b) => isFieldWorkBuilding(b) && fieldWorkKindOf(b) === "fishing"));

/** Signature of field patches and seasonal ice state used to decide when visual life trips/rests must rebuild. */
export function fieldWorkSig(sim: Pick<SimState, "fieldPatches" | "buildings" | "weather">): string {
  let depleted = 0;
  let depletedIds = 0;
  for (const p of sim.fieldPatches) {
    if (p.phase === "depleted") {
      depleted++;
      depletedIds = (depletedIds * 31 + p.id) | 0;
    }
  }
  const ice = hasFishing(sim.buildings) && sim.weather.ice > SIGNS.iceAbove ? 1 : 0;
  const { fire, pendingStrike, fireResponse } = sim.weather;
  // Only reservations and assignments move workers. Intensity changes every tick.
  let incident = pendingStrike ? `reserved:${pendingStrike.id}` : "";
  if (fire) {
    incident = `fire:${fireResponse !== false}:${fire.buildingId},${fire.x},${fire.y}`;
    if (fire.neighbors) for (const p of fire.neighbors) incident += `:${p.buildingId},${p.x},${p.y}`;
  }
  return `${sim.fieldPatches.length}:${depleted}:${depletedIds}:${ice}:${incident}`;
}
