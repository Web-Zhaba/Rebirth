import { clamp, Mesh, offsetRing, PATTERN, prepareRing, prism, rgb, shade, signedArea, triangulate, type Model, type P3, type RGB, type XY } from "./modelGeometry";
import { mix, PLINTH_OUT } from "./townKit";
import { PALETTE, TOWN_COLORS } from "../ui/palette";

// Puts a model built on flat ground (z = 0 is the ground, modelGeometry.ts) onto the relief. `ground(x, y)` is the
// drawn ground height in town metres (already exaggerated); models stay in town-local x, y and only z moves.
// - building ("plinth"): cut-and-fill seating (embed up to MAX_EMBED < plinth cap), continuous coursed stone masonry
//   foundation down below the lowest ground, anchored door landings with descending stairs, and ground-reaching props;
// - terrace ("terrace"): yarded buildings get a flat top at `top` with an organic sloped earth-to-grass embankment;
// - drape ("drape"): open-ground plots follow the terrain vertex-by-vertex with no leveling pad;
// - pier ("piles"): stands on piles reaching down to the ground under each;
// - ground road / bridge: drapeRoad / seatBridge.

const PLINTH_BELOW = 0.5; // m below the lowest ground under the lot
const MIN_STEP = 0.05; // m; flatter lots get no skirt or embankment
const MAX_EMBED = 0.32; // m; strictly below PLINTH_H (0.38 m) so uphill terrain never buries walls or sills
const PILE_FOOT = 0.3; // m a pier's piles go into the ground
const DRAPE_FOOT = 0.15; // m vertical feet/skirts of draped models embed into slopes
const BASE_Z = 0.01; // m; vertices this low are on the ground (feet, post bases)
const DRAPE_BASE_Z = 0.085; // m; includes slanted tripod/A-frame bases lifted by radius so they don't dip below z=0
export const ROAD_LIFT = 0.12; // m; ground roads ride this far above the terrain mesh, which our samples follow closely

export type Ground = (x: number, y: number) => number;

function raiseWorkSpots(model: Model, top: number): Model["workSpots"] {
  return model.workSpots?.map((spot) => ({ ...spot, height: spot.height + top }));
}

function shifted(model: Model, dz: (x: number, y: number, z: number, k: number) => number): Model {
  const p = model.positions.slice();
  const lift: number[] = [];
  for (let k = 0; k < p.length; k += 3) {
    const z = dz(p[k], p[k + 1], p[k + 2], k / 3);
    lift.push(z - p[k + 2] + (model.lift?.[k / 3] ?? 0));
    p[k + 2] = z;
  }
  return { ...model, positions: p, lift };
}

function applyGroundProps(model: Model, out: Model, floorZ: number, ground: Ground): void {
  if (!model.groundProps?.length) return;
  for (const prop of model.groundProps) {
    if (prop.mode === "post") {
      for (let k = prop.v0; k < prop.v1; k++) {
        if (model.positions[k * 3 + 2] <= BASE_Z) {
          const g = Math.min(floorZ, ground(out.positions[k * 3], out.positions[k * 3 + 1])) - PILE_FOOT;
          out.positions[k * 3 + 2] = g;
        }
      }
      continue;
    }
    const gz = ground(prop.at[0], prop.at[1]);
    for (let k = prop.v0; k < prop.v1; k++) {
      const z0 = model.positions[k * 3 + 2];
      out.positions[k * 3 + 2] = z0 <= BASE_Z ? Math.min(gz, ground(out.positions[k * 3], out.positions[k * 3 + 1])) - 0.12 : z0 + gz;
      out.lift![k] = gz + (model.lift?.[k] ?? 0);
    }
  }
}

