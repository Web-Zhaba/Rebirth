// Nine bespoke sacred sanctuary architectures for the chapel across all ARCH_STYLE_IDS.
// Every roof overhang and cornice closes its underside soffit; every finial, cross, torii beam,
// balustrade, and tower rests solidly on its parent so auditModelConnectivity() reports zero floating parts.
import { edgeFrame, frontEdge } from "../facade";
import type { StyleIdentity } from "../../sim/cultureCatalog";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  deepestPoint,
  edgeSpace,
  edgeStair,
  isNearRect,
  polySlab,
  quadMesh,
  saddleThatchRoof,
  steppedMerlons,
} from "../../map/culturalRoofs";
import {
  PATTERN,
  ROOF_FAC,
  clamp,
  cylinder,
  framed,
  Mesh,
  prism,
  pyramid,
  revolve,
  rgb,
  rng,
  shade,
  square,
  type Model,
  type P3,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import type { TownOptions } from "../../map/townKit";

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
  gold: RGB;
  red: RGB;
}

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

function palOf(s: StyleIdentity, tint: RGB | null): Pal {
  const { climate, materialProfileId: m, token: t } = s;
  const matWall = rgb(m === "brick" ? "#b36f54" : m === "stone" ? "#aba394" : m === "earth" ? "#cca982" : "#9c7c57");
  const baseWall = mixRgb(matWall, rgb(t.wall), 0.78);
  const climWall = climate === "dry-hot" ? mixRgb(baseWall, rgb("#efe3c8"), 0.14) : climate === "cold" ? shade(baseWall, 0.94) : baseWall;
  const wall = tint ?? climWall;
  const roof = tint ? mixRgb(rgb(t.roof), tint, 0.4) : rgb(t.roof);
  const accent = tint ? mixRgb(rgb(t.accent), tint, 0.35) : rgb(t.accent);
  return {
    wall,
    roof,
    accent,
    dark: shade(accent, 0.52),
    wood: shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9),
    stone: tint ? mixRgb(rgb("#9f988a"), tint, 0.22) : rgb("#9f988a"),
    gold: tint ? mixRgb(rgb("#d8b058"), tint, 0.25) : rgb("#d8b058"),
    red: tint ? mixRgb(rgb("#9e3d2b"), tint, 0.35) : rgb("#9e3d2b"),
  };
}

/** Local sanctuary frame: `s` runs left-right (-W..+W), `f` runs rear (-D) to street-front (+D). */
interface SFrame {
  mesh: Mesh;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  fx: number;
  fy: number;
  hw: number; // half-width along s
  hd: number; // half-depth along f
  near: boolean;
  pt: (s: number, f: number) => XY;
  p3: (s: number, f: number, z: number) => P3;
  box: (s0: number, s1: number, f0: number, f1: number, z0: number, z1: number, col: RGB, top?: RGB, pat?: number, capBottom?: boolean) => void;
  post: (s: number, f: number, r: number, z0: number, z1: number, col: RGB, seg?: number) => void;
  beam: (s0: number, f0: number, z0: number, s1: number, f1: number, z1: number, r: number, col: RGB, seg?: number) => void;
  rev: (s: number, f: number, z0: number, prof: readonly XY[], col: RGB, seg?: number) => void;
  gable: (s0: number, s1: number, f0: number, f1: number, zE: number, rise: number, oh: number, roofC: RGB, wallC: RGB, trimC?: RGB, alongF?: boolean) => void;
  cross: (s: number, f: number, z0: number, h: number, col: RGB) => void;
}

function makeFrame(mesh: Mesh, cx: number, cy: number, fx: number, fy: number, hw: number, hd: number, near: boolean): SFrame {
  // Right-handed: t = (-fy, fx) or (fy, -fx); pick so det([t, f]) = 1 -> t = (fy, -fx).
  const tx = fy, ty = -fx;
  const pt = (s: number, f: number): XY => [cx + tx * s + fx * f, cy + ty * s + fy * f];
  const p3 = (s: number, f: number, z: number): P3 => [cx + tx * s + fx * f, cy + ty * s + fy * f, z];
  const rectPoly = (s0: number, s1: number, f0: number, f1: number): XY[] => {
    const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
    const fo = Math.min(f0, f1), fi = Math.max(f0, f1);
    return [pt(lo, fo), pt(hi, fo), pt(hi, fi), pt(lo, fi)];
  };
  const box: SFrame["box"] = (s0, s1, f0, f1, z0, z1, col, top, pat = PATTERN.plain, capBottom = false) => {
    const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
    const fo = Math.min(f0, f1), fi = Math.max(f0, f1);
    if (hi - lo < 1e-4 || fi - fo < 1e-4 || z1 - z0 < 1e-4) return;
    prism(mesh, rectPoly(lo, hi, fo, fi), z0, z1, col, top ?? shade(col, 1.08), pat);
    if (capBottom) {
      quadMesh(mesh, p3(lo, fo, z0), p3(lo, fi, z0), p3(hi, fi, z0), p3(hi, fo, z0), shade(col, 0.55), undefined, [0, 0, -1]);
    }
  };
  const post: SFrame["post"] = (s, f, r, z0, z1, col, seg = 6) => {
    if (z1 - z0 < 1e-4) return;
    cylinder(mesh, p3(s, f, z0), p3(s, f, z1), r, col, shade(col, 0.9), seg);
  };
  const beam: SFrame["beam"] = (s0, f0, z0, s1, f1, z1, r, col, seg = 5) => {
    cylinder(mesh, p3(s0, f0, z0), p3(s1, f1, z1), r, col, shade(col, 0.85), seg);
  };
  const rev: SFrame["rev"] = (s, f, z0, prof, col, seg = 10) => {
    const q = pt(s, f);
    revolve(mesh, q[0], q[1], z0, prof, col, seg);
  };
  const gable: SFrame["gable"] = (s0, s1, f0, f1, zE, rise, oh, roofC, wallC, trimC, alongF = true) => {
    const sm = (s0 + s1) / 2, fm = (f0 + f1) / 2;
    const sof = shade(roofC, 0.48), th = 0.1;
    const down: P3 = [0, 0, -1];
    if (alongF) {
      const l = s0 - oh, r = s1 + oh, a = f0 - oh, b = f1 + oh;
      quadMesh(mesh, p3(l, a, zE), p3(sm, a, zE + rise), p3(sm, b, zE + rise), p3(l, b, zE), roofC, ROOF_FAC);
      quadMesh(mesh, p3(sm, a, zE + rise), p3(r, a, zE), p3(r, b, zE), p3(sm, b, zE + rise), shade(roofC, 0.92), ROOF_FAC);
      quadMesh(mesh, p3(l, a, zE - th), p3(sm, a, zE + rise - th), p3(sm, b, zE + rise - th), p3(l, b, zE - th), sof, undefined, down);
      quadMesh(mesh, p3(sm, a, zE + rise - th), p3(r, a, zE - th), p3(r, b, zE - th), p3(sm, b, zE + rise - th), sof, undefined, down);
      // Gable triangular end walls + ridge fascia.
      mesh.flat(p3(s0, f0, zE), p3(s1, f0, zE), p3(sm, f0, zE + rise), wallC, undefined, [-fx, -fy, 0]);
      mesh.flat(p3(s0, f1, zE), p3(s1, f1, zE), p3(sm, f1, zE + rise), wallC, undefined, [fx, fy, 0]);
      for (const ff of [a, b]) {
        quadMesh(mesh, p3(l, ff, zE), p3(sm, ff, zE + rise), p3(sm, ff, zE + rise - th), p3(l, ff, zE - th), trimC ?? sof);
        quadMesh(mesh, p3(sm, ff, zE + rise), p3(r, ff, zE), p3(r, ff, zE - th), p3(sm, ff, zE + rise - th), trimC ?? sof);
      }
      if (trimC) beam(sm, a - 0.1, zE + rise + 0.04, sm, b + 0.1, zE + rise + 0.04, 0.08, trimC, 5);
    } else {
      const l = s0 - oh, r = s1 + oh, a = f0 - oh, b = f1 + oh;
      quadMesh(mesh, p3(l, a, zE), p3(l, fm, zE + rise), p3(r, fm, zE + rise), p3(r, a, zE), roofC, ROOF_FAC);
      quadMesh(mesh, p3(l, fm, zE + rise), p3(l, b, zE), p3(r, b, zE), p3(r, fm, zE + rise), shade(roofC, 0.92), ROOF_FAC);
      quadMesh(mesh, p3(l, a, zE - th), p3(l, fm, zE + rise - th), p3(r, fm, zE + rise - th), p3(r, a, zE - th), sof, undefined, down);
      quadMesh(mesh, p3(l, fm, zE + rise - th), p3(l, b, zE - th), p3(r, b, zE - th), p3(r, fm, zE + rise - th), sof, undefined, down);
      mesh.flat(p3(s0, f0, zE), p3(s0, f1, zE), p3(s0, fm, zE + rise), wallC, undefined, [-tx, -ty, 0]);
      mesh.flat(p3(s1, f0, zE), p3(s1, f1, zE), p3(s1, fm, zE + rise), wallC, undefined, [tx, ty, 0]);
      for (const ss of [l, r]) {
        quadMesh(mesh, p3(ss, a, zE), p3(ss, fm, zE + rise), p3(ss, fm, zE + rise - th), p3(ss, a, zE - th), trimC ?? sof);
        quadMesh(mesh, p3(ss, fm, zE + rise), p3(ss, b, zE), p3(ss, b, zE - th), p3(ss, fm, zE + rise - th), trimC ?? sof);
      }
      if (trimC) beam(l - 0.1, fm, zE + rise + 0.04, r + 0.1, fm, zE + rise + 0.04, 0.08, trimC, 5);
    }
  };
  const cross: SFrame["cross"] = (s, f, z0, h, col) => {
    beam(s, f, z0 - 0.12, s, f, z0 + h, 0.045, col, 4);
    beam(s - h * 0.34, f, z0 + h * 0.66, s + h * 0.34, f, z0 + h * 0.66, 0.038, col, 4);
  };
  return { mesh, cx, cy, tx, ty, fx, fy, hw, hd, near, pt, p3, box, post, beam, rev, gable, cross };
}

