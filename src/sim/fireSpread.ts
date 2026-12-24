import { BUILDINGS } from "./buildings";
import { unit } from "../map/life";
import { FIELD_WORK_PROFILES, fieldWorkKindOf, fieldWorkReach, isFieldWorkBuilding, isOccupiedByFieldPatch, isSpotClearOfTown } from "./fieldWork";
import type { FirePoint } from "./incidents";
import type { Building, SimState } from "./types";
import { isWildForest, WILD_STEP } from "./wildland";
import { CELL_SIZE, qkey } from "./zones";

// Tree stands are sampled on the same lattice as the wildland map. An incident is
// bounded both in live drawables and in total area even after older trees burn out.
export const SPREAD = {
  active: 96, total: 512, newPerTick: 16, interval: 20,
  duration: 18 * 60, range: 320, structures: 12, emberReach: 20, roofReach: 18,
  radius: 4, camp: 12, wetLimit: 0.62, rainLimit: 0.55,
};

const offsets = Array.from({ length: 8 }, (_, i) => {
  const x = Math.round(Math.cos(i * Math.PI / 4));
  const y = Math.round(Math.sin(i * Math.PI / 4));
  const distance = Math.hypot(x, y);
  return { dx: x * WILD_STEP, dy: y * WILD_STEP, nx: x / distance, ny: y / distance, distance };
});

// Relative ignition, ember output and damage per ten minutes at full heat.
const MATERIAL = {
  wood:  { catch: 1,    emit: 1,    damage: 14 },
  mixed: { catch: 0.62, emit: 0.72, damage: 9 },
  stone: { catch: 0.24, emit: 0.38, damage: 4 },
};

export function fireMaterial(b: Building): keyof typeof MATERIAL {
  const t = BUILDINGS[b.template];
  const m = b.materials ?? t?.materials;
  if (t?.fireMaterial) return t.fireMaterial;
  if (!m) return "wood";
  const timber = m.logs + m.planks;
  return m.stone > 0 && m.stone >= timber * 0.45 ? "stone" : m.stone > timber * 0.12 ? "mixed" : "wood";
}

export const fireDamage = (b: Building, intensity: number) => MATERIAL[fireMaterial(b)].damage * Math.min(1, intensity);

// Shortest wall gap between disjoint footprints, including rotated buildings
// and irregular old foundations. Called only for nearby roof pairs.
function vertexGap(a: Building, b: Building, best: number) {
  const ring = b.footprint;
  for (const [x, y] of a.footprint) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [u, v] = ring[j];
      const dx = ring[i][0] - u, dy = ring[i][1] - v;
      const t = Math.max(0, Math.min(1, ((x - u) * dx + (y - v) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, (x - u - dx * t) ** 2 + (y - v - dy * t) ** 2);
    }
  }
  return best;
}

export function roofChance(a: Building, b: Building, wind: number, alignment: number, moisture: number, rain: number, heat: number) {
  const gap = Math.sqrt(vertexGap(b, a, vertexGap(a, b, Infinity)));
  if (gap >= SPREAD.roofReach) return 0;
  const near = 1 - gap / SPREAD.roofReach;
  const gust = Math.max(0, Math.min(1, wind / 14));
  const radiant = 0.38 * near * near * (1 - 0.5 * gust);
  const embers = 0.85 * gust * Math.max(0, alignment) ** 2 * near;
  const dry = Math.max(0, 1 - moisture / SPREAD.wetLimit) * Math.max(0, 1 - rain / SPREAD.rainLimit);
  return Math.min(1, (radiant + embers) * dry * Math.min(1, heat * 1.6) *
    MATERIAL[fireMaterial(a)].emit * MATERIAL[fireMaterial(b)].catch);
}

export function flammable(b: Building | undefined): b is Building {
  return !!b && b.state === "active" && !!BUILDINGS[b.template] && !BUILDINGS[b.template].workSite;
}

// Partition forestry patches by their exclusion area. Most cells consult just
// one small bucket even at the trailing edge of a several-hectare burn.
function nearbyPatches(patches: SimState["fieldPatches"]) {
  if (patches.length < 32) return () => patches;
  const buckets = new Map<number, typeof patches>();
  const key = (i: number, j: number) => i * 131072 + j;
  const empty: typeof patches = [];
  for (const p of patches) {
    if (p.kind !== "forestry") continue;
    const r = (p.r + SPREAD.radius) * 0.5 * FIELD_WORK_PROFILES.forestry.overlapPad;
    for (let i = Math.floor((p.x - r) / 16); i <= Math.floor((p.x + r) / 16); i++) {
      for (let j = Math.floor((p.y - r) / 16); j <= Math.floor((p.y + r) / 16); j++) {
        const k = key(i, j);
        const bucket = buckets.get(k);
        if (bucket) bucket.push(p);
        else buckets.set(k, [p]);
      }
    }
  }
  return (x: number, y: number) => buckets.get(key(Math.floor(x / 16), Math.floor(y / 16))) ?? empty;
}

