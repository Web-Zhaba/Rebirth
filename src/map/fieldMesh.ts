import earcut from "earcut";
import { clamp, pointInRing, signedArea, type XY } from "./modelGeometry";
import { clipBox } from "./geometryClip";

// Geometry of the 3D farm fields (view/engine/fields.ts), pure maths in town metres: one field polygon cut into a grid of small
// cells (so the surface follows the relief between its vertices), each cell piece triangulated, the vertices on shared
// cell borders welded (no cracks), with the distance to the field's edge at every vertex (a headland strip and a soft
// rim) and the direction of the furrows.

export const FIELD_CELL = 4; // m: the edge distance is interpolated across a cell, so the cells stay finer than the 2-4 m headland
export const EDGE_CAP = 6; // m: farther from the edge than this the distance is simply "inside"
export const CROP_EDGE_MARGIN = 2.2; // m: keep 3D crops inside the grassy headland and clear of perimeter fences
export const MAX_FIELD_CROPS = 6000;

export interface FieldMesh {
  xy: number[]; // x, y per vertex
  edge: number[]; // m to the field's edge, capped at EDGE_CAP
  index: number[];
  dir: XY; // unit vector along the furrows: the longest edge, pointing east (or north when it runs due north)
  along: XY; // the field's extent along dir (min, max of dot(p, dir))
}

export interface FieldCrops {
  xy: number[]; // x, y per clump
  uh: number[]; // normalized position along the furrows 0..1
  seed: number[]; // deterministic 0..1 per clump
  scale: number; // spacing scale relative to the base 1.5 m grid
}

// The unit direction of the longest edge of a polygon, normalised to point east (north if exactly north-south).
export function furrowDirection(pts: readonly XY[]): XY {
  let best = -1, dx = 1, dy = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) (best = l), (dx = b[0] - a[0]), (dy = b[1] - a[1]);
  }
  if (best <= 0) return [1, 0];
  dx /= best;
  dy /= best;
  return dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy < 0) ? [-dx, -dy] : [dx, dy];
}

// Distance from a point to the polygon's outline.
export function edgeDistance(pts: readonly XY[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * ex + (y - a[1]) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t));
  }
  return best;
}

export function buildFieldMesh(pts: readonly XY[], cell = FIELD_CELL): FieldMesh {
  const dir = furrowDirection(pts);
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) (lo = Math.min(lo, p[0] * dir[0] + p[1] * dir[1])), (hi = Math.max(hi, p[0] * dir[0] + p[1] * dir[1]));
  const out: FieldMesh = { xy: [], edge: [], index: [], dir, along: [lo, hi] };
  if (pts.length < 3) return out;
  const flat: number[] = [];
  for (const p of pts) flat.push(p[0], p[1]);
  const tri = earcut(flat);
  const ids = new Map<string, number>();
  const vertex = (x: number, y: number): number => {
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = out.xy.length / 2;
      ids.set(key, id);
      out.xy.push(x, y);
      out.edge.push(Math.min(EDGE_CAP, edgeDistance(pts, x, y)));
    }
    return id;
  };
  for (let t = 0; t < tri.length; t += 3) {
    const corners = [0, 1, 2].map((k) => [flat[tri[t + k] * 2], flat[tri[t + k] * 2 + 1]] as XY);
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    const i0 = Math.floor(Math.min(...xs) / cell), i1 = Math.floor(Math.max(...xs) / cell);
    const j0 = Math.floor(Math.min(...ys) / cell), j1 = Math.floor(Math.max(...ys) / cell);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const piece = clipBox(corners, [i * cell, j * cell, (i + 1) * cell, (j + 1) * cell]);
        if (piece.length < 3) continue;
        const v = piece.map(([x, y]) => vertex(x, y));
        for (let k = 1; k + 1 < v.length; k++) if (v[0] !== v[k] && v[k] !== v[k + 1] && v[0] !== v[k + 1]) out.index.push(v[0], v[k], v[k + 1]);
      }
  }
  return out;
}

function cellHash(iu: number, iv: number, salt: number): number {
  let h = (Math.imul(iu, 374761393) + Math.imul(iv, 668265263) + Math.imul(salt, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Deterministic grid scatter of 3D crop clumps inside a field polygon, aligned with its furrows. */
export function buildFieldCrops(pts: readonly XY[], dir: XY, along: XY, maxCrops = MAX_FIELD_CROPS): FieldCrops {
  const area = Math.abs(signedArea(pts));
  if (pts.length < 3 || area <= 0) return { xy: [], uh: [], seed: [], scale: 1 };
  const step = Math.max(1.5, Math.sqrt(area / Math.max(1, maxCrops)));
  const scale = step / 1.5;
  const perp: XY = [-dir[1], dir[0]];
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, y] of pts) {
    const u = x * dir[0] + y * dir[1];
    const v = x * perp[0] + y * perp[1];
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const span = Math.max(along[1] - along[0], 1);
  const xy: number[] = [];
  const uh: number[] = [];
  const seed: number[] = [];
  const iu0 = Math.floor(u0 / step), iu1 = Math.floor(u1 / step);
  const iv0 = Math.floor(v0 / step), iv1 = Math.floor(v1 / step);
  for (let iu = iu0; iu <= iu1 && uh.length < maxCrops; iu++) {
    for (let iv = iv0; iv <= iv1 && uh.length < maxCrops; iv++) {
      const u = (iu + 0.5 + (cellHash(iu, iv, 1) - 0.5) * 0.7) * step;
      const v = (iv + 0.5 + (cellHash(iu, iv, 2) - 0.5) * 0.4) * step;
      const x = dir[0] * u + perp[0] * v;
      const y = dir[1] * u + perp[1] * v;
      if (!pointInRing(x, y, pts) || edgeDistance(pts, x, y) < CROP_EDGE_MARGIN) continue;
      xy.push(x, y);
      uh.push(clamp((u - along[0]) / span, 0, 1));
      seed.push(cellHash(iu, iv, 3));
    }
  }
  return { xy, uh, seed, scale };
}