function buildEntries(model: Model, out: Model, floorZ: number, ground: Ground): Model | null {
  if (!model.entries?.length) return null;
  const mesh = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 0, wid: 0 });
  for (const entry of model.entries) {
    for (let k = entry.v0; k < entry.v1; k++) {
      if (model.positions[k * 3 + 2] <= BASE_Z) {
        out.positions[k * 3 + 2] = Math.min(floorZ, ground(out.positions[k * 3], out.positions[k * 3 + 1])) - 0.35;
      }
    }
    const landingZ = floorZ + entry.topZ;
    const gFront = ground(entry.at[0] + entry.normal[0] * (entry.depth + 0.35), entry.at[1] + entry.normal[1] * (entry.depth + 0.35));
    const drop = landingZ - gFront;
    const threshold = entry.kind === "cellar" ? 0.1 : 0.2;
    if (drop <= threshold) continue;
    const steps = clamp(Math.round(drop / 0.2), 1, 6);
    const tread = Math.min(0.32, 1.35 / steps);
    const hw = entry.kind === "porch" ? Math.min(entry.halfWidth - 0.14, 0.64) : entry.halfWidth;
    const pt = (s: number, o: number): XY => [
      entry.at[0] + entry.tangent[0] * s + entry.normal[0] * o,
      entry.at[1] + entry.tangent[1] * s + entry.normal[1] * o,
    ];
    for (let k = 1; k <= steps; k++) {
      const o0 = entry.depth + (k - 1) * tread;
      const o1 = o0 + tread;
      const poly: XY[] = [pt(-hw, o0), pt(hw, o0), pt(hw, o1), pt(-hw, o1)];
      if (signedArea(poly) < 0) poly.reverse();
      const gStep = ground(entry.at[0] + entry.normal[0] * o1, entry.at[1] + entry.normal[1] * o1);
      const zTop = Math.max(gStep + (steps - k + 0.5) * 0.08, landingZ - (drop * k) / (steps + 1));
      const zBot = Math.min(...poly.map(([px, py]) => ground(px, py))) - 0.35;
      if (zTop <= zBot + 0.05) continue;
      prism(mesh, poly, zBot, zTop, entry.side, entry.tread, PATTERN.masonry);
    }
  }
  if (!mesh.m.positions.length) return null;
  return { ...mesh.m, lift: new Array<number>(mesh.m.positions.length / 3).fill(floorZ) };
}

function buildEmbankment(r: readonly XY[], top: number, ground: Ground): Model | null {
  const inner = offsetRing(r, 0.08) ?? r;
  const tris = triangulate(inner);
  if (!tris) return null;
  const mesh = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 0, wid: 0 });
  const yardCol = mix(rgb(PALETTE.mapGrass), rgb(TOWN_COLORS.soil[0]), 0.42);
  const grassCol = rgb(PALETTE.mapGrass);
  const fac: [number, number, number, number] = [0, 0, 0, PATTERN.earth];
  for (const [p, q, s] of tris) mesh.flat([p[0], p[1], top], [q[0], q[1], top], [s[0], s[1], top], yardCol, fac);

  const edgeNorm = (a: XY, b: XY): XY => {
    const du = b[0] - a[0], dv = b[1] - a[1], l = Math.hypot(du, dv) || 1;
    return [dv / l, -du / l];
  };
  const samples: { p: XY; n: XY }[] = [];
  for (let i = 0; i < inner.length; i++) {
    const prev = inner[(i + inner.length - 1) % inner.length];
    const a = inner[i];
    const b = inner[(i + 1) % inner.length];
    const nPrev = edgeNorm(prev, a);
    const nCurr = edgeNorm(a, b);
    const denom = 1 + nPrev[0] * nCurr[0] + nPrev[1] * nCurr[1];
    let miter: XY = denom > 0.3 ? [(nPrev[0] + nCurr[0]) / denom, (nPrev[1] + nCurr[1]) / denom] : nCurr;
    const ml = Math.hypot(miter[0], miter[1]);
    if (ml > 1.8) miter = [(miter[0] / ml) * 1.8, (miter[1] / ml) * 1.8];
    samples.push({ p: a, n: miter });
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const segs = Math.max(1, Math.round(len / 2.0));
    for (let k = 1; k < segs; k++) {
      const t = k / segs;
      samples.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], n: nCurr });
    }
  }
  const outer: { q: XY; z: number }[] = samples.map(({ p, n }) => {
    const dh = Math.max(0, top - ground(p[0], p[1]));
    const w = dh < 0.04 ? 0.16 : clamp(dh * 1.15, 0.25, 1.35);
    const q: XY = [p[0] + n[0] * w, p[1] + n[1] * w];
    return { q, z: Math.min(top, ground(q[0], q[1])) - 0.22 };
  });
  for (let i = 0; i < samples.length; i++) {
    const j = (i + 1) % samples.length;
    const p0: P3 = [samples[i].p[0], samples[i].p[1], top];
    const p1: P3 = [samples[j].p[0], samples[j].p[1], top];
    const q0: P3 = [outer[i].q[0], outer[i].q[1], outer[i].z];
    const q1: P3 = [outer[j].q[0], outer[j].q[1], outer[j].z];
    const ux = q0[0] - p0[0], uy = q0[1] - p0[1], uz = q0[2] - p0[2];
    const vx = p1[0] - p0[0], vy = p1[1] - p0[1], vz = p1[2] - p0[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    (nx /= nl), (ny /= nl), (nz /= nl);
    if (nz < 0) (nx = -nx), (ny = -ny), (nz = -nz);
    const norm: P3 = [nx, ny, nz];
    const a = mesh.vert(p0[0], p0[1], p0[2], norm, yardCol, fac);
    const b = mesh.vert(q0[0], q0[1], q0[2], norm, grassCol, fac);
    const c = mesh.vert(q1[0], q1[1], q1[2], norm, grassCol, fac);
    const d = mesh.vert(p1[0], p1[1], p1[2], norm, yardCol, fac);
    mesh.idx(a, b, c);
    mesh.idx(a, c, d);
  }
  return { ...mesh.m, lift: new Array<number>(mesh.m.positions.length / 3).fill(top) };
}