/** Closed pyramidal roof with underside soffit cap so overhangs never stay open-bottomed. */
function closedPyramid(F: SFrame, s0: number, s1: number, f0: number, f1: number, z: number, h: number, col: RGB): void {
  const poly = [F.pt(s0, f0), F.pt(s1, f0), F.pt(s1, f1), F.pt(s0, f1)];
  pyramid(F.mesh, poly, z, h, col);
  quadMesh(F.mesh, F.p3(s0, f0, z), F.p3(s0, f1, z), F.p3(s1, f1, z), F.p3(s1, f0, z), shade(col, 0.48), undefined, [0, 0, -1]);
}

/** Subtle dark weathered wooden onion dome (главка) for Northern Russian wooden churches. */
function timberGlavka(F: SFrame, s: number, f: number, z0: number, r: number, h: number, col: RGB, crossCol: RGB): number {
  const seg = F.near ? 10 : 6;
  // Neck collar sunk solidly into tent apex, compact weathered aspen onion, simple cross.
  F.rev(s, f, z0 - 0.22, [[r * 0.56, 0], [r * 0.56, 0.36], [r * 0.96, 0.36 + h * 0.22], [r * 0.94, 0.36 + h * 0.42], [r * 0.58, 0.36 + h * 0.68], [r * 0.22, 0.36 + h * 0.88], [0, 0.36 + h]], col, seg);
  const top = z0 + 0.14 + h;
  F.cross(s, f, top, Math.max(0.7, r * 1.15), crossCol);
  return top + Math.max(0.7, r * 1.15);
}

/** Austere Novgorod/Pskov helmet dome (шлемовидная глава) with muted forged cross. */
function helmetDome(F: SFrame, s: number, f: number, z0: number, r: number, h: number, col: RGB, crossCol: RGB): number {
  const seg = F.near ? 14 : 8;
  F.rev(
    s,
    f,
    z0 - 0.16,
    [
      [r * 0.88, 0],
      [r * 1.07, h * 0.12],
      [r * 0.96, h * 0.3],
      [r * 0.68, h * 0.56],
      [r * 0.34, h * 0.78],
      [r * 0.1, h * 0.93],
      [0, h],
    ],
    col,
    seg,
  );
  const top = z0 - 0.16 + h;
  F.cross(s, f, top, Math.max(0.85, r * 1.05), crossCol);
  return top + Math.max(0.85, r * 1.05);
}

/** Curved Novgorod zakomara vault gable extruded flush from the masonry cube wall. */
function zakomara(
  F: SFrame,
  axis: "f" | "s",
  sign: -1 | 1,
  wallPos: number,
  uMid: number,
  halfW: number,
  inDepth: number,
  outProj: number,
  z0: number,
  archH: number,
  wallCol: RGB,
  capCol: RGB,
): void {
  const segs = F.near ? 6 : 4;
  const p = (u: number, d: number, z: number): P3 =>
    axis === "f" ? F.p3(u, sign * d, z) : F.p3(sign * d, u, z);
  const dIn = wallPos - inDepth;
  const dOut = wallPos + outProj;
  const nOut: P3 = axis === "f" ? [F.fx * sign, F.fy * sign, 0] : [F.tx * sign, F.ty * sign, 0];
  const nIn: P3 = [-nOut[0], -nOut[1], 0];
  const pts: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI;
    // Slightly pointed ogee-free Romanesque/Novgorod semicircular curve.
    pts.push([uMid + Math.cos(a) * halfW, z0 + Math.sin(a) * archH]);
  }
  const cOut = p(uMid, dOut, z0);
  const cIn = p(uMid, dIn, z0);
  for (let i = 0; i < segs; i++) {
    const [u0, zA] = pts[i];
    const [u1, zB] = pts[i + 1];
    F.mesh.flat(cOut, p(u0, dOut, zA), p(u1, dOut, zB), wallCol, undefined, nOut);
    F.mesh.flat(cIn, p(u1, dIn, zB), p(u0, dIn, zA), wallCol, undefined, nIn);
    quadMesh(F.mesh, p(u0, dIn, zA), p(u0, dOut, zA), p(u1, dOut, zB), p(u1, dIn, zB), capCol);
  }
}

/** Solid stepped stair descending along +f from fIn (zTop) down to fOut (zBot). */
function frontStair(F: SFrame, hw: number, fIn: number, fOut: number, zBot: number, zTop: number, col: RGB, tread: RGB): void {
  const n = Math.max(2, Math.min(6, Math.round((zTop - zBot) / 0.22)));
  for (let k = 0; k < n; k++) {
    const f0 = fIn + ((fOut - fIn) * k) / n;
    const f1 = fIn + ((fOut - fIn) * (k + 1)) / n;
    const z = zTop - (zTop - zBot) * ((k + 0.5) / n);
    F.box(-hw, hw, f0, f1, zBot, Math.max(zBot + 0.08, z), col, tread, PATTERN.masonry);
  }
}

