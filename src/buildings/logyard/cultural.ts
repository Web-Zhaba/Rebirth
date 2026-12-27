import {
  PATTERN,
  ROOF_FAC,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type Mesh,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  quadMesh,
  saddleThatchRoof,
} from "../../map/culturalRoofs";
import { frameOf, logStack, pick, slabIn, splitLot, up, type Ctx } from "../../map/townKit";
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
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.2) : rgb("#9c9586"),
    iron: rgb(TOWN_COLORS.iron[0]),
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

export function buildCulturalLogyard(c: Ctx, s: StyleIdentity): void {
  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;
  const { house, yard, street } = splitLot(c, 0.45);
  const rot90 = street === 1 || street === 3;
  const S = frameOf(house, street);
  const Y = frameOf(yard, street);

  const bays = Math.max(1, Math.round((S.L - 0.8) / 3.2));
  const step = (S.L - 0.8) / bays;
  const sPost = (k: number) => -S.L / 2 + 0.4 + k * step;
  const df = 0.35, db = S.D - 0.3, zf = 3.0, zb = 3.9;
  const zRoof = (d: number) => zf + ((d - df) * (zb - zf)) / (db - df);
  const shedCx = S.at(0, S.D / 2);

  // Back wall + front posts tailored to material profile.
  const backPat = arch === "russian" ? PATTERN.cabin : arch === "courtyard" || arch === "sahel" ? PATTERN.plain : arch === "terrace" ? PATTERN.masonry : PATTERN.boards;
  const backCol = arch === "courtyard" || arch === "sahel" ? pal.wall : arch === "terrace" ? pal.stone : arch === "russian" ? (c.tint ? mixRgb(rgb("#8c6d4d"), c.tint, 0.35) : rgb("#8c6d4d")) : shade(pal.wood, 0.9);
  const postCol = arch === "pagoda" ? pal.accent : arch === "terrace" ? pal.stone : arch === "courtyard" || arch === "sahel" ? pal.wall : arch === "russian" ? (c.tint ? mixRgb(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740")) : pal.wood;

  if (arch === "rondavel") {
    // Two or three connected circular thatched log shelters spanning the back lot cleanly.
    for (let k = 0; k < bays; k++) {
      const mid = (sPost(k) + sPost(k + 1)) / 2;
      const cpt = S.at(mid, S.D * 0.52);
      const rHut = Math.min(step * 0.52, S.D * 0.52);
      for (let m = 0; m < 6; m++) {
        const ang = (m / 6) * Math.PI * 2;
        cylinder(c.mesh, [cpt[0] + Math.cos(ang) * (rHut - 0.14), cpt[1] + Math.sin(ang) * (rHut - 0.14), 0], [cpt[0] + Math.cos(ang) * (rHut - 0.14), cpt[1] + Math.sin(ang) * (rHut - 0.14), 3.05], 0.085, pal.wood, pal.wood, 6);
      }
      conicalThatchRoof(c.mesh, cpt[0], cpt[1], rHut + 0.35, 2.98, 1.48, pal.roof, pal.accent, near ? 14 : 8);
      logStack(c, S.at(mid, 0.9), S.at(mid, S.D - 0.65), 3, 0.2);
    }
  } else {
    const backTop = arch === "pagoda" || arch === "stilt" ? zf : arch === "courtyard" || arch === "sahel" || arch === "terrace" ? 3.58 : zb - 0.05;
    slabIn(c, S, -S.L / 2 + 0.3, S.L / 2 - 0.3, S.D - 0.3, S.D - 0.1, 0, backTop, backCol, shade(backCol, 1.08), backPat);
    slabIn(c, S, -S.L / 2 + 0.3, S.L / 2 - 0.3, df - 0.08, df + 0.08, zf - 0.25, zf, postCol, postCol);
    for (let k = 0; k <= bays; k++) {
      const sx = sPost(k);
      slabIn(c, S, sx - 0.11, sx + 0.11, df - 0.11, df + 0.11, 0, zf - 0.22, postCol, postCol);
      if (near && (arch === "timberframe" || arch === "nordic" || arch === "pagoda" || arch === "russian")) {
        cylinder(c.mesh, up(S.at(sx, df), zf - 0.85), up(S.at(sx, df + 0.55), zf - 0.12), 0.055, arch === "russian" ? postCol : pal.accent, arch === "russian" ? postCol : pal.accent, 4);
      }
    }
    // Style-specific roof over the log shed (all overhanging roofs closed beneath!).
    if (arch === "pagoda") {
      const seat = pagodaRoofSeat(S.L / 2 - 0.12, S.D / 2 - 0.1, zf, 1.38, 0.72, 0.52);
      for (const sx of [sPost(0), sPost(bays)]) {
        slabIn(c, S, sx - 0.11, sx + 0.11, df - 0.11, df + 0.11, zf - 0.22, seat.cornerTop, postCol, postCol);
      }
      withRot90(c.mesh, shedCx[0], shedCx[1], rot90, () => {
        curvedHipRoof(c.mesh, shedCx[0], shedCx[1], S.L / 2 - 0.12, S.D / 2 - 0.1, seat.zEave, 1.38, 0.72, 0.52, pal.roof, pal.accent, near);
      });
    } else if (arch === "stilt") {
      const zEaveS = saddleRoofSeat(S.D / 2 - 0.1, zf, 1.48, 0.65);
      withRot90(c.mesh, shedCx[0], shedCx[1], rot90, () => {
        saddleThatchRoof(c.mesh, shedCx[0], shedCx[1], S.L / 2 - 0.1, S.D / 2 - 0.1, zEaveS, 1.48, 0.65, 0.42, pal.roof, pal.accent, near);
      });
    } else if (arch === "courtyard" || arch === "sahel" || arch === "terrace") {
      const zFlat = 3.58;
      slabIn(c, S, -S.L / 2 + 0.1, S.L / 2 - 0.1, 0.1, S.D - 0.05, zf - 0.1, zFlat, backCol, pal.roof, backPat);
      // Extend front posts up to meet the thick flat roof cleanly.
      for (let k = 0; k <= bays; k++) slabIn(c, S, sPost(k) - 0.12, sPost(k) + 0.12, df - 0.12, df + 0.12, 0, zFlat - 0.05, postCol, postCol);
      if (arch === "sahel") {
        for (const sx of [-S.L / 2 + 0.35, 0, S.L / 2 - 0.35]) {
          const pt = S.at(sx, 0.25);
          revolve(c.mesh, pt[0], pt[1], zFlat, [[0.24, 0], [0.12, 0.58], [0, 1.05]], shade(pal.roof, 1.14), 6);
        }
        if (near) for (let k = 0; k < 6; k++) {
          const sx = -S.L / 2 + 0.9 + (k * (S.L - 1.8)) / 5;
          cylinder(c.mesh, up(S.at(sx, -0.25), zFlat - 0.22), up(S.at(sx, 0.55), zFlat - 0.22), 0.06, pal.accent, pal.accent, 4);
        }
      } else if (arch === "terrace") {
        slabIn(c, S, -S.L / 2 + 0.18, S.L / 2 - 0.18, 0.18, S.D - 0.18, zFlat, zFlat + 0.28, pal.accent, shade(pal.accent, 1.15));
      } else if (arch === "courtyard") {
        for (let k = 0; k <= bays; k++) {
          const pt = S.at(sPost(k), df);
          prism(c.mesh, square(pt[0], pt[1], 0.3), zFlat, zFlat + 0.42, pal.wall, pal.accent);
        }
      }
    } else {
      // Lean-to solid roof slab (Russian silver-grey aspen тёс roof, Nordic slate roof, Timberframe clay tile roof) with underside soffit & gable fascia!
      const roofC = arch === "russian" ? (c.tint ? mixRgb(rgb("#5c5a52"), c.tint, 0.38) : rgb("#5c5a52")) : pal.roof;
      const ruRidge = c.tint ? mixRgb(rgb("#4e4032"), c.tint, 0.35) : rgb("#4e4032");
      const ruTrim = c.tint ? mixRgb(rgb("#c8b99e"), c.tint, 0.28) : rgb("#c8b99e");
      const r: XY[] = [S.at(-S.L / 2 + 0.05, 0.05), S.at(S.L / 2 - 0.05, 0.05), S.at(S.L / 2 - 0.05, S.D - 0.05), S.at(-S.L / 2 + 0.05, S.D - 0.05)];
      const rz = [zRoof(0.05), zRoof(0.05), zRoof(S.D - 0.05), zRoof(S.D - 0.05)];
      quadMesh(c.mesh, up(r[0], rz[0]), up(r[1], rz[1]), up(r[2], rz[2]), up(r[3], rz[3]), roofC, ROOF_FAC);
      quadMesh(c.mesh, up(r[0], rz[0] - 0.14), up(r[1], rz[1] - 0.14), up(r[2], rz[2] - 0.14), up(r[3], rz[3] - 0.14), shade(roofC, 0.5), undefined, [0, 0, -1]);
      quadMesh(c.mesh, up(r[0], rz[0]), up(r[1], rz[1]), up(r[1], rz[1] - 0.14), up(r[0], rz[0] - 0.14), arch === "russian" ? ruTrim : pal.accent);
      if (arch === "russian") {
        // Dark timber слеги battens & heavy охлупень ridge beam across the тёс planks.
        for (let k = 0; k < bays; k++) {
          const mid = (sPost(k) + sPost(k + 1)) / 2;
          cylinder(c.mesh, up(S.at(mid, 0.08), zRoof(0.05) + 0.06), up(S.at(mid, S.D - 0.12), zRoof(S.D - 0.05) + 0.06), 0.072, ruRidge, ruRidge, 5);
        }
        cylinder(c.mesh, up(S.at(-S.L / 2 + 0.05, S.D - 0.1), zb + 0.07), up(S.at(S.L / 2 - 0.05, S.D - 0.1), zb + 0.07), 0.085, ruRidge, ruRidge, 6);
      }
      if (arch === "nordic") {
        // Steep Nordic gable fascia cap along sides + bold ridge batten.
        quadMesh(c.mesh, up(r[0], rz[0]), up(r[3], rz[3]), up(r[3], rz[3] - 0.16), up(r[0], rz[0] - 0.16), pal.accent);
        quadMesh(c.mesh, up(r[1], rz[1]), up(r[2], rz[2]), up(r[2], rz[2] - 0.16), up(r[1], rz[1] - 0.16), pal.accent);
        cylinder(c.mesh, up(S.at(-S.L / 2 + 0.06, S.D - 0.1), zb + 0.08), up(S.at(S.L / 2 - 0.06, S.D - 0.1), zb + 0.08), 0.08, pal.accent, pal.accent, 5);
      } else if (arch === "timberframe") {
        // Half-timbered framed side trusses & thicker clay-tile parapet fascia.
        quadMesh(c.mesh, up(r[0], rz[0]), up(r[3], rz[3]), up(r[3], rz[3] - 0.22), up(r[0], rz[0] - 0.22), pal.accent);
        quadMesh(c.mesh, up(r[1], rz[1]), up(r[2], rz[2]), up(r[2], rz[2] - 0.22), up(r[1], rz[1] - 0.22), pal.accent);
        for (const sxSide of [-S.L / 2 + 0.35, S.L / 2 - 0.35]) {
          slabIn(c, S, sxSide - 0.12, sxSide + 0.12, df, db, 0, zf, pal.accent, pal.accent);
          cylinder(c.mesh, up(S.at(sxSide, df), 0.3), up(S.at(sxSide, db), zf - 0.2), 0.055, pal.accent, pal.accent, 4);
        }
      }
    }
    for (let k = 0; k < bays; k++) {
      const mid = (sPost(k) + sPost(k + 1)) / 2;
      logStack(c, S.at(mid, 0.9), S.at(mid, S.D - 0.65), c.r() < 0.5 ? 4 : 3, 0.2);
    }
  }

  // Front yard: airing sawn plank stacks + staked log pile + styled hoist gallows.
  const plank = shade(pick(c, TOWN_COLORS.logs), 1.3);
  const sx = (f: number) => f * Y.L;
  const dy = (m: number) => (m * Y.D) / 5.5;
  const airing = (s0: number, s1: number, d0: number, d1: number, courses: number) => {
    for (let k = 0; k < courses; k++) {
      const z = k * 0.23;
      slabIn(c, Y, s0, s1, d0, d1, z, z + 0.17, shade(plank, k % 2 ? 0.94 : 1), plank);
      if (k < courses - 1) for (const sPos of [s0 + 0.1, (s0 + s1) / 2 - 0.04, s1 - 0.18]) slabIn(c, Y, sPos, sPos + 0.08, d0, d1, z + 0.17, z + 0.23, shade(plank, 0.6), shade(plank, 0.6));
    }
  };
  airing(sx(-0.45), sx(-0.175), dy(3.6), dy(4.7), 6);
  airing(sx(-0.45), sx(-0.215), dy(1.4), dy(2.5), 4);

  const pd = dy(3.4);
  logStack(c, Y.at(sx(-0.13), pd), Y.at(sx(0.15), pd), 4, 0.22);
  for (const sPos of [sx(-0.14), sx(0.16)]) for (const o of [-1.02, 1.02]) slabIn(c, Y, sPos - 0.05, sPos + 0.05, pd + o - 0.05, pd + o + 0.05, 0, 1.25, postCol, postCol);

  // Gallows hoist frame adapted to each of the 9 architectural traditions.
  const g0 = sx(0.3), g1 = sx(0.44), gd = dy(2.4), top = 3.3, gm = (g0 + g1) / 2;
  const gCol = arch === "pagoda" ? pal.accent : arch === "sahel" || arch === "courtyard" ? pal.wall : arch === "terrace" ? pal.stone : arch === "russian" ? postCol : pal.wood;
  for (const [sp, dir] of [[g0, 1], [g1, -1]] as const) {
    slabIn(c, Y, sp - 0.1, sp + 0.1, gd - 0.1, gd + 0.1, 0, top, gCol, gCol);
    slabIn(c, Y, sp - 0.1, sp + 0.1, gd - 0.7, gd + 0.7, 0, 0.12, gCol, gCol);
    cylinder(c.mesh, up(Y.at(sp, gd), 2.4), up(Y.at(sp + dir * 0.68, gd), top + 0.04), 0.055, gCol, gCol, 5);
  }
  slabIn(c, Y, g0 - 0.24, g1 + 0.24, gd - 0.1, gd + 0.1, top, top + 0.16, gCol, pal.accent);
  if (arch === "russian" || arch === "nordic" || arch === "timberframe") {
    const capC = arch === "russian" ? (c.tint ? mixRgb(rgb("#5c5a52"), c.tint, 0.38) : rgb("#5c5a52")) : pal.roof;
    slabIn(c, Y, g0 - 0.3, g1 + 0.3, gd - 0.28, gd + 0.28, top + 0.14, top + 0.22, arch === "russian" ? (c.tint ? mixRgb(rgb("#4e4032"), c.tint, 0.35) : rgb("#4e4032")) : shade(capC, 0.56), capC);
    pyramid(c.mesh, [Y.at(g0 - 0.3, gd - 0.28), Y.at(g1 + 0.3, gd - 0.28), Y.at(g1 + 0.3, gd + 0.28), Y.at(g0 - 0.3, gd + 0.28)], top + 0.22, 0.42, capC);
  } else if (arch === "pagoda") {
    const gpt = Y.at(gm, gd);
    const gSeat = pagodaRoofSeat((g1 - g0) / 2 + 0.25, 0.32, top + 0.16, 0.48, 0.28, 0.26);
    withRot90(c.mesh, gpt[0], gpt[1], rot90, () => {
      curvedHipRoof(c.mesh, gpt[0], gpt[1], (g1 - g0) / 2 + 0.25, 0.32, gSeat.zEave, 0.48, 0.28, 0.26, pal.roof, pal.accent, near);
    });
  } else if (arch === "sahel") {
    for (const sp of [g0, g1]) {
      const pt = Y.at(sp, gd);
      revolve(c.mesh, pt[0], pt[1], top + 0.14, [[0.14, 0], [0.07, 0.34], [0, 0.62]], shade(pal.roof, 1.15), 6);
    }
  } else if (arch === "rondavel") {
    conicalThatchRoof(c.mesh, ...Y.at(gm, gd), (g1 - g0) * 0.72, top + 0.12, 0.78, pal.roof, pal.accent, near ? 12 : 8);
  } else if (arch === "courtyard") {
    const gpt = Y.at(gm, gd);
    const pT = Y.at(gm + 1, gd), pN = Y.at(gm, gd - 1);
    const spG = {
      e: { m: gpt, t: [pT[0] - gpt[0], pT[1] - gpt[1]] as XY, n: [pN[0] - gpt[0], pN[1] - gpt[1]] as XY, len: g1 - g0 },
      point: (u: number, v: number): XY => Y.at(gm + u, gd - v),
      at: (u: number, v: number, z: number) => up(Y.at(gm + u, gd - v), z),
      slab: (u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, col: RGB, tC = col) =>
        slabIn(c, Y, gm + Math.min(u0, u1), gm + Math.max(u0, u1), gd - Math.max(v0, v1), gd - Math.min(v0, v1), z0, z1, col, tC),
      post: (u: number, v: number, r: number, z0: number, z1: number, col: RGB) => prism(c.mesh, square(...Y.at(gm + u, gd - v), r * 2), z0, z1, col, col),
      beam: (u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, r: number, col: RGB, seg = 5) =>
        cylinder(c.mesh, up(Y.at(gm + u0, gd - v0), z0), up(Y.at(gm + u1, gd - v1), z1), r, col, col, seg),
      quad: (a: [number, number, number], b: [number, number, number], cc: [number, number, number], d: [number, number, number], col: RGB, _f?: [number, number, number, number], hint?: [number, number, number]) =>
        quadMesh(c.mesh, a, b, cc, d, col, undefined, hint),
    };
    archBay(spG, 0, Math.max(0.35, (g1 - g0) * 0.44), 0.1, -0.1, top - 0.52, top + 0.04, pal.wall, pal.accent, true);
  }
  for (const o of [-0.7, 0.7]) cylinder(c.mesh, up(Y.at(gm, gd), top + 0.02), up(Y.at(gm, gd + o), 1.5), 0.018, pal.iron, pal.iron, 4);
  const log = pick(c, TOWN_COLORS.logs);
  cylinder(c.mesh, up(Y.at(gm, gd - 1.1), 1.35), up(Y.at(gm, gd + 1.1), 1.35), 0.2, log, shade(log, 1.35));
}
