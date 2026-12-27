import {
  GATE,
  PATTERN,
  clamp,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type P3,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  edgeSpace,
  miniGable,
  quadMesh,
  saddleThatchRoof,
  type EdgeSpace,
} from "../../map/culturalRoofs";
import { body, crate, frameOf, inRect, part, pick, sack, slabIn, splitLot, up, type Ctx } from "../../map/townKit";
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
    hay: rgb(TOWN_COLORS.thatch[0]),
    iron: rgb(TOWN_COLORS.iron[0]),
  };
}

function yardSpace(c: Ctx, Y: ReturnType<typeof frameOf>, sMid: number, dMid: number): EdgeSpace {
  const origin = Y.at(sMid, dMid);
  const pT = Y.at(sMid + 1, dMid);
  const pN = Y.at(sMid, dMid - 1);
  const point = (u: number, v: number): XY => Y.at(sMid + u, dMid - v);
  const at = (u: number, v: number, z: number): P3 => up(point(u, v), z);
  return {
    e: { m: origin, t: [pT[0] - origin[0], pT[1] - origin[1]], n: [pN[0] - origin[0], pN[1] - origin[1]], len: Y.L } as ReturnType<typeof import("../../buildings/facade").edgeFrame>,
    point,
    at,
    slab: (u0, u1, v0, v1, z0, z1, col, top = col, pat = PATTERN.plain) =>
      slabIn(c, Y, sMid + Math.min(u0, u1), sMid + Math.max(u0, u1), dMid - Math.max(v0, v1), dMid - Math.min(v0, v1), z0, z1, col, top, pat),
    post: (u, v, r, z0, z1, col, round = false) => {
      const pt = point(u, v);
      if (round) cylinder(c.mesh, up(pt, z0), up(pt, z1), r, col, shade(col, 0.9), 8);
      else prism(c.mesh, square(pt[0], pt[1], r * 2), z0, z1, col, shade(col, 0.95));
    },
    beam: (u0, v0, z0, u1, v1, z1, r, col, seg = 6) => cylinder(c.mesh, at(u0, v0, z0), at(u1, v1, z1), r, col, shade(col, 0.85), seg),
    quad: (a, b, cc, d, col, fac, hint) => quadMesh(c.mesh, a, b, cc, d, col, fac, hint),
  };
}

