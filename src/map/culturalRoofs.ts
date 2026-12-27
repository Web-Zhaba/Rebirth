// Pure procedural roof, veranda, arch, stair and ornament primitives for cultural architecture.
// Kept separate from culturalForm.ts so style builders stay concise and readable.
import { edgeFrame } from "../buildings/facade";
import {
  NOFAC,
  PATTERN,
  ROOF_FAC,
  band,
  clamp,
  cylinder,
  offsetRing,
  planeRoof,
  pointInRing,
  prism,
  revolve,
  roofSurface,
  shade,
  signedArea,
  square,
  triangulate,
  type Mesh,
  type P3,
  type RGB,
  type Roof,
  type Tri,
  type XY,
} from "./modelGeometry";

const ensureCcw = (poly: XY[]): XY[] => (signedArea(poly) < 0 ? poly.reverse() : poly);

export interface EdgeSpace {
  readonly e: ReturnType<typeof edgeFrame>;
  readonly point: (u: number, v: number) => XY;
  readonly at: (u: number, v: number, z: number) => P3;
  readonly slab: (u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, col: RGB, topCol?: RGB, pat?: number) => void;
  readonly post: (u: number, v: number, r: number, z0: number, z1: number, col: RGB, round?: boolean) => void;
  readonly beam: (u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, r: number, col: RGB, seg?: number) => void;
  readonly quad: (a: P3, b: P3, c: P3, d: P3, col: RGB, fac?: [number, number, number, number], hint?: P3) => void;
}

export function edgeSpace(mesh: Mesh, uv: readonly XY[], edgeIdx: number): EdgeSpace {
  const e = edgeFrame(uv, edgeIdx < 0 ? 0 : edgeIdx);
  const point = (u: number, v: number): XY => [e.m[0] + u * e.t[0] + v * e.n[0], e.m[1] + u * e.t[1] + v * e.n[1]];
  const at = (u: number, v: number, z: number): P3 => {
    const p = point(u, v);
    return [p[0], p[1], z];
  };
  const slab: EdgeSpace["slab"] = (u0, u1, v0, v1, z0, z1, col, topCol, pat = PATTERN.plain) => {
    const lo = Math.min(u0, u1), hi = Math.max(u0, u1);
    const vo = Math.min(v0, v1), vi = Math.max(v0, v1);
    if (hi - lo < 1e-4 || vi - vo < 1e-4 || z1 - z0 < 1e-4) return;
    prism(mesh, ensureCcw([point(lo, vo), point(hi, vo), point(hi, vi), point(lo, vi)]), z0, z1, col, topCol ?? shade(col, 1.08), pat);
  };
  const post: EdgeSpace["post"] = (u, v, r, z0, z1, col, round = false) => {
    if (z1 - z0 < 1e-4) return;
    if (round) cylinder(mesh, at(u, v, z0), at(u, v, z1), r, col, shade(col, 0.9), 8);
    else {
      const p = point(u, v);
      prism(mesh, square(p[0], p[1], r * 2), z0, z1, col, shade(col, 0.95));
    }
  };
  const beam: EdgeSpace["beam"] = (u0, v0, z0, u1, v1, z1, r, col, seg = 6) => {
    cylinder(mesh, at(u0, v0, z0), at(u1, v1, z1), r, col, shade(col, 0.85), seg);
  };
  const quad: EdgeSpace["quad"] = (a, b, c, d, col, fac, hint) => {
    mesh.flat(a, b, c, col, fac, hint);
    mesh.flat(a, c, d, col, fac, hint);
  };
  return { e, point, at, slab, post, beam, quad };
}

export function quadMesh(mesh: Mesh, a: P3, b: P3, c: P3, d: P3, col: RGB, fac?: [number, number, number, number], hint?: P3): void {
  mesh.flat(a, b, c, col, fac, hint);
  mesh.flat(a, c, d, col, fac, hint);
}

/** Box aligned in local (u, v) coordinates (centred at cu, cv). */
export function localBox(mesh: Mesh, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, col: RGB, topCol?: RGB, pat: number = PATTERN.plain): void {
  const lo = Math.min(u0, u1), hi = Math.max(u0, u1);
  const vo = Math.min(v0, v1), vi = Math.max(v0, v1);
  if (hi - lo < 1e-4 || vi - vo < 1e-4 || z1 - z0 < 1e-4) return;
  prism(mesh, [[lo, vo], [hi, vo], [hi, vi], [lo, vi]], z0, z1, col, topCol ?? shade(col, 1.08), pat);
}