function buildRussianChapel(F: SFrame, style: StyleIdentity, h: number, tint: RGB | null): void {
  const blend = (hex: string, f = 0.24): RGB => (tint ? mixRgb(rgb(hex), tint, f) : rgb(hex));
  const isStone = style.materialProfileId === "stone" || style.materialProfileId === "brick" || style.eraBand >= 3;

  if (isStone) {
    // Authentic Novgorod/Pskov белокаменный храм: lime-white cube, pilasters (лопатки), zakomary, apse, drum & helmet dome.
    const lime = blend("#d6cfc0", 0.18);
    const limeMid = shade(lime, 0.94);
    const rubble = blend("#7d7a72", 0.18);
    const ironRoof = blend("#484e52", 0.2);
    const verdigris = blend("#4f6d63", 0.22);
    const oak = blend("#4e4032", 0.2);
    const slit = rgb("#2b2e31");
    const bronze = blend("#8a7954", 0.18);

    const w = Math.min(F.hw * 0.78, 2.85), d = Math.min(F.hd * 0.46, 2.75);
    const plinthH = 0.52;
    const wallH = clamp(h * 0.54, 4.4, 5.4);

    // Broad rubble plinth anchoring cube, apse, and entry portal.
    F.box(-w - 0.36, w + 0.36, -d - 1.55, d + 1.55, 0, plinthH, rubble, shade(rubble, 1.1), PATTERN.masonry);
    // Austere thick whitewashed limestone cube (четверик).
    F.box(-w, w, -d, d, plinthH, wallH, lime, limeMid, PATTERN.plain);

    // Vertical pilasters (лопатки) dividing each face into 3 classical прясла bays.
    const pxs = [-w + 0.16, -w * 0.34, w * 0.34, w - 0.16];
    const pys = [-d + 0.16, -d * 0.34, d * 0.34, d - 0.16];
    for (const fy of [-1, 1]) {
      for (const sx of pxs) {
        const f0 = fy > 0 ? d - 0.04 : -d - 0.12;
        const f1 = fy > 0 ? d + 0.12 : -d + 0.04;
        F.box(sx - 0.16, sx + 0.16, f0, f1, plinthH, wallH + 0.02, shade(lime, 1.03), lime);
      }
    }
    for (const sx of [-1, 1]) {
      for (const fy of pys) {
        const s0 = sx > 0 ? w - 0.04 : -w - 0.12;
        const s1 = sx > 0 ? w + 0.12 : -w + 0.04;
        F.box(s0, s1, fy - 0.16, fy + 0.16, plinthH, wallH + 0.02, shade(lime, 1.03), lime);
      }
    }

    // Restrained horizontal stone cornice belt (поребрик) around the eaves line.
    F.box(-w - 0.15, w + 0.15, -d - 0.15, d + 0.15, wallH - 0.24, wallH - 0.04, shade(lime, 0.9), lime, PATTERN.plain, true);

    // Narrow deeply-set slit windows (щелевидные окна) in side bays.
    if (F.near) {
      for (const sx of [-1, 1]) {
        const s0 = sx > 0 ? w - 0.04 : -w - 0.06;
        const s1 = sx > 0 ? w + 0.06 : -w + 0.04;
        for (const fy of [-d * 0.66, 0, d * 0.66]) {
          F.box(s0, s1, fy - 0.1, fy + 0.1, plinthH + 1.85, plinthH + 2.95, slit, slit);
        }
      }
    }

    // Classic triple arched закомары roof crowns along all 4 facades wrapping around an aged dark-iron vault roof.
    const zCov = wallH - 0.04;
    const centerHW = w * 0.36, sideHW = w * 0.28;
    const centerHD = d * 0.36, sideHD = d * 0.28;
    for (const fy of [-1, 1] as const) {
      zakomara(F, "f", fy, d, 0, centerHW, 0.42, 0.14, zCov, 0.92, lime, ironRoof);
      zakomara(F, "f", fy, d, -w * 0.66, sideHW, 0.36, 0.12, zCov, 0.66, limeMid, ironRoof);
      zakomara(F, "f", fy, d, w * 0.66, sideHW, 0.36, 0.12, zCov, 0.66, limeMid, ironRoof);
    }
    for (const sx of [-1, 1] as const) {
      zakomara(F, "s", sx, w, 0, centerHD, 0.42, 0.14, zCov, 0.92, lime, ironRoof);
      zakomara(F, "s", sx, w, -d * 0.66, sideHD, 0.36, 0.12, zCov, 0.66, limeMid, ironRoof);
      zakomara(F, "s", sx, w, d * 0.66, sideHD, 0.36, 0.12, zCov, 0.66, limeMid, ironRoof);
    }
    // Aged dark-iron hipped/pyramidal protective vault roof connecting zakomary smoothly inward.
    closedPyramid(F, -w - 0.12, w + 0.12, -d - 0.12, d + 0.12, zCov, 1.38, ironRoof);

    // Tall semicircular eastern rear apse (-f) with narrow slit window & dark-iron half-cone cap.
    const apR = w * 0.6, apF = -d + 0.08;
    const apH = wallH * 0.72;
    const apSeg = F.near ? 12 : 8;
    F.rev(0, apF, plinthH, [[apR, 0], [apR, apH - plinthH]], limeMid, apSeg);
    if (F.near) {
      F.rev(0, apF, apH - 0.18, [[apR + 0.08, 0], [apR + 0.08, 0.18]], shade(lime, 0.9), apSeg);
      F.box(-0.1, 0.1, apF - apR - 0.05, apF - apR + 0.05, plinthH + 1.5, plinthH + 2.45, slit, slit);
    }
    F.rev(0, apF, apH - 0.04, [[0, 0], [apR + 0.14, 0]], shade(ironRoof, 0.55), apSeg);
    F.rev(0, apF, apH - 0.04, [[apR + 0.14, 0], [apR * 0.56, 0.62], [0, 1.05]], ironRoof, apSeg);

    // Modest low arched perspective entrance portal (+f) & stone steps.
    const ptW = Math.min(w * 0.48, 1.32), ptF1 = d + 1.05;
    F.box(-ptW, ptW, d - 0.08, ptF1, plinthH, 2.75, lime, limeMid);
    F.box(-ptW - 0.08, ptW + 0.08, ptF1 - 0.18, ptF1 + 0.06, 2.6, 2.8, shade(lime, 0.9), lime, PATTERN.plain, true);
    zakomara(F, "f", 1, ptF1, 0, ptW * 0.94, 1.12, 0.08, 2.75, 0.72, lime, ironRoof);
    // Perspective recessed door frame + dark oak sanctuary door.
    F.box(-0.78, 0.78, ptF1 - 0.04, ptF1 + 0.08, plinthH, 2.38, shade(lime, 0.86), lime);
    F.box(-0.56, 0.56, ptF1 + 0.02, ptF1 + 0.12, plinthH, 2.18, oak, oak, PATTERN.boards);
    frontStair(F, 0.92, ptF1, ptF1 + 0.58, 0, plinthH, rubble, shade(rubble, 1.16));

    // Tall slender stone drum (барабан) with slit windows & muted patinated verdigris helmet dome (шлемовидная глава).
    const rDrum = Math.min(w, d) * 0.34;
    const drumZ0 = zCov + 0.45; // sunk cleanly inside vault roof
    const drumTop = zCov + 3.05;
    const dSeg = F.near ? 12 : 8;
    F.rev(0, 0, drumZ0, [[rDrum, 0], [rDrum, drumTop - drumZ0]], lime, dSeg);
    F.rev(0, 0, drumTop - 0.28, [[rDrum + 0.09, 0], [rDrum + 0.09, 0.2]], shade(lime, 0.88), dSeg);
    if (F.near) {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const cs = Math.sin(a), cf = Math.cos(a);
        const cr = rDrum - 0.01;
        F.box(cs * cr - 0.08, cs * cr + 0.08, cf * cr - 0.08, cf * cr + 0.08, zCov + 1.55, drumTop - 0.52, slit, slit);
      }
    }
    helmetDome(F, 0, 0, drumTop, rDrum * 1.12, clamp(h * 0.24, 1.65, 2.15), verdigris, bronze);
    return;
  }

  // Authentic Northern Russian wooden church (шатровая / клетская церковь: Кондопога, Варзуга, Кижи).
  const boulder = blend("#7f7b72", 0.2);
  const podklet = blend("#6c5740", 0.22);
  const logs = blend("#8c6d4d", 0.25);
  const logDark = blend("#7b6044", 0.25);
  const aspen = blend("#5c5a52", 0.22);
  const aspenLit = blend("#646159", 0.22);
  const ridge = blend("#4e4032", 0.2);
  const trim = blend("#c8b99e", 0.2);
  const slit = rgb("#2e2923");

  const w = Math.min(F.hw * 0.74, 2.65), d = Math.min(F.hd * 0.4, 2.45);
  const plinthH = 0.58, podkletH = 1.62;
  const naveTop = clamp(h * 0.48, 4.1, 4.9);

  // Fieldstone boulder base supporting nave, altar annex, and porch.
  F.box(-w - 0.42, w + 0.42, -d - 1.55, d + 2.35, 0, plinthH, boulder, shade(boulder, 1.1), PATTERN.masonry);
  // Dark weathered pine podklet + silver-amber weathered pine log четверик (PATTERN.logs avoids clipped shader windows above podklet).
  F.box(-w, w, -d, d, plinthH, podkletH, podklet, logDark, PATTERN.logs);
  F.box(-w + 0.04, w - 0.04, -d + 0.04, d - 0.04, podkletH, naveTop - 0.34, logs, shade(logs, 1.04), PATTERN.logs);
  // Subtle flared upper log eaves (повал) widening gracefully under the roof skirt.
  F.box(-w - 0.14, w + 0.14, -d - 0.14, d + 0.14, naveTop - 0.34, naveTop + 0.04, logDark, podklet, PATTERN.cabin, true);
  // Notched corner log tails (в обло).
  for (const sx of [-1, 1]) for (const fy of [-1, 1]) {
    F.box(sx * (w - 0.14) - 0.16, sx * (w - 0.14) + 0.16, fy * (d - 0.14) - 0.16, fy * (d - 0.14) + 0.16, plinthH, naveTop - 0.3, podklet);
  }
  if (F.near) {
    // Small restrained carved window frames anchored firmly inside the inset upper log wall (+/-(w - 0.04)).
    for (const sx of [-1, 1]) {
      const f0 = sx > 0 ? w - 0.08 : -w - 0.06;
      const f1 = sx > 0 ? w + 0.06 : -w + 0.08;
      const p0 = sx > 0 ? w + 0.02 : -w - 0.08;
      const p1 = sx > 0 ? w + 0.08 : -w - 0.02;
      F.box(f0, f1, -0.34, 0.34, podkletH + 0.72, podkletH + 1.52, trim, trim);
      F.box(p0, p1, -0.22, 0.22, podkletH + 0.84, podkletH + 1.4, slit, slit);
    }
  }

  // Eastern timber altar cabin (алтарный прируб) with steep silver-aspen gable roof.
  const altW = w * 0.66, altF0 = -d - 1.32;
  F.box(-altW, altW, altF0, -d + 0.12, plinthH, 3.15, logDark, logs, PATTERN.cabin);
  F.gable(-altW, altW, altF0, -d + 0.12, 3.15, 1.38, 0.24, aspen, logs, ridge, true);

  // Modest western vestibule (трапезная) & stout square-post porch with двускатный plank roof.
  const vestW = w * 0.68, vestF1 = d + 1.38;
  F.box(-vestW, vestW, d - 0.1, vestF1, plinthH, 3.15, logs, logDark, PATTERN.cabin);
  F.box(-0.6, 0.6, vestF1 - 0.02, vestF1 + 0.08, plinthH, 2.28, ridge, ridge, PATTERN.boards);
  F.gable(-vestW, vestW, d - 0.1, vestF1, 3.15, 1.24, 0.28, aspen, logDark, ridge, true);

  const pF0 = vestF1 - 0.08, pF1 = vestF1 + 0.96;
  const pHW = 1.08;
  F.box(-pHW, pHW, pF0, pF1, 0, plinthH + 0.04, boulder, shade(logDark, 1.08), PATTERN.masonry);
  frontStair(F, 0.78, pF1, pF1 + 0.56, 0, plinthH + 0.04, boulder, shade(logs, 1.05));
  for (const sx of [-1, 1]) {
    // Stout chamfered square timber porch posts with knee braces.
    F.box(sx * 0.9 - 0.1, sx * 0.9 + 0.1, pF1 - 0.24, pF1 - 0.04, plinthH + 0.04, plinthH + 1.88, podklet, ridge);
    if (F.near) {
      F.beam(sx * 0.9, pF1 - 0.14, plinthH + 1.4, sx * 0.9, pF0 + 0.18, plinthH + 1.82, 0.055, ridge, 4);
    }
  }
  F.box(-pHW + 0.02, pHW - 0.02, pF0, pF1, plinthH + 1.8, plinthH + 1.96, podklet, ridge, PATTERN.plain, true);
  F.gable(-pHW, pHW, pF0, pF1, plinthH + 1.94, 0.88, 0.22, aspenLit, logDark, ridge, true);

  // Sloped silver-aspen roof skirt (полица) transitioning cleanly from четверик into octagonal log tower (восьмерик).
  closedPyramid(F, -w - 0.42, w + 0.42, -d - 0.42, d + 0.42, naveTop - 0.02, 1.55, aspen);
  const rOct = Math.min(w, d) * 0.66;
  const drumZ0 = naveTop + 0.15;
  const drumTop = naveTop + 2.15;
  F.rev(0, 0, drumZ0, [[rOct, 0], [rOct, drumTop - drumZ0]], logs, 8);
  F.rev(0, 0, drumTop - 0.24, [[rOct + 0.14, 0], [rOct + 0.14, 0.24]], podklet, 8);
  if (F.near) {
    for (const sx of [-1, 1]) {
      F.box(sx * rOct - 0.06, sx * rOct + 0.06, -0.14, 0.14, naveTop + 1.05, drumTop - 0.45, slit, slit);
    }
  }

  // Iconic steep tapered octagonal silver-aspen лемех tent roof (шатёр) + small dark shingle главка & simple timber cross.
  F.rev(0, 0, drumTop - 0.02, [[rOct * 0.48, 0], [rOct * 1.18, 0]], shade(aspen, 0.48), 8);
  const shaterH = clamp(h * 0.4, 3.1, 3.9);
  F.rev(0, 0, drumTop - 0.02, [[rOct * 1.18, 0], [0.24, shaterH]], aspenLit, 8);
  timberGlavka(F, 0, 0, drumTop + shaterH - 0.06, 0.48, 0.96, shade(aspen, 0.84), ridge);
}