export function buildCulturalBarn(c: Ctx, s: StyleIdentity): void {
  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;
  const { house, yard, street } = splitLot(c, 0.75);
  const h = part(c, house);
  const Y = frameOf(yard, street);

  const eaves = clamp(c.height * 0.58, 3.3, 4.0);
  const rise = clamp(Math.min(h.hw, h.hl) * 2 * 0.42, 1.8, 4.0);
  const ruStone = arch === "russian" && (s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3);
  const tRu = (hex: string, f = 0.3) => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
  const ruField = tRu("#7f7b72", 0.22);
  const ruRubble = tRu("#7d7a72", 0.22);
  const ruPodklet = tRu("#6c5740", 0.3);
  const ruLog = tRu("#8c6d4d", 0.35);
  const ruRoof = tRu("#5c5a52", 0.38);
  const ruRidge = tRu("#4e4032", 0.35);
  const ruTrim = tRu("#c8b99e", 0.28);
  const ruWhite = tRu("#d6cfc0", 0.24);
  const ruIronRoof = tRu("#484e52", 0.38);
  const wall = arch === "russian" ? (ruStone ? ruWhite : ruLog) : pick(c, TOWN_COLORS.planks);
  const bodyRoof = arch === "russian" ? (ruStone ? ruIronRoof : ruRoof) : pal.roof;
  const bodyPat = arch === "russian" ? (ruStone ? PATTERN.masonry : PATTERN.cabin) : PATTERN.boards;
  body(h, {
    eaves,
    roof: "gambrel",
    rise,
    overhang: 0.35,
    wall,
    roofC: bodyRoof,
    pat: bodyPat,
    doorPat: bodyPat + GATE,
    plinth: false,
  });

  // Grounded double-door granary surround (skip narrow lots or rondavel center gap handled by standalone hoist gantry).
  const isRound = arch === "rondavel";
  if (h.door >= 0 && !isRound) {
    const dsp = edgeSpace(c.mesh, h.uv, h.door);
    const frameCol = arch === "terrace" ? pal.stone : arch === "courtyard" || arch === "sahel" ? pal.wall : arch === "russian" ? (ruStone ? ruRubble : ruPodklet) : pal.accent;
    dsp.slab(-1.56, -1.32, -0.05, 0.14, 0, 2.58, frameCol, frameCol);
    dsp.slab(1.32, 1.56, -0.05, 0.14, 0, 2.58, frameCol, frameCol);
    dsp.slab(-1.62, 1.62, -0.05, 0.18, 2.52, 2.74, frameCol, shade(frameCol, 1.1));
    // Loft hatch above the granary double door.
    dsp.slab(-0.56, 0.56, 0.01, 0.1, 2.86, 3.68, shade(pal.wood, 0.46), pal.accent, PATTERN.boards);
  }

  // Distinct grounded hay-hoist gantry + side grain silo/bin in the front yard!
  const gS = -Math.min(Y.L * 0.28, 2.65);
  const gD = Y.D * 0.58;
  const gH = 3.85;
  const gSp = yardSpace(c, Y, gS, gD);
  const hoistCol = arch === "pagoda" ? pal.accent : arch === "terrace" ? pal.stone : arch === "sahel" || arch === "courtyard" ? pal.wall : arch === "russian" ? (ruStone ? ruWhite : ruPodklet) : pal.wood;

  for (const u of [-0.68, 0.68]) {
    if (arch === "russian") {
      gSp.slab(u - 0.16, u + 0.16, -0.16, 0.16, 0, 0.2, ruStone ? ruRubble : ruField, shade(ruStone ? ruRubble : ruField, 1.08), PATTERN.masonry);
      gSp.post(u, 0, 0.1, 0.2, gH, hoistCol);
      if (near) gSp.beam(u, 0, gH - 0.56, u > 0 ? u - 0.36 : u + 0.36, 0, gH - 0.12, 0.042, hoistCol, 4);
    } else {
      gSp.post(u, 0, 0.095, 0, gH, hoistCol);
    }
  }
  gSp.slab(-0.92, 0.92, -0.1, 0.1, gH - 0.14, gH + 0.06, hoistCol, pal.accent);
  // Hanging pulley rope & suspended hay bale/grain sack tied right into crossbeam!
  const bp = Y.at(gS, gD);
  cylinder(c.mesh, up(bp, gH - 0.06), up(bp, 1.95), 0.025, pal.iron, pal.iron, 4);
  gSp.slab(-0.34, 0.34, -0.26, 0.26, 1.38, 1.98, pal.hay, shade(pal.hay, 1.12));

  // Style-specific hoist hood crowning the gantry!
  switch (arch) {
    case "russian": {
      const hRoof = ruStone ? ruIronRoof : ruRoof;
      const hGable = ruStone ? ruWhite : ruLog;
      gSp.slab(-0.98, 0.98, -0.46, 0.46, gH - 0.12, gH + 0.06, ruStone ? ruRubble : ruPodklet, hGable);
      miniGable(c.mesh, gSp, 0, 0.96, -0.46, 0.46, gH + 0.04, 0.68, 0.16, hRoof, hGable, ruStone ? ruRubble : ruTrim, false);
      c.mesh.flat(gSp.at(-0.96, -0.46, gH + 0.04), gSp.at(0.96, -0.46, gH + 0.04), gSp.at(0, -0.46, gH + 0.67), hGable, undefined, [-gSp.e.n[0], -gSp.e.n[1], 0]);
      gSp.beam(0, -0.58, gH + 0.76, 0, 0.74, gH + 0.76, 0.06, ruStone ? rgb("#404447") : ruRidge, 6);
      break;
    }
    case "nordic": {
      miniGable(c.mesh, gSp, 0, 0.96, -0.46, 0.46, gH + 0.04, 0.72, 0.16, pal.roof, pal.wall, pal.accent, false);
      c.mesh.flat(gSp.at(-0.96, -0.46, gH + 0.04), gSp.at(0.96, -0.46, gH + 0.04), gSp.at(0, -0.46, gH + 0.71), pal.wall, undefined, [-gSp.e.n[0], -gSp.e.n[1], 0]);
      break;
    }
    case "timberframe": {
      gSp.slab(-1.02, 1.02, -0.5, 0.5, gH + 0.02, gH + 0.12, shade(pal.roof, 0.56), pal.roof);
      const pPts = [gSp.point(-1.06, -0.54), gSp.point(1.06, -0.54), gSp.point(1.06, 0.54), gSp.point(-1.06, 0.54)];
      pyramid(c.mesh, pPts, gH + 0.12, 0.58, pal.roof);
      quadMesh(c.mesh, [...pPts[0], gH + 0.12], [...pPts[3], gH + 0.12], [...pPts[2], gH + 0.12], [...pPts[1], gH + 0.12], shade(pal.roof, 0.48), undefined, [0, 0, -1]);
      break;
    }
    case "pagoda": {
      const alongU = street === 0 || street === 2;
      curvedHipRoof(c.mesh, bp[0], bp[1], alongU ? 0.95 : 0.46, alongU ? 0.46 : 0.95, gH + 0.02, 0.58, 0.32, 0.32, pal.roof, pal.accent, near);
      break;
    }
    case "stilt": {
      const alongU = street === 0 || street === 2;
      saddleThatchRoof(c.mesh, bp[0], bp[1], alongU ? 0.95 : 0.46, alongU ? 0.46 : 0.95, gH + 0.02, 0.68, 0.32, 0.28, pal.roof, pal.accent, near);
      break;
    }
    case "courtyard": {
      gSp.slab(-0.96, 0.96, -0.2, 0.2, gH - 0.18, gH + 0.2, pal.wall, pal.accent);
      archBay(gSp, 0, 0.58, 0.2, -0.2, gH - 0.62, gH - 0.06, pal.wall, pal.accent, true);
      break;
    }
    case "sahel": {
      for (const u of [-0.68, 0.68]) {
        const pt = gSp.point(u, 0);
        revolve(c.mesh, pt[0], pt[1], gH + 0.04, [[0.18, 0], [0.09, 0.42], [0, 0.72]], shade(pal.roof, 1.15), 6);
      }
      if (near) gSp.beam(-1.12, 0, gH - 0.24, 1.12, 0, gH - 0.24, 0.05, pal.accent, 4);
      break;
    }
    case "rondavel": {
      conicalThatchRoof(c.mesh, bp[0], bp[1], 1.12, gH + 0.02, 0.85, pal.roof, pal.accent, near ? 12 : 8);
      break;
    }
    case "terrace": {
      for (const u of [-0.68, 0.68]) gSp.post(u, 0, 0.1, gH - 0.1, gH + 0.24, pal.stone);
      gSp.slab(-1.08, 1.08, -0.32, 0.32, gH - 0.06, gH + 0.28, pal.stone, pal.accent, PATTERN.masonry);
      gSp.slab(-0.85, 0.85, -0.34, 0.34, gH + 0.28, gH + 0.44, pal.accent, shade(pal.accent, 1.15));
      break;
    }
  }

  // Opposite yard corner: signature cultural grain bin / mini-silo!
  const siloPt = Y.at(Math.min(Y.L * 0.34, 3.2), Y.D * 0.52);
  if (arch === "sahel" || arch === "rondavel" || arch === "courtyard") {
    revolve(c.mesh, siloPt[0], siloPt[1], 0, [[0.82, 0], [0.76, 1.65], [0.56, 2.25], [0, 2.55]], arch === "sahel" ? pal.wall : pal.hay, near ? 12 : 8);
    revolve(c.mesh, siloPt[0], siloPt[1], 0.9, [[0.8, 0], [0.8, 0.14]], pal.accent, near ? 12 : 8);
  } else {
    prism(c.mesh, square(siloPt[0], siloPt[1], 1.24), 0, 1.38, pal.wood, shade(pal.hay, 1.08), PATTERN.boards);
    if (arch === "terrace") prism(c.mesh, square(siloPt[0], siloPt[1], 1.32), 0, 0.36, pal.stone, pal.stone, PATTERN.masonry);
  }

  if (near) {
    crate(c, inRect(yard, 0.16, 0.46), 0.65);
    for (const fu of [0.64, 0.74]) sack(c, inRect(yard, fu, 0.46));
  }
}