/** Sweeping East Asian curved-eave hip roof (4 hip-aligned smooth concave slopes, upturned corners, curve-hugging hip ribs). */
export function curvedHipRoof(
  mesh: Mesh,
  cu: number,
  cv: number,
  hl: number,
  hw: number,
  zEave: number,
  rise: number,
  overhang: number,
  cornerLift: number,
  roofCol: RGB,
  trimCol: RGB,
  near: boolean,
  twoAxis = false,
): number {
  const extU = hl + overhang;
  const extV = hw + overhang;
  const longU = extU >= extV;
  const major = longU ? extU : extV;
  const minor = longU ? extV : extU;
  const ridgeHalf = twoAxis ? 0 : Math.max(0, major - minor * 0.92);
  const nS = near ? 10 : 4;
  const nT = near ? 10 : 4;
  const thick = 0.14;
  const soffit = shade(roofCol, 0.52);

  // Shared flare & height laws evaluated identically along every hip seam (s = +/-1) so all 4 slopes meet seamlessly.
  const hipFlare = (t: number) => 1 + 0.08 * cornerLift * Math.pow(t, 2.2);
  const heightAt = (absS: number, t: number): number => {
    const sag = rise * Math.pow(1 - t, 1.55);
    const lift =
      cornerLift * Math.pow(t, 2.4) * Math.pow(absS, 2.2) +
      cornerLift * 0.14 * Math.pow(t, 2.8);
    return zEave + sag + lift;
  };
  const toWorld = (along: number, across: number, z: number): P3 =>
    longU ? [cu + along, cv + across, z] : [cu + across, cv + along, z];

  // Parameterize each of the 4 slopes by s in [-1, 1] (along ridge/eave) and t in [0, 1] (ridge -> eave).
  const sidePt = (side: -1 | 1, s: number, t: number): P3 => {
    const absS = Math.abs(s);
    const flare = 1 + 0.08 * cornerLift * Math.pow(t, 2.2) * Math.pow(absS, 2.2);
    const along = (1 - t) * (s * ridgeHalf) + t * (s * major * flare);
    const across = side * t * minor * flare;
    return toWorld(along, across, heightAt(absS, t));
  };
  const endPt = (side: -1 | 1, s: number, t: number): P3 => {
    const absS = Math.abs(s);
    const flare = 1 + 0.08 * cornerLift * Math.pow(t, 2.2) * Math.pow(absS, 2.2);
    const along = side * ((1 - t) * ridgeHalf + t * major * flare);
    const across = t * s * minor * flare;
    return toWorld(along, across, heightAt(absS, t));
  };

  const cross = (a: P3, b: P3): P3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const normUp = (v: P3, signZ: 1 | -1): P3 => {
    const l = Math.hypot(v[0], v[1], v[2]);
    if (l < 1e-8) return [0, 0, signZ];
    const s = v[2] * signZ < 0 ? -1 / l : 1 / l;
    return [v[0] * s, v[1] * s, v[2] * s];
  };

  const emitSlope = (grid: P3[][], eaveEdge: P3[]): void => {
    const rows = grid.length;
    const cols = grid[0].length;
    // Compute smooth per-vertex normals within this face (sharp creases stay strictly at the 4 hips).
    const topV: number[][] = [];
    const botV: number[][] = [];
    for (let i = 0; i < rows; i++) {
      topV.push([]);
      botV.push([]);
      for (let j = 0; j < cols; j++) {
        const i0 = Math.max(0, i - 1);
        const i1 = Math.min(rows - 1, i + 1);
        const j0 = Math.max(0, j - 1);
        const j1 = Math.min(cols - 1, j + 1);
        let dS = sub(grid[i1][j], grid[i0][j]);
        // At a collapsed hip-end apex (j = 0), borrow the horizontal tangent from the adjacent row.
        if (Math.hypot(dS[0], dS[1], dS[2]) < 1e-6 && j + 1 < cols) {
          dS = sub(grid[i1][j + 1], grid[i0][j + 1]);
        }
        const dT = sub(grid[i][j1], grid[i][j0]);
        const nTop = normUp(cross(dS, dT), 1);
        const nBot: P3 = [-nTop[0], -nTop[1], -nTop[2]];
        const p = grid[i][j];
        topV[i].push(mesh.vert(p[0], p[1], p[2], nTop, roofCol, ROOF_FAC));
        botV[i].push(mesh.vert(p[0], p[1], p[2] - thick, nBot, soffit, undefined));
      }
    }
    const pushOrient = (ia: number, ib: number, ic: number, a: P3, b: P3, c: P3, signZ: 1 | -1) => {
      const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(nz) < 1e-10) return;
      if (nz * signZ >= 0) mesh.idx(ia, ib, ic);
      else mesh.idx(ia, ic, ib);
    };
    for (let i = 0; i < rows - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
        pushOrient(topV[i][j], topV[i + 1][j], topV[i + 1][j + 1], a, b, c, 1);
        pushOrient(topV[i][j], topV[i + 1][j + 1], topV[i][j + 1], a, c, d, 1);
        pushOrient(botV[i][j], botV[i + 1][j], botV[i + 1][j + 1], a, b, c, -1);
        pushOrient(botV[i][j], botV[i + 1][j + 1], botV[i][j + 1], a, c, d, -1);
      }
    }
    for (let i = 0; i < rows; i++) eaveEdge.push(grid[i][cols - 1]);
  };

  const buildGrid = (fn: (s: number, t: number) => P3): P3[][] => {
    const g: P3[][] = [];
    for (let i = 0; i <= nS; i++) {
      const s = (i / nS) * 2 - 1;
      const col: P3[] = [];
      for (let j = 0; j <= nT; j++) col.push(fn(s, j / nT));
      g.push(col);
    }
    return g;
  };

  const fascia = shade(trimCol, 0.92);
  const drawFascia = (pts: P3[], outwardHint: P3) => {
    for (let k = 0; k + 1 < pts.length; k++) {
      const p = pts[k], q = pts[k + 1];
      quadMesh(mesh, p, q, [q[0], q[1], q[2] - thick], [p[0], p[1], p[2] - thick], fascia, undefined, outwardHint);
    }
  };

  for (const side of [-1, 1] as const) {
    const sideEave: P3[] = [];
    emitSlope(buildGrid((s, t) => sidePt(side, s, t)), sideEave);
    drawFascia(sideEave, longU ? [0, side, 0] : [side, 0, 0]);

    const endEave: P3[] = [];
    emitSlope(buildGrid((s, t) => endPt(side, s, t)), endEave);
    drawFascia(endEave, longU ? [side, 0, 0] : [0, side, 0]);
  }

  // Smooth curve-hugging hip ribs running strictly along the 4 exact hip seams from ridge end to flared tip.
  const rZ = zEave + rise;
  if (near) {
    for (const sAlong of [-1, 1] as const) {
      for (const sAcross of [-1, 1] as const) {
        for (let j = 0; j < nT; j++) {
          const t0 = j / nT;
          const t1 = (j + 1) / nT;
          const f0 = hipFlare(t0);
          const f1 = hipFlare(t1);
          const p0 = toWorld(
            sAlong * ((1 - t0) * ridgeHalf + t0 * major * f0),
            sAcross * t0 * minor * f0,
            heightAt(1, t0) + 0.035,
          );
          const p1 = toWorld(
            sAlong * ((1 - t1) * ridgeHalf + t1 * major * f1),
            sAcross * t1 * minor * f1,
            heightAt(1, t1) + 0.035,
          );
          cylinder(mesh, p0, p1, 0.068, trimCol, trimCol, 5);
        }
      }
    }
  }

  if (twoAxis) {
    // Seat the finial collar deep inside the curved peak so it never floats above the converging slopes.
    revolve(mesh, cu, cv, rZ - 0.24, [[0.46, 0], [0.36, 0.16], [0.22, 0.36], [0.1, 0.64], [0, 0.86]], trimCol, 8);
    return rZ + 0.62;
  }
  // Pronounced ridge beam & upturned shibi end horns along the crest.
  const rEnd = Math.max(0.45, ridgeHalf + 0.18);
  const a: P3 = toWorld(-rEnd, 0, rZ + 0.04);
  const b: P3 = toWorld(rEnd, 0, rZ + 0.04);
  cylinder(mesh, a, b, 0.15, trimCol, shade(trimCol, 0.8), 6);
  const peak = rZ + 0.52;
  for (const s of [-1, 1] as const) {
    const out = rEnd + 0.24;
    cylinder(mesh, toWorld(s * rEnd, 0, rZ + 0.04), toWorld(s * out, 0, peak), 0.11, trimCol, shade(trimCol, 1.15), 6);
  }
  return peak;
}

