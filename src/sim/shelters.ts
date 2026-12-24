import { distToEdge, ROAD_KINDS } from "./roads";
import type { Household, RoadEdge, SimState, TemporaryShelter } from "./types";
import { isWildBarren, isWildForest, isWildOpen, WILD_RADIUS } from "./wildland";
import { CELL_SIZE, pointInPolygon, qkey, segmentsIntersect } from "./zones";

type XY = [number, number];
type ShelterTown = Pick<SimState, "buildings" | "roads" | "zones" | "households" | "wildland">;

export const SHELTER_HALF_WIDTH = 1.55;
export const SHELTER_HALF_DEPTH = 2.05;
export const SHELTER_DRAW_DISTANCE = SHELTER_HALF_DEPTH + 0.6;
const SPACING = 7;
const CLEAR = 3.3;
const MOOD_RADIUS = 42;
const CAMP_LIMIT = 116;
const VERGE = 4;
const MAX_VERGE = 7;

export function shelterPoint(s: TemporaryShelter, u: number, v: number): XY {
  const c = Math.cos(s.angle), t = Math.sin(s.angle);
  return [s.x + c * u - t * v, s.y + t * u + c * v];
}

export function shelterDoor(h: Pick<Household, "shelter"> | undefined): XY | undefined {
  return h?.shelter && shelterPoint(h.shelter, 0, -SHELTER_DRAW_DISTANCE);
}

export function shelterRing(s: TemporaryShelter, margin = 0): XY[] {
  const w = SHELTER_HALF_WIDTH + margin, d = SHELTER_HALF_DEPTH + margin;
  return [shelterPoint(s, -w, -d), shelterPoint(s, w, -d), shelterPoint(s, w, d), shelterPoint(s, -w, d)];
}

const snapshots = new WeakMap<ShelterTown["households"], (TemporaryShelter & { id: number })[]>();
export function temporaryShelters(households: ShelterTown["households"]): (TemporaryShelter & { id: number })[] {
  const cached = snapshots.get(households);
  if (cached) return cached;
  const sites: (TemporaryShelter & { id: number })[] = [];
  for (const h of Object.values(households)) if (h.home === null && h.shelter) sites.push({ id: h.id, ...h.shelter });
  snapshots.set(households, sites);
  return sites;
}

export function shelterSitesChanged(a: ShelterTown["households"], b: ShelterTown["households"]): boolean {
  return a !== b && (Object.values(a).some((h) => h.shelter && h.shelter !== b[h.id]?.shelter)
    || Object.values(b).some((h) => h.shelter && h.shelter !== a[h.id]?.shelter));
}

// A cluster nearby weighs on housed families; a lone shelter farther away has little effect.
export function nearbyShelterMood(shelters: readonly TemporaryShelter[], x: number, y: number): number {
  let load = 0;
  for (const s of shelters) load += Math.max(0, 1 - Math.hypot(s.x - x, s.y - y) / MOOD_RADIUS);
  return load > 0 ? -Math.min(8, 2.5 * load) : 0;
}

const d2 = (ax: number, ay: number, bx: number, by: number): number => (ax - bx) ** 2 + (ay - by) ** 2;

function touches(x: number, y: number, ring: readonly XY[]): boolean {
  if (pointInPolygon(x, y, ring)) return true;
  return ring.some(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    return d2(x, y, ax + t * dx, ay + t * dy) < CLEAR ** 2;
  });
}

function blocksWalk(a: XY, b: XY, ring: readonly XY[]): boolean {
  return pointInPolygon(...a, ring) || pointInPolygon(...b, ring)
    || ring.some((p, i) => segmentsIntersect(a, b, p, ring[(i + 1) % ring.length]));
}

// Without a usable road there is still a small camp; its founding hearth is left clear.
const campSites: XY[] = [];
for (let r = 11; r <= CAMP_LIMIT; r += 7) {
  const n = Math.floor(2 * Math.PI * r / SPACING);
  for (let i = 0; i < n; i++) {
    const a = i * 2 * Math.PI / n + r * 0.08;
    campSites.push([Math.round(r * Math.cos(a) * 10) / 10, Math.round(r * Math.sin(a) * 10) / 10]);
  }
}

interface Verge {
  a: XY;
  dir: XY;
  length: number;
  half: number;
}

const halfWidth = (e: RoadEdge) => Math.max(ROAD_KINDS[e.kind].width, ROAD_KINDS[e.upgrade?.kind ?? e.kind].width) / 2;

