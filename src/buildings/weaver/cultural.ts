import type { ArchStyle, StyleIdentity } from "../../sim/cultureCatalog";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  quadMesh,
  saddleThatchRoof,
} from "../../map/culturalRoofs";
import {
  clamp,
  cylinder,
  DOOR,
  PATTERN,
  prism,
  revolve,
  rgb,
  ROOF_FAC,
  shade,
  square,
  type Mesh,
  type P3,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import {
  beam,
  body,
  byEdge,
  ccw,
  edgeFrame,
  frameOf,
  part,
  pick,
  range,
  splitLot,
  up,
  type Ctx,
} from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
  dyes: RGB[];
}

function isRussianStone(s: StyleIdentity): boolean {
  return s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3;
}

function paletteFor(c: Ctx, s: StyleIdentity): Pal {
  const { token: t } = s;
  const roof = c.tint ? mixRgb(rgb(t.roof), c.tint, 0.4) : rgb(t.roof);
  const accent = c.tint ? mixRgb(rgb(t.accent), c.tint, 0.35) : rgb(t.accent);
  const arch = t.arch;
  const dyeHex =
    arch === "russian"
      ? ["#8c4a3a", "#3c586b", "#a88a4a", "#cfc5ad"]
      : arch === "nordic"
        ? ["#3c5f72", "#8e3a2d", "#b58d3e", "#4e6d4a"]
        : arch === "pagoda"
          ? ["#8f2d27", "#2e6d64", "#c99b32", "#4a5473"]
          : arch === "courtyard" || arch === "sahel"
            ? ["#2c7a86", "#b84f32", "#c89432", "#6e4260"]
            : arch === "stilt" || arch === "rondavel"
              ? ["#a64b2e", "#c98e2a", "#3a6e60", "#7c3c3a"]
              : arch === "terrace"
                ? ["#9a382c", "#c69236", "#36656c", "#6c4866"]
                : ["#9a3f38", "#3f6a82", "#b88c34", "#587342"];
  if (arch === "russian") {
    const ruStone = isRussianStone(s);
    const blend = (hex: string, f = 0.22): RGB => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
    return {
      wall: ruStone ? blend("#d6cfc0", 0.18) : blend("#8c6d4d", 0.24),
      roof: ruStone ? blend("#484e52", 0.2) : blend("#5c5a52", 0.22),
      accent: ruStone ? blend("#c8b99e", 0.18) : blend("#6c5740", 0.22),
      dark: ruStone ? blend("#404447", 0.2) : blend("#4e4032", 0.2),
      wood: blend("#6c5740", 0.22),
      stone: blend(ruStone ? "#7d7a72" : "#7f7b72", 0.18),
      dyes: dyeHex.map((h) => rgb(h)),
    };
  }
  return {
    wall: c.tint ?? rgb(t.wall),
    roof,
    accent,
    dark: shade(accent, 0.56),
    wood: shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.22) : rgb("#9f988a"),
    dyes: dyeHex.map((h) => rgb(h)),
  };
}

const pickDye = (c: Ctx, pal: Pal): RGB => pal.dyes[Math.min(pal.dyes.length - 1, Math.floor(c.r() * pal.dyes.length))];

function closedBeam(c: Ctx, a: XY, b: XY, z0: number, z1: number, th: number, col: RGB): void {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = (-(b[1] - a[1]) / l) * (th / 2), ny = ((b[0] - a[0]) / l) * (th / 2);
  const poly = ccw([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]]);
  prism(c.mesh, poly, z0, z1, col, shade(col, 1.06));
  if (z0 > 0.02) {
    quadMesh(c.mesh, [poly[0][0], poly[0][1], z0], [poly[3][0], poly[3][1], z0], [poly[2][0], poly[2][1], z0], [poly[1][0], poly[1][1], z0], shade(col, 0.5), undefined, [0, 0, -1]);
  }
}