/** Dramatic steep concave saddle-ridge palm-thatch roof (Mekong / Pacific / Minangkabau feel). */
export function saddleThatchRoof(
  mesh: Mesh,
  cu: number,
  cv: number,
  hl: number,
  hw: number,
  zEave: number,
  rise: number,
  overhang: number,
  gableFlare: number,
  roofCol: RGB,
  trimCol: RGB,
  near: boolean,
): number {
  const extU = hl + overhang;
  const extV = hw + overhang;
  const nu = near ? 12 : 6;
  const nv = near ? 10 : 4;
  const thick = 0.22;
  const soffit = shade(roofCol, 0.48);
  const downHint: P3 = [0, 0, -1];

  const zE = zEave - 0.42;
  const curveExp = 0.72;
  const ridgeZ = (uNorm: number) => zEave + rise + gableFlare * uNorm * uNorm;
  const roofZAt = (uNorm: number, t: number) => {
    const zR = ridgeZ(uNorm);
    return zR - (zR - zE) * Math.pow(t, curveExp);
  };
  const sample = (iu: number, iv: number, side: -1 | 1): P3 => {
    const uNorm = (iu / nu) * 2 - 1;
    const t = iv / nv; // 0 = ridge, 1 = eave
    const flareU = 1 + 0.12 * Math.pow(Math.abs(uNorm), 2.5) * (1 - t);
    const x = cu + uNorm * extU * flareU;
    const y = cv + side * t * extV;
    return [x, y, roofZAt(uNorm, t)];
  };

  const cross = (a: P3, b: P3): P3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const normUp = (v: P3): P3 => {
    const l = Math.hypot(v[0], v[1], v[2]);
    if (l < 1e-8) return [0, 0, 1];
    const s = v[2] < 0 ? -1 / l : 1 / l;
    return [v[0] * s, v[1] * s, v[2] * s];
  };

  let ridgePts: P3[] = [];
  for (const side of [-1, 1] as const) {
    const grid: P3[][] = [];
    for (let i = 0; i <= nu; i++) {
      const col: P3[] = [];
      for (let j = 0; j <= nv; j++) col.push(sample(i, j, side));
      grid.push(col);
    }
    if (side === 1) ridgePts = grid.map((col) => col[0]);
    const topV: number[][] = [];
    for (let i = 0; i <= nu; i++) {
      topV.push([]);
      for (let j = 0; j <= nv; j++) {
        const dU = sub(grid[Math.min(nu, i + 1)][j], grid[Math.max(0, i - 1)][j]);
        const dV = sub(grid[i][Math.min(nv, j + 1)], grid[i][Math.max(0, j - 1)]);
        const n = normUp(cross(dU, dV));
        const p = grid[i][j];
        topV[i].push(mesh.vert(p[0], p[1], p[2], n, roofCol, ROOF_FAC));
      }
    }
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const a = grid[i][j], b = grid[i + 1][j], c = grid[i + 1][j + 1], d = grid[i][j + 1];
        const pushTri = (ia: number, ib: number, ic: number, pa: P3, pb: P3, pc: P3) => {
          const nz = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
          if (nz >= 0) mesh.idx(ia, ib, ic);
          else mesh.idx(ia, ic, ib);
        };
        pushTri(topV[i][j], topV[i + 1][j], topV[i + 1][j + 1], a, b, c);
        pushTri(topV[i][j], topV[i + 1][j + 1], topV[i][j + 1], a, c, d);
        quadMesh(mesh, [a[0], a[1], a[2] - thick], [b[0], b[1], b[2] - thick], [c[0], c[1], c[2] - thick], [d[0], d[1], d[2] - thick], soffit, undefined, downHint);
      }
    }
    // Thick thatch eave fascia along both outer eaves.
    for (let i = 0; i < nu; i++) {
      const p = grid[i][nv], q = grid[i + 1][nv];
      quadMesh(mesh, p, q, [q[0], q[1], q[2] - thick], [p[0], p[1], p[2] - thick], shade(roofCol, 0.65), undefined, [0, side, 0]);
    }
    // Smooth bargeboard curve framing each overhanging gable end.
    for (const iEnd of [0, nu]) {
      for (let j = 0; j < nv; j++) {
        const p = grid[iEnd][j], q = grid[iEnd][j + 1];
        quadMesh(mesh, p, q, [q[0], q[1], q[2] - thick], [p[0], p[1], p[2] - thick], trimCol, undefined, [iEnd === 0 ? -1 : 1, 0, 0]);
      }
    }
  }

  // Dark slatted ventilated gable end walls clipped STRICTLY beneath the curved roof soffit (never pokes through!).
  const slatCol = shade(trimCol, 0.72);
  const gableCol = shade(trimCol, 0.42);
  const gSteps = near ? 8 : 4;
  // Estimate the conservative uNorm right above the recessed gable wall so zRoof is always <= actual roof height.
  const gableU = clamp(hl / extU, 0, 0.98) * 0.92;
  const maxT = clamp(hw / extV, 0, 1);
  for (const s of [-1, 1] as const) {
    const gx = cu + s * (hl + 0.02);
    const hint: P3 = [s, 0, 0];
    for (const side of [-1, 1] as const) {
      for (let k = 0; k < gSteps; k++) {
        const t0 = (k / gSteps) * maxT;
        const t1 = ((k + 1) / gSteps) * maxT;
        const y0 = cv + side * t0 * extV;
        const y1 = cv + side * t1 * extV;
        const zTop0 = Math.max(zEave, roofZAt(gableU, t0) - thick - 0.02);
        const zTop1 = Math.max(zEave, roofZAt(gableU, t1) - thick - 0.02);
        if (zTop0 <= zEave + 0.02 && zTop1 <= zEave + 0.02) continue;
        quadMesh(mesh, [gx, y0, zEave], [gx, y1, zEave], [gx, y1, zTop1], [gx, y0, zTop0], gableCol, undefined, hint);
      }
    }
    if (near) {
      for (let k = -3; k <= 3; k++) {
        const y = cv + k * (hw * 0.24);
        const t = clamp(Math.abs(y - cv) / extV, 0, maxT);
        const hTop = roofZAt(gableU, t) - thick - 0.06;
        if (hTop > zEave + 0.22) {
          cylinder(mesh, [gx + s * 0.06, y, zEave], [gx + s * 0.06, y, hTop], 0.055, slatCol, slatCol, 4);
        }
      }
    }
    // Projecting crossed bamboo ridge finial spikes anchored into the ridge end (LOD-identical endpoints for exact maxZ).
    const flare1 = 1.12;
    const uIn = 0.85;
    const flareIn = 1 + 0.12 * Math.pow(uIn, 2.5);
    cylinder(
      mesh,
      [cu + s * uIn * extU * flareIn, cv, ridgeZ(uIn) - 0.06],
      [cu + s * (extU * flare1 + 0.24), cv, ridgeZ(1) + 0.16],
      0.09,
      trimCol,
      trimCol,
      6,
    );
  }
  // Woven ridgepole cap sitting flush along the exact curved ridge vertices (no overhang gap or z-fighting).
  for (let i = 0; i < nu; i++) {
    const p = ridgePts[i], q = ridgePts[i + 1];
    cylinder(mesh, [p[0], p[1], p[2] + 0.07], [q[0], q[1], q[2] + 0.07], 0.105, trimCol, trimCol, 5);
  }
  return ridgeZ(1) + 0.2;
}

