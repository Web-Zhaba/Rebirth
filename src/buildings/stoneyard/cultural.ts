import {
  PATTERN,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type Mesh,
  type P3,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  miniGable,
  quadMesh,
  saddleThatchRoof,
  steppedMerlons,
  type EdgeSpace,
} from "../../map/culturalRoofs";
import { beam, frameOf, pick, range, slabIn, streetEdge, up, type Ctx } from "../../map/townKit";
import type { StyleIdentity } from "../../sim/cultureCatalog";
import { TOWN_COLORS } from "../../ui/palette";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

function stylePal(c: Ctx, s: StyleIdentity) {
  const t = s.token;
  return {
    wall: c.tint ?? rgb(t.wall),
    roof: c.tint ? mixRgb(rgb(t.roof), c.tint, 0.4) : rgb(t.roof),
    accent: c.tint ? mixRgb(rgb(t.accent), c.tint, 0.35) : rgb(t.accent),
    wood: shade(mixRgb(rgb("#765336"), rgb(t.accent), 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.2) : mixRgb(rgb(TOWN_COLORS.stone[1]), rgb(t.wall), 0.24),
  };
}

function frameSpace(c: Ctx, F: ReturnType<typeof frameOf>, sMid: number, dMid: number): EdgeSpace {
  const origin = F.at(sMid, dMid);
  const pT = F.at(sMid + 1, dMid);
  const pN = F.at(sMid, dMid - 1);
  const tVec: XY = [pT[0] - origin[0], pT[1] - origin[1]];
  const nVec: XY = [pN[0] - origin[0], pN[1] - origin[1]];
  const point = (u: number, v: number): XY => F.at(sMid + u, dMid - v);
  const at = (u: number, v: number, z: number): P3 => up(point(u, v), z);
  return {
    e: { m: origin, t: tVec, n: nVec, len: F.L } as ReturnType<typeof import("../../buildings/facade").edgeFrame>,
    point,
    at,
    slab: (u0, u1, v0, v1, z0, z1, col, top = col, pat = PATTERN.plain) => {
      slabIn(c, F, sMid + Math.min(u0, u1), sMid + Math.max(u0, u1), dMid - Math.max(v0, v1), dMid - Math.min(v0, v1), z0, z1, col, top, pat);
    },
    post: (u, v, r, z0, z1, col, round = false) => {
      const pt = point(u, v);
      if (round) cylinder(c.mesh, up(pt, z0), up(pt, z1), r, col, shade(col, 0.9), 8);
      else prism(c.mesh, square(pt[0], pt[1], r * 2), z0, z1, col, shade(col, 0.95));
    },
    beam: (u0, v0, z0, u1, v1, z1, r, col, seg = 6) => cylinder(c.mesh, at(u0, v0, z0), at(u1, v1, z1), r, col, shade(col, 0.85), seg),
    quad: (a, b, cc, d, col, fac, hint) => quadMesh(c.mesh, a, b, cc, d, col, fac, hint),
  };
}

function withRot90(mesh: Mesh, cx: number, cy: number, rot: boolean, fn: () => void): void {
  const v0 = mesh.m.positions.length / 3;
  fn();
  if (!rot) return;
  const w = mesh.world(cx, cy);
  const pos = mesh.m.positions, nrm = mesh.m.normals;
  const v1 = pos.length / 3;
  for (let i = v0; i < v1; i++) {
    const j = i * 3;
    const dx = pos[j] - w[0], dy = pos[j + 1] - w[1];
    pos[j] = w[0] - dy;
    pos[j + 1] = w[1] + dx;
    const nx = nrm[j], ny = nrm[j + 1];
    nrm[j] = -ny;
    nrm[j + 1] = nx;
  }
}

function saddleRoofSeat(hw: number, zTop: number, rise: number, oh: number): number {
  const t = hw / (hw + oh);
  return zTop + 0.04 + Math.max(0, (rise + 0.42) * Math.pow(t, 0.72) - rise);
}

function pagodaRoofSeat(hl: number, hw: number, zTop: number, rise: number, oh: number, lift: number): { zEave: number; cornerTop: number } {
  const extU = hl + oh, extV = hw + oh;
  const longU = extU >= extV;
  const major = longU ? extU : extV, minor = longU ? extV : extU;
  const wallMajor = longU ? hl : hw, wallMinor = longU ? hw : hl;
  const ridgeHalf = Math.max(0, major - minor * 0.92);
  const tW = wallMinor / minor;
  const sag = rise * Math.pow(oh / minor, 1.55);
  const lMid = lift * 0.14 * Math.pow(tW, 2.8);
  const sCor = Math.min(1, wallMajor / Math.max(1e-4, (1 - tW) * ridgeHalf + tW * major));
  const lCor = lift * Math.pow(tW, 2.4) * Math.pow(sCor, 2.2) + lMid;
  const zEave = zTop - sag - lMid + 0.04;
  return { zEave, cornerTop: zEave + sag + lCor - 0.07 };
}

export function buildCulturalStoneyard(c: Ctx, s: StyleIdentity): void {
  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;
  const street = streetEdge(c);
  const rot90 = street === 1 || street === 3;
  const F = frameOf([-c.hl, -c.hw, c.hl, c.hw], street);
  const { L, D } = F;
  const floor = shade(pal.stone, 1.15);
  const wc = arch === "courtyard" || arch === "sahel" ? pal.wall : arch === "russian" ? (c.tint ? mixRgb(rgb("#7b6044"), c.tint, 0.3) : rgb("#7b6044")) : arch === "stilt" ? pal.wood : shade(pal.stone, 0.94);
  const wPat = arch === "russian" ? PATTERN.cabin : arch === "stilt" ? PATTERN.boards : PATTERN.masonry;
  prism(c.mesh, c.uv, 0, 0.05, floor, floor, PATTERN.masonry);

  // Perimeter low wall/enclosure + taller front gate piers flanking the street entry.
  const e = L / 2 - 0.15, t = 0.44, wh = arch === "sahel" || arch === "courtyard" ? 1.05 : 0.88;
  const wall = (s0: number, s1: number, d0: number, d1: number, h = wh, col = wc, pat = wPat) =>
    slabIn(c, F, s0, s1, d0, d1, 0, h, col, shade(col, 1.12), pat);
  wall(-e, -e + t, 0.15, D - 0.15);
  wall(e - t, e, 0.15, D - 0.15);
  wall(-e + t, e - t, D - 0.15 - t, D - 0.15);
  const hasGate = L >= 7;
  if (hasGate) {
    for (const side of [-1, 1]) {
      const w0 = side * 2.0, w1 = side * (e - t);
      wall(Math.min(side * 1.45, w0), Math.max(side * 1.45, w0), 0.15, 0.72, 2.35, wc, wPat);
      wall(Math.min(w0, w1), Math.max(w0, w1), 0.15, 0.6);
    }
  } else wall(-e + t, e - t, 0.15, 0.6);

  // Stacked stone block piles, rubble, slab cradle, mason's trestle, and hand cart (shared readable function).
  const P = (fs: number, fd: number): XY => F.at(fs * L, fd * D);
  const pile = (fs: number, fd: number, cols: number, rows: number, courses: number, col: RGB, taper = false) => {
    const bl = 0.95, bw = 0.5, bh = 0.34, g = 0.03, cs = fs * L, cd = fd * D;
    for (let k = 0; k < courses; k++) {
      const nc = Math.max(1, taper ? cols - k : cols), off = taper ? 0 : (k % 2) * 0.25;
      for (let i = 0; i < nc; i++)
        for (let j = 0; j < rows; j++) {
          const s0 = cs - (nc * bl) / 2 + i * bl + off, d0 = cd - (rows * bw) / 2 + j * bw;
          slabIn(c, F, s0 + g, s0 + bl - g, d0 + g, d0 + bw - g, k * bh, (k + 1) * bh - 0.02, shade(col, range(c, 0.88, 1.08)), shade(col, range(c, 1.05, 1.2)));
        }
    }
  };
  pile(-0.008, 0.82, 5, 2, 3, pal.stone);
  pile(0.325, 0.82, 3, 2, 3, shade(pal.stone, 1.12), true);
  for (const [fs, fd, r, k] of [[-0.35, 0.78, 1.25, 0.8], [-0.24, 0.9, 0.9, 0.95]] as const) {
    const pt = P(fs, fd);
    revolve(c.mesh, pt[0], pt[1], 0.04, [[r, 0], [r * 0.85, r * 0.3], [r * 0.5, r * 0.55], [0, r * 0.62]], shade(pal.stone, k), near ? 10 : 6);
  }
  const rc = -0.33 * L, rd = 0.45 * D;
  for (let k = 0; k < 7; k++) {
    const sx = rc - 0.9 + k * 0.3;
    slabIn(c, F, sx, sx + 0.12, rd - 0.6, rd + 0.6, 0.18, 1.7 - (k % 3) * 0.1, shade(pal.stone, range(c, 0.82, 1.1)), shade(pal.stone, 1.2));
  }
  for (const o of [-0.45, 0.45]) slabIn(c, F, rc - 1.1, rc + 1.1, rd + o - 0.07, rd + o + 0.07, 0, 0.18, pal.wood, pal.wood);
  for (const so of [-1.1, 1.1]) for (const o of [-0.72, 0.72]) slabIn(c, F, rc + so - 0.05, rc + so + 0.05, rd + o - 0.05, rd + o + 0.05, 0, 1.4, pal.wood, pal.wood);

  const ms = 0.3 * L, md = 0.45 * D;
  slabIn(c, F, ms - 0.9, ms + 0.9, md - 0.3, md + 0.3, 0.75, 0.83, pal.wood, shade(pal.wood, 1.1), PATTERN.boards);
  for (const so of [-0.7, 0.7]) for (const o of [-0.22, 0.22]) slabIn(c, F, ms + so - 0.04, ms + so + 0.04, md + o - 0.04, md + o + 0.04, 0, 0.75, pal.wood, pal.wood);
  slabIn(c, F, ms - 0.45, ms + 0.45, md - 0.22, md + 0.22, 0.83, 1.25, shade(pal.stone, 1.05), shade(pal.stone, 1.35));
  const chips = F.at(ms + 1.3, md + 0.2);
  revolve(c.mesh, chips[0], chips[1], 0.04, [[0.45, 0], [0.3, 0.12], [0, 0.18]], shade(pal.stone, 1.1), 8);

  const cs = -0.33 * L, cd = 0.17 * D;
  slabIn(c, F, cs - 0.75, cs + 0.75, cd - 0.5, cd + 0.5, 0.45, 0.55, pal.wood, shade(pal.wood, 1.1), PATTERN.boards);
  slabIn(c, F, cs - 0.55, cs - 0.05, cd - 0.35, cd + 0.35, 0.55, 0.95, shade(pal.stone, 0.95), shade(pal.stone, 1.15));
  slabIn(c, F, cs + 0.05, cs + 0.55, cd - 0.3, cd + 0.3, 0.55, 0.85, shade(pal.stone, 1.08), shade(pal.stone, 1.25));
  for (const o of [-0.58, 0.5]) cylinder(c.mesh, up(F.at(cs, cd + o), 0.4), up(F.at(cs, cd + o + 0.08), 0.4), 0.4, pal.wood, shade(pal.wood, 0.7), near ? 10 : 6);
  for (const o of [-0.3, 0.3]) beam(c, F.at(cs + 0.7, cd + o), F.at(cs + 1.9, cd + o), 0.5, 0.57, 0.08, pal.wood);
  for (const o of [-0.3, 0.3]) slabIn(c, F, cs + 1.85, cs + 1.95, cd + o - 0.05, cd + o + 0.05, 0, 0.5, pal.wood, pal.wood);

  // Distinctive cultural gateway + mason's work canopy shading the trestle.
  const gateSp = frameSpace(c, F, 0, 0.44);
  const workSp = frameSpace(c, F, ms, md);
  const wcPt = F.at(ms, md);
  if (arch !== "russian" && arch !== "terrace") {
    for (const u of [-1.42, 1.42]) for (const v of [-1.05, 1.05]) workSp.post(u, v, 0.095, 0, arch === "pagoda" ? pagodaRoofSeat(1.52, 1.12, 2.38, 0.78, 0.55, 0.42).cornerTop : 2.38, arch === "sahel" || arch === "courtyard" ? pal.wall : pal.accent);
  }

  switch (arch) {
    case "russian": {
      const tRu = (hex: string, f = 0.3) => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
      const ruField = tRu("#7f7b72", 0.22);
      const ruPodklet = tRu("#6c5740", 0.3);
      const ruLog = tRu("#8c6d4d", 0.35);
      const ruRoof = tRu("#5c5a52", 0.38);
      const ruRidge = tRu("#4e4032", 0.35);
      const ruTrim = tRu("#c8b99e", 0.28);
      for (const u of [-1.42, 1.42]) for (const v of [-1.05, 1.05]) {
        workSp.slab(u - 0.16, u + 0.16, v - 0.16, v + 0.16, 0, 0.2, ruField, shade(ruField, 1.08), PATTERN.masonry);
        workSp.post(u, v, 0.1, 0.2, 2.38, ruPodklet);
      }
      if (near) {
        for (const sgn of [-1, 1]) {
          workSp.beam(sgn * 1.42, 1.05, 1.72, sgn * 0.86, 1.05, 2.32, 0.048, ruPodklet, 4);
        }
      }
      if (hasGate) {
        gateSp.slab(-2.0, 2.0, -0.14, 0.14, 2.2, 2.38, ruPodklet, ruLog);
        miniGable(c.mesh, gateSp, 0, 1.94, -0.45, 0.45, 2.36, 0.96, 0.22, ruRoof, ruLog, ruTrim, false);
        c.mesh.flat(gateSp.at(-1.94, -0.45, 2.36), gateSp.at(1.94, -0.45, 2.36), gateSp.at(0, -0.45, 3.27), ruLog, undefined, [-gateSp.e.n[0], -gateSp.e.n[1], 0]);
        gateSp.beam(0, -0.58, 3.36, 0, 0.8, 3.36, 0.072, ruRidge, 6);
      }
      miniGable(c.mesh, workSp, 0, 1.54, -1.15, 1.15, 2.34, 0.92, 0.2, ruRoof, ruLog, ruTrim, false);
      c.mesh.flat(workSp.at(-1.54, -1.15, 2.34), workSp.at(1.54, -1.15, 2.34), workSp.at(0, -1.15, 3.21), ruLog, undefined, [-workSp.e.n[0], -workSp.e.n[1], 0]);
      workSp.beam(0, -1.28, 3.3, 0, 1.48, 3.3, 0.068, ruRidge, 6);
      break;
    }
    case "nordic": {
      if (hasGate) {
        miniGable(c.mesh, gateSp, 0, 1.95, -0.45, 0.45, 2.34, 1.02, 0.25, pal.roof, pal.wall, pal.accent, false);
        c.mesh.flat(gateSp.at(-1.95, -0.45, 2.34), gateSp.at(1.95, -0.45, 2.34), gateSp.at(0, -0.45, 3.31), pal.wall, undefined, [-gateSp.e.n[0], -gateSp.e.n[1], 0]);
      }
      miniGable(c.mesh, workSp, 0, 1.55, -1.15, 1.15, 2.34, 1.05, 0.22, pal.roof, pal.wall, pal.accent, false);
      c.mesh.flat(workSp.at(-1.55, -1.15, 2.34), workSp.at(1.55, -1.15, 2.34), workSp.at(0, -1.15, 3.34), pal.wall, undefined, [-workSp.e.n[0], -workSp.e.n[1], 0]);
      break;
    }
    case "timberframe": {
      if (hasGate) {
        gateSp.slab(-2.02, 2.02, -0.35, 0.35, 2.24, 2.52, pal.accent, pal.accent);
        if (near) {
          gateSp.beam(-1.68, 0, 1.65, -0.95, 0, 2.28, 0.055, pal.accent, 4);
          gateSp.beam(1.68, 0, 1.65, 0.95, 0, 2.28, 0.055, pal.accent, 4);
        }
        miniGable(c.mesh, gateSp, 0, 1.98, -0.42, 0.42, 2.52, 0.85, 0.2, pal.roof, pal.wall, pal.accent, false);
        c.mesh.flat(gateSp.at(-1.98, -0.42, 2.52), gateSp.at(1.98, -0.42, 2.52), gateSp.at(0, -0.42, 3.32), pal.wall, undefined, [-gateSp.e.n[0], -gateSp.e.n[1], 0]);
      }
      workSp.slab(-1.58, 1.58, -1.18, 1.18, 2.28, 2.42, shade(pal.roof, 0.56), pal.roof);
      pyramid(c.mesh, [workSp.point(-1.62, -1.22), workSp.point(1.62, -1.22), workSp.point(1.62, 1.22), workSp.point(-1.62, 1.22)], 2.42, 0.95, pal.roof);
      break;
    }
    case "pagoda": {
      if (hasGate) {
        const gp = F.at(0, 0.44);
        const gSeat = pagodaRoofSeat(2.15, 0.55, 2.5, 0.72, 0.52, 0.44);
        gateSp.slab(-2.22, 2.22, -0.32, 0.32, 2.28, 2.52, pal.accent, pal.accent);
        withRot90(c.mesh, gp[0], gp[1], rot90, () => {
          curvedHipRoof(c.mesh, gp[0], gp[1], 2.15, 0.55, gSeat.zEave, 0.72, 0.52, 0.44, pal.roof, pal.accent, near);
        });
      }
      const wSeat = pagodaRoofSeat(1.52, 1.12, 2.38, 0.78, 0.55, 0.42);
      withRot90(c.mesh, wcPt[0], wcPt[1], rot90, () => {
        curvedHipRoof(c.mesh, wcPt[0], wcPt[1], 1.52, 1.12, wSeat.zEave, 0.78, 0.55, 0.42, pal.roof, pal.accent, near);
      });
      break;
    }
    case "stilt": {
      if (hasGate) {
        const gp = F.at(0, 0.44);
        const gz = saddleRoofSeat(0.58, 2.35, 0.98, 0.48);
        withRot90(c.mesh, gp[0], gp[1], rot90, () => {
          saddleThatchRoof(c.mesh, gp[0], gp[1], 1.95, 0.58, gz, 0.98, 0.48, 0.32, pal.roof, pal.accent, near);
        });
      }
      const wz = saddleRoofSeat(1.12, 2.38, 1.02, 0.52);
      withRot90(c.mesh, wcPt[0], wcPt[1], rot90, () => {
        saddleThatchRoof(c.mesh, wcPt[0], wcPt[1], 1.52, 1.12, wz, 1.02, 0.52, 0.36, pal.roof, pal.accent, near);
      });
      break;
    }
    case "courtyard": {
      steppedMerlons(c.mesh, [F.at(-e, D - 0.15 - t), F.at(e, D - 0.15 - t), F.at(e, D - 0.15), F.at(-e, D - 0.15)], wh, 0.2, 0.28, pal.wall, pal.accent);
      if (hasGate) {
        gateSp.slab(-2.02, 2.02, -0.36, 0.36, 2.28, 2.68, pal.wall, pal.accent);
        archBay(gateSp, 0, 1.42, 0.36, -0.36, 1.48, 2.32, pal.wall, pal.accent, true);
      }
      workSp.slab(-1.58, 1.58, -1.16, 1.16, 2.28, 2.52, pal.wall, pal.roof);
      if (near) {
        for (let k = 0; k < 5; k++) workSp.beam(-1.35 + k * 0.675, -1.3, 2.52, -1.35 + k * 0.675, 1.3, 2.52, 0.05, pal.wood, 4);
      }
      break;
    }
    case "sahel": {
      for (const [sx, sy] of [[-e, 0.35], [e, 0.35], [-e, D - 0.35], [e, D - 0.35]]) {
        const pt = F.at(sx, sy);
        revolve(c.mesh, pt[0], pt[1], wh, [[0.24, 0], [0.12, 0.52], [0, 0.92]], shade(pal.roof, 1.15), 6);
      }
      if (hasGate) {
        for (const side of [-1, 1]) {
          const pt = F.at(side * 1.72, 0.44);
          revolve(c.mesh, pt[0], pt[1], 2.35, [[0.28, 0], [0.14, 0.62], [0, 1.12]], shade(pal.roof, 1.15), 6);
        }
        gateSp.slab(-2.02, 2.02, -0.32, 0.32, 2.18, 2.48, pal.wall, pal.roof);
        if (near) for (const o of [-0.6, 0, 0.6]) gateSp.beam(o, -0.62, 2.24, o, 0.62, 2.24, 0.055, pal.accent, 4);
      }
      workSp.slab(-1.58, 1.58, -1.16, 1.16, 2.26, 2.48, pal.wall, pal.roof);
      if (near) for (let k = 0; k < 5; k++) workSp.beam(-1.3 + k * 0.65, -1.35, 2.34, -1.3 + k * 0.65, 1.35, 2.34, 0.055, pal.accent, 4);
      break;
    }
    case "rondavel": {
      if (hasGate) {
        for (const side of [-1, 1]) {
          const pt = F.at(side * 1.72, 0.44);
          revolve(c.mesh, pt[0], pt[1], 0, [[0.36, 0], [0.36, 0.62]], pal.accent, 10);
        }
        gateSp.slab(-2.0, 2.0, -0.28, 0.28, 2.25, 2.42, pal.wood, pal.accent);
        conicalThatchRoof(c.mesh, ...F.at(0, 0.44), 1.92, 2.42, 0.92, pal.roof, pal.accent, near ? 14 : 8);
      }
      conicalThatchRoof(c.mesh, wcPt[0], wcPt[1], 1.95, 2.32, 1.25, pal.roof, pal.accent, near ? 14 : 8);
      break;
    }
    case "terrace": {
      if (hasGate) {
        gateSp.slab(-2.12, 2.12, -0.38, 0.38, 2.28, 2.66, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
        gateSp.quad(gateSp.at(-2.12, -0.38, 2.28), gateSp.at(2.12, -0.38, 2.28), gateSp.at(2.12, 0.38, 2.28), gateSp.at(-2.12, 0.38, 2.28), shade(pal.stone, 0.55), undefined, [0, 0, -1]);
        gateSp.slab(-2.0, 2.0, -0.4, 0.4, 2.66, 2.86, pal.accent, shade(pal.accent, 1.15));
      }
      for (const u of [-1.42, 1.42]) for (const v of [-1.05, 1.05]) workSp.post(u, v, 0.095, 0, 2.58, pal.stone);
      workSp.slab(-1.62, 1.62, -1.2, 1.2, 2.28, 2.58, pal.stone, pal.accent, PATTERN.masonry);
      workSp.quad(workSp.at(-1.62, -1.2, 2.28), workSp.at(1.62, -1.2, 2.28), workSp.at(1.62, 1.2, 2.28), workSp.at(-1.62, 1.2, 2.28), shade(pal.stone, 0.55), undefined, [0, 0, -1]);
      workSp.slab(-1.1, 1.1, -0.78, 0.78, 2.58, 2.84, pal.accent, pal.roof);
      break;
    }
  }
}
