import { flagShapes, type FlagDesign } from "../sim/heraldry";
import { TOWN_COLORS } from "../ui/palette";
import {
  clamp,
  clipPoly,
  Mesh,
  PATTERN,
  prism,
  rgb,
  shade,
  signedArea,
  square,
  type Model,
  type P3,
  type RGB,
  type XY,
} from "./modelGeometry";
import { FLAG_MAST_DATA, FLAG_PLINTH_DATA, type BakedModelData } from "./scultaAssets/props";

// Standalone founding flagpole + multi-column waving heraldic cloth mesh in town-local metres.
// Static sculpted stone plinth, bronze socket, tapered wooden mast, brass collars, cleat, and finial
// orb come from offline Sculta assets; the billowing heraldic cloth and dust bursts remain dynamic.

export const FLAGPOLE_HEIGHT = 9.4; // m, total wooden shaft top
const MAST_BASE_Z = 0.5; // m above plinth ground where baked mast socket seats
const CLOTH_W = 3.6; // m, hoist to fly
const CLOTH_H = 2.4; // m, top to bottom
const CLOTH_TOP_Z = 9.15; // m above plinth ground
const CLOTH_COLS = 6; // horizontal strips for smooth 3D billowing wind wave

export interface FlagMotion {
  phase: number; // elapsed seconds for wind wave
  wind?: number; // 0..1 wind strength (default 0.65)
  unfurl?: number; // 0..1 cloth opening from furled state (default 1)
  zOffset?: number; // vertical drop altitude above ground, m (default 0)
  tiltX?: number; // pole sway radians along east/west (default 0)
  tiltY?: number; // pole sway radians along north/south (default 0)
  scaleZ?: number; // subtle impact squash/stretch (default 1)
  ripple?: number; // 0..1 edit impulse ripple on the cloth (default 0)
  bearing?: number; // wind fly direction in radians from east (default 0.25 = ENE)
}

function ccw(p: XY[]): XY[] {
  return signedArea(p) < 0 ? p.reverse() : p;
}

// Subtract convex patch from convex poly so two cloth colours never overlap or z-fight.
function uncovered(poly: XY[], patch: XY[]): XY[][] {
  let inside = poly;
  const outside: XY[][] = [];
  for (let i = 0; i < patch.length; i++) {
    const p = patch[i];
    const q = patch[(i + 1) % patch.length];
    const a = p[1] - q[1];
    const b = q[0] - p[0];
    const c = a * p[0] + b * p[1];
    if (a === 0 && b === 0) continue;
    const off = clipPoly(inside, a, b, c, -1);
    if (signedArea(off) > 1e-7) outside.push(off);
    inside = clipPoly(inside, a, b, c, 1);
    if (signedArea(inside) < 1e-7) return [poly];
  }
  return outside;
}

interface ClothPiece {
  readonly color: RGB;
  readonly points: readonly XY[];
}

const clothCache = new WeakMap<FlagDesign, ClothPiece[]>();
const clothKeyCache = new Map<string, ClothPiece[]>();

// Pre-slice the flag into non-overlapping convex polygons cut into CLOTH_COLS horizontal bands
// so animating the waving banner every frame only re-evaluates vertex positions, never clipping.
function slicedCloth(flag: FlagDesign): ClothPiece[] {
  const byRef = clothCache.get(flag);
  if (byRef) return byRef;
  const key = JSON.stringify(flag);
  const byKey = clothKeyCache.get(key);
  if (byKey) {
    clothCache.set(flag, byKey);
    return byKey;
  }
  let cloth: { color: string; points: XY[] }[] = [];
  for (const shape of flagShapes(flag)) {
    const patch = ccw(shape.points.slice());
    cloth = cloth.flatMap(({ color, points }) => uncovered(points, patch).map((part) => ({ color, points: part })));
    cloth.push({ color: shape.color, points: patch });
  }
  const pieces: ClothPiece[] = [];
  const step = 150 / CLOTH_COLS;
  for (const { color, points } of cloth) {
    const col = rgb(color);
    for (let c = 0; c < CLOTH_COLS; c++) {
      const x0 = c * step;
      const x1 = (c + 1) * step;
      let strip = clipPoly(points, 1, 0, x0, 1);
      if (strip.length < 3) continue;
      strip = clipPoly(strip, -1, 0, -x1, 1);
      if (strip.length < 3 || Math.abs(signedArea(strip)) <= 1e-6) continue;
      pieces.push({ color: col, points: strip });
    }
  }
  if (clothKeyCache.size > 48) clothKeyCache.clear();
  clothKeyCache.set(key, pieces);
  clothCache.set(flag, pieces);
  return pieces;
}