/** Multi-tiered lush conical grass-thatch roof for cylindrical savanna/island dwellings. */
export function conicalThatchRoof(
  mesh: Mesh,
  cu: number,
  cv: number,
  rRoof: number,
  zEave: number,
  height: number,
  roofCol: RGB,
  trimCol: RGB,
  seg: number,
): number {
  const tiers = seg >= 14 ? 3 : 2;
  const soffit = shade(roofCol, 0.45);
  // Flat dark underside ring closing the eave overhang (radius increasing -> normal points down).
  revolve(mesh, cu, cv, zEave - 0.08, [[rRoof * 0.45, 0.06], [rRoof, 0]], soffit, seg);
  let prevTopZ = zEave;
  let prevTopR = rRoof;
  for (let t = 0; t < tiers; t++) {
    const f1 = (t + 1) / tiers;
    // Overlap each upper thatch tier onto the tier below with a solid underside lip so shingles look thick and stay connected.
    const r0 = t === 0 ? rRoof : prevTopR + 0.16;
    const r1 = t === tiers - 1 ? 0 : rRoof * (1 - f1 * 0.72);
    const z1 = zEave + f1 * height;
    const z0 = t === 0 ? zEave - 0.08 : prevTopZ - 0.08;
    if (t > 0) revolve(mesh, cu, cv, z0, [[prevTopR - 0.04, 0], [r0, 0]], shade(roofCol, 0.5), seg);
    const tierCol = shade(roofCol, 0.9 + t * 0.07);
    revolve(mesh, cu, cv, 0, [[r0, z0], [r1, z1]], tierCol, seg);
    prevTopZ = z1;
    prevTopR = r1;
  }
  // Woven apex cap and wooden crown finial spike seated deep into the top cone.
  const top = zEave + height;
  revolve(mesh, cu, cv, top - 0.4, [[rRoof * 0.2, 0], [rRoof * 0.13, 0.4], [0, 0.6]], trimCol, Math.min(seg, 12));
  cylinder(mesh, [cu, cv, top - 0.05], [cu, cv, top + 0.85], 0.075, trimCol, shade(trimCol, 1.1), 6);
  return top + 0.85;
}

/** Desert stepped parapet wall with crenellated merlons around a flat-roofed ring. */
export function steppedMerlons(
  mesh: Mesh,
  uv: readonly XY[],
  zBase: number,
  hParapet: number,
  hMerlon: number,
  wallCol: RGB,
  capCol: RGB,
): void {
  const th = 0.22;
  for (let i = 0; i < uv.length; i++) {
    const f = edgeFrame(uv, i);
    const a = uv[i], b = uv[(i + 1) % uv.length];
    const inN: XY = [-f.n[0] * th, -f.n[1] * th];
    prism(mesh, ensureCcw([a, b, [b[0] + inN[0], b[1] + inN[1]], [a[0] + inN[0], a[1] + inN[1]]]), zBase, zBase + hParapet, wallCol, capCol);
    if (f.len < 1.5) continue;
    const step = 1.45;
    const count = Math.floor((f.len - 0.4) / step);
    if (count < 1) continue;
    const w1 = Math.min(0.42, (f.len / count) * 0.36);
    const w2 = Math.min(0.22, w1 * 0.54);
    for (let k = 0; k < count; k++) {
      const s = -f.len / 2 + ((k + 0.5) * f.len) / count;
      const pt = (u: number, v: number): XY => [f.m[0] + f.t[0] * u + f.n[0] * v, f.m[1] + f.t[1] * u + f.n[1] * v];
      prism(mesh, ensureCcw([pt(s - w1, 0.02), pt(s + w1, 0.02), pt(s + w1, -th - 0.02), pt(s - w1, -th - 0.02)]), zBase + hParapet, zBase + hParapet + hMerlon * 0.55, wallCol, capCol);
      prism(mesh, ensureCcw([pt(s - w2, 0.02), pt(s + w2, 0.02), pt(s + w2, -th - 0.02), pt(s - w2, -th - 0.02)]), zBase + hParapet + hMerlon * 0.55, zBase + hParapet + hMerlon, capCol, shade(capCol, 1.08));
    }
  }
}

