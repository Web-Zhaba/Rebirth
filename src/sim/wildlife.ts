import { ANIMALS, BIOME_ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import type { SimState } from "./types";
import { isWildBarren, isWildForest, isWildOpen, WILD_RADIUS, WILD_STEP } from "./wildland";
import { pointInPolygon, segmentsIntersect } from "./zones";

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
  // 43 is coprime to this 24?24 grid. A fixed traversal makes animal IDs stable.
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

// Check the full traversed segment, not just its end. Footprint edges also
// block very narrow buildings that could fall between ground samples.
export function wildlifeLineClear(s: GroundWorld, from: Point, to: Point, spacing = 0.75): boolean {
  const count = Math.max(1, Math.ceil(Math.hypot(to.x-from.x,to.y-from.y) / spacing));
  for (let j=1; j<=count; j++) {
    const t=j/count;
    if (!dry(s,from.x+(to.x-from.x)*t,from.y+(to.y-from.y)*t)) return false;
  }
  const byCell=obstacles(s.buildings), seen=new Set<Structure>();
  const a: [number,number]=[from.x,from.y], b: [number,number]=[to.x,to.y];
  for(let y=Math.max(-MAX_CELL,cell(Math.min(from.y,to.y))); y<=Math.min(MAX_CELL,cell(Math.max(from.y,to.y))); y++){
    for(let x=Math.max(-MAX_CELL,cell(Math.min(from.x,to.x))); x<=Math.min(MAX_CELL,cell(Math.max(from.x,to.x))); x++){
      for(const structure of byCell.get(bucket(x,y)) ?? []) {
        if(seen.has(structure)) continue;
        seen.add(structure);
        const ring=structure.footprint;
        if(pointInPolygon(to.x,to.y,ring)) return false;
        for(let i=0,j=ring.length-1;i<ring.length;j=i++)
          if(segmentsIntersect(a,b,ring[j],ring[i])) return false;
      }
    }
  }
  return true;
}

const homeDistance = (a: WildAnimal, p: Point = a) => Math.hypot(p.x-a.homeX,p.y-a.homeY);
const distanceSquared = (a: Point, b: Point) => (a.x-b.x)**2 + (a.y-b.y)**2;
function move(s: GroundWorld, a: WildAnimal, heading: number, step: number, state: AnimalState): WildAnimal {
  // A frightened animal may already be outside its ordinary home range. It
  // can still take inward steps and gradually return after the threat leaves.
  const limit = Math.max(61,homeDistance(a));
  for (const turn of [0, 0.62, -0.62, 1.24, -1.24]) {
    const h = heading + turn;
    const x = a.x + Math.cos(h) * step;
    const y = a.y + Math.sin(h) * step;
    if (homeDistance(a,{x,y}) > limit) continue;
    if (wildlifeLineClear(s,a,{x,y},3)) return { ...a, x, y, heading: h, state };
  }
  return { ...a, heading, state: "idle" };
}

function flee(s: GroundWorld,a: WildAnimal, threat: Point): WildAnimal {
  const spec = ANIMALS[a.kind], heading=Math.atan2(a.y-threat.y,a.x-threat.x);
  const oldDistance = distanceSquared(a,threat);
  const extended = Math.max(61+spec.notice*2,homeDistance(a));
  // Prefer escape routes within the extended home range, but never let an
  // invisible leash freeze prey facing a pursuing resident. If no such
  // route is safe, escape farther only over surveyed dry terrain.
  const find = (limit: number) => {
    for(const fraction of [1,.5,.25]) for(const turn of [0,.62,-.62,1.24,-1.24,Math.PI/2,-Math.PI/2]){
      const h=heading+turn, step=spec.speed*fraction;
      const x=a.x+Math.cos(h)*step, y=a.y+Math.sin(h)*step;
      if(homeDistance(a,{x,y})>limit || distanceSquared({x,y},threat)<=oldDistance+1e-6) continue;
      if(wildlifeLineClear(s,a,{x,y})) return {...a,x,y,heading:h,state:"flee" as const};
    }
  };
  return find(extended) ?? find(Infinity) ?? {...a,heading,state:"idle"};
}

function nearbyPeople(points: readonly Point[]): Map<string,Point[]> {
  const index=new Map<string,Point[]>();
  for(const p of points){
    if(!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const k=cell(p.x)+":"+cell(p.y), list=index.get(k);
    if(list) list.push(p); else index.set(k,[p]);
  }
  return index;
}

function nearestPerson(index: Map<string,Point[]>,a: WildAnimal,range: number): Point | undefined {
  let nearest: Point | undefined, best=range*range;
  for(let y=cell(a.y-range);y<=cell(a.y+range);y++) for(let x=cell(a.x-range);x<=cell(a.x+range);x++){
    for(const p of index.get(x+":"+y) ?? []){
      const d=distanceSquared(a,p);
      if(d<best){nearest=p;best=d;}
    }
  }
  return nearest;
}

export function advanceWildlife(s: WildlifeWorld, people: readonly Point[] = []): WildAnimal[] {
  const site = s.weather.site;
  if (!s.wildland || !site?.biome) return [];
  const pair = BIOME_ANIMALS[site.biome];
  const old = new Map(s.wildlife?.map(a => [a.id, a]));
  const peopleByCell=nearbyPeople(people);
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
    const intruder = spec.hostile ? undefined : nearestPerson(peopleByCell,a,spec.notice);
    if (intruder) {
      out.push(flee(s,a,intruder));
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
