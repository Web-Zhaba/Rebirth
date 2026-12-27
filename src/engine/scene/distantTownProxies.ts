// 8 closed CCW low-poly unit proxies (footprint ~[-0.5..0.5], base at z=0 with -0.35 slope skirt, top at z=1).
// Vertex layout: 7 floats / 28 bytes -> pos(3), normal(3), partFlag(1: 0=wall, 1=roof, 2=accent).

export const PROXY_VERTEX_FLOATS = 7;
export const PROXY_SKIRT_Z = -0.35;

export const PROXY_GABLED = 0;
export const PROXY_HIPPED = 1;
export const PROXY_FLAT = 2;
export const PROXY_RONDAVEL = 3;
export const PROXY_SPIRE = 4;
export const PROXY_LONG_HALL = 5;
export const PROXY_CLUSTER = 6;
export const PROXY_CITADEL = 7;
export const PROXY_COUNT = 8;

export interface ProxyMeshData {
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
  ranges: { firstIndex: number; count: number }[];
}

type P3 = readonly [number, number, number];

class ProxyBuilder {
  verts: number[] = [];
  idxs: number[] = [];

  tri(a: P3, b: P3, c: P3, part: number, hint?: P3): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len;
    ny /= len;
    nz /= len;
    let p1 = b, p2 = c;
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
      p1 = c;
      p2 = b;
    }
    const base = this.verts.length / PROXY_VERTEX_FLOATS;
    this.verts.push(
      a[0], a[1], a[2], nx, ny, nz, part,
      p1[0], p1[1], p1[2], nx, ny, nz, part,
      p2[0], p2[1], p2[2], nx, ny, nz, part,
    );
    this.idxs.push(base, base + 1, base + 2);
  }

  quad(a: P3, b: P3, c: P3, d: P3, part: number, hint: P3): void {
    this.tri(a, b, c, part, hint);
    this.tri(a, c, d, part, hint);
  }

  box(cx: number, cy: number, z0: number, hx: number, hy: number, z1: number, wallPart: number, topPart: number): void {
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy;
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], wallPart, [0, -1, 0]);
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], wallPart, [1, 0, 0]);
    this.quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], wallPart, [0, 1, 0]);
    this.quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], wallPart, [-1, 0, 0]);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], topPart, [0, 0, 1]);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], wallPart, [0, 0, -1]);
  }

  gable(cx: number, cy: number, z0: number, hx: number, hy: number, eaveZ: number, peakZ: number, wallPart = 0, roofPart = 1): void {
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy;
    const rx0 = x0 - 0.04, rx1 = x1 + 0.04, ry0 = y0 - 0.04, ry1 = y1 + 0.04;
    // Walls
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, eaveZ], [x0, y0, eaveZ], wallPart, [0, -1, 0]);
    this.quad([x1, y1, z0], [x0, y1, z0], [x0, y1, eaveZ], [x1, y1, eaveZ], wallPart, [0, 1, 0]);
    this.quad([x0, y1, z0], [x0, y0, z0], [x0, y0, eaveZ], [x0, y1, eaveZ], wallPart, [-1, 0, 0]);
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, eaveZ], [x1, y0, eaveZ], wallPart, [1, 0, 0]);
    // Gable triangles
    this.tri([x0, y0, eaveZ], [x0, y1, eaveZ], [x0, cy, peakZ], wallPart, [-1, 0, 0]);
    this.tri([x1, y1, eaveZ], [x1, y0, eaveZ], [x1, cy, peakZ], wallPart, [1, 0, 0]);
    // Roof planes
    this.quad([rx0, ry0, eaveZ], [rx1, ry0, eaveZ], [rx1, cy, peakZ], [rx0, cy, peakZ], roofPart, [0, -1, 1]);
    this.quad([rx1, ry1, eaveZ], [rx0, ry1, eaveZ], [rx0, cy, peakZ], [rx1, cy, peakZ], roofPart, [0, 1, 1]);
    // Bottom cap
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], wallPart, [0, 0, -1]);
  }

  hip(cx: number, cy: number, z0: number, hx: number, hy: number, eaveZ: number, peakZ: number, flare = 0.08, wallPart = 0, roofPart = 1): void {
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy;
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, eaveZ], [x0, y0, eaveZ], wallPart, [0, -1, 0]);
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, eaveZ], [x1, y0, eaveZ], wallPart, [1, 0, 0]);
    this.quad([x1, y1, z0], [x0, y1, z0], [x0, y1, eaveZ], [x1, y1, eaveZ], wallPart, [0, 1, 0]);
    this.quad([x0, y1, z0], [x0, y0, z0], [x0, y0, eaveZ], [x0, y1, eaveZ], wallPart, [-1, 0, 0]);
    const rx0 = x0 - flare, rx1 = x1 + flare, ry0 = y0 - flare, ry1 = y1 + flare;
    const rhx = Math.max(0.08, hx * 0.45);
    const p0: P3 = [cx - rhx, cy, peakZ], p1: P3 = [cx + rhx, cy, peakZ];
    this.quad([rx0, ry0, eaveZ], [rx1, ry0, eaveZ], p1, p0, roofPart, [0, -1, 1]);
    this.quad([rx1, ry1, eaveZ], [rx0, ry1, eaveZ], p0, p1, roofPart, [0, 1, 1]);
    this.tri([rx0, ry1, eaveZ], [rx0, ry0, eaveZ], p0, roofPart, [-1, 0, 1]);
    this.tri([rx1, ry0, eaveZ], [rx1, ry1, eaveZ], p1, roofPart, [1, 0, 1]);
    // Eave underside
    this.quad([rx0, ry1, eaveZ], [rx1, ry1, eaveZ], [rx1, ry0, eaveZ], [rx0, ry0, eaveZ], roofPart, [0, 0, -1]);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], wallPart, [0, 0, -1]);
  }

  prismCone(cx: number, cy: number, z0: number, r: number, eaveZ: number, peakZ: number, sides = 8, wallPart = 0, roofPart = 1): void {
    const rr = r * 1.12;
    const apex: P3 = [cx, cy, peakZ];
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const am = (a0 + a1) * 0.5;
      const out: P3 = [Math.cos(am), Math.sin(am), 0];
      const p0: P3 = [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, z0];
      const p1: P3 = [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, z0];
      const q0: P3 = [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, eaveZ];
      const q1: P3 = [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, eaveZ];
      const t0: P3 = [cx + Math.cos(a0) * rr, cy + Math.sin(a0) * rr, eaveZ];
      const t1: P3 = [cx + Math.cos(a1) * rr, cy + Math.sin(a1) * rr, eaveZ];
      this.quad(p0, p1, q1, q0, wallPart, out);
      this.tri(t0, t1, apex, roofPart, [out[0], out[1], 0.7]);
      this.tri([cx, cy, z0], p1, p0, wallPart, [0, 0, -1]);
      this.tri([cx, cy, eaveZ], t1, t0, roofPart, [0, 0, -1]);
    }
  }

  pyramid(cx: number, cy: number, z0: number, hx: number, hy: number, z1: number, part: number): void {
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy;
    const apex: P3 = [cx, cy, z1];
    this.tri([x0, y0, z0], [x1, y0, z0], apex, part, [0, -1, 0.5]);
    this.tri([x1, y0, z0], [x1, y1, z0], apex, part, [1, 0, 0.5]);
    this.tri([x1, y1, z0], [x0, y1, z0], apex, part, [0, 1, 0.5]);
    this.tri([x0, y1, z0], [x0, y0, z0], apex, part, [-1, 0, 0.5]);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], part, [0, 0, -1]);
  }
}