/** True arched opening spandrel and curved soffit built along an EdgeSpace veranda bay. */
export function archBay(
  sp: EdgeSpace,
  uMid: number,
  halfSpan: number,
  vOut: number,
  vIn: number,
  zSpring: number,
  zTop: number,
  wallCol: RGB,
  accentCol: RGB,
  pointed = false,
): void {
  const segs = 6;
  const rise = Math.max(0.25, zTop - zSpring - 0.16);
  const archZ = (t: number) => {
    const x = Math.abs(t); // 0..1
    return zSpring + rise * (pointed ? Math.pow(Math.max(0, 1 - Math.pow(x, 1.45)), 0.65) : Math.sqrt(Math.max(0, 1 - x * x)));
  };
  const inner = shade(wallCol, 0.68);
  for (let i = 0; i < segs; i++) {
    const t0 = -1 + (i * 2) / segs;
    const t1 = -1 + ((i + 1) * 2) / segs;
    const u0 = uMid + t0 * halfSpan;
    const u1 = uMid + t1 * halfSpan;
    const za = archZ(t0);
    const zb = archZ(t1);
    // Front & back spandrel quads closing from the arch curve up to the lintel beam.
    sp.quad(sp.at(u0, vOut, za), sp.at(u1, vOut, zb), sp.at(u1, vOut, zTop), sp.at(u0, vOut, zTop), wallCol, undefined, [...sp.e.n, 0]);
    sp.quad(sp.at(u0, vIn, za), sp.at(u1, vIn, zb), sp.at(u1, vIn, zTop), sp.at(u0, vIn, zTop), inner, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
    // Underside soffit of the arch.
    sp.quad(sp.at(u0, vIn, za), sp.at(u1, vIn, zb), sp.at(u1, vOut, zb), sp.at(u0, vOut, za), shade(accentCol, 0.72), undefined, [0, 0, -1]);
  }
  // Thin accent moulding along the outer arch curve.
  for (let i = 0; i < segs; i++) {
    const t0 = -1 + (i * 2) / segs;
    const t1 = -1 + ((i + 1) * 2) / segs;
    sp.beam(uMid + t0 * halfSpan, vOut + 0.03, archZ(t0), uMid + t1 * halfSpan, vOut + 0.03, archZ(t1), 0.045, accentCol, 4);
  }
}

/** Classic Persian badgir windcatcher tower rising above a flat desert roof. */
export function windcatcher(
  mesh: Mesh,
  cu: number,
  cv: number,
  zBase: number,
  side: number,
  h: number,
  wallCol: RGB,
  accentCol: RGB,
  near: boolean,
): void {
  const s = side / 2;
  const dark = shade(wallCol, 0.34);
  const top = zBase + h;
  localBox(mesh, cu - s, cv - s, cu + s, cv + s, zBase - 0.15, top, wallCol, shade(wallCol, 1.06));
  // Heavy coping cornice (with underside soffit closing the overhang to the shaft) + turquoise tile collar band.
  const cPad = s + 0.12;
  const down: P3 = [0, 0, -1];
  localBox(mesh, cu - cPad, cv - cPad, cu + cPad, cv + cPad, top - 0.02, top + 0.24, wallCol, shade(wallCol, 1.14));
  quadMesh(mesh, [cu - cPad, cv - cPad, top - 0.02], [cu + cPad, cv - cPad, top - 0.02], [cu + s, cv - s, top - 0.02], [cu - s, cv - s, top - 0.02], dark, undefined, down);
  quadMesh(mesh, [cu + cPad, cv - cPad, top - 0.02], [cu + cPad, cv + cPad, top - 0.02], [cu + s, cv + s, top - 0.02], [cu + s, cv - s, top - 0.02], dark, undefined, down);
  quadMesh(mesh, [cu + cPad, cv + cPad, top - 0.02], [cu - cPad, cv + cPad, top - 0.02], [cu - s, cv + s, top - 0.02], [cu + s, cv + s, top - 0.02], dark, undefined, down);
  quadMesh(mesh, [cu - cPad, cv + cPad, top - 0.02], [cu - cPad, cv - cPad, top - 0.02], [cu - s, cv - s, top - 0.02], [cu - s, cv + s, top - 0.02], dark, undefined, down);
  localBox(mesh, cu - s - 0.06, cv - s - 0.06, cu + s + 0.06, cv + s + 0.06, top - 0.32, top - 0.06, accentCol, accentCol);
  if (!near) return;
  // Recessed dark vertical vent slots on all four faces.
  const z0 = zBase + 0.38;
  const z1 = top - 0.42;
  for (const off of [-s * 0.56, 0, s * 0.56]) {
    localBox(mesh, cu + off - 0.11, cv - s - 0.03, cu + off + 0.11, cv - s + 0.02, z0, z1, dark, dark);
    localBox(mesh, cu + off - 0.11, cv + s - 0.02, cu + off + 0.11, cv + s + 0.03, z0, z1, dark, dark);
    localBox(mesh, cu - s - 0.03, cv + off - 0.11, cu - s + 0.02, cv + off + 0.11, z0, z1, dark, dark);
    localBox(mesh, cu + s - 0.02, cv + off - 0.11, cu + s + 0.03, cv + off + 0.11, z0, z1, dark, dark);
  }
  // Projecting wooden stabilizing pole ends near the cornice.
  const wood = shade(accentCol, 0.5);
  for (const dz of [zBase + h * 0.55, zBase + h * 0.8]) {
    cylinder(mesh, [cu - s - 0.32, cv - s * 0.35, dz], [cu + s + 0.32, cv - s * 0.35, dz], 0.055, wood, wood, 5);
    cylinder(mesh, [cu - s - 0.32, cv + s * 0.35, dz], [cu + s + 0.32, cv + s * 0.35, dz], 0.055, wood, wood, 5);
  }
}

/** Crisp staircase descending along an EdgeSpace normal from vInner (zTop) down to vOuter (zBot). */
export function edgeStair(
  sp: EdgeSpace,
  uMid: number,
  halfW: number,
  vInner: number,
  vOuter: number,
  zBot: number,
  zTop: number,
  treadCol: RGB,
  sideCol: RGB,
  railCol?: RGB,
): void {
  const drop = zTop - zBot;
  if (drop < 0.08) return;
  const steps = Math.max(2, Math.min(7, Math.round(drop / 0.2)));
  for (let k = 0; k < steps; k++) {
    const f0 = k / steps;
    const f1 = (k + 1) / steps;
    const v0 = vInner + (vOuter - vInner) * f0;
    const v1 = vInner + (vOuter - vInner) * f1;
    const z = zTop - drop * ((k + 0.5) / steps);
    sp.slab(uMid - halfW, uMid + halfW, v0, v1, zBot, Math.max(zBot + 0.08, z), sideCol, treadCol);
  }
  if (railCol) {
    for (const s of [-1, 1]) {
      const u = uMid + s * (halfW + 0.06);
      sp.beam(u, vInner, zTop + 0.72, u, vOuter, zBot + 0.72, 0.05, railCol, 5);
      sp.post(u, vInner, 0.055, zBot, zTop + 0.78, railCol);
      sp.post(u, vOuter, 0.055, zBot, zBot + 0.78, railCol);
    }
  }
}

/** Projecting perpendicular gable roof (covered porch canopy or European dormer gable). */
export function miniGable(
  mesh: Mesh,
  sp: EdgeSpace,
  uMid: number,
  halfW: number,
  vBack: number,
  vFront: number,
  zEave: number,
  rise: number,
  overhang: number,
  roofCol: RGB,
  gableCol: RGB,
  trimCol: RGB,
  finials: boolean,
): void {
  const l = uMid - halfW - overhang;
  const r = uMid + halfW + overhang;
  const vF = vFront + overhang;
  const pL0 = sp.at(l, vBack, zEave), pR0 = sp.at(r, vBack, zEave), pT0 = sp.at(uMid, vBack, zEave + rise);
  const pL1 = sp.at(l, vF, zEave), pR1 = sp.at(r, vF, zEave), pT1 = sp.at(uMid, vF, zEave + rise);
  sp.quad(pL0, pT0, pT1, pL1, roofCol, ROOF_FAC);
  sp.quad(pT0, pR0, pR1, pT1, shade(roofCol, 0.94), ROOF_FAC);
  // Dark underside soffit.
  const soffit = shade(roofCol, 0.48);
  sp.quad(sp.at(l, vBack, zEave - 0.08), sp.at(uMid, vBack, zEave + rise - 0.08), sp.at(uMid, vF, zEave + rise - 0.08), sp.at(l, vF, zEave - 0.08), soffit, undefined, [0, 0, -1]);
  sp.quad(sp.at(uMid, vBack, zEave + rise - 0.08), sp.at(r, vBack, zEave - 0.08), sp.at(r, vF, zEave - 0.08), sp.at(uMid, vF, zEave + rise - 0.08), soffit, undefined, [0, 0, -1]);
  // Triangular front gable wall.
  mesh.flat(sp.at(uMid - halfW, vFront, zEave), sp.at(uMid + halfW, vFront, zEave), sp.at(uMid, vFront, zEave + rise - 0.05), gableCol, undefined, [...sp.e.n, 0]);
  // Bold bargeboards framing the gable triangle.
  sp.beam(l, vF + 0.03, zEave - 0.02, uMid, vF + 0.03, zEave + rise + 0.05, 0.075, trimCol, 5);
  sp.beam(r, vF + 0.03, zEave - 0.02, uMid, vF + 0.03, zEave + rise + 0.05, 0.075, trimCol, 5);
  if (finials) {
    // Extended carved ridgepole + crossed horsehead spikes above the gable apex.
    sp.beam(uMid, vBack, zEave + rise + 0.07, uMid, vF + 0.25, zEave + rise + 0.07, 0.07, trimCol, 6);
    sp.beam(uMid - 0.28, vF + 0.05, zEave + rise - 0.14, uMid + 0.24, vF + 0.05, zEave + rise + 0.42, 0.055, trimCol, 5);
    sp.beam(uMid + 0.28, vF + 0.05, zEave + rise - 0.14, uMid - 0.24, vF + 0.05, zEave + rise + 0.42, 0.055, trimCol, 5);
  }
}

/** Shared helper for rectangular inset core walls in cultural veranda styles. */
export function insetRectFor(uv: readonly XY[], doorEdge: number, back: number, front: number, side: number): XY[] | null {
  if (!isNearRect(uv) || doorEdge < 0) return null;
  const e = edgeFrame(uv, doorEdge);
  const fSide = edgeFrame(uv, (doorEdge + 1) % 4);
  const span = e.len;
  const depth = fSide.len;
  if (span - side * 2 < 2.4 || depth - front - back < 2.2) return null;
  const pt = (u: number, v: number): XY => [e.m[0] + u * e.t[0] + v * e.n[0], e.m[1] + u * e.t[1] + v * e.n[1]];
  const hw = span / 2 - side;
  return ensureCcw([pt(-hw, -front), pt(hw, -front), pt(hw, -depth + back), pt(-hw, -depth + back)]);
}

/** True iff `uv` is a four-vertex near-rectangle (every interior corner within ~8 degrees of 90°). */
export function isNearRect(uv: readonly XY[]): boolean {
  if (uv.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = uv[(i + 3) % 4], b = uv[i], c = uv[(i + 1) % 4];
    const ux = b[0] - a[0], uy = b[1] - a[1];
    const vx = c[0] - b[0], vy = c[1] - b[1];
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 0.4 || lv < 0.4) return false;
    if (Math.abs((ux * vx + uy * vy) / (lu * lv)) > 0.14) return false;
  }
  return true;
}