// Streams baked vertex data directly into `out` with zero intermediate arrays.
function appendTransformed(
  out: Model,
  data: BakedModelData,
  cx: number,
  cy: number,
  baseZ: number,
  localOffsetZ: number,
  sz: number,
  tx: number,
  ty: number,
): void {
  const vBase = out.positions.length / 3;
  const pos = data.positions;
  const nrm = data.normals;
  const col = data.colors;
  const idx = data.indices;
  const needNorm = tx !== 0 || ty !== 0 || sz !== 1;
  const invSz = 1 / sz;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const zLocal = localOffsetZ + pos[i + 2];
    out.positions.push(cx + x + tx * zLocal, cy + y + ty * zLocal, baseZ + zLocal * sz);
    const nx = nrm[i];
    const ny = nrm[i + 1];
    let nz = nrm[i + 2];
    if (needNorm) {
      nz = (nz - tx * nx - ty * ny) * invSz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      out.normals.push(nx / nl, ny / nl, nz / nl);
    } else {
      out.normals.push(nx, ny, nz);
    }
    out.colors.push(col[i], col[i + 1], col[i + 2]);
    out.facade.push(0, 0, 0, PATTERN.plain);
  }
  for (let i = 0; i < idx.length; i++) out.indices.push(vBase + idx[i]);
}

// Builds the standalone founding flagpole + billowing flag mesh around `(cx, cy)` in town-local metres.
// Ground seating height `groundZ` is added uniformly so the plinth rests cleanly on real terrain.
export function buildFoundingFlagModel(
  cx: number,
  cy: number,
  groundZ: number,
  flag: FlagDesign,
  motion: FlagMotion,
): Model {
  const m = new Mesh({ cx, cy, ux: 1, uy: 0, len: 6, wid: 6 });
  const zOff = motion.zOffset ?? 0;
  const sz = clamp(motion.scaleZ ?? 1, 0.5, 1.3);
  const tx = motion.tiltX ?? 0;
  const ty = motion.tiltY ?? 0;
  const unfurl = clamp(motion.unfurl ?? 1, 0.08, 1);
  const wind = clamp(motion.wind ?? 0.65, 0.15, 1.2);
  const phase = motion.phase;
  const ripple = clamp(motion.ripple ?? 0, 0, 1);
  const bearing = motion.bearing ?? 0.25;
  const dirX = Math.cos(bearing);
  const dirY = Math.sin(bearing);
  const perpX = -dirY;
  const perpY = dirX;
  const baseZ = groundZ + zOff;

  const liftZ = (z: number) => baseZ + z * sz;
  const skirtCol = shade(rgb(TOWN_COLORS.stone[1]), 0.88);

  // Embedded foundation skirt (0.35 m below ground) so sloped plazas never expose an air gap beneath the plinth.
  prism(m, square(0, 0, 1.48), baseZ - 0.35, liftZ(0.04), skirtCol, skirtCol, PATTERN.plain);

  // Baked sculpted cut-stone plinth + corner piers + bronze mast socket (zero tilt on masonry base)
  appendTransformed(m.m, FLAG_PLINTH_DATA, cx, cy, baseZ, 0, sz, 0, 0);

  // Baked tapered wooden mast + brass ferrule, cleat, hoist rings, truck & masthead finial orb (tilts around base)
  appendTransformed(m.m, FLAG_MAST_DATA, cx, cy, baseZ, MAST_BASE_Z, sz, tx, ty);

  // Waving multi-column heraldic cloth
  const pieces = slicedCloth(flag);
  const clothVertex = ([fx, fy]: XY): P3 => {
    const u = fx / 150;
    const v = fy / 100;
    const uSpread = u * (0.14 + 0.86 * unfurl);
    const reach = 0.09 + uSpread * CLOTH_W;
    // Traveling wind wave along the fly + secondary flutter + edit ripple impulse
    const wave1 = Math.sin(phase * 4.1 - u * 4.4 + v * 0.85) * (0.34 * u * u) * wind * unfurl;
    const wave2 = Math.sin(phase * 7.2 - u * 7.8 - v * 1.1) * (0.07 * u) * wind * unfurl;
    const editWave = ripple > 0.001 ? Math.sin(u * 10.0 - ripple * 14.0) * 0.28 * u * ripple : 0;
    const sway = wave1 + wave2 + editWave;
    // Gentle weight sag towards the fly end, stronger while furled
    const sag = -(0.18 + 0.45 * (1 - unfurl)) * u * u - 0.08 * Math.sin(phase * 2.2 - u * 2.5) * u * wind;
    const zLocal = CLOTH_TOP_Z - v * CLOTH_H + sag;
    const px = dirX * reach + perpX * sway + tx * zLocal;
    const py = dirY * reach + perpY * sway + ty * zLocal;
    return [px, py, liftZ(zLocal)];
  };

  for (const { color, points } of pieces) {
    const verts = points.map(clothVertex);
    for (let i = 1; i + 1 < verts.length; i++) {
      m.flat(verts[0], verts[i], verts[i + 1], color);
    }
  }

  return m.m;
}

