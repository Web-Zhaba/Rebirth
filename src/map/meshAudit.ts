// Spatial connectivity and grounding audit for procedural or imported `Model` meshes.
// Groups triangles into physically touching components (exact point-to-triangle / edge-to-triangle contact)
// so tests automatically flag floating posts, disconnected beams, or unattached finials.
import type { Model, P3 } from "./modelGeometry";

export interface MeshComponent {
  readonly triCount: number;
  readonly min: P3;
  readonly max: P3;
  readonly grounded: boolean;
}

export interface MeshAuditReport {
  readonly components: readonly MeshComponent[];
  readonly floating: readonly MeshComponent[];
}

export interface MeshAuditOptions {
  /** Maximum surface gap (metres) still considered physically connected. Default 0.08 m. */
  tolerance?: number;
  /** Maximum minZ (metres) considered touching ground. Default 0.06 m. */
  groundTolerance?: number;
}

const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

function closestPointOnTri(p: P3, a: P3, b: P3, c: P3): P3 {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]];
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]];
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])];
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

function pointTriDistSq(p: P3, a: P3, b: P3, c: P3): number {
  const q = closestPointOnTri(p, a, b, c);
  const dx = p[0] - q[0], dy = p[1] - q[1], dz = p[2] - q[2];
  return dx * dx + dy * dy + dz * dz;
}

function segSegDistSq(p1: P3, q1: P3, p2: P3, q2: P3): number {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) return dot(r, r);
  if (a <= 1e-12) t = Math.min(1, Math.max(0, f / e));
  else {
    const c = dot(d1, r);
    if (e <= 1e-12) s = Math.min(1, Math.max(0, -c / a));
    else {
      const b = dot(d1, d2);
      const denom = a * e - b * b;
      s = denom !== 0 ? Math.min(1, Math.max(0, (b * f - c * e) / denom)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const dx = p1[0] + d1[0] * s - (p2[0] + d2[0] * t);
  const dy = p1[1] + d1[1] * s - (p2[1] + d2[1] * t);
  const dz = p1[2] + d1[2] * s - (p2[2] + d2[2] * t);
  return dx * dx + dy * dy + dz * dz;
}

function segCrossesTri(p: P3, q: P3, a: P3, b: P3, c: P3): boolean {
  const d = sub(q, p), e1 = sub(b, a), e2 = sub(c, a);
  const h: P3 = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-9) return false;
  const inv = 1 / det;
  const s = sub(p, a);
  const u = inv * dot(s, h);
  if (u < -1e-6 || u > 1 + 1e-6) return false;
  const qv: P3 = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
  const v = inv * dot(d, qv);
  if (v < -1e-6 || u + v > 1 + 1e-6) return false;
  const t = inv * dot(e2, qv);
  return t >= -1e-6 && t <= 1 + 1e-6;
}

interface TriData {
  a: P3; b: P3; c: P3;
  x0: number; y0: number; z0: number;
  x1: number; y1: number; z1: number;
}

function trisTouch(t1: TriData, t2: TriData, tol: number, tolSq: number): boolean {
  if (t1.x1 + tol < t2.x0 || t2.x1 + tol < t1.x0 || t1.y1 + tol < t2.y0 || t2.y1 + tol < t1.y0 || t1.z1 + tol < t2.z0 || t2.z1 + tol < t1.z0) {
    return false;
  }
  const v1 = [t1.a, t1.b, t1.c], v2 = [t2.a, t2.b, t2.c];
  for (const p of v1) if (pointTriDistSq(p, t2.a, t2.b, t2.c) <= tolSq) return true;
  for (const p of v2) if (pointTriDistSq(p, t1.a, t1.b, t1.c) <= tolSq) return true;
  // Detect interpenetrating faces (e.g. a post piercing a flat slab or roof slope).
  for (let i = 0; i < 3; i++) {
    if (segCrossesTri(v1[i], v1[(i + 1) % 3], t2.a, t2.b, t2.c)) return true;
    if (segCrossesTri(v2[i], v2[(i + 1) % 3], t1.a, t1.b, t1.c)) return true;
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (segSegDistSq(v1[i], v1[(i + 1) % 3], v2[j], v2[(j + 1) % 3]) <= tolSq) return true;
    }
  }
  return false;
}

/**
 * Checks physical triangle connectivity across a `Model`. First clusters coincident vertices (1 mm grid, cheaply
 * collapsing closed boxes/cylinders/roofs into solid sub-parts), then checks exact triangle-to-triangle contact.
 */
export function auditModelConnectivity(model: Model, opts: MeshAuditOptions = {}): MeshAuditReport {
  const tol = opts.tolerance ?? 0.08;
  const tolSq = tol * tol;
  const groundTol = opts.groundTolerance ?? 0.06;
  const p = model.positions, idx = model.indices;
  const triCount = Math.floor(idx.length / 3);
  if (!triCount) return { components: [], floating: [] };

  const tris: TriData[] = new Array(triCount);
  const parent = new Int32Array(triCount);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) { const n = parent[x]; parent[x] = r; x = n; }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  // Phase 1: merge triangles sharing coincident vertex coordinates (O(T)).
  const vOwner = new Map<string, number>();
  for (let t = 0; t < triCount; t++) {
    parent[t] = t;
    const ia = idx[t * 3] * 3, ib = idx[t * 3 + 1] * 3, ic = idx[t * 3 + 2] * 3;
    const a: P3 = [p[ia], p[ia + 1], p[ia + 2]];
    const b: P3 = [p[ib], p[ib + 1], p[ib + 2]];
    const c: P3 = [p[ic], p[ic + 1], p[ic + 2]];
    tris[t] = {
      a, b, c,
      x0: Math.min(a[0], b[0], c[0]), y0: Math.min(a[1], b[1], c[1]), z0: Math.min(a[2], b[2], c[2]),
      x1: Math.max(a[0], b[0], c[0]), y1: Math.max(a[1], b[1], c[1]), z1: Math.max(a[2], b[2], c[2]),
    };
    for (const v of [a, b, c]) {
      const k = `${Math.round(v[0] * 1000)},${Math.round(v[1] * 1000)},${Math.round(v[2] * 1000)}`;
      const prev = vOwner.get(k);
      if (prev !== undefined) union(t, prev);
      else vOwner.set(k, t);
    }
  }

  // Group triangles by Phase-1 part so Phase 2 skips intra-part triangle pairs.
  const groups = new Map<number, { tris: TriData[]; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }>();
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    const td = tris[t];
    let g = groups.get(r);
    if (!g) {
      g = { tris: [], x0: td.x0, y0: td.y0, z0: td.z0, x1: td.x1, y1: td.y1, z1: td.z1 };
      groups.set(r, g);
    }
    g.tris.push(td);
    g.x0 = Math.min(g.x0, td.x0); g.y0 = Math.min(g.y0, td.y0); g.z0 = Math.min(g.z0, td.z0);
    g.x1 = Math.max(g.x1, td.x1); g.y1 = Math.max(g.y1, td.y1); g.z1 = Math.max(g.z1, td.z1);
  }

  // Phase 2: union parts whose bounding boxes overlap (within tol) and whose triangles physically touch.
  const list = [...groups.values()];
  const partParent = list.map((_, i) => i);
  const findP = (x: number): number => {
    let r = x;
    while (partParent[r] !== r) r = partParent[r];
    while (partParent[x] !== r) { const n = partParent[x]; partParent[x] = r; x = n; }
    return r;
  };
  for (let i = 0; i < list.length; i++) {
    const A = list[i];
    for (let j = i + 1; j < list.length; j++) {
      if (findP(i) === findP(j)) continue;
      const B = list[j];
      if (A.x1 + tol < B.x0 || B.x1 + tol < A.x0 || A.y1 + tol < B.y0 || B.y1 + tol < A.y0 || A.z1 + tol < B.z0 || B.z1 + tol < A.z0) {
        continue;
      }
      let touch = false;
      for (const ta of A.tris) {
        for (const tb of B.tris) {
          if (trisTouch(ta, tb, tol, tolSq)) { touch = true; break; }
        }
        if (touch) break;
      }
      if (touch) partParent[findP(i)] = findP(j);
    }
  }

  const merged = new Map<number, { triCount: number; min: P3; max: P3 }>();
  for (let i = 0; i < list.length; i++) {
    const r = findP(i);
    const g = list[i];
    let m = merged.get(r);
    if (!m) {
      m = { triCount: 0, min: [g.x0, g.y0, g.z0], max: [g.x1, g.y1, g.z1] };
      merged.set(r, m);
    }
    m.triCount += g.tris.length;
    m.min[0] = Math.min(m.min[0], g.x0); m.min[1] = Math.min(m.min[1], g.y0); m.min[2] = Math.min(m.min[2], g.z0);
    m.max[0] = Math.max(m.max[0], g.x1); m.max[1] = Math.max(m.max[1], g.y1); m.max[2] = Math.max(m.max[2], g.z1);
  }

  const components: MeshComponent[] = [...merged.values()]
    .map((c) => ({ ...c, grounded: c.min[2] <= groundTol }))
    .sort((a, b) => b.triCount - a.triCount);
  return { components, floating: components.filter((c) => !c.grounded) };
}