/** Exact Euclidean distance from (x, y) to the nearest edge segment of polygon `uv`. */
export function edgeDistance(x: number, y: number, uv: readonly XY[]): number {
  let best = Infinity;
  for (let i = 0; i < uv.length; i++) {
    const [ax, ay] = uv[i], [bx, by] = uv[(i + 1) % uv.length];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1);
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

/** True iff vertex `i` of a CCW polygon bends outward (convex corner). */
export function isConvexCorner(uv: readonly XY[], i: number): boolean {
  const n = uv.length;
  const p = uv[(i + n - 1) % n], c = uv[i], q = uv[(i + 1) % n];
  return (c[0] - p[0]) * (q[1] - c[1]) - (c[1] - p[1]) * (q[0] - c[0]) > 1e-4;
}

/** Approximate pole of inaccessibility: deepest interior point inside any concave or skewed polygon. */
export function deepestPoint(uv: readonly XY[], fallback: XY = [0, 0]): { x: number; y: number; dist: number } {
  if (pointInRing(fallback[0], fallback[1], uv)) {
    const d0 = edgeDistance(fallback[0], fallback[1], uv);
    if (isNearRect(uv)) return { x: fallback[0], y: fallback[1], dist: d0 };
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of uv) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  let best = { x: fallback[0], y: fallback[1], dist: pointInRing(fallback[0], fallback[1], uv) ? edgeDistance(fallback[0], fallback[1], uv) : 0 };
  const steps = 11;
  for (let i = 1; i < steps; i++) {
    for (let j = 1; j < steps; j++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const y = y0 + ((y1 - y0) * j) / steps;
      if (!pointInRing(x, y, uv)) continue;
      const d = edgeDistance(x, y, uv);
      if (d > best.dist) best = { x, y, dist: d };
    }
  }
  return best;
}

/** Checks that an axis-aligned rectangle (and its edge midpoints) lies solidly inside `uv`. */
export function boxFitsInRing(cx: number, cy: number, hx: number, hy: number, uv: readonly XY[], pad = 0.05): boolean {
  const pts: XY[] = [
    [cx, cy],
    [cx - hx, cy - hy], [cx + hx, cy - hy], [cx + hx, cy + hy], [cx - hx, cy + hy],
    [cx, cy - hy], [cx, cy + hy], [cx - hx, cy], [cx + hx, cy],
  ];
  return pts.every(([x, y]) => pointInRing(x, y, uv) && edgeDistance(x, y, uv) >= pad);
}

/** Concave-safe extruded slab using `band` and ear-clipped triangles (never bridges L/U/T notches). */
export function polySlab(mesh: Mesh, uv: readonly XY[], tris: Tri[], z0: number, z1: number, sideCol: RGB, topCol: RGB, pat: number = PATTERN.plain): void {
  if (z1 - z0 < 1e-4) return;
  const flat = planeRoof([]);
  band(mesh, uv, z1, flat, 0, null, sideCol, pat, z1, -1, pat, z0);
  roofSurface(mesh, tris, z1, flat, topCol, NOFAC);
}

/** Packs a main circular rondavel and optional wing rondavels cleanly inside any complex polygon. */
export function packRondavelsInRing(uv: readonly XY[]): { x: number; y: number; r: number }[] {
  const main = deepestPoint(uv, [0, 0]);
  if (main.dist < 1.2) return [];
  const huts: { x: number; y: number; r: number }[] = [{ x: main.x, y: main.y, r: main.dist }];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of uv) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const steps = 11;
  for (let pass = 0; pass < 3; pass++) {
    let best: { x: number; y: number; r: number } | null = null;
    for (let i = 1; i < steps; i++) {
      for (let j = 1; j < steps; j++) {
        const x = x0 + ((x1 - x0) * i) / steps;
        const y = y0 + ((y1 - y0) * j) / steps;
        if (!pointInRing(x, y, uv)) continue;
        const ed = edgeDistance(x, y, uv);
        if (ed < 1.35) continue;
        const free = Math.min(ed, ...huts.map((h) => Math.hypot(x - h.x, y - h.y) - h.r * 0.96));
        if (free >= 1.3 && (!best || free > best.r)) best = { x, y, r: free };
      }
    }
    if (!best) break;
    huts.push(best);
  }
  return huts;
}