function buildNordicChapel(F: SFrame, pal: Pal, h: number): void {
  const tar = shade(pal.wall, 0.46), slate = shade(pal.roof, 0.74);
  const w1 = Math.min(F.hw * 0.9, 3.05), d1 = Math.min(F.hd * 0.68, 3.85);
  // Stone plinth + wide low ambulatory skirt wrapping the stave hall.
  F.box(-w1 - 0.25, w1 + 0.25, -d1 - 0.45, d1 + 0.55, 0, 0.48, pal.stone, shade(pal.stone, 1.14), PATTERN.masonry);
  F.box(-w1, w1, -d1, d1, 0.48, 2.75, tar, slate, PATTERN.boards);
  // Steep pyramidal skirt cap closing the ambulatory roof cleanly around the rising stave core.
  closedPyramid(F, -w1 - 0.45, w1 + 0.45, -d1 - 0.45, d1 + 0.45, 2.68, 1.95, slate);
  // Tier 2: tall vertical dark-stave nave rising cleanly out of the ambulatory skirt.
  const w2 = w1 * 0.68, d2 = d1 * 0.72;
  const naveTop = clamp(h * 0.55, 4.9, 5.8);
  F.box(-w2, w2, -d2, d2, 2.6, naveTop, tar, pal.accent, PATTERN.boards);
  // Light corner timber stave pilasters.
  for (const sx of [-1, 1]) for (const fy of [-1, 1]) {
    F.box(sx * w2 - 0.14, sx * w2 + 0.14, fy * d2 - 0.14, fy * d2 + 0.14, 2.6, naveTop + 0.06, pal.accent);
  }
  // Bold steep Nordic cross-gable roof on tier 2.
  F.gable(-w2, w2, -d2, d2, naveTop, 2.65, 0.55, slate, tar, pal.accent, true);
  // Tier 3: raised central clerestory gable + dragon-head ridge finials!
  const w3 = w2 * 0.58, d3 = d2 * 0.56;
  const t3Base = naveTop + 0.9, t3Top = naveTop + 2.45;
  F.box(-w3, w3, -d3, d3, t3Base - 0.25, t3Top, shade(tar, 1.18), pal.accent, PATTERN.boards);
  F.gable(-w3, w3, -d3, d3, t3Top, 1.85, 0.4, slate, tar, pal.accent, true);
  // Crossed soaring Viking dragon-head prows on both upper gable peaks and lower front gable!
  const dragonHead = (s: number, f: number, z: number, dirF: number) => {
    F.beam(s, f, z - 0.08, s, f + dirF * 0.92, z + 0.85, 0.085, pal.accent, 5);
    F.beam(s, f + dirF * 0.72, z + 0.65, s, f + dirF * 1.12, z + 0.72, 0.06, pal.gold, 4);
  };
  for (const dir of [-1, 1]) {
    dragonHead(0, dir * (d3 + 0.36), t3Top + 1.85, dir);
    dragonHead(0, dir * (d2 + 0.5), naveTop + 2.65, dir);
  }
  // Slender central stave ridge-turret & tall spire.
  const rT = 0.58, zSp = t3Top + 1.6;
  F.rev(0, 0, t3Top + 0.4, [[rT, 0], [rT, 1.65]], tar, 6);
  F.rev(0, 0, zSp + 0.45, [[rT * 0.4, 0], [rT * 1.24, 0]], shade(slate, 0.48), 6);
  F.rev(0, 0, zSp + 0.45, [[rT * 1.24, 0], [0.06, 2.35]], slate, 6);
  F.cross(0, 0, zSp + 2.75, 0.95, pal.gold);
  // Covered front porch gable + door + stair.
  F.box(-1.05, 1.05, d1 - 0.1, d1 + 1.05, 0.48, 2.55, tar, pal.accent, PATTERN.boards);
  F.box(-0.56, 0.56, d1 + 1.03, d1 + 1.12, 0.48, 2.18, shade(pal.red, 0.9), pal.red, PATTERN.boards);
  F.gable(-1.05, 1.05, d1 - 0.1, d1 + 1.05, 2.55, 1.15, 0.25, slate, tar, pal.accent, true);
  frontStair(F, 0.86, d1 + 0.55, d1 + 1.38, 0, 0.48, pal.stone, shade(pal.stone, 1.16));
  // Rear apse cylinder.
  F.rev(0, -d1 + 0.08, 0.48, [[w2 * 0.72, 0], [w2 * 0.72, 2.35]], tar, F.near ? 10 : 6);
  F.rev(0, -d1 + 0.08, 2.8, [[w2 * 0.82, 0], [0, 1.3]], slate, F.near ? 10 : 6);
}