/** Styled drying beam in front of h.door with dyed cloth banners keeping the doorway clear. */
function drawDryingRack(c: Ctx, h: Ctx, pal: Pal, arch: ArchStyle, near: boolean, ruStone: boolean): void {
  if (h.door < 0) return;
  const len = edgeFrame(h.uv, h.door).len;
  const half = Math.min(len / 2 - 0.35, 3.3);
  if (half < 1.5) return;
  const out = arch === "russian" || arch === "nordic" || arch === "pagoda" || arch === "stilt" || arch === "terrace" ? 1.32 : 1.15;
  const top = arch === "pagoda" ? 2.55 : arch === "sahel" ? 2.45 : 2.5;
  const at = (s: number, o: number) => byEdge(h.uv, h.door, s, o);
  const frameCol = arch === "russian" ? (ruStone ? pal.wall : pal.wood) : arch === "pagoda" ? pal.accent : arch === "courtyard" || arch === "sahel" ? shade(pal.wall, 0.9) : arch === "terrace" ? pal.stone : pal.wood;

  for (const s of [-half, -1.12, 1.12, half]) {
    const p = at(s, out);
    if (arch === "russian") {
      prism(c.mesh, square(p[0], p[1], ruStone ? 0.22 : 0.16), 0, 0.22, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
      prism(c.mesh, square(p[0], p[1], ruStone ? 0.18 : 0.14), 0.22, top + 0.1, frameCol, frameCol);
    } else if (arch === "pagoda" || arch === "stilt" || arch === "rondavel") {
      cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], top + 0.1], 0.075, frameCol, frameCol, near ? 6 : 4);
    } else if (arch === "sahel" || arch === "courtyard" || arch === "terrace") {
      prism(c.mesh, square(p[0], p[1], 0.2), 0, top + 0.1, frameCol, shade(frameCol, 1.1), arch === "terrace" ? PATTERN.masonry : PATTERN.plain);
    } else {
      prism(c.mesh, square(p[0], p[1], 0.13), 0, top + 0.1, frameCol, frameCol);
    }
    closedBeam(c, at(s, -0.04), p, top - 0.12, top, 0.1, arch === "russian" ? pal.dark : frameCol);
  }
  const railCol = arch === "russian" ? pal.dark : arch === "pagoda" ? pal.accent : pal.wood;
  closedBeam(c, at(-half - (arch === "pagoda" ? 0.2 : 0), out), at(half + (arch === "pagoda" ? 0.2 : 0), out), top, top + 0.12, 0.13, railCol);
  if (near && arch === "pagoda") {
    closedBeam(c, at(-half - 0.34, out), at(half + 0.34, out), top + 0.12, top + 0.22, 0.22, pal.dark);
  }
  // Hanging dyed cloth panels flanking the clear doorway.
  for (const side of [-1, 1]) {
    for (let s = 1.42; s + 0.28 < half; s += 0.78) {
      const clothLen = range(c, 1.28, 1.82);
      const col = pickDye(c, pal);
      closedBeam(c, at(side * (s - 0.27), out), at(side * (s + 0.27), out), top - clothLen, top - 0.02, 0.04, col);
      if (near) {
        closedBeam(c, at(side * (s - 0.27), out), at(side * (s + 0.27), out), top - clothLen + 0.12, top - clothLen + 0.24, 0.05, shade(col, 0.65));
      }
    }
  }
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