export function isCutter(b: Building | undefined): b is Building {
  return isFieldWorkBuilding(b) && fieldWorkKindOf(b) === "forestry";
}

// Broad phase once per active tick. The small test below never walks every road
// or building for every adjacent tree. At strike planning the bounds are open.
export function fireGround(s: SimState, points?: readonly FirePoint[]) {
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  if (points) for (const p of points) {
    const lot = p.structureId && s.buildings[p.structureId]?.lot;
    const reach = lot ? (lot.w + lot.d) * CELL_SIZE / 2 : WILD_STEP;
    left = Math.min(left, p.x - reach);
    bottom = Math.min(bottom, p.y - reach);
    right = Math.max(right, p.x + reach);
    top = Math.max(top, p.y + reach);
  }
  const inRange = (x: number, y: number, r: number) =>
    !points || (x >= left - r && x <= right + r && y >= bottom - r && y <= top + r);
  const cutters: Building[] = [];
  const targets: Building[] = [];
  const patches = nearbyPatches(s.fieldPatches);
  const buildings: SimState["buildings"] = {};
  for (const key in s.buildings) {
    const b = s.buildings[key];
    const { cx, cy, w, d } = b.lot;
    if (isCutter(b) && inRange(cx, cy, fieldWorkReach(b))) cutters.push(b);
    if (inRange(cx, cy, (w + d) * CELL_SIZE / 2 + SPREAD.emberReach)) {
      buildings[b.id] = b;
      if (flammable(b)) targets.push(b);
    }
  }
  const roads = points ? { ...s.roads, edges: {} as SimState["roads"]["edges"] } : s.roads;
  if (points) for (const key in s.roads.edges) {
    const e = s.roads.edges[key];
    const a = roads.nodes[e.a], b = roads.nodes[e.b];
    if (Math.max(a.x, b.x) < left - 10 || Math.min(a.x, b.x) > right + 10 ||
        Math.max(a.y, b.y) < bottom - 10 || Math.min(a.y, b.y) > top + 10) continue;
    roads.edges[e.id] = e;
  }
  const local = { roads, buildings, zones: s.zones, clearings: s.clearings };
  const forest = (x: number, y: number) => {
    const known = s.zones.terrain[qkey(x, y)];
    return known ? known.land === "forest" : isWildForest(s.wildland, x, y);
  };
  const clear = (x: number, y: number) => x * x + y * y > SPREAD.camp ** 2 &&
    !isOccupiedByFieldPatch(patches(x, y), "forestry", x, y, SPREAD.radius) &&
    isSpotClearOfTown(local, x, y);
  function owner(x: number, y: number) {
    let best = Infinity, id = 0;
    for (const b of cutters) {
      const d = (b.lot.cx - x) ** 2 + (b.lot.cy - y) ** 2;
      if (d < best && d <= fieldWorkReach(b) ** 2) {
        best = d;
        id = b.id;
      }
    }
    return id;
  }
  function canCross(x: number, y: number, dx: number, dy: number) {
    const tx = x + dx, ty = y + dy;
    if (!forest(tx, ty) || !clear(tx, ty)) return false;
    // Do not jump a sampled non-forest strip, a thin clearing or a diagonal water corner.
    const mx = x + dx / 2, my = y + dy / 2;
    const known = s.zones.terrain[qkey(mx, my)];
    if ((known && known.land !== "forest") || !clear(mx, my)) return false;
    return !dx || !dy || (forest(tx, y) && forest(x, ty));
  }
  return { cutters, targets, owner, canCross, valid: (x: number, y: number) => forest(x, y) && clear(x, y) };
}

type Ground = ReturnType<typeof fireGround>;
export type BurnTrail = [number, number][];

// With still air all cardinal directions are equally likely. Gusts favour
// downwind embers and suppress back-burning. Wet fuel and rain stop travel.
export function spreadChance(wind: number, alignment: number, moisture: number, rain: number, intensity: number) {
  const gust = Math.min(1, Math.max(0, wind / 14));
  const dry = Math.max(0, 1 - moisture / SPREAD.wetLimit) * Math.max(0, 1 - rain / SPREAD.rainLimit);
  const drift = Math.max(0, alignment);
  const exposure = 0.095 * (1 - 0.88 * gust) + 0.82 * gust * drift ** 3;
  return dry ** 1.5 * exposure * Math.min(1, intensity * 1.6);
}