function buildTimberframeChapel(F: SFrame, pal: Pal, h: number): void {
  const stone = pal.stone, oak = shade(pal.accent, 0.85), slate = shade(pal.roof, 0.82);
  const w = Math.min(F.hw * 0.78, 2.7), d = Math.min(F.hd * 0.62, 3.6);
  const eaves = clamp(h * 0.54, 4.4, 5.2), baseH = 2.1;
  // Stone plinth + lower stone nave + half-timbered upper clerestory!
  F.box(-w - 0.25, w + 0.25, -d - 0.3, d + 0.4, 0, 0.45, shade(stone, 0.9), stone, PATTERN.masonry);
  F.box(-w, w, -d, d, 0.45, baseH, stone, pal.wall, PATTERN.masonry);
  F.box(-w + 0.06, w - 0.06, -d + 0.06, d - 0.06, baseH, eaves, pal.wall, pal.wall, PATTERN.plain);
  // Half-timber oak framing bands and side diagonal braces.
  F.box(-w - 0.04, w + 0.04, -d - 0.04, d + 0.04, baseH - 0.06, baseH + 0.14, oak);
  F.box(-w - 0.04, w + 0.04, -d - 0.04, d + 0.04, eaves - 0.2, eaves, oak);
  for (let k = -2; k <= 2; k++) {
    const fy = k * (d * 0.42);
    for (const sx of [-1, 1]) {
      F.box(sx * w - 0.08, sx * w + 0.08, fy - 0.08, fy + 0.08, baseH, eaves, oak);
      // Stepped Gothic stone buttresses anchored firmly into both lower and inset upper nave walls!
      F.box(sx > 0 ? w - 0.08 : -w - 0.58, sx > 0 ? w + 0.58 : -w + 0.08, fy - 0.24, fy + 0.24, 0, 1.95, shade(stone, 0.94), shade(stone, 1.1), PATTERN.masonry);
      F.box(sx > 0 ? w - 0.08 : -w - 0.38, sx > 0 ? w + 0.38 : -w + 0.08, fy - 0.2, fy + 0.2, 1.95, 3.65, shade(stone, 0.98), shade(stone, 1.12), PATTERN.masonry);
      if (F.near) {
        // Tall dark lancet Gothic window embedded cleanly into the inset upper clerestory wall (+/-(w - 0.06))!
        if (k < 2) {
          const wy = fy + d * 0.21;
          F.box(sx > 0 ? w - 0.09 : -w - 0.01, sx > 0 ? w + 0.01 : -w + 0.09, wy - 0.26, wy + 0.26, 2.3, eaves - 0.55, pal.dark);
        }
      }
    }
  }
  F.gable(-w, w, -d, d, eaves, 2.55, 0.36, slate, pal.wall, oak, true);
  // Square Gothic stone-and-timber front lancet bell tower rising boldly above the street entrance!
  const tw = Math.min(w * 0.62, 1.52), tf0 = d - 1.15, tf1 = d + 1.18;
  const towH = clamp(h * 0.72, 6.4, 7.6);
  F.box(-tw, tw, tf0, tf1, 0, towH, stone, shade(stone, 1.14), PATTERN.masonry);
  // Recessed Gothic portal + rose-window disc on street facade.
  F.box(-0.72, 0.72, tf1 - 0.02, tf1 + 0.14, 0.45, 2.55, pal.dark, oak, PATTERN.boards);
  F.box(-0.92, 0.92, tf1 - 0.02, tf1 + 0.18, 2.45, 2.75, oak);
  frontStair(F, 0.92, tf1 + 0.14, tf1 + 0.72, 0, 0.45, shade(stone, 0.92), shade(stone, 1.15));
  if (F.near) {
    // Vertical Gothic rose-window frame mounted flush on the street face of the tower.
    F.box(-0.56, 0.56, tf1 - 0.02, tf1 + 0.08, 3.22, 4.34, pal.gold, pal.gold);
    F.box(-0.42, 0.42, tf1 + 0.04, tf1 + 0.1, 3.36, 4.2, pal.dark, pal.dark);
    F.box(-0.07, 0.07, tf1 + 0.06, tf1 + 0.12, 3.36, 4.2, pal.gold, pal.gold);
    F.box(-0.42, 0.42, tf1 + 0.06, tf1 + 0.12, 3.71, 3.85, pal.gold, pal.gold);
    // Dark lancet bell louvers on all 4 upper tower faces.
    for (const s of [-0.45, 0.45]) {
      F.box(s - 0.16, s + 0.16, tf1 - 0.02, tf1 + 0.05, towH - 1.65, towH - 0.45, pal.dark);
      F.box(s - 0.16, s + 0.16, tf0 - 0.05, tf0 + 0.02, towH - 1.65, towH - 0.45, pal.dark);
      F.box(tw - 0.02, tw + 0.05, (tf0 + tf1) / 2 + s - 0.16, (tf0 + tf1) / 2 + s + 0.16, towH - 1.65, towH - 0.45, pal.dark);
      F.box(-tw - 0.05, -tw + 0.02, (tf0 + tf1) / 2 + s - 0.16, (tf0 + tf1) / 2 + s + 0.16, towH - 1.65, towH - 0.45, pal.dark);
    }
  }
  // Tower cornice + 4 corner pinnacles + steep octagonal spire & cross.
  F.box(-tw - 0.14, tw + 0.14, tf0 - 0.14, tf1 + 0.14, towH - 0.18, towH + 0.12, shade(stone, 1.1), stone, PATTERN.masonry, true);
  for (const sx of [-1, 1]) for (const fy of [tf0, tf1]) {
    closedPyramid(F, sx * tw - 0.24, sx * tw + 0.24, fy - 0.24, fy + 0.24, towH + 0.12, 0.92, stone);
  }
  const tMidF = (tf0 + tf1) / 2;
  F.rev(0, tMidF, towH + 0.1, [[tw * 0.4, 0], [tw * 1.04, 0]], shade(slate, 0.48), 8);
  F.rev(0, tMidF, towH + 0.1, [[tw * 1.04, 0], [0.06, 3.65]], slate, 8);
  F.cross(0, tMidF, towH + 3.7, 0.95, pal.gold);
}

function buildPagodaChapel(F: SFrame, pal: Pal, h: number): void {
  const verm = pal.red, tile = pal.roof, cream = rgb("#efe8d2");
  // Elevated stone precinct deck covering the footprint.
  const deckW = F.hw * 0.96, deckD = F.hd * 0.92;
  F.box(-deckW, deckW, -deckD, deckD, 0, 0.48, pal.stone, shade(pal.stone, 1.14), PATTERN.masonry);
  // Iconic vermilion TORII gate in the front courtyard (+f)!
  const tgF = deckD - 0.85;
  const tgW = Math.min(deckW * 0.72, 2.05);
  const tgH = 3.25;
  for (const sx of [-1, 1]) {
    F.box(sx * tgW - 0.24, sx * tgW + 0.24, tgF - 0.24, tgF + 0.24, 0.48, 0.86, pal.dark, pal.stone);
    F.post(sx * tgW, tgF, 0.17, 0.78, tgH, verm, 8);
  }
  // Lower tie beam (nuki) + central plaque + curved overhanging top lintel (kasagi).
  F.box(-tgW - 0.48, tgW + 0.48, tgF - 0.11, tgF + 0.11, tgH - 0.68, tgH - 0.48, verm, verm, PATTERN.plain, true);
  F.box(-0.28, 0.28, tgF - 0.14, tgF + 0.14, tgH - 0.56, tgH - 0.04, pal.gold, pal.dark);
  F.box(-tgW - 0.72, tgW + 0.72, tgF - 0.22, tgF + 0.22, tgH - 0.08, tgH + 0.18, verm, pal.dark, PATTERN.plain, true);
  for (const sx of [-1, 1]) {
    F.beam(sx * (tgW + 0.4), tgF, tgH + 0.12, sx * (tgW + 0.88), tgF, tgH + 0.36, 0.12, pal.dark, 5);
  }
  frontStair(F, 1.35, deckD - 0.04, deckD + 0.62, 0, 0.48, pal.stone, shade(pal.stone, 1.18));

  // 3-tier shrinking curved-eave pagoda shrine centered slightly behind the torii gate!
  const pF = -0.95;
  const tiers: [number, number, number][] = [
    [Math.min(deckW * 0.74, 2.25), 2.55, 1.35],
    [Math.min(deckW * 0.56, 1.7), 1.9, 1.15],
    [Math.min(deckW * 0.4, 1.2), 1.65, 1.1],
  ];
  let z = 0.48;
  let peak = z;
  const pPos = F.pt(0, pF);
  for (let i = 0; i < tiers.length; i++) {
    const [tw, wallH, roofRise] = tiers[i];
    // Cream wall core (PATTERN.plain on upper tiers so suppressed shader grids never clip) + vermilion timber framing.
    F.box(-tw, tw, pF - tw, pF + tw, z, z + wallH, cream, verm, i === 0 ? PATTERN.house : PATTERN.plain);
    for (const sx of [-1, 1]) for (const fy of [-1, 1]) {
      F.post(sx * tw, pF + fy * tw, 0.1, z, z + wallH, verm, 6);
    }
    if (i === 0) {
      // Dark lacquered sanctuary door facing torii.
      F.box(-0.62, 0.62, pF + tw - 0.02, pF + tw + 0.1, z, z + 2.0, pal.dark, verm, PATTERN.boards);
      if (F.near) {
        // Low engawa perimeter balustrade around the podium sides.
        for (const sx of [-1, 1]) {
          F.box(sx * (deckW - 0.16), sx * (deckW - 0.06), -deckD + 0.16, deckD - 0.16, 0.48, 1.05, verm);
        }
      }
    }
    if (i > 0 && F.near) {
      // Crisp dark wood-framed shoji panels on upper pagoda tiers (since shader floor-1/2 windows are suppressed).
      const z0 = z + 0.42, z1 = z + wallH - 0.42;
      if (z1 > z0 + 0.35) {
        for (const fy of [-1, 1]) F.box(-tw * 0.46, tw * 0.46, pF + fy * tw - 0.04, pF + fy * tw + 0.04, z0, z1, pal.dark, verm);
        for (const sx of [-1, 1]) F.box(sx * tw - 0.04, sx * tw + 0.04, pF - tw * 0.46, pF + tw * 0.46, z0, z1, pal.dark, verm);
      }
    }
    const zEave = z + wallH - 0.25;
    // Use twoAxis=false so curvedHipRoof builds a solid ridge beam & horns touching the peak without a floating collar.
    peak = curvedHipRoof(F.mesh, pPos[0], pPos[1], tw, tw, zEave, roofRise, 0.85 - i * 0.12, 0.52 - i * 0.06, tile, verm, F.near, false);
    // Sink next tier base cleanly into the lower curved hip roof so upper walls never float above the slope.
    z = z + wallH - 0.02;
  }
  // Tall ringed bronze pagoda spire (sorin) anchored deeply through the top tier ridge.
  const sorinZ0 = peak - 1.45;
  const sorinTop = Math.max(h + 1.4, peak + 2.15);
  F.rev(0, pF, sorinZ0, [[0.34, 0], [0.24, 0.65], [0.1, 0.95], [0.08, sorinTop - sorinZ0 - 0.2], [0, sorinTop - sorinZ0]], pal.gold, 8);
  if (F.near) {
    for (let k = 0; k < 4; k++) {
      const rz = peak + 0.25 + k * 0.3;
      F.rev(0, pF, rz, [[0.19, 0], [0.19, 0.08], [0.08, 0.08]], pal.gold, 8);
    }
  }
}

