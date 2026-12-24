import { ANIMALS, BIOME_ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import type { SimState } from "./types";
import { isWildBarren, isWildForest, isWildOpen, WILD_RADIUS, WILD_STEP } from "./wildland";
import { pointInPolygon } from "./zones";

const SECTOR = 192;
const ACROSS = 8;
const SAMPLES = SECTOR / WILD_STEP;
const SLOT_COUNT = ACROSS * ACROSS;
type AnimalState = "idle" | "roam" | "flee" | "charge";
export interface WildAnimal {
  id: number;
  kind: AnimalKind;
  x: number;
  y: number;
  heading: number; // radians counterclockwise, east = 0
  homeX: number;
  homeY: number;
  state: AnimalState;
}
type Point = { x: number; y: number };
type GroundWorld = Pick<SimState, "wildland" | "buildings">;
type WildlifeWorld = Pick<SimState, "wildland" | "buildings" | "weather" | "gameMinutes"> & {
  wildlife?: readonly WildAnimal[];
  wildlifeTaken?: Record<number, number>;
  combatAnimals?: SimState["combatAnimals"];
};

function hash(i: number): number {
  i = Math.imul(i ^ (i >>> 16), 0x7feb352d);
  i = Math.imul(i ^ (i >>> 15), 0x846ca68b);
  return (i ^ (i >>> 16)) >>> 0;
}
const angle = (n: number) => n / 2 ** 32 * 2 * Math.PI;
function dry(s: GroundWorld, x: number, y: number): boolean {
  return isWildForest(s.wildland, x, y) || isWildOpen(s.wildland, x, y) || isWildBarren(s.wildland, x, y);
}

const GROUND_CELL = 32;
const MAX_CELL = Math.ceil(WILD_RADIUS / GROUND_CELL);
type Structure = SimState["buildings"][number];
const staticObstacles = new WeakMap<GroundWorld["buildings"], Map<number, Structure[]>>();
const cell = (m: number) => Math.floor(m / GROUND_CELL);
const bucket = (x: number, y: number) => (y + MAX_CELL) * (2 * MAX_CELL + 1) + x + MAX_CELL;

function obstacles(buildings: GroundWorld["buildings"]): Map<number, Structure[]> {
  const cached = staticObstacles.get(buildings);
  if (cached) return cached;
  const byCell = new Map<number, Structure[]>();
  for (const b of Object.values(buildings)) {
    if (b.footprint.length < 3) continue;
    const minX = Math.max(-MAX_CELL, Math.min(...b.footprint.map(p => cell(p[0]))));
    const maxX = Math.min(MAX_CELL, Math.max(...b.footprint.map(p => cell(p[0]))));
    const minY = Math.max(-MAX_CELL, Math.min(...b.footprint.map(p => cell(p[1]))));
    const maxY = Math.min(MAX_CELL, Math.max(...b.footprint.map(p => cell(p[1]))));
    for (let y=minY; y<=maxY; y++) for (let x=minX; x<=maxX; x++) {
      const k = bucket(x,y);
      const old = byCell.get(k);
      if (old) old.push(b); else byCell.set(k,[b]);
    }
  }
  staticObstacles.set(buildings,byCell);
  return byCell;
}

export function isWildlifeGround(s: GroundWorld, x: number, y: number): boolean {
  if (!dry(s, x, y)) return false;
  return !obstacles(s.buildings).get(bucket(cell(x),cell(y)))?.some(b => pointInPolygon(x,y,b.footprint));
}

function habitatScore(s: GroundWorld, kind: AnimalKind, x: number, y: number): number {
  const habitat = ANIMALS[kind].habitat;
  if (habitat === "woods") return isWildForest(s.wildland, x, y) ? 2 : 1;
  if (habitat === "open") return isWildForest(s.wildland, x, y) ? 1 : 2;
  if (habitat === "shore") return isWildOpen(s.wildland, x, y)
    && [[16, 0], [-16, 0], [0, 16], [0, -16]].some(([dx, dy]) => !dry(s, x + dx, y + dy))
    && Math.max(Math.abs(x), Math.abs(y)) < 744 ? 2 : 1;
  return 2;
}

function spawn(s: GroundWorld, seed: number, id: number, kind: AnimalKind): WildAnimal | undefined {
  const cell = id - 1;
  const left = (cell % ACROSS - ACROSS / 2) * SECTOR;
  const bottom = (Math.floor(cell / ACROSS) - ACROSS / 2) * SECTOR;
  const start = hash(seed ^ Math.imul(id, 3919)) % (SAMPLES * SAMPLES);
  // 43 is coprime to this 24×24 grid. A fixed traversal makes animal IDs stable.
  let fallback: WildAnimal | undefined;
  for (let j = 0; j < 72; j++) {
    const index = (start + j * 43) % (SAMPLES * SAMPLES);
    const x = left + (index % SAMPLES) * WILD_STEP;
    const y = bottom + Math.floor(index / SAMPLES) * WILD_STEP;
    if (Math.hypot(x, y) < 33 || !isWildlifeGround(s, x, y)) continue;
    const animal: WildAnimal = { id, kind, x, y, homeX: x, homeY: y, heading: angle(hash(start + id)), state: "idle" };
    if (habitatScore(s, kind, x, y) === 2) return animal;
    fallback ??= animal;
  }
  return fallback;
}

function move(s: GroundWorld, a: WildAnimal, heading: number, step: number, state: AnimalState): WildAnimal {
  for (const turn of [0, 0.62, -0.62, 1.24, -1.24]) {
    const h = heading + turn;
    const x = a.x + Math.cos(h) * step;
    const y = a.y + Math.sin(h) * step;
    if (Math.hypot(x - a.homeX, y - a.homeY) > 61) continue;
    const steps = Math.ceil(step / 3);
    let passable = true;
    for (let j = 1; j <= steps; j++) {
      if (!isWildlifeGround(s, a.x + (x - a.x) * j / steps, a.y + (y - a.y) * j / steps)) {
        passable = false;
        break;
      }
    }
    if (passable) return { ...a, x, y, heading: h, state };
  }
  return { ...a, heading, state: "idle" };
}

export function advanceWildlife(s: WildlifeWorld, hunters: readonly Point[] = []): WildAnimal[] {
  const site = s.weather.site;
  if (!s.wildland || !site?.biome) return [];
  const pair = BIOME_ANIMALS[site.biome];
  const old = new Map(s.wildlife?.map(a => [a.id, a]));
  const tick = Math.floor(s.gameMinutes / 10);
  const out: WildAnimal[] = [];
  for (let id = 1; id <= SLOT_COUNT; id++) {
    if ((s.wildlifeTaken?.[id] ?? -1) > s.gameMinutes) continue;
    const kind = pair[((id - 1) + Math.floor((id - 1) / ACROSS)) % 2];
    let a = old.get(id);
    if (!a || a.kind !== kind || !isWildlifeGround(s, a.x, a.y)) {
      // Retry empty terrain sparsely; never reuse an old animal after a habitat change.
      if (s.wildlife && !a && tick % 36 !== id % 36
          && !Object.hasOwn(s.wildlifeTaken ?? {}, id)) continue;
      a = spawn(s, site.seed, id, kind);
      if (a) out.push(a);
      continue;
    }
    if (ANIMALS[kind].hostile && s.combatAnimals?.[id]) { out.push(a); continue; }
    const spec = ANIMALS[kind];
    let intruder: Point | undefined;
    let distance: number = spec.notice;
    for (const h of hunters) {
      const d = Math.hypot(a.x - h.x, a.y - h.y);
      if (d < distance) { intruder = h; distance = d; }
    }
    if (intruder && !spec.hostile) {
      const toward = Math.atan2(intruder.y - a.y, intruder.x - a.x);
      out.push(move(s, a, toward + Math.PI, spec.speed, "flee"));
    } else {
      const n = hash(site.seed ^ Math.imul(id, 4597) ^ tick);
      const idleChance = kind === "crocodile" || kind === "hare" ? 7 : kind === "lion" ? 6 : 4;
      if (n % 10 < idleChance) { out.push(a.state === "idle" ? a : { ...a, state: "idle" }); continue; }
      const heading = Math.hypot(a.x - a.homeX, a.y - a.homeY) > 34
        ? Math.atan2(a.homeY - a.y, a.homeX - a.x)
        : a.heading + (angle(n) - Math.PI) * 0.52;
      out.push(move(s, a, heading, spec.speed * 0.30, "roam"));
    }
  }
  return out;
}

export function restoreWildlife(raw: unknown): WildAnimal[] | undefined {
  if (!Array.isArray(raw)) return;
  const found = new Set<number>();
  const out: WildAnimal[] = [];
  for (const a of raw.slice(0, SLOT_COUNT)) {
    if (!a || !Number.isInteger(a.id) || a.id < 1 || a.id > SLOT_COUNT || found.has(a.id)
        || !Object.hasOwn(ANIMALS, a.kind) || !["idle", "roam", "flee", "charge"].includes(a.state)
        || ![a.x, a.y, a.homeX, a.homeY].every(value => Number.isFinite(value) && Math.abs(value) <= ACROSS / 2 * SECTOR)
        || !Number.isFinite(a.heading)) continue;
    found.add(a.id);
    out.push({ id: a.id, kind: a.kind, x: a.x, y: a.y, heading: a.heading,
      homeX: a.homeX, homeY: a.homeY, state: a.state });
  }
  return out;
}