function vergeOf(graph: ShelterTown["roads"], edge: RoadEdge): Verge[] {
  if (edge.done < edge.labor || ROAD_KINDS[edge.upgrade?.kind ?? edge.kind].crossesWater || ROAD_KINDS[edge.kind].crossesWater) return [];
  const a = graph.nodes[edge.a], b = graph.nodes[edge.b];
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < CELL_SIZE) return [];
  return [{ a: [a.x, a.y], dir: [(b.x - a.x) / length, (b.y - a.y) / length], length, half: halfWidth(edge) }];
}

function roadsideCandidates(verges: readonly Verge[]): (TemporaryShelter & { verge: Verge; distance: number })[] {
  return verges.flatMap((v) => {
    const n = Math.floor(v.length / CELL_SIZE);
    const [dx, dy] = v.dir;
    const out: (TemporaryShelter & { verge: Verge; distance: number })[] = [];
    for (let i = 0; i < n; i++) {
      const along = (v.length - n * CELL_SIZE) / 2 + (i + 0.5) * CELL_SIZE;
      for (const side of [1, -1]) {
        const d = (v.half + VERGE) * side;
        out.push({ x: v.a[0] + dx * along - dy * d, y: v.a[1] + dy * along + dx * d,
          angle: Math.atan2(dy * side, dx * side), kind: "tent", verge: v, distance: -1 });
      }
    }
    return out;
  });
}

const campKey = (x: number, y: number) => `${x}:${y}`;
const campLocations = new Set(campSites.map(([x, y]) => campKey(x, y)));