function buildStiltChapel(F: SFrame, pal: Pal, h: number): void {
  const teak = shade(pal.wood, 0.72), thatch = pal.roof, gold = pal.gold;
  const w = Math.min(F.hw * 0.88, 2.95), d = Math.min(F.hd * 0.68, 3.85);
  const deckZ = 1.65;
  // Tall cross-braced teak stilts anchored to z=0.
  for (const sx of [-w + 0.25, 0, w - 0.25]) for (const fy of [-d + 0.25, 0, d - 0.25]) {
    F.post(sx, fy, 0.14, 0, deckZ, teak, 6);
  }
  if (F.near) {
    for (const sx of [-w + 0.25, w - 0.25]) {
      F.beam(sx, -d + 0.25, 0.25, sx, 0, deckZ - 0.12, 0.06, pal.dark, 4);
      F.beam(sx, 0, 0.25, sx, -d + 0.25, deckZ - 0.12, 0.06, pal.dark, 4);
      F.beam(sx, 0, 0.25, sx, d - 0.25, deckZ - 0.12, 0.06, pal.dark, 4);
      F.beam(sx, d - 0.25, 0.25, sx, 0, deckZ - 0.12, 0.06, pal.dark, 4);
    }
  }
  // Elevated teak veranda deck (with closed bottom!).
  F.box(-w, w, -d, d, deckZ - 0.18, deckZ, pal.dark, shade(pal.wood, 1.06), PATTERN.boards, true);
  frontStair(F, 0.96, d - 0.04, d + 1.55, 0, deckZ, teak, shade(pal.wood, 1.1));
  // Curved naga-like balustrade rails flanking the tall front stair with grounded rear posts.
  for (const sx of [-1, 1]) {
    F.post(sx * 1.02, d, 0.085, deckZ, deckZ + 0.78, gold, 6);
    F.beam(sx * 1.02, d, deckZ + 0.72, sx * 1.02, d + 1.52, 0.72, 0.075, gold, 5);
    F.post(sx * 1.02, d + 1.52, 0.09, 0, 0.92, gold, 6);
  }
  // Open-veranda lower sanctuary hall + perimeter teak posts capped strictly below the curved saddleThatchRoof.
  const cw = w * 0.72, cd = d * 0.72;
  const eave1 = deckZ + clamp(h * 0.32, 2.75, 3.3);
  F.box(-cw, cw, -cd, cd, deckZ, eave1, pal.wall, pal.accent, PATTERN.boards);
  F.box(-0.62, 0.62, cd - 0.02, cd + 0.08, deckZ, deckZ + 2.15, pal.dark, gold, PATTERN.boards);
  const longU = Math.abs(F.fx) > Math.abs(F.fy);
  const r1Hl = longU ? cd : cw, r1Hw = longU ? cw : cd;
  const extU1 = r1Hl + 0.45 + 0.95;
  const extV1 = r1Hw + 0.45 + 0.95;
  for (const sx of [-1, 1]) for (let k = -2; k <= 2; k++) {
    const fy = k * (d * 0.42);
    const along = longU ? fy : w - 0.18;
    const across = longU ? w - 0.18 : fy;
    const uNorm = clamp(Math.abs(along) / extU1, 0, 1);
    const postT = clamp(Math.abs(across) / extV1, 0, 1);
    const zR = eave1 + 1.95 + 0.78 * uNorm * uNorm;
    const roofAtPost = zR - (zR - (eave1 - 0.42)) * Math.pow(postT, 0.72);
    F.post(sx * (w - 0.18), fy, 0.09, deckZ, Math.min(eave1 + 0.06, roofAtPost - 0.08), gold, 6);
  }
  // Lower sweeping concave saddle-thatch roof along the sanctuary axis!
  const pCenter = F.pt(0, 0);
  const p1 = saddleThatchRoof(F.mesh, pCenter[0], pCenter[1], r1Hl + 0.45, r1Hw + 0.45, eave1, 1.95, 0.95, 0.78, thatch, gold, F.near);
  // Tier 2 upper spirit-house clerestory lantern rising above saddle roof + golden tiered chedi spire!
  const lw = cw * 0.66, ld = cd * 0.62;
  const eave2 = p1 - 0.2;
  F.box(-lw, lw, -ld, ld, eave1 + 0.35, eave2, pal.wall, gold, PATTERN.boards);
  const p2 = saddleThatchRoof(F.mesh, pCenter[0], pCenter[1], (longU ? ld : lw) + 0.1, (longU ? lw : ld) + 0.1, eave2 - 0.1, 1.6, 0.65, 0.65, shade(thatch, 1.08), gold, F.near);
  // Golden stupa finial anchored firmly inside the saddle dip at (0, 0).
  const stupaZ0 = eave2 + 0.85;
  F.rev(0, 0, stupaZ0, [[0.56, 0], [0.48, 1.05], [0.28, 1.75], [0.12, 2.65], [0, Math.max(3.35, p2 + 2.15 - stupaZ0)]], gold, F.near ? 10 : 6);
}

function buildCourtyardChapel(F: SFrame, pal: Pal, h: number): void {
  const plaster = pal.wall, teal = pal.accent, gold = pal.gold;
  const w = Math.min(F.hw * 0.92, 3.15), d = Math.min(F.hd * 0.85, 4.75);
  const wallH = clamp(h * 0.44, 3.85, 4.6);
  // Rear sanctuary prayer hall + flat roof + stepped merlons parapet.
  const hF0 = -d, hF1 = d * 0.38;
  F.box(-w, w, hF0, hF1, 0, wallH, plaster, shade(pal.roof, 0.96), PATTERN.plain);
  const hallRing = [F.pt(-w, hF0), F.pt(w, hF0), F.pt(w, hF1), F.pt(-w, hF1)];
  steppedMerlons(F.mesh, hallRing, wallH, 0.38, 0.42, plaster, shade(pal.roof, 1.08));
  // Teal ceramic tile frieze collar.
  F.box(-w - 0.05, w + 0.05, hF0 - 0.05, hF1 + 0.05, wallH - 0.45, wallH - 0.15, teal);

  // Grand pointed-arch entrance courtyard arcade framing the sanctuary door!
  const aF1 = d;
  F.box(-w, w, hF1, aF1, 0, 0.28, shade(plaster, 0.88), shade(plaster, 1.06));
  const arcTop = 3.35, arcSpring = 1.95;
  // Side arcade piers & front triple pointed-arch colonnade.
  for (const sx of [-1, 1]) {
    F.box(sx * (w - 0.42), sx * w, hF1, aF1, 0.28, arcTop, plaster, plaster);
  }
  const sp = edgeSpace(F.mesh, [F.pt(-w, hF1), F.pt(w, hF1), F.pt(w, aF1), F.pt(-w, aF1)], 2);
  const bays = 3, bayW = (sp.e.len - 0.48) / bays;
  sp.slab(-sp.e.len / 2, sp.e.len / 2, -0.45, 0.02, arcTop - 0.18, arcTop + 0.16, plaster, shade(pal.roof, 1.02));
  sp.slab(-sp.e.len / 2 - 0.04, sp.e.len / 2 + 0.04, -0.48, 0.05, arcTop + 0.08, arcTop + 0.22, teal);
  for (let k = 0; k <= bays; k++) {
    const u = -sp.e.len / 2 + 0.24 + k * bayW;
    sp.slab(u - 0.2, u + 0.2, -0.42, 0.0, 0.28, arcTop, plaster, plaster);
    sp.slab(u - 0.23, u + 0.23, -0.45, 0.03, arcSpring - 0.12, arcSpring, teal);
  }
  for (let k = 0; k < bays; k++) {
    archBay(sp, -sp.e.len / 2 + 0.24 + (k + 0.5) * bayW, bayW / 2 - 0.18, 0.0, -0.42, arcSpring, arcTop - 0.12, plaster, teal, true);
  }
  // Dark carved sanctuary door behind arcade.
  F.box(-0.78, 0.78, hF1 - 0.02, hF1 + 0.12, 0.28, 2.55, pal.dark, teal, PATTERN.boards);
  // Roof slab connecting front arcade piers back to sanctuary wall.
  F.box(-w, w, hF1 - 0.08, aF1 - 0.35, arcTop - 0.18, arcTop + 0.08, shade(plaster, 0.86), shade(pal.roof, 0.94), PATTERN.plain, true);

  // Monumental bulbous pointed dome on octagonal drum + closed turquoise collar band!
  const dF = (hF0 + hF1) / 2;
  const rDome = Math.min(w * 0.72, (hF1 - hF0) * 0.44);
  F.rev(0, dF, wallH - 0.15, [[rDome, 0], [rDome, 1.38]], plaster, F.near ? 14 : 8);
  F.rev(0, dF, wallH + 0.92, [[rDome - 0.04, 0], [rDome + 0.1, 0], [rDome + 0.1, 0.28], [rDome - 0.04, 0.28]], teal, F.near ? 14 : 8);
  F.rev(0, dF, wallH + 1.16, [
    [rDome - 0.04, 0], [rDome * 1.04, 0], [rDome * 1.12, rDome * 0.38], [rDome * 0.92, rDome * 0.88],
    [rDome * 0.45, rDome * 1.35], [0, rDome * 1.72],
  ], teal, F.near ? 14 : 8);
  const domeTop = wallH + 1.16 + rDome * 1.72;
  F.post(0, dF, 0.06, domeTop - 0.12, domeTop + 0.92, gold, 6);
  F.rev(0, dF, domeTop + 0.56, [[0.18, 0], [0.18, 0.14], [0, 0.24]], gold, 6);

  // Slender minaret tower anchored in the front-right sanctuary corner!
  const ms = w - 0.65, mf = hF1 - 0.65, mR = 0.62;
  const mTop = Math.max(h + 1.4, wallH + 5.6);
  F.box(ms - mR - 0.1, ms + mR + 0.1, mf - mR - 0.1, mf + mR + 0.1, 0, wallH + 0.55, plaster, teal);
  F.rev(ms, mf, wallH + 0.4, [[mR, 0], [mR * 0.82, mTop - wallH - 2.25]], plaster, F.near ? 10 : 8);
  const balZ = mTop - 1.9;
  F.rev(ms, mf, balZ - 0.08, [[mR * 0.72, 0], [mR * 1.18, 0], [mR * 1.18, 0.38], [0, 0.38]], teal, F.near ? 10 : 8);
  F.rev(ms, mf, balZ + 0.22, [[mR * 0.56, 0], [mR * 0.56, 1.02]], plaster, 8);
  F.rev(ms, mf, balZ + 1.18, [[0, 0], [mR * 0.64, 0], [mR * 0.48, 0.46], [0, 0.92]], teal, 8);
  F.post(ms, mf, 0.04, balZ + 2.0, balZ + 2.65, gold, 5);
}