export function buildDistantTownProxies(): ProxyMeshData {
  const b = new ProxyBuilder();
  const ranges: { firstIndex: number; count: number }[] = [];
  const mark = (fn: () => void) => {
    const firstIndex = b.idxs.length;
    fn();
    ranges.push({ firstIndex, count: b.idxs.length - firstIndex });
  };

  // 0: gabled house
  mark(() => b.gable(0, 0, PROXY_SKIRT_Z, 0.46, 0.38, 0.62, 1.0, 0, 1));
  // 1: hipped / pagoda house with flared eaves
  mark(() => b.hip(0, 0, PROXY_SKIRT_Z, 0.44, 0.40, 0.58, 1.0, 0.12, 0, 1));
  // 2: flat courtyard block with raised parapet rim
  mark(() => {
    b.box(0, 0, PROXY_SKIRT_Z, 0.48, 0.44, 0.84, 0, 1);
    b.box(0, 0.36, 0.84, 0.48, 0.08, 1.0, 0, 2);
    b.box(0, -0.36, 0.84, 0.48, 0.08, 1.0, 0, 2);
  });
  // 3: rondavel (octagonal drum + conical thatch)
  mark(() => b.prismCone(0, 0, PROXY_SKIRT_Z, 0.45, 0.52, 1.0, 8, 0, 1));
  // 4: civic spire / hall + tower
  mark(() => {
    b.box(0, 0, PROXY_SKIRT_Z, 0.46, 0.38, 0.48, 0, 1);
    b.box(0, 0, 0.48, 0.18, 0.18, 0.78, 0, 2);
    b.pyramid(0, 0, 0.78, 0.21, 0.21, 1.0, 1);
  });
  // 5: long hall / barn
  mark(() => b.gable(0, 0, PROXY_SKIRT_Z, 0.50, 0.28, 0.58, 1.0, 0, 1));
  // 6: urban HLOD district cluster (4 stepped roofs in one instance!)
  mark(() => {
    b.gable(-0.24, -0.22, PROXY_SKIRT_Z, 0.24, 0.22, 0.56, 0.86, 0, 1);
    b.hip(0.24, -0.20, PROXY_SKIRT_Z, 0.22, 0.22, 0.68, 1.0, 0.06, 0, 1);
    b.gable(0.20, 0.24, PROXY_SKIRT_Z, 0.26, 0.20, 0.48, 0.78, 0, 1);
    b.box(-0.22, 0.22, PROXY_SKIRT_Z, 0.22, 0.22, 0.60, 0, 1);
  });
  // 7: citadel / dome landmark
  mark(() => {
    b.box(0, 0, PROXY_SKIRT_Z, 0.48, 0.48, 0.50, 0, 1);
    b.prismCone(0, 0, 0.50, 0.30, 0.74, 1.0, 8, 2, 1);
  });

  return {
    vertices: new Float32Array(b.verts),
    indices: new Uint32Array(b.idxs),
    ranges,
  };
}