// Shelters are not buildings or lots: players can reuse the site for construction.
// Spread new families over finished road verges; keep a safe saved roadside site exactly where it stands.
export function settleShelters<T extends ShelterTown>(s: T): T {
  const families = Object.values(s.households);
  if (!families.some((h) => h.shelter || h.home === null)) return s;
  if (!s.wildland && !Object.keys(s.zones.terrain).length && !families.some((h) => h.shelter)) return s;
  const roads = Object.values(s.roads.edges);
  const verges = roads.flatMap((e) => vergeOf(s.roads, e));
  const obstacles = [...Object.values(s.buildings).map((b) => b.footprint), ...s.zones.fields.map((f) => f.pts)].map((ring) => ({
    ring, x0: Math.min(...ring.map((p) => p[0])), x1: Math.max(...ring.map((p) => p[0])),
    y0: Math.min(...ring.map((p) => p[1])), y1: Math.max(...ring.map((p) => p[1])),
  }));
  const roadBoxes = roads.map((edge) => {
    const a = s.roads.nodes[edge.a], b = s.roads.nodes[edge.b], r = CLEAR + halfWidth(edge) - 1e-8;
    return { edge, r, x0: Math.min(a.x, b.x) - r, x1: Math.max(a.x, b.x) + r, y0: Math.min(a.y, b.y) - r, y1: Math.max(a.y, b.y) + r };
  });
  const kept: TemporaryShelter[] = [];
  let households = s.households;
  const change = (h: Household, shelter?: TemporaryShelter) => {
    if (h.shelter === shelter) return;
    if (households === s.households) households = { ...s.households };
    const next = { ...h };
    if (shelter) next.shelter = shelter;
    else delete next.shelter;
    households[h.id] = next;
  };
  const dry = (x: number, y: number, local = false): boolean => {
    const t = s.zones.terrain[qkey(x, y)];
    if (t) return t.slope <= 10 && (t.land === "meadow" || t.land === "forest" || t.land === "sand" || t.land === "rock");
    if (isWildForest(s.wildland, x, y) || isWildOpen(s.wildland, x, y)) return true;
    if (s.wildland?.open && Math.max(Math.abs(x), Math.abs(y)) <= WILD_RADIUS) {
      // The broad barren mask mixes rock, sand and ice; use actual survey for the shelter footprint.
      return local && isWildBarren(s.wildland, x, y);
    }
    // Beyond the broad survey, a sampled dry verge cell can support a small footprint.
    return local;
  };
  const siteGround = (p: TemporaryShelter) => {
    if (d2(p.x, p.y, 0, 0) < 8 ** 2 || !dry(p.x, p.y)) return false;
    const local = !!s.zones.terrain[qkey(p.x, p.y)];
    return shelterRing(p).every(([x, y]) => dry(x, y, local));
  };
  const fits = ({ x, y }: TemporaryShelter) => !roadBoxes.some((o) => x >= o.x0 && x <= o.x1 && y >= o.y0 && y <= o.y1
    && distToEdge(s.roads, o.edge, x, y) < o.r)
    && !obstacles.some((o) => x >= o.x0 - CLEAR && x <= o.x1 + CLEAR && y >= o.y0 - CLEAR && y <= o.y1 + CLEAR
      && touches(x, y, o.ring));
  const available = (p: TemporaryShelter) => siteGround(p) && fits(p)
    && !kept.some((other) => d2(other.x, other.y, p.x, p.y) < SPACING ** 2);

  const hasFrontage = (p: TemporaryShelter, v: Verge, empty = false) => {
    const [dx, dy] = v.dir;
    const ox = p.x - v.a[0], oy = p.y - v.a[1];
    const along = ox * dx + oy * dy;
    const across = oy * dx - ox * dy;
    if (along < 2 || along > v.length - 2 || Math.abs(across) < v.half + CLEAR - 1e-8 || Math.abs(across) > v.half + MAX_VERGE) return false;
    const side = Math.sign(across);
    // The opening must face the road, with an unobstructed walk across the verge.
    const towardRoad = (Math.sin(p.angle) * dy + Math.cos(p.angle) * dx) * side;
    if (towardRoad < 0.8) return false;
    const edgeX = v.a[0] + dx * along, edgeY = v.a[1] + dy * along;
    const local = !!s.zones.terrain[qkey(p.x, p.y)];
    for (const off of [-0.55, 0, 0.55]) {
      const door = shelterPoint(p, off, -SHELTER_DRAW_DISTANCE);
      const shoulder: XY = [edgeX + dx * off - dy * v.half * side, edgeY + dy * off + dx * v.half * side];
      const road: XY = [edgeX + dx * off, edgeY + dy * off];
      if (!dry(door[0], door[1], local) || !dry(shoulder[0], shoulder[1], local)
        || !dry((door[0] + shoulder[0]) / 2, (door[1] + shoulder[1]) / 2, local)
        || obstacles.some((o) => Math.min(door[0], road[0]) <= o.x1 && Math.max(door[0], road[0]) >= o.x0
          && Math.min(door[1], road[1]) <= o.y1 && Math.max(door[1], road[1]) >= o.y0 && blocksWalk(door, road, o.ring))
        || (!empty && kept.some((h) => d2(p.x, p.y, h.x, h.y) < 12 ** 2 && blocksWalk(door, road, shelterRing(h))))) return false;
    }
    return true;
  };

  const missing: Household[] = [];
  for (const h of families) {
    if (h.home !== null || h.members.length === 0) change(h);
    else if (h.shelter && verges.some((v) => hasFrontage(h.shelter!, v)) && available(h.shelter)) kept.push(h.shelter);
    else missing.push(h);
  }
  if (missing.length === 0) return households === s.households ? s : { ...s, households };

  const candidates = roadsideCandidates(verges).filter((p) => siteGround(p) && fits(p) && hasFrontage(p, p.verge, true));
  // Deterministic farthest-first placement. A single long edge is sampled end to end just like a
  // branched network; an occupied block loses to an empty one rather than taking the next cell.
  const incorporate = (p: TemporaryShelter) => {
    for (const c of candidates) if (c.distance >= 0) c.distance = Math.min(c.distance, d2(c.x, c.y, p.x, p.y));
  };
  for (const c of candidates) c.distance = Infinity;
  for (const p of kept) incorporate(p);
  const needCamp: Household[] = [];
  for (const h of missing) {
    for (;;) {
      let best: typeof candidates[number] | undefined;
      let rank = -Infinity;
      for (const c of candidates) {
        if (c.distance < SPACING ** 2) continue;
        const score = kept.length ? c.distance : -d2(c.x, c.y, 0, 0);
        if (score > rank) { best = c; rank = score; }
      }
      if (!best) { needCamp.push(h); break; }
      best.distance = -1;
      if (!hasFrontage(best, best.verge)) continue;
      const p: TemporaryShelter = { x: best.x, y: best.y, angle: best.angle, kind: h.id % 3 === 0 ? "leanTo" : "tent" };
      kept.push(p);
      incorporate(p);
      change(h, p);
      break;
    }
  }
  // Existing camp shelters only move if they can take a roadside site, or their old site is no longer safe.
  const needSite: Household[] = [];
  for (const h of needCamp) {
    if (h.shelter && campLocations.has(campKey(h.shelter.x, h.shelter.y)) && available(h.shelter)) kept.push(h.shelter);
    else needSite.push(h);
  }
  let i = 0;
  for (const h of needSite) {
    let found: TemporaryShelter | undefined;
    for (; i < campSites.length; i++) {
      const [x, y] = campSites[i];
      const p: TemporaryShelter = { x, y, angle: Math.atan2(-x, y), kind: h.id % 3 === 0 ? "leanTo" : "tent" };
      if (available(p)) { found = p; kept.push(p); i++; break; }
    }
    change(h, found);
  }
  return households === s.households ? s : { ...s, households };
}