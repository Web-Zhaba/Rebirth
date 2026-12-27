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
  miniGable,
  quadMesh,
  saddleThatchRoof,
  type EdgeSpace,
} from "../../map/culturalRoofs";
import { barrel, body, crate, frameOf, inRect, part, pick, sack, slabIn, splitLot, up, type Ctx } from "../../map/townKit";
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
    dark: shade(c.tint ? mixRgb(rgb(t.accent), c.tint, 0.35) : rgb(t.accent), 0.56),
    wood: shade(mixRgb(rgb("#765336"), rgb(t.accent), 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.2) : rgb("#9c9586"),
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

export function buildCulturalWarehouse(c: Ctx, s: StyleIdentity): void {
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
  const ruCopper = tRu("#4f6d63", 0.38);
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

  // Wide raised loading quay + covered cultural loading canopy filling the front yard!
  const dockH = arch === "stilt" ? 0.52 : arch === "terrace" ? 0.46 : 0.36;
  const dw = Math.min(Y.L * 0.42, 3.4);
  const d0 = 0.25, d1 = Y.D + 0.05;
  const dMid = (d0 + d1) / 2;
  const dHalf = (d1 - d0) / 2;
  const dockCol = arch === "terrace" || arch === "nordic" || arch === "timberframe" || arch === "pagoda" ? pal.stone : arch === "courtyard" || arch === "sahel" ? pal.wall : arch === "russian" ? (ruStone ? ruRubble : ruPodklet) : pal.wood;
  const dockTop = arch === "stilt" ? shade(pal.wood, 1.12) : arch === "russian" ? (ruStone ? shade(ruRubble, 1.12) : ruLog) : shade(dockCol, 1.15);
  const dockPat = arch === "stilt" || (arch === "russian" && !ruStone) ? PATTERN.boards : PATTERN.masonry;

  slabIn(c, Y, -dw, dw, d0, d1, 0, dockH, dockCol, dockTop, dockPat);
  // Loading ramp/step edge centered at street front.
  slabIn(c, Y, -1.1, 1.1, 0.02, d0, 0, dockH * 0.55, shade(dockCol, 0.9), dockTop, dockPat);

  const cTop = 2.68;
  const canSp = yardSpace(c, Y, 0, dMid);
  const postCol = arch === "pagoda" ? pal.accent : arch === "terrace" ? pal.stone : arch === "courtyard" || arch === "sahel" ? pal.wall : arch === "russian" ? (ruStone ? ruWhite : ruPodklet) : pal.wood;
  const pUs = dw >= 2.6 ? [-dw + 0.26, 0, dw - 0.26] : [-dw + 0.24, dw - 0.24];
  for (const u of pUs) {
    // Skip center post so cargo doorway stays clear!
    if (Math.abs(u) < 0.2) continue;
    canSp.post(u, dHalf - 0.16, 0.11, dockH, cTop, postCol);
    canSp.post(u, -dHalf + 0.18, 0.11, dockH, cTop, postCol);
  }
  const cCenter = Y.at(0, dMid);

  switch (arch) {
    case "russian": {
      if (ruStone) {
        canSp.slab(-dw, dw, -dHalf, dHalf, cTop - 0.14, cTop + 0.06, ruWhite, ruRubble);
        archBay(canSp, 0, Math.max(1.2, dw - 0.42), dHalf, dHalf - 0.32, dockH + 1.45, cTop - 0.08, ruWhite, ruRubble, true);
        miniGable(c.mesh, canSp, 0, dw, -dHalf, dHalf, cTop + 0.04, 0.88, 0.2, ruCopper, ruWhite, ruRubble, false);
        c.mesh.flat(canSp.at(-dw, -dHalf, cTop + 0.04), canSp.at(dw, -dHalf, cTop + 0.04), canSp.at(0, -dHalf, cTop + 0.87), ruWhite, undefined, [-canSp.e.n[0], -canSp.e.n[1], 0]);
        canSp.beam(0, -dHalf - 0.14, cTop + 0.96, 0, dHalf + 0.34, cTop + 0.96, 0.065, rgb("#404447"), 6);
      } else {
        if (near) {
          for (const sgn of [-1, 1]) {
            canSp.beam(sgn * (dw - 0.26), dHalf - 0.16, cTop - 0.62, sgn * (dw - 0.82), dHalf - 0.16, cTop - 0.08, 0.048, ruPodklet, 4);
          }
        }
        canSp.slab(-dw, dw, -dHalf, dHalf, cTop - 0.1, cTop + 0.04, ruPodklet, ruLog);
        miniGable(c.mesh, canSp, 0, dw, -dHalf, dHalf, cTop + 0.02, 0.9, 0.2, ruRoof, ruLog, ruTrim, false);
        c.mesh.flat(canSp.at(-dw, -dHalf, cTop + 0.02), canSp.at(dw, -dHalf, cTop + 0.02), canSp.at(0, -dHalf, cTop + 0.87), ruLog, undefined, [-canSp.e.n[0], -canSp.e.n[1], 0]);
        canSp.beam(0, -dHalf - 0.14, cTop + 0.96, 0, dHalf + 0.34, cTop + 0.96, 0.068, ruRidge, 6);
      }
      if (near) {
        for (const u of pUs) {
          if (Math.abs(u) < 0.2) continue;
          canSp.slab(u - 0.16, u + 0.16, dHalf - 0.32, dHalf - 0.04, dockH, dockH + 0.22, ruStone ? ruRubble : ruField, shade(ruStone ? ruRubble : ruField, 1.08), PATTERN.masonry);
        }
      }
      break;
    }
    case "nordic": {
      canSp.slab(-dw, dw, -dHalf, dHalf, cTop - 0.1, cTop + 0.04, pal.accent, pal.accent);
      miniGable(c.mesh, canSp, 0, dw, -dHalf, dHalf, cTop + 0.02, 0.98, 0.22, pal.roof, pal.wall, pal.accent, false);
      c.mesh.flat(canSp.at(-dw, -dHalf, cTop + 0.02), canSp.at(dw, -dHalf, cTop + 0.02), canSp.at(0, -dHalf, cTop + 0.95), pal.wall, undefined, [-canSp.e.n[0], -canSp.e.n[1], 0]);
      break;
    }
    case "timberframe": {
      canSp.slab(-dw - 0.08, dw + 0.08, -dHalf - 0.06, dHalf + 0.06, cTop - 0.08, cTop + 0.08, shade(pal.roof, 0.56), pal.roof);
      if (near) {
        for (const sgn of [-1, 1]) {
          canSp.beam(sgn * (dw - 0.26), dHalf - 0.16, cTop - 0.72, sgn * (dw - 0.95), dHalf - 0.16, cTop - 0.08, 0.055, pal.accent, 4);
        }
      }
      const pPts = [canSp.point(-dw - 0.12, -dHalf - 0.1), canSp.point(dw + 0.12, -dHalf - 0.1), canSp.point(dw + 0.12, dHalf + 0.1), canSp.point(-dw - 0.12, dHalf + 0.1)];
      pyramid(c.mesh, pPts, cTop + 0.08, 0.85, pal.roof);
      quadMesh(c.mesh, [...pPts[0], cTop + 0.08], [...pPts[3], cTop + 0.08], [...pPts[2], cTop + 0.08], [...pPts[1], cTop + 0.08], shade(pal.roof, 0.48), undefined, [0, 0, -1]);
      break;
    }
    case "pagoda": {
      const alongU = street === 0 || street === 2;
      const rHl = alongU ? dw : dHalf;
      const rHw = alongU ? dHalf : dw;
      const tWall = 0.45 / (Math.min(rHl, rHw) + 0.45);
      const eaveDrop = clamp(0.86 * Math.pow(tWall, 1.55) - 0.06, 0, 0.35);
      canSp.slab(-dw, dw, -dHalf, dHalf, cTop - 0.12, cTop + 0.04, pal.accent, pal.accent);
      curvedHipRoof(c.mesh, cCenter[0], cCenter[1], rHl, rHw, cTop - eaveDrop, 0.86, 0.45, 0.4, pal.roof, pal.accent, near);
      if (near) {
        for (const sgn of [-1, 1]) {
          canSp.slab(sgn * (dw - 0.28) - 0.14, sgn * (dw - 0.28) + 0.14, dHalf - 0.3, dHalf - 0.02, cTop - 0.52, cTop - 0.18, rgb("#e8c87a"), pal.dark);
        }
      }
      break;
    }
    case "stilt": {
      const alongU = street === 0 || street === 2;
      canSp.slab(-dw, dw, -dHalf, dHalf, cTop - 0.12, cTop + 0.02, pal.accent, pal.accent);
      saddleThatchRoof(c.mesh, cCenter[0], cCenter[1], alongU ? dw : dHalf, alongU ? dHalf : dw, cTop, 1.05, 0.45, 0.36, pal.roof, pal.accent, near);
      break;
    }
    case "courtyard": {
      canSp.slab(-dw, dw, -dHalf, dHalf, cTop - 0.18, cTop + 0.22, pal.wall, pal.roof);
      archBay(canSp, 0, Math.max(1.2, dw - 0.42), dHalf, dHalf - 0.32, dockH + 1.45, cTop - 0.08, pal.wall, pal.accent, true);
      break;
    }
    case "sahel": {
      canSp.slab(-dw, dw, -dHalf, dHalf, cTop - 0.18, cTop + 0.16, pal.wall, pal.roof);
      for (const sgn of [-1, 1]) {
        const pt = canSp.point(sgn * (dw - 0.26), dHalf - 0.16);
        revolve(c.mesh, pt[0], pt[1], cTop + 0.14, [[0.22, 0], [0.11, 0.52], [0, 0.92]], shade(pal.roof, 1.15), 6);
      }
      if (near) {
        for (let k = 0; k < 5; k++) {
          const rx = -dw + 0.5 + (k * (dw * 2 - 1.0)) / 4;
          canSp.beam(rx, -dHalf - 0.22, cTop - 0.06, rx, dHalf + 0.28, cTop - 0.06, 0.055, pal.accent, 4);
        }
      }
      break;
    }
    case "rondavel": {
      // Tie all four canopy posts together and size the conical thatch skirt to cover every corner post cleanly.
      const pR = Math.hypot(dw - 0.26, dHalf - 0.16);
      const coneR = Math.max(pR + 0.35, dHalf + 0.42, dw * 0.68);
      canSp.slab(-dw + 0.18, dw - 0.18, dHalf - 0.24, dHalf - 0.08, cTop - 0.14, cTop, pal.accent, pal.accent);
      canSp.slab(-dw + 0.18, dw - 0.18, -dHalf + 0.1, -dHalf + 0.26, cTop - 0.14, cTop, pal.accent, pal.accent);
      conicalThatchRoof(c.mesh, cCenter[0], cCenter[1], coneR, cTop - 0.06, 1.35, pal.roof, pal.accent, near ? 14 : 8);
      break;
    }
    case "terrace": {
      canSp.slab(-dw - 0.1, dw + 0.1, -dHalf - 0.08, dHalf + 0.08, cTop - 0.08, cTop + 0.26, pal.stone, pal.accent, PATTERN.masonry);
      canSp.slab(-dw + 0.2, dw - 0.2, -dHalf + 0.06, dHalf - 0.06, cTop + 0.26, cTop + 0.48, pal.accent, shade(pal.accent, 1.15));
      break;
    }
  }

  // Stacked cargo goods on the loading quay (omitted in far LOD).
  if (near) {
    crate(c, Y.at(-dw + 0.72, dMid), 0.62, dockH);
    crate(c, Y.at(-dw + 0.72, dMid), 0.48, dockH + 0.62);
    barrel(c, Y.at(dw - 0.72, dMid), 0.28, 0.76, dockH);
    sack(c, inRect(yard, 0.72, 0.48));
  }
}