// Builds dynamic low-poly dust puffs and expanding earthen impact ring into TownMesh figure vertices (9 floats/vert).
export interface DustBurst {
  readonly x: number;
  readonly y: number;
  readonly groundZ: number;
  readonly progress: number; // 0..1
  readonly radius: number; // m, max ring/puff spread
  readonly ring: boolean; // true for flag impact shockwave ring
}

const DUST_COL_WARM: RGB = [0.78, 0.71, 0.56];
const DUST_COL_GOLD: RGB = [0.84, 0.66, 0.34];

function pushTri(out: number[], a: P3, b: P3, c: P3, col: RGB): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  out.push(
    a[0], a[1], a[2], nx, ny, nz, col[0], col[1], col[2],
    b[0], b[1], b[2], nx, ny, nz, col[0], col[1], col[2],
    c[0], c[1], c[2], nx, ny, nz, col[0], col[1], col[2],
  );
}

// Emits an octahedron puff centred at (x, y, z) with radius r.
function pushPuff(out: number[], x: number, y: number, z: number, r: number, col: RGB): void {
  if (r <= 0.03) return;
  const top: P3 = [x, y, z + r * 0.85];
  const bot: P3 = [x, y, z - r * 0.45];
  const ring: P3[] = [
    [x + r, y, z],
    [x, y + r, z],
    [x - r, y, z],
    [x, y - r, z],
  ];
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    pushTri(out, a, b, top, shade(col, 1.06));
    pushTri(out, b, a, bot, shade(col, 0.84));
  }
}

export function buildDustFigureVerts(bursts: readonly DustBurst[]): Float32Array<ArrayBuffer> {
  const out: number[] = [];
  for (const b of bursts) {
    const t = clamp(b.progress, 0, 1);
    if (t <= 0 || t >= 1) continue;
    const ease = 1 - (1 - t) * (1 - t);
    const fade = Math.sin(t * Math.PI);

    if (b.ring) {
      // Expanding ground shockwave collar on flag impact
      const segs = 20;
      const rMid = 0.65 + ease * b.radius;
      const thick = (0.42 + 0.25 * (1 - t)) * fade;
      const h = (0.38 * (1 - t) + 0.05) * fade;
      const rIn = Math.max(0.2, rMid - thick);
      const rOut = rMid + thick;
      const z0 = b.groundZ + 0.08;
      const zPeak = z0 + h;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const pIn0: P3 = [b.x + c0 * rIn, b.y + s0 * rIn, z0];
        const pIn1: P3 = [b.x + c1 * rIn, b.y + s1 * rIn, z0];
        const pMid0: P3 = [b.x + c0 * rMid, b.y + s0 * rMid, zPeak];
        const pMid1: P3 = [b.x + c1 * rMid, b.y + s1 * rMid, zPeak];
        const pOut0: P3 = [b.x + c0 * rOut, b.y + s0 * rOut, z0];
        const pOut1: P3 = [b.x + c1 * rOut, b.y + s1 * rOut, z0];
        pushTri(out, pIn0, pMid0, pMid1, DUST_COL_GOLD);
        pushTri(out, pIn0, pMid1, pIn1, DUST_COL_GOLD);
        pushTri(out, pMid0, pOut0, pOut1, DUST_COL_WARM);
        pushTri(out, pMid0, pOut1, pMid1, DUST_COL_WARM);
      }
    }

    // Ring of rising earthen/timber puffs
    const count = b.ring ? 10 : 6;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (b.x * 0.17 + b.y * 0.23);
      const dist = (b.ring ? 0.8 : b.radius * 0.52) + ease * b.radius * (b.ring ? 0.65 : 0.45);
      const px = b.x + Math.cos(a) * dist;
      const py = b.y + Math.sin(a) * dist;
      const pz = b.groundZ + 0.25 + ease * (b.ring ? 2.4 : 1.7) * (0.75 + 0.25 * (i % 2));
      const pr = (b.ring ? 0.62 : 0.48) * fade * (0.8 + 0.25 * ((i + 1) % 2));
      pushPuff(out, px, py, pz, pr, i % 3 === 0 ? DUST_COL_GOLD : DUST_COL_WARM);
    }
  }
  return new Float32Array(out);
}