export function seatBuilding(model: Model, ring: readonly XY[], ground: Ground, plinth: string): Model {
  const pts: XY[] = [...ring, centroid(ring)];
  const h = pts.map(([x, y]) => ground(x, y));
  const top = Math.max(...h), low = Math.min(...h);
  let embed = Math.min(MAX_EMBED, (top - low) * 0.5);
  if (model.entries?.length) {
    const gDoor = Math.max(...model.entries.map((e) => ground(e.at[0] + e.normal[0] * 0.3, e.at[1] + e.normal[1] * 0.3)));
    embed = Math.min(embed, Math.max(0, top - gDoor - 0.04));
  }
  const floorZ = top - embed;
  let seated = shifted(model, (_x, _y, z) => z + floorZ);
  if (model.smoke) seated.smoke = model.smoke.map(([x, y, z]): [number, number, number] => [x, y, z + floorZ]);
  if (model.workSpots) seated.workSpots = raiseWorkSpots(model, floorZ);
  applyGroundProps(model, seated, floorZ, ground);
  const entryMesh = buildEntries(model, seated, floorZ, ground);
  if (entryMesh) seated = merge(seated, entryMesh);
  if (floorZ - low < MIN_STEP) return seated;

  const r = prepareRing(ring);
  let skirt: Model | null = null;
  if (model.plinthEarth) {
    skirt = buildEmbankment(r, floorZ, ground);
  } else {
    const outer = offsetRing(r, PLINTH_OUT) ?? r;
    const tris = triangulate(outer);
    if (tris) {
      const mesh = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 0, wid: 0 });
      const col: RGB = model.plinthColor ?? rgb(plinth);
      const z0 = low - PLINTH_BELOW;
      for (let i = 0; i < outer.length; i++) {
        const a = outer[i], b = outer[(i + 1) % outer.length];
        const du = b[0] - a[0], dv = b[1] - a[1], l = Math.hypot(du, dv);
        if (l > 1e-9) mesh.wall(a, b, z0, z0, floorZ, floorZ, [dv / l, -du / l, 0], col, 0, l, l, floorZ, PATTERN.masonry);
      }
      for (const [p, q, s] of tris) mesh.flat([p[0], p[1], floorZ], [q[0], q[1], floorZ], [s[0], s[1], floorZ], shade(col, 1.08));
      skirt = { ...mesh.m, lift: new Array<number>(mesh.m.positions.length / 3).fill(floorZ) };
    }
  }
  return skirt ? merge(seated, skirt) : seated;
}

// Yarded / platform buildings: level top at `top` with an organic sloped earth-to-grass embankment around the lot.
export function seatTerrace(model: Model, ring: readonly XY[], ground: Ground): Model {
  const pts: XY[] = [...ring, centroid(ring)];
  const h = pts.map(([x, y]) => ground(x, y));
  const top = Math.max(...h), low = Math.min(...h);
  let seated = shifted(model, (_x, _y, z) => z + top);
  if (model.smoke) seated.smoke = model.smoke.map(([x, y, z]): [number, number, number] => [x, y, z + top]);
  if (model.workSpots) seated.workSpots = raiseWorkSpots(model, top);
  applyGroundProps(model, seated, top, ground);
  const entryMesh = buildEntries(model, seated, top, ground);
  if (entryMesh) seated = merge(seated, entryMesh);
  if (top - low < MIN_STEP) return seated;
  const terrace = buildEmbankment(prepareRing(ring), top, ground);
  return terrace ? merge(seated, terrace) : seated;
}