export interface FireOrigin { x: number; y: number; at: number }

// Roofs relay to other roofs only. Both paths share the origin, deadline
// and the list of structures already involved.
export function spread(s: SimState, ground: Ground, living: FirePoint[], trail: BurnTrail, direction: number,
  origin: FireOrigin, exposed: number[]): void {
  const w = s.weather;
  const moisture = w.surface ?? w.soil;
  const count = living.length;
  if (s.gameMinutes - origin.at >= SPREAD.duration) return;
  const max = Math.min(SPREAD.active, count + SPREAD.newPerTick);
  if (count >= max || moisture >= SPREAD.wetLimit || w.now.precip >= SPREAD.rainLimit || w.now.snow || w.snowpack > 0.005) return;
  const due = (p: FirePoint) => p.phase === "burning" && p.intensity >= 0.3 &&
    s.gameMinutes > p.at && (s.gameMinutes - p.at) % SPREAD.interval === 0;
  if (!living.some(due)) return;
  const used = new Set(trail.map(([x, y]) => qkey(x, y)));
  for (const p of living) if (!p.structureId) used.add(qkey(p.x, p.y));
  const inside = (x: number, y: number) => (x - origin.x) ** 2 + (y - origin.y) ** 2 <= SPREAD.range ** 2;
  const east = Math.cos(direction), north = Math.sin(direction);
  const seed = w.site!.seed ^ Math.imul(s.gameMinutes, 0x45d9f3b);
  // New ignitions never propagate during the same step. No random stream depends
  // on how many forest cells have been loaded, or on renderer visibility.
  for (let i = 0; i < count && living.length < max; i++) {
    const p = living[i];
    if (!due(p)) continue;
    const source = seed ^ Math.imul(p.x, 73856093) ^ Math.imul(p.y, 19349663);
    const roof = p.structureId ? s.buildings[p.structureId] : undefined;
    const extra = roof ? (roof.lot.w + roof.lot.d) * CELL_SIZE : 0;
    if (exposed.length < SPREAD.structures) for (const b of ground.targets) {
      const { cx, cy, angle, w: width, d } = b.lot;
      const dx = cx - p.x, dy = cy - p.y;
      if (Math.abs(dx) + Math.abs(dy) > (width + d) * CELL_SIZE + extra + 2 * SPREAD.emberReach ||
          b.id === p.structureId || exposed.includes(b.id) || !inside(cx, cy)) continue;
      const alignment = (east * dx + north * dy) / Math.max(1, Math.hypot(dx, dy));
      let chance: number;
      if (roof) {
        chance = roofChance(roof, b, w.now.wind, alignment, moisture, w.now.precip, p.intensity);
      } else {
        const c = Math.cos(angle), sn = Math.sin(angle);
        const gap = Math.hypot(Math.max(0, Math.abs(dx * c + dy * sn) - width * CELL_SIZE / 2),
          Math.max(0, Math.abs(dy * c - dx * sn) - d * CELL_SIZE / 2));
        if (gap > SPREAD.emberReach) continue;
        chance = spreadChance(w.now.wind, alignment, moisture, w.now.precip, p.intensity) *
          (1 - 0.8 * gap / SPREAD.emberReach) * MATERIAL[fireMaterial(b)].catch;
      }
      if (unit(source ^ 0x7aae, b.id) >= chance) continue;
      living.push({ x: cx, y: cy, at: s.gameMinutes, structureId: b.id, buildingId: 0,
        phase: "smoulder", intensity: 0.24 });
      exposed.push(b.id);
      break;
    }
    if (roof || living.length >= max || used.size >= SPREAD.total) continue;
    let best = 1, bx = 0, by = 0;
    for (let j = 0; j < offsets.length; j++) {
      const { dx, dy, nx, ny, distance } = offsets[j];
      const chance = spreadChance(w.now.wind, east * nx + north * ny, moisture, w.now.precip, p.intensity) / distance;
      if (chance <= 0) continue;
      const score = unit(source, 720 + j) / chance;
      if (score >= best) continue;
      const x = p.x + dx, y = p.y + dy;
      if (!inside(x, y) || used.has(qkey(x, y))) continue;
      if (!ground.canCross(p.x, p.y, dx, dy)) continue;
      best = score;
      bx = x;
      by = y;
    }
    if (best >= 1) continue;
    used.add(qkey(bx, by));
    living.push({
      x: bx, y: by, buildingId: ground.owner(bx, by), at: s.gameMinutes,
      phase: "smoulder", intensity: 0.18 + 0.14 * (1 - moisture),
    });
  }
}