/** Subdivides a triangle recursively so curved polygon roofs follow concave L/U/T silhouettes smoothly. */
function subdivideTris(tris: Tri[], depth: number): Tri[] {
  let cur = tris;
  for (let d = 0; d < depth; d++) {
    const next: Tri[] = [];
    for (const [a, b, c] of cur) {
      const ab: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const bc: XY = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
      const ca: XY = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    cur = next;
  }
  return cur;
}

/** Polygon-faithful curved roof for L/U/T/trapezoid/irregular foundations (concave sag + upturned convex corners). */
export function curvedPolygonRoof(
  mesh: Mesh,
  uv: readonly XY[],
  tris: Tri[],
  zEave: number,
  rise: number,
  overhang: number,
  cornerLift: number,
  roofCol: RGB,
  trimCol: RGB,
  near: boolean,
): number {
  const off = overhang > 0 ? offsetRing(uv, overhang) : null;
  const offTris = off ? triangulate(off) : null;
  const ring = off && offTris ? off : uv;
  const baseTris = off && offTris ? offTris : tris;
  const maxDp = deepestPoint(ring);
  const maxD = Math.max(0.8, maxDp.dist);
  const convexCorners: XY[] = [];
  for (let i = 0; i < ring.length; i++) if (isConvexCorner(ring, i)) convexCorners.push(ring[i]);
  const liftAt = (x: number, y: number): number => {
    const d = edgeDistance(x, y, ring);
    const t = clamp(d / maxD, 0, 1);
    const sag = rise * Math.pow(t, 1.35);
    let flare = 0;
    if (cornerLift > 0) {
      for (const [cx, cy] of convexCorners) {
        const dist = Math.hypot(x - cx, y - cy);
        if (dist < 2.2) flare = Math.max(flare, cornerLift * Math.pow(1 - dist / 2.2, 2.1));
      }
    }
    return zEave + sag + flare;
  };
  // Split whichever triangle contains the interior peak `maxDp` so far LOD preserves the exact maxZ apex.
  const seededTris: Tri[] = [];
  let insertedPeak = false;
  const peakPt: XY = [maxDp.x, maxDp.y];
  for (const tri of baseTris) {
    if (!insertedPeak && pointInRing(peakPt[0], peakPt[1], tri)) {
      insertedPeak = true;
      seededTris.push([tri[0], tri[1], peakPt], [tri[1], tri[2], peakPt], [tri[2], tri[0], peakPt]);
    } else {
      seededTris.push(tri);
    }
  }
  const sub = subdivideTris(seededTris, near ? 2 : 1);
  const thick = 0.16;
  const soffit = shade(roofCol, 0.48);
  const downHint: P3 = [0, 0, -1];
  let maxZ = zEave;
  for (const [a, b, c] of sub) {
    const pa: P3 = [a[0], a[1], liftAt(a[0], a[1])];
    const pb: P3 = [b[0], b[1], liftAt(b[0], b[1])];
    const pc: P3 = [c[0], c[1], liftAt(c[0], c[1])];
    maxZ = Math.max(maxZ, pa[2], pb[2], pc[2]);
    mesh.flat(pa, pb, pc, roofCol, ROOF_FAC);
    mesh.flat([pa[0], pa[1], pa[2] - thick], [pb[0], pb[1], pb[2] - thick], [pc[0], pc[1], pc[2] - thick], soffit, undefined, downHint);
  }
  // Eave fascia rim hugging the exact subdivided polygon contour (matches subdivideTris depth on both LODs).
  const fascia = shade(trimCol, 0.92);
  const segs = near ? 4 : 2;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const norm: P3 = [(b[1] - a[1]) / (len || 1), -(b[0] - a[0]) / (len || 1), 0];
    for (let k = 0; k < segs; k++) {
      const f0 = k / segs, f1 = (k + 1) / segs;
      const p0: XY = [a[0] + (b[0] - a[0]) * f0, a[1] + (b[1] - a[1]) * f0];
      const p1: XY = [a[0] + (b[0] - a[0]) * f1, a[1] + (b[1] - a[1]) * f1];
      const z0 = liftAt(p0[0], p0[1]), z1 = liftAt(p1[0], p1[1]);
      quadMesh(mesh, [p0[0], p0[1], z0], [p1[0], p1[1], z1], [p1[0], p1[1], z1 - thick], [p0[0], p0[1], z0 - thick], fascia, undefined, norm);
    }
  }
  return maxZ;
}

/** Iconic Russian curved ogee-barrel ("бочка") gable roof for porches and carved terem mezzanines. */
export function bochkaRoof(
  mesh: Mesh,
  sp: EdgeSpace,
  uMid: number,
  halfW: number,
  vBack: number,
  vFront: number,
  zEave: number,
  rise: number,
  overhang: number,
  roofCol: RGB,
  gableCol: RGB,
  trimCol: RGB,
  finial: boolean,
): void {
  // Smooth ogee-keel curve from outer eave (t = 1) curving inward, swelling, peaking sharply at t = 0.
  const prof: [number, number][] = [
    [1.06, 0.0],
    [0.92, 0.14],
    [1.02, 0.34],
    [0.86, 0.56],
    [0.54, 0.78],
    [0.22, 0.91],
    [0.0, 1.0],
  ];
  const vF = vFront + overhang;
  const soffit = shade(roofCol, 0.48);
  const thick = 0.09;
  for (const side of [-1, 1] as const) {
    for (let i = 0; i + 1 < prof.length; i++) {
      const [x0, z0] = prof[i], [x1, z1] = prof[i + 1];
      const u0 = uMid + side * x0 * (halfW + overhang);
      const u1 = uMid + side * x1 * (halfW + overhang);
      const za = zEave + z0 * rise, zb = zEave + z1 * rise;
      sp.quad(sp.at(u0, vBack, za), sp.at(u1, vBack, zb), sp.at(u1, vFront + overhang, zb), sp.at(u0, vFront + overhang, za), shade(roofCol, side < 0 ? 1.0 : 0.93), ROOF_FAC);
      sp.quad(sp.at(u0, vBack, za - thick), sp.at(u1, vBack, zb - thick), sp.at(u1, vF, zb - thick), sp.at(u0, vF, za - thick), soffit, undefined, [0, 0, -1]);
      // White carved scalloped bargeboard rim along the front curve.
      sp.beam(u0, vF + 0.02, za, u1, vF + 0.02, zb, 0.06, trimCol, 5);
    }
  }
  // Curved front gable fill inside the bochka profile.
  for (let i = 0; i + 1 < prof.length; i++) {
    const [x0, z0] = prof[i], [x1, z1] = prof[i + 1];
    const zA = zEave + z0 * rise, zB = zEave + z1 * rise;
    const hw = halfW;
    mesh.flat(sp.at(uMid - x0 * hw, vFront, zA), sp.at(uMid + x0 * hw, vFront, zA), sp.at(uMid + x1 * hw, vFront, zB), gableCol, undefined, [...sp.e.n, 0]);
    mesh.flat(sp.at(uMid - x0 * hw, vFront, zA), sp.at(uMid + x1 * hw, vFront, zB), sp.at(uMid - x1 * hw, vFront, zB), gableCol, undefined, [...sp.e.n, 0]);
  }
  // Carved hanging lace pendant ("полотенце") beneath the peak & extended ridge finial.
  if (finial) {
    sp.beam(uMid, vBack, zEave + rise + 0.06, uMid, vF + 0.24, zEave + rise + 0.06, 0.07, trimCol, 5);
    sp.slab(uMid - 0.14, uMid + 0.14, vFront - 0.02, vFront + 0.08, zEave + rise - 0.56, zEave + rise - 0.06, trimCol, trimCol);
    sp.beam(uMid, vF + 0.04, zEave + rise + 0.02, uMid, vF + 0.04, zEave + rise + 0.48, 0.05, trimCol, 5);
  }
}