/** Styled loom pavilion roof + uprights for all 9 architectural styles. */
function drawLoomPavilion(
  c: Ctx,
  F: ReturnType<typeof frameOf>,
  Y: (s: number, d: number) => XY,
  pa: number,
  pb: number,
  d0: number,
  d1: number,
  pal: Pal,
  arch: ArchStyle,
  near: boolean,
  rot90: boolean,
): number {
  const { L } = F;
  const sm = (pa + pb) / 2, dm = (d0 + d1) / 2;
  const pMid = Y(sm, dm);
  const halfW = ((pb - pa) * L) / 2;
  const halfD = (d1 - d0) / 2;
  const postCol = arch === "russian" ? pal.wood : arch === "pagoda" ? pal.accent : arch === "courtyard" || arch === "sahel" ? shade(pal.wall, 0.9) : arch === "terrace" ? pal.stone : pal.wood;

  let deckZ = 0;
  if (arch === "stilt") {
    deckZ = 0.26;
    const poly = ccw([Y(pa, d0), Y(pb, d0), Y(pb, d1), Y(pa, d1)]);
    prism(c.mesh, poly, 0, deckZ, shade(pal.wood, 0.72), shade(pal.wood, 1.06), PATTERN.boards);
  } else if (arch === "rondavel") {
    deckZ = 0.16;
    revolve(c.mesh, pMid[0], pMid[1], 0, [[Math.max(halfW, halfD) + 0.28, 0], [Math.max(halfW, halfD) + 0.28, deckZ], [0, deckZ]], shade(pal.wall, 0.85), near ? 12 : 8);
  }

  if (arch === "pagoda") {
    const zTop = 2.15;
    const seat = pagodaRoofSeat(halfW, halfD, zTop + 0.02, 0.95, 0.42, 0.34);
    for (const [s, d] of [[pa, d0], [pb, d0], [pa, d1], [pb, d1]] as const) {
      const p = Y(s, d);
      revolve(c.mesh, p[0], p[1], 0, [[0.15, 0], [0.15, 0.14], [0, 0.14]], pal.stone, 6);
      cylinder(c.mesh, [p[0], p[1], 0.13], [p[0], p[1], seat.cornerTop], 0.08, postCol, postCol, 6);
    }
    withRot90(c.mesh, pMid[0], pMid[1], rot90, () => {
      curvedHipRoof(c.mesh, pMid[0], pMid[1], halfW, halfD, seat.zEave, 0.95, 0.42, 0.34, pal.roof, pal.accent, near);
    });
  } else if (arch === "stilt") {
    const zTop = 2.12;
    for (const [s, d] of [[pa, d0], [pb, d0], [pa, d1], [pb, d1]] as const) {
      const p = Y(s, d);
      cylinder(c.mesh, [p[0], p[1], deckZ], [p[0], p[1], zTop + 0.06], 0.075, shade(pal.wood, 0.76), pal.wood, 5);
    }
    const zEaveS = saddleRoofSeat(halfD, zTop + 0.06, 0.92, 0.36);
    withRot90(c.mesh, pMid[0], pMid[1], rot90, () => {
      saddleThatchRoof(c.mesh, pMid[0], pMid[1], halfW, halfD, zEaveS, 0.92, 0.36, 0.32, pal.roof, pal.accent, near);
    });
  } else if (arch === "rondavel") {
    const zTop = 2.08;
    const r = Math.min(halfW, halfD) + 0.36;
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const px = pMid[0] + Math.cos(a) * (r - 0.16), py = pMid[1] + Math.sin(a) * (r - 0.16);
      cylinder(c.mesh, [px, py, deckZ], [px, py, zTop + 0.06], 0.075, pal.wood, pal.wood, 5);
    }
    conicalThatchRoof(c.mesh, pMid[0], pMid[1], r + 0.25, zTop - 0.04, 1.05, pal.roof, pal.accent, near ? 12 : 8);
  } else if (arch === "courtyard" || arch === "sahel") {
    const zTop = 2.25;
    for (const [s, d] of [[pa, d0], [pb, d0], [pa, d1], [pb, d1]] as const) {
      const p = Y(s, d);
      prism(c.mesh, square(p[0], p[1], arch === "sahel" ? 0.28 : 0.24), 0, zTop + 0.04, postCol, shade(postCol, 1.1));
    }
    const rPoly = ccw([Y(pa - 0.02, d0 - 0.18), Y(pb + 0.02, d0 - 0.18), Y(pb + 0.02, d1 + 0.18), Y(pa - 0.02, d1 + 0.18)]);
    prism(c.mesh, rPoly, zTop - 0.08, zTop + 0.12, arch === "courtyard" ? pal.accent : shade(pal.roof, 0.9), shade(pal.roof, 1.05));
    quadMesh(c.mesh, [rPoly[0][0], rPoly[0][1], zTop - 0.08], [rPoly[3][0], rPoly[3][1], zTop - 0.08], [rPoly[2][0], rPoly[2][1], zTop - 0.08], [rPoly[1][0], rPoly[1][1], zTop - 0.08], shade(pal.roof, 0.52), undefined, [0, 0, -1]);
    if (near && arch === "sahel") {
      for (const s of [pa, pb]) {
        const a = Y(s, d0), b = Y(s, d0 - 0.36);
        cylinder(c.mesh, [a[0], a[1], zTop], [b[0], b[1], zTop], 0.045, pal.accent, pal.accent, 4);
      }
    } else if (near && arch === "courtyard") {
      const spPoly = ccw([Y(pa, d0), Y(pb, d0), Y(pb, d1), Y(pa, d1)]);
      const a0 = spPoly[0], a1 = spPoly[1];
      const len = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
      if (len >= 1.2) {
        const tx = (a1[0] - a0[0]) / len, ty = (a1[1] - a0[1]) / len;
        const nx = ty, ny = -tx; // outward normal of CCW quad edge a0->a1
        const mx = (a0[0] + a1[0]) / 2, my = (a0[1] + a1[1]) / 2;
        const fakeSp = {
          e: { m: [mx, my] as XY, t: [tx, ty] as XY, n: [nx, ny] as XY, len },
          point: (u: number, v: number): XY => [mx + u * tx + v * nx, my + u * ty + v * ny],
          at: (u: number, v: number, z: number): P3 => [mx + u * tx + v * nx, my + u * ty + v * ny, z],
          slab: () => {},
          post: () => {},
          beam: (u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, r: number, col: RGB, seg = 4) => {
            cylinder(c.mesh, [mx + u0 * tx + v0 * nx, my + u0 * ty + v0 * ny, z0], [mx + u1 * tx + v1 * nx, my + u1 * ty + v1 * ny, z1], r, col, col, seg);
          },
          quad: (qa: P3, qb: P3, qc: P3, qd: P3, col: RGB, fac?: [number, number, number, number], hint?: P3) => quadMesh(c.mesh, qa, qb, qc, qd, col, fac, hint),
        };
        archBay(fakeSp, 0, Math.max(0.55, len * 0.5 - 0.12), 0.1, -0.1, zTop - 0.62, zTop - 0.08, postCol, pal.accent, true);
      }
    }
  } else {
    // Pitched lean-to (russian / nordic / timberframe / terrace) with thick closed soffit & fascia.
    for (const [s, d, z] of [[pa, d0, 2.02], [pb, d0, 2.02], [pa, d1, 2.46], [pb, d1, 2.46]] as const) {
      const p = Y(s, d);
      if (arch === "russian") {
        prism(c.mesh, square(p[0], p[1], 0.22), 0, 0.2, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
        prism(c.mesh, square(p[0], p[1], 0.15), 0.2, z + 0.02, postCol, postCol);
      } else if (arch === "terrace") {
        prism(c.mesh, square(p[0], p[1], 0.24), 0, 0.58, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
        prism(c.mesh, square(p[0], p[1], 0.16), 0.58, z + 0.02, pal.wood, pal.wood);
      } else {
        prism(c.mesh, square(p[0], p[1], 0.14), 0, z + 0.02, postCol, postCol);
      }
      if (near && (arch === "nordic" || arch === "timberframe" || arch === "russian")) {
        const inner = Y(s, d === d0 ? d0 + 0.42 : d1 - 0.42);
        cylinder(c.mesh, [p[0], p[1], z - 0.48], [inner[0], inner[1], z - 0.04], 0.045, arch === "russian" ? pal.dark : postCol, postCol, 4);
      }
    }
    const R = [Y(pa - 0.02, d0 - 0.24), Y(pb + 0.02, d0 - 0.24), Y(pb + 0.02, d1 + 0.24), Y(pa - 0.02, d1 + 0.24)];
    const RZ = [1.96, 1.96, 2.6, 2.6];
    const thick = 0.11;
    const topP: P3[] = R.map((p, i) => up(p, RZ[i]));
    const botP: P3[] = R.map((p, i) => up(p, RZ[i] - thick));
    c.mesh.flat(topP[0], topP[1], topP[2], pal.roof, ROOF_FAC);
    c.mesh.flat(topP[0], topP[2], topP[3], pal.roof, ROOF_FAC);
    c.mesh.flat(botP[0], botP[2], botP[1], shade(pal.roof, 0.5), undefined, [0, 0, -1]);
    c.mesh.flat(botP[0], botP[3], botP[2], shade(pal.roof, 0.5), undefined, [0, 0, -1]);
    const trim = arch === "russian" ? pal.dark : pal.accent;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quadMesh(c.mesh, topP[i], topP[j], botP[j], botP[i], trim);
    }
  }
  return deckZ;
}