function buildSahelChapel(F: SFrame, pal: Pal, h: number): void {
  const mud = pal.wall, cap = shade(pal.wall, 1.15), toron = pal.accent;
  const w = Math.min(F.hw * 0.88, 3.0), d = Math.min(F.hd * 0.78, 4.4);
  const hallH = clamp(h * 0.48, 4.2, 5.0);
  // Wide mudbrick prayer terrace podium.
  F.box(-w - 0.3, w + 0.3, -d - 0.3, d + 0.45, 0, 0.35, shade(mud, 0.86), cap);
  // Slightly battered monumental adobe hall (lower wider course + upper slightly stepped course).
  F.box(-w, w, -d, d, 0.35, hallH * 0.56, shade(mud, 0.95), cap);
  F.box(-w + 0.14, w - 0.14, -d + 0.14, d - 0.14, hallH * 0.56, hallH, mud, shade(pal.roof, 0.95));
  // Parapet ring along the roof rim.
  for (const sx of [-1, 1]) F.box(sx * (w - 0.36), sx * (w - 0.14), -d + 0.14, d - 0.14, hallH, hallH + 0.62, mud, cap);
  for (const fy of [-1, 1]) F.box(-w + 0.14, w - 0.14, fy * (d - 0.36), fy * (d - 0.14), hallH, hallH + 0.62, mud, cap);
  // Buttress piers rising past parapet into tapered earthen pinnacles (Djenne silhouette!).
  const fPiers = [-d + 0.18, -d * 0.38, d * 0.38, d - 0.18];
  for (const sx of [-1, 1]) for (const fy of fPiers) {
    F.box(sx * w - 0.36, sx * w + 0.36, fy - 0.34, fy + 0.34, 0, hallH * 0.6, shade(mud, 0.92), cap);
    F.box(sx * w - 0.28, sx * w + 0.28, fy - 0.28, fy + 0.28, hallH * 0.6, hallH + 0.92, mud, cap);
    F.rev(sx * (w - 0.04), fy, hallH + 0.88, [[0.28, 0], [0.16, 0.78], [0, 1.38]], shade(pal.roof, 1.1), 6);
  }
  // Three soaring monumental adobe sanctuary towers across the main facade (+f = d*0.55)!
  const towerH = clamp(h * 0.74, 6.8, 8.2);
  const towers: [number, number, number][] = [
    [0, 1.12, towerH],
    [-w * 0.66, 0.78, towerH - 1.55],
    [w * 0.66, 0.78, towerH - 1.55],
  ];
  for (const [ts, tr, th] of towers) {
    F.box(ts - tr, ts + tr, -d + 0.14, -d + 0.14 + tr * 1.9, hallH - 0.2, th * 0.62, shade(mud, 0.96), cap);
    F.box(ts - tr * 0.82, ts + tr * 0.82, -d + 0.28, -d + 0.14 + tr * 1.65, th * 0.62, th, mud, cap);
    F.rev(ts, -d + 0.14 + tr * 0.95, th - 0.06, [[tr * 0.66, 0], [tr * 0.38, 1.15], [0, 2.05]], shade(pal.roof, 1.14), 8);
  }
  // Deeply framed mudbrick entrance portal + twin flanking engaged piers.
  F.box(-1.5, 1.5, d - 0.05, d + 0.56, 0.35, 3.65, shade(mud, 0.92), cap);
  F.box(-0.74, 0.74, d + 0.48, d + 0.6, 0.35, 2.55, pal.dark, pal.dark, PATTERN.boards);
  for (const sx of [-1, 1]) {
    F.box(sx * 1.28 - 0.28, sx * 1.28 + 0.28, d + 0.02, d + 0.64, 0.35, hallH + 0.95, mud, cap);
    F.rev(sx * 1.28, d + 0.3, hallH + 0.92, [[0.28, 0], [0.16, 0.72], [0, 1.25]], shade(pal.roof, 1.16), 6);
  }
  // Projecting horizontal timber toron spikes across walls & central tower!
  if (F.near) {
    for (const tz of [2.1, 3.15, hallH - 0.45]) {
      for (const sx of [-1, 1]) for (let k = -3; k <= 3; k++) {
        const fy = k * (d * 0.24);
        if (fPiers.some((p) => Math.abs(fy - p) < 0.55)) continue;
        F.beam(sx * (w - 0.2), fy, tz, sx * (w + 0.55), fy, tz, 0.06, toron, 4);
      }
      for (const ts of [-w * 0.55, 0, w * 0.55]) {
        if (Math.abs(ts) < 1.55 && tz < 3.6) continue;
        F.beam(ts, d - 0.2, tz, ts, d + 0.52, tz, 0.06, toron, 4);
      }
    }
    for (const tz of [hallH + 1.1, hallH + 2.15]) {
      for (const ts of [-0.55, 0, 0.55]) {
        F.beam(ts, -d + 0.14 + 1.85, tz, ts, -d + 0.14 + 2.55, tz, 0.06, toron, 4);
      }
    }
  }
}