/** Exact minimum roof Z along an edge at outward normal offset `v`, so trims/beams never poke through sloping eaves. */
export function edgeRoofMinZ(roof: Roof, eaves: number, sp: EdgeSpace, v: number): number {
  const hw = sp.e.len / 2;
  const p0 = sp.point(-hw, v), pm = sp.point(0, v), p1 = sp.point(hw, v);
  return eaves + Math.min(roof.rise(p0[0], p0[1]), roof.rise(pm[0], pm[1]), roof.rise(p1[0], p1[1]));
}

/** Exact minimum roof Z over a square corner post centred at `(x, y)` with half-width `hs`. */
export function safeCornerZ(roof: Roof, eaves: number, x: number, y: number, hs: number): number {
  return eaves + Math.min(
    roof.rise(x - hs, y - hs),
    roof.rise(x + hs, y - hs),
    roof.rise(x + hs, y + hs),
    roof.rise(x - hs, y + hs),
  );
}

export interface WindowSlot {
  u: number;
  z0: number;
  z1: number;
  ww: number;
}

/** Exact TS mirror of `windows()` + `grid()` + `nearDoor()` in `townMesh.wgsl` so 3D frames line up pixel-for-pixel. */
export function windowLayoutFor(len: number, top: number, pat: number, hasDoor: boolean, isDoorEdge: boolean): WindowSlot[] {
  const spec =
    pat === PATTERN.house
      ? { floorH: 3.0, sill: 0.9, wh: 1.25, ww: 1.0, sp: 2.6 }
      : pat === PATTERN.cabin
        ? { floorH: 3.0, sill: 0.9, wh: 1.0, ww: 0.85, sp: 2.4 }
        : null;
  if (!spec || len < spec.ww + 1.4) return [];
  const n = Math.floor((len - 1.4 - spec.ww) / spec.sp) + 1;
  if (n < 1) return [];
  const start = (len - (n - 1) * spec.sp) * 0.5;
  const reach = 0.5 + 0.12 + (spec.ww + 0.27) * 0.5;
  const out: WindowSlot[] = [];
  for (let fl = 0; fl * spec.floorH + spec.sill + spec.wh <= top - 0.25; fl++) {
    const z0 = fl * spec.floorH + spec.sill;
    const z1 = z0 + spec.wh;
    for (let k = 0; k < n; k++) {
      const s = start + k * spec.sp;
      if (isDoorEdge && hasDoor && Math.abs(s - len * 0.5) < reach && z0 < 2.4) continue;
      out.push({ u: s - len * 0.5, z0, z1, ww: spec.ww });
    }
  }
  return out;
}

/** Hollow cream/timber window frame ("наличник") framing a shader-painted window opening without covering the glass. */
export function drawWindowFrame(sp: EdgeSpace, u: number, wz0: number, wz1: number, ww: number, frameCol: RGB): void {
  const hw = ww * 0.5;
  const fw = 0.10;
  sp.slab(u - hw - fw - 0.03, u + hw + fw + 0.03, -0.02, 0.085, wz1, wz1 + 0.11, frameCol, shade(frameCol, 1.06));
  sp.slab(u - hw - fw, u - hw, -0.02, 0.07, wz0, wz1, frameCol, frameCol);
  sp.slab(u + hw, u + hw + fw, -0.02, 0.07, wz0, wz1, frameCol, frameCol);
  sp.slab(u - hw - fw - 0.04, u + hw + fw + 0.04, -0.02, 0.105, wz0 - 0.11, wz0, shade(frameCol, 0.92), frameCol);
}

/** Solid crisp 3D framed window with glass pane, glazing cross-bars and sill (for facades without shader window grids). */
export function drawWindow3D(
  sp: EdgeSpace,
  u: number,
  wz0: number,
  wz1: number,
  halfW: number,
  frameCol: RGB,
  glassCol: RGB,
  sillCol: RGB = shade(frameCol, 0.92),
): void {
  if (wz1 <= wz0 + 0.32 || halfW < 0.18) return;
  const fw = 0.085;
  sp.slab(u - halfW, u + halfW, -0.01, 0.032, wz0, wz1, glassCol, glassCol);
  sp.slab(u - halfW - fw, u + halfW + fw, -0.01, 0.068, wz1, wz1 + 0.095, frameCol, shade(frameCol, 1.06));
  sp.slab(u - halfW - fw - 0.03, u + halfW + fw + 0.03, -0.01, 0.095, wz0 - 0.095, wz0, sillCol, shade(sillCol, 1.08));
  sp.slab(u - halfW - fw, u - halfW, -0.01, 0.058, wz0, wz1, frameCol, frameCol);
  sp.slab(u + halfW, u + halfW + fw, -0.01, 0.058, wz0, wz1, frameCol, frameCol);
  // Crisp cross glazing bars.
  const zBar = wz0 + (wz1 - wz0) * 0.6;
  sp.slab(u - 0.026, u + 0.026, 0.026, 0.048, wz0, wz1, frameCol, frameCol);
  sp.slab(u - halfW, u + halfW, 0.026, 0.048, zBar - 0.024, zBar + 0.024, frameCol, frameCol);
}