export function buildCulturalWeaver(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const pal = paletteFor(c, s);
  const { house, yard, street } = splitLot(c, 0.58);
  const h = part(c, house);
  const eaves = clamp(c.height * 0.62, 2.8, 3.4);
  const rise = clamp(Math.min(h.hw, h.hl) * 2 * range(c, 0.4, 0.5), 1.6, 3.2);
  // Calls body(h, ...) so culturalForm.ts styles the house AND preserves exact entries[0].at!
  body(h, {
    eaves,
    roof: c.r() < 0.6 ? "gable" : "halfhip",
    rise,
    overhang: 0.7,
    wall: pick(c, TOWN_COLORS.plaster),
    roofC: pick(c, TOWN_COLORS.thatch),
    pat: PATTERN.house,
    doorPat: PATTERN.house + DOOR,
    plinth: true,
  });
  // Weaver is not a furnace/tavern smoke emitter; preserve exact smoke parity with default weaver.
  delete h.mesh.m.smoke;

  drawDryingRack(c, h, pal, arch, near, isRussianStone(s));

  // Yard elements in the street-aligned frame.
  const F = frameOf(yard, street), L = F.L, D = F.D;
  const Y = (su: number, d: number): XY => F.at(su * L, d);
  const pa = -0.48, pb = -0.17, d0 = 0.36, d1 = Math.min(1.7, D * 0.52);
  const deckZ = drawLoomPavilion(c, F, Y, pa, pb, d0, d1, pal, arch, near, street === 1 || street === 3);

  // Upright loom seated cleanly on deckZ inside the pavilion.
  const dm = (d0 + d1) / 2, l0 = (pa + pb) / 2 - 0.1, l1 = (pa + pb) / 2 + 0.1;
  const warp = rgb(TOWN_COLORS.trim[0]);
  for (const su of [l0 - 0.01, l1 + 0.01]) {
    const p = Y(su, dm);
    prism(c.mesh, square(p[0], p[1], 0.1), deckZ, deckZ + 1.72, pal.wood, pal.wood);
    beam(c, Y(su, dm - 0.32), Y(su, dm + 0.32), deckZ, deckZ + 0.09, 0.1, pal.wood);
  }
  closedBeam(c, Y(l0, dm), Y(l1, dm), deckZ + 1.54, deckZ + 1.65, 0.09, pal.wood);
  closedBeam(c, Y(l0, dm), Y(l1, dm), deckZ + 0.3, deckZ + 0.4, 0.09, pal.wood);
  if (near) {
    for (let k = 1; k < 8; k++) {
      const p = Y(l0 + ((l1 - l0) * k) / 8, dm);
      cylinder(c.mesh, up(p, deckZ + 0.4), up(p, deckZ + 1.54), 0.012, warp, warp, 4);
    }
  }
  closedBeam(c, Y(l0 + 0.015, dm), Y(l1 - 0.015, dm), deckZ + 0.4, deckZ + 0.92, 0.045, pick(c, TOWN_COLORS.canvas));
  closedBeam(c, Y(l0 + 0.015, dm), Y(l1 - 0.015, dm), deckZ + 0.48, deckZ + 0.62, 0.055, pickDye(c, pal));
  const stool = Y((l0 + l1) / 2, Math.max(0.24, dm - 0.58));
  prism(c.mesh, square(stool[0], stool[1], 0.4), deckZ, deckZ + 0.4, pal.wood, shade(pal.wood, 1.12), PATTERN.boards);

  // Two dye vats styled per tradition + stirring pole in the first.
  const vr = clamp(L * 0.04, 0.3, 0.44), vh = 0.7;
  const vatCol = arch === "courtyard" || arch === "sahel" ? shade(pal.wall, 0.85) : arch === "terrace" ? pal.stone : arch === "pagoda" ? pal.accent : pal.wood;
  [0.13, 0.25].forEach((su, k) => {
    const p = Y(su, 0.95);
    revolve(c.mesh, p[0], p[1], 0, [[vr, 0], [vr * 1.1, vh], [vr * 0.9, vh], [vr * 0.9, vh - 0.1], [0, vh - 0.1]], vatCol, near ? 10 : 6);
    revolve(c.mesh, p[0], p[1], vh - 0.09, [[vr * 0.9, 0], [0, 0.015]], pickDye(c, pal), near ? 10 : 6);
    if (near && (arch === "russian" || arch === "nordic" || arch === "timberframe")) {
      revolve(c.mesh, p[0], p[1], vh * 0.48, [[vr * 1.07, 0], [vr * 1.07, 0.07], [0, 0.07]], rgb(TOWN_COLORS.iron[0]), 8);
    }
    if (k === 0) cylinder(c.mesh, up(Y(su + 0.01, 0.95 + vr * 0.28), vh - 0.05), up(Y(su + 0.035, 0.95 + vr * 1.2), vh + 0.92), 0.03, shade(pal.wood, 1.2), pal.wood, 5);
  });

  // Tenter frame with stretched patterned cloth.
  const t0 = 0.34, t1 = 0.47;
  const tCol = arch === "terrace" ? pal.stone : arch === "pagoda" ? pal.accent : pal.wood;
  for (const su of [t0, t1]) {
    const p = Y(su, 1.0);
    prism(c.mesh, square(p[0], p[1], 0.11), 0, 2.02, tCol, tCol);
    beam(c, Y(su, 0.72), Y(su, 1.28), 0, 0.09, 0.1, tCol);
  }
  closedBeam(c, Y(t0, 1.0), Y(t1, 1.0), 1.86, 1.96, 0.08, tCol);
  closedBeam(c, Y(t0, 1.0), Y(t1, 1.0), 0.3, 0.4, 0.08, tCol);
  const stretched = pickDye(c, pal);
  closedBeam(c, Y(t0 + 0.006, 1.0), Y(t1 - 0.006, 1.0), 0.4, 1.86, 0.03, stretched);
  if (near) closedBeam(c, Y(t0 + 0.006, 1.0), Y(t1 - 0.006, 1.0), 1.0, 1.2, 0.04, arch === "russian" ? pal.accent : shade(stretched, 0.6));

  // Wool bale & dyed yarn basket by the pavilion.
  const bale = Y(-0.115, 0.62), basket = Y(-0.115, 1.35);
  prism(c.mesh, square(bale[0], bale[1], 0.58), 0, 0.48, pick(c, TOWN_COLORS.canvas), shade(pick(c, TOWN_COLORS.canvas), 1.1));
  revolve(c.mesh, basket[0], basket[1], 0, [[0.2, 0], [0.28, 0.3], [0, 0.3]], pick(c, TOWN_COLORS.thatch), near ? 8 : 5);
  revolve(c.mesh, basket[0], basket[1], 0.3, [[0.25, 0], [0.12, 0.18], [0, 0.2]], pickDye(c, pal), near ? 8 : 5);
}