// Open-ground plots (orchards, gardens, woodcutters, quarries, digs): follow the relief vertex-by-vertex with no pad.
export function seatDrape(model: Model, ground: Ground): Model {
  const out = shifted(model, (x, y, z, k) => {
    const g = ground(x, y);
    const nz = model.normals[k * 3 + 2];
    return z <= DRAPE_BASE_Z && Math.abs(nz) < 0.85 ? g - DRAPE_FOOT : z + g;
  });
  if (model.smoke) out.smoke = model.smoke.map(([x, y, z]): [number, number, number] => [x, y, z + ground(x, y)]);
  if (model.workSpots) out.workSpots = model.workSpots.map((spot) => ({ ...spot, height: spot.height + ground(spot.at[0], spot.at[1]) }));
  return out;
}

// A pier or well stands on piles/curb without a leveling plinth: the top goes up to the highest ground under it and
// every base vertex at z <= BASE_Z reaches down to the ground under itself.
export function seatPier(model: Model, ring: readonly XY[], ground: Ground): Model {
  const top = Math.max(...[...ring, centroid(ring)].map(([x, y]) => ground(x, y)));
  const out = shifted(model, (x, y, z) => (z <= BASE_Z ? Math.min(top, ground(x, y)) - PILE_FOOT : z + top));
  if (model.workSpots) out.workSpots = raiseWorkSpots(model, top);
  return out;
}

// Roads are seated onto the relief, not left with their original flat (0,0,1) normals.
// Average the area-weighted faces of the actual seated triangles, welding duplicate
// centre-line vertices of the two ribbon halves. No extra DEM requests.
function roadNormals(model: Model): number[] {
  const sums = new Map<string, P3>();
  const p = model.positions, norms: P3[] = [];
  for (let k = 0; k < p.length; k += 3) {
    const key = `${p[k]},${p[k + 1]},${p[k + 2]}`;
    let sum = sums.get(key);
    if (!sum) sums.set(key, sum = [0, 0, 0]);
    norms.push(sum);
  }
  for (let k = 0; k < model.indices.length; k += 3) {
    const ia = model.indices[k], ib = model.indices[k + 1], ic = model.indices[k + 2];
    const a = ia * 3, b = ib * 3, c = ic * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const s = ux * vy - uy * vx < 0 ? -1 : 1;
    const nx = s * (uy * vz - uz * vy), ny = s * (uz * vx - ux * vz), nz = s * (ux * vy - uy * vx);
    for (const i of [ia, ib, ic]) {
      const n = norms[i]; n[0] += nx; n[1] += ny; n[2] += nz;
    }
  }
  const out = model.normals.slice();
  for (let i = 0; i < norms.length; i++) {
    const n = norms[i], l = Math.hypot(...n);
    if (l > 1e-8) for (let j = 0; j < 3; j++) out[i * 3 + j] = n[j] / l;
  }
  return out;
}

export function drapeRoad(model: Model, ground: Ground): Model {
  const seated = shifted(model, (x, y, z) => z + ground(x, y) + ROAD_LIFT);
  return { ...seated, normals: roadNormals(seated) };
}

export function seatBridge(model: Model, pts: readonly XY[], ground: Ground): Model {
  if (pts.length < 2) return drapeRoad(model, ground);
  const a = ground(pts[0][0], pts[0][1]), b = ground(pts[pts.length - 1][0], pts[pts.length - 1][1]);
  const line = along(pts);
  return shifted(model, (x, y, z) => {
    const deck = a + (b - a) * line(x, y);
    return (z <= BASE_Z ? Math.min(deck, ground(x, y)) : deck) + z + ROAD_LIFT;
  });
}

function centroid(ring: readonly XY[]): XY {
  let x = 0, y = 0;
  for (const q of ring) (x += q[0]), (y += q[1]);
  return [x / ring.length, y / ring.length];
}

// Fraction 0..1 along a polyline of the point's nearest spot on it.
function along(pts: readonly XY[]): (x: number, y: number) => number {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1] || 1;
  return (x, y) => {
    let best = Infinity, s = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
      if (d < best) (best = d), (s = cum[i - 1] + t * (cum[i] - cum[i - 1]));
    }
    return s / total;
  };
}

function merge(a: Model, b: Model): Model {
  const n = a.positions.length / 3;
  const out: Model = {
    positions: [...a.positions, ...b.positions],
    normals: [...a.normals, ...b.normals],
    colors: [...a.colors, ...b.colors],
    facade: [...a.facade, ...b.facade],
    indices: [...a.indices, ...b.indices.map((i) => i + n)],
    lift: [...(a.lift ?? new Array<number>(n).fill(0)), ...(b.lift ?? new Array<number>(b.positions.length / 3).fill(0))],
  };
  if (a.smoke) out.smoke = a.smoke;
  if (a.workSpots) out.workSpots = a.workSpots;
  return out;
}