function buildRondavelChapel(F: SFrame, pal: Pal, h: number): void {
  const seg = F.near ? 18 : 10;
  const rPlinth = Math.min(F.hw * 0.96, 3.35);
  const rCol = rPlinth * 0.9, rDrum = rPlinth * 0.62;
  const drumH = clamp(h * 0.4, 3.4, 4.1);
  // Broad circular stone podium terrace + low side apron flanking forecourt.
  F.rev(0, -0.45, 0, [[rPlinth, 0], [rPlinth, 0.52], [0, 0.52]], pal.stone, seg);
  // Forecourt paved apron leading from gateposts to rotunda stair.
  F.box(-1.6, 1.6, -0.45, F.hd * 0.85, 0, 0.28, shade(pal.stone, 0.95), shade(pal.stone, 1.12), PATTERN.masonry);
  // Twin ceremonial carved gateposts + top cross-lintel framing the sacred threshold!
  const gF = F.hd * 0.72;
  for (const sx of [-1, 1]) {
    F.box(sx * 1.48 - 0.28, sx * 1.48 + 0.28, gF - 0.28, gF + 0.28, 0.28, 3.35, pal.accent, pal.gold);
    F.rev(sx * 1.48, gF, 3.35, [[0.32, 0], [0.22, 0.35], [0, 0.55]], pal.gold, 8);
  }
  F.box(-1.76, 1.76, gF - 0.22, gF + 0.22, 2.75, 3.12, pal.wood, pal.accent, PATTERN.plain, true);
  // Royal cylindrical ochre drum with bold terracotta dado band and carved door frame.
  F.rev(0, -0.45, 0.52, [[rDrum + 0.04, 0], [rDrum + 0.04, 1.15]], pal.accent, seg);
  F.rev(0, -0.45, 1.67, [[rDrum, 0], [rDrum, drumH - 1.15]], pal.wall, seg);
  F.rev(0, -0.45, drumH + 0.36, [[rDrum + 0.1, 0], [rDrum + 0.1, 0.18]], pal.accent, seg);
  // Front carved doorway projecting out of drum toward gateposts.
  F.box(-0.76, 0.76, -0.45 + rDrum - 0.2, -0.45 + rDrum + 0.24, 0.52, 2.72, pal.accent, pal.gold);
  F.box(-0.54, 0.54, -0.45 + rDrum + 0.18, -0.45 + rDrum + 0.28, 0.52, 2.52, pal.dark, pal.dark, PATTERN.boards);
  // Outer colonnade of carved timber pillars supporting the wide conical thatch skirt.
  const nPosts = F.near ? 12 : 8;
  for (let k = 0; k < nPosts; k++) {
    const a = (k / nPosts) * Math.PI * 2 + Math.PI / nPosts;
    const cs = Math.sin(a), cf = Math.cos(a);
    if (cf > 0.85 && Math.abs(cs) < 0.45) continue;
    F.post(cs * rCol, -0.45 + cf * rCol, 0.1, 0.52, drumH + 0.45, pal.wood, 6);
  }
  // Double-tier royal conical grass-thatch roof: lower skirt + clerestory drum + towering upper cone!
  const p = F.pt(0, -0.45);
  conicalThatchRoof(F.mesh, p[0], p[1], rPlinth + 0.35, drumH + 0.32, 1.95, pal.roof, pal.accent, seg);
  const rUpper = rDrum * 0.64;
  F.rev(0, -0.45, drumH + 1.35, [[rUpper, 0], [rUpper, 1.35]], pal.wall, seg);
  conicalThatchRoof(F.mesh, p[0], p[1], rUpper + 0.58, drumH + 2.58, 2.45, shade(pal.roof, 1.08), pal.gold, seg);
  frontStair(F, 1.02, -0.45 + rPlinth - 0.15, -0.45 + rPlinth + 0.55, 0.28, 0.52, pal.stone, shade(pal.stone, 1.18));
}

function buildTerraceChapel(F: SFrame, pal: Pal, h: number): void {
  const stone = pal.stone, trim = pal.accent, gold = pal.gold;
  const w0 = Math.min(F.hw * 0.94, 3.3), d0 = Math.min(F.hd * 0.9, 5.2);
  // Three monumental receding stepped stone pyramid terraces!
  const tiers: [number, number, number, number][] = [
    [w0, d0, 0, 1.25],
    [w0 * 0.82, d0 * 0.74, 1.25, 2.65],
    [w0 * 0.64, d0 * 0.52, 2.65, 4.15],
  ];
  for (const [tw, td, z0, z1] of tiers) {
    F.box(-tw, tw, -td, td, z0, z1, shade(stone, 0.92 + z0 * 0.04), shade(stone, 1.14), PATTERN.masonry);
    F.box(-tw - 0.08, tw + 0.08, -td - 0.08, td + 0.08, z1 - 0.22, z1, trim, shade(trim, 1.08), PATTERN.plain, true);
  }
  // Monumental central frontal staircase climbing all three terraces flanked by bold stepped cheek walls (alfardas)!
  frontStair(F, 1.12, d0 * 0.52 - 0.05, d0 + 0.55, 0, 4.15, shade(stone, 0.9), shade(stone, 1.22));
  for (const sx of [-1, 1]) {
    F.beam(sx * 1.24, d0 * 0.52, 4.3, sx * 1.24, d0 + 0.45, 0.4, 0.22, trim, 4);
    F.box(sx * 1.24 - 0.22, sx * 1.24 + 0.22, d0 + 0.22, d0 + 0.68, 0, 0.82, stone, gold, PATTERN.masonry);
  }
  // Upper stone solar sanctuary chamber crowned with heavy talud-tablero cornice!
  const sw = w0 * 0.46, sd = d0 * 0.34;
  const sTop = clamp(h * 0.66, 6.2, 6.9);
  F.box(-sw, sw, -sd, sd, 4.15, sTop, pal.wall, stone, PATTERN.masonry);
  F.box(-sw - 0.2, sw + 0.2, -sd - 0.2, sd + 0.2, sTop - 0.42, sTop + 0.08, trim, shade(stone, 1.15), PATTERN.plain, true);
  // Deep recessed sanctuary portal framed by twin stepped pilasters.
  F.box(-0.78, 0.78, sd - 0.02, sd + 0.14, 4.15, 5.75, pal.dark, pal.dark, PATTERN.boards);
  for (const sx of [-1, 1]) {
    F.box(sx * 0.92 - 0.22, sx * 0.92 + 0.22, sd - 0.02, sd + 0.24, 4.15, 5.9, stone, gold, PATTERN.masonry);
  }
  F.box(-1.18, 1.18, sd - 0.02, sd + 0.28, 5.75, 6.08, trim, gold, PATTERN.plain, true);
  // Iconic Mesoamerican/Andean stepped roof-crest ("comb") + golden solar disc!
  const cZ = sTop + 0.08;
  F.box(-sw * 0.86, sw * 0.86, -0.34, 0.34, cZ, cZ + 0.92, stone, trim, PATTERN.masonry);
  F.box(-sw * 0.56, sw * 0.56, -0.28, 0.28, cZ + 0.92, cZ + 1.65, trim, gold, PATTERN.masonry);
  F.box(-sw * 0.26, sw * 0.26, -0.22, 0.22, cZ + 1.65, cZ + 2.25, gold, shade(gold, 1.15));
  if (F.near) {
    // Vertical golden solar emblem mounted flush on the front of the upper crest.
    F.box(-0.52, 0.52, 0.24, 0.36, cZ + 0.96, cZ + 1.72, gold, shade(gold, 1.12));
    F.box(-0.3, 0.3, 0.32, 0.42, cZ + 1.14, cZ + 1.54, shade(gold, 1.2), shade(gold, 1.25));
    // Low braziers on the top terrace front corners (unlit stone bowls).
    for (const sx of [-1, 1]) {
      F.box(sx * (sw + 0.38) - 0.22, sx * (sw + 0.38) + 0.22, sd + 0.15, sd + 0.55, 4.15, 4.82, shade(stone, 0.92), gold, PATTERN.masonry);
    }
  }
}

/** Builds a bespoke 9-style cultural chapel directly from its footprint ring and options. */
export function buildCulturalChapel(ringIn: readonly XY[], height: number, opts: TownOptions, style: StyleIdentity): Model {
  const { box, uv, tris, seed } = framed(ringIn);
  const toUV = (p: XY): XY => [p[0] * box.ux + p[1] * box.uy, -p[0] * box.uy + p[1] * box.ux];
  const front = opts.front ? toUV(opts.front) : null;
  const door = frontEdge(uv, front);
  const mesh = new Mesh(box);
  const r = rng(opts.seed ?? seed);
  void r;
  const pal = palOf(style, opts.tint ? rgb(opts.tint) : null);
  const near = opts.lod !== "far";
  const hl = Math.max(box.len, 1) / 2;
  const hw = Math.max(box.wid, 1) / 2;

  let fx = 0, fy = -1, cx = 0, cy = 0, fhw = hw, fhd = hl;
  if (isNearRect(uv)) {
    const e = edgeFrame(uv, door >= 0 ? door : 0);
    fx = e.n[0]; fy = e.n[1];
    // Compute extent along f (front-back) and s (left-right) inside the rectangle.
    const fAlongU = Math.abs(fx) > Math.abs(fy);
    fhd = fAlongU ? hl : hw;
    fhw = fAlongU ? hw : hl;
  } else {
    // Complex L/U/T polygon: lay a concave-safe stone precinct base and center sanctuary at deepestPoint!
    polySlab(mesh, uv, tris, 0, 0.32, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
    const dp = deepestPoint(uv, [0, 0]);
    cx = dp.x; cy = dp.y;
    const rad = clamp(dp.dist * 0.96, 1.9, Math.min(hl, hw));
    fhw = rad;
    fhd = rad * 1.1;
    if (door >= 0) {
      const e = edgeFrame(uv, door);
      fx = e.n[0]; fy = e.n[1];
    }
  }
  const F = makeFrame(mesh, cx, cy, fx, fy, fhw, fhd, near);
  switch (style.token.arch) {
    case "russian": buildRussianChapel(F, style, height, opts.tint ? rgb(opts.tint) : null); break;
    case "nordic": buildNordicChapel(F, pal, height); break;
    case "timberframe": buildTimberframeChapel(F, pal, height); break;
    case "pagoda": buildPagodaChapel(F, pal, height); break;
    case "stilt": buildStiltChapel(F, pal, height); break;
    case "courtyard": buildCourtyardChapel(F, pal, height); break;
    case "sahel": buildSahelChapel(F, pal, height); break;
    case "rondavel": buildRondavelChapel(F, pal, height); break;
    case "terrace": buildTerraceChapel(F, pal, height); break;
  }
  return mesh.m;
}
