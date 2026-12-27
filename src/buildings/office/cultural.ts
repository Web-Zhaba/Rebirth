import {
  PATTERN,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type RGB,
} from "../../map/modelGeometry";
import {
  conicalThatchRoof,
  curvedHipRoof,
  edgeSpace,
  miniGable,
  saddleThatchRoof,
} from "../../map/culturalRoofs";
import { cabin } from "../../map/townForms";
import type { Ctx } from "../../map/townKit";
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
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.2) : rgb("#9f988a"),
  };
}

/**
 * District office: reuses the full civic cultural cabin(c), then adds flanking civic banner standards
 * and an official public notice-board kiosk clear of every style's doorway, porch, arcade, or round drum.
 */
export function buildCulturalOffice(c: Ctx, s: StyleIdentity): void {
  cabin(c);
  if (c.door < 0) return;
  const sp = edgeSpace(c.mesh, c.uv, c.door);
  if (sp.e.len < 6.8) return;

  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;
  const uOff = Math.min(sp.e.len / 2 - 0.52, 3.85);
  const vOut = 0.36;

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
  const ruIron = rgb("#404447");
  const ruIronRoof = tRu("#484e52", 0.38);
  const ruCopper = tRu("#4f6d63", 0.38);

  // Twin civic banner poles anchored in grounded stone/timber plinth sockets (kept in far LOD for matched maxZ).
  for (const sgn of [-1, 1]) {
    const u = sgn * uOff;
    if (arch === "russian") {
      const pBase = ruStone ? ruRubble : ruField;
      const pCap = ruStone ? ruWhite : ruPodklet;
      const poleC = ruStone ? ruIron : ruPodklet;
      const flagC = ruStone ? ruCopper : ruRoof;
      const finC = ruStone ? ruCopper : ruIron;
      sp.slab(u - 0.28, u + 0.28, vOut - 0.26, vOut + 0.26, 0, 0.34, pBase, shade(pBase, 1.08), PATTERN.masonry);
      sp.slab(u - 0.22, u + 0.22, vOut - 0.2, vOut + 0.2, 0.34, 0.52, pCap, ruStone ? ruRubble : ruLog);
      sp.post(u, vOut, 0.065, 0.5, 4.35, poleC, true);
      sp.slab(u + 0.04 * sgn, u + 0.68 * sgn, vOut - 0.03, vOut + 0.03, 3.35, 4.18, flagC, ruTrim);
      const pt = sp.point(u, vOut);
      revolve(c.mesh, pt[0], pt[1], 4.32, [[0.12, 0], [0.15, 0.12], [0, 0.34]], finC, 6);
      continue;
    }
    sp.slab(u - 0.28, u + 0.28, vOut - 0.26, vOut + 0.26, 0, 0.52, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
    sp.post(u, vOut, 0.065, 0.5, 4.35, pal.accent, true);
    // Hanging civic pennant flag (distinct geometry per style silhouette).
    const pTop = 4.18, pBot = 2.95;
    if (arch === "pagoda" || arch === "stilt") {
      sp.slab(u + 0.04 * sgn, u + 0.62 * sgn, vOut - 0.04, vOut + 0.04, pBot, pTop, pal.accent, pal.roof);
      sp.post(u, vOut, 0.14, 4.3, 4.55, pal.roof, true);
    } else if (arch === "sahel" || arch === "courtyard") {
      sp.slab(u - 0.06 * sgn, u + 0.58 * sgn, vOut - 0.04, vOut + 0.04, pBot + 0.25, pTop, pal.accent, pal.wall);
      const pt = sp.point(u, vOut);
      revolve(c.mesh, pt[0], pt[1], 4.3, [[0.14, 0], [0.08, 0.28], [0, 0.5]], pal.roof, 6);
    } else {
      sp.slab(u + 0.04 * sgn, u + 0.68 * sgn, vOut - 0.03, vOut + 0.03, pBot + 0.4, pTop, pal.roof, pal.accent);
      const pt = sp.point(u, vOut);
      revolve(c.mesh, pt[0], pt[1], 4.32, [[0.12, 0], [0.16, 0.12], [0, 0.34]], pal.accent, 6);
    }
  }

  // Official public charter / notice-board kiosk on the right flank (omitted in far LOD for crisp lean mesh).
  if (!near) return;
  const nu = -uOff + 1.05;
  if (Math.abs(nu) < 2.5) return;
  const nPt = sp.point(nu, vOut + 0.04);
  for (const du of [-0.42, 0.42]) sp.post(nu + du, vOut + 0.04, 0.055, 0, 1.98, arch === "russian" ? (ruStone ? ruIron : ruPodklet) : pal.wood);
  sp.slab(nu - 0.48, nu + 0.48, vOut - 0.04, vOut + 0.12, 0.96, 1.86, arch === "russian" ? (ruStone ? ruWhite : ruLog) : shade(pal.wall, 1.06), arch === "russian" ? ruPodklet : pal.accent);
  sp.slab(nu - 0.38, nu + 0.38, vOut + 0.12, vOut + 0.15, 1.08, 1.74, rgb("#efe8d2"), rgb("#efe8d2"));

  // Style-matched mini weather hood atop the notice board.
  if (arch === "russian") {
    const hRoof = ruStone ? ruIronRoof : ruRoof;
    const hGable = ruStone ? ruWhite : ruLog;
    miniGable(c.mesh, sp, nu, 0.54, vOut - 0.22, vOut + 0.26, 1.94, 0.4, 0.1, hRoof, hGable, ruStone ? ruRubble : ruTrim, false);
    c.mesh.flat(sp.at(nu - 0.54, vOut - 0.22, 1.94), sp.at(nu + 0.54, vOut - 0.22, 1.94), sp.at(nu, vOut - 0.22, 2.29), hGable, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
    sp.beam(nu, vOut - 0.28, 2.38, nu, vOut + 0.44, 2.38, 0.044, ruStone ? ruIron : ruRidge, 5);
  } else if (arch === "nordic" || arch === "timberframe") {
    miniGable(c.mesh, sp, nu, 0.54, vOut - 0.22, vOut + 0.26, 1.94, 0.42, 0.1, pal.roof, pal.wall, pal.accent, false);
    c.mesh.flat(sp.at(nu - 0.54, vOut - 0.22, 1.94), sp.at(nu + 0.54, vOut - 0.22, 1.94), sp.at(nu, vOut - 0.22, 2.31), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  } else if (arch === "pagoda") {
    const alongU = Math.abs(sp.e.t[0]) >= Math.abs(sp.e.t[1]);
    curvedHipRoof(c.mesh, nPt[0], nPt[1], alongU ? 0.54 : 0.28, alongU ? 0.28 : 0.54, 1.94, 0.32, 0.22, 0.2, pal.roof, pal.accent, false);
  } else if (arch === "stilt") {
    const alongU = Math.abs(sp.e.t[0]) >= Math.abs(sp.e.t[1]);
    // Extend posts slightly up into the curved thatch soffit so they never stop short.
    for (const du of [-0.42, 0.42]) sp.post(nu + du, vOut + 0.04, 0.055, 1.9, 2.1, pal.wood);
    saddleThatchRoof(c.mesh, nPt[0], nPt[1], alongU ? 0.54 : 0.28, alongU ? 0.28 : 0.54, 1.94, 0.4, 0.2, 0.16, pal.roof, pal.accent, false);
  } else if (arch === "rondavel") {
    conicalThatchRoof(c.mesh, nPt[0], nPt[1], 0.68, 1.92, 0.52, pal.roof, pal.accent, 10);
  } else if (arch === "courtyard" || arch === "sahel") {
    sp.slab(nu - 0.56, nu + 0.56, vOut - 0.22, vOut + 0.28, 1.9, 2.12, pal.wall, pal.accent);
    for (const du of [-0.42, 0.42]) sp.post(nu + du, vOut + 0.04, 0.055, 1.9, 2.1, pal.wood);
  } else {
    sp.slab(nu - 0.58, nu + 0.58, vOut - 0.24, vOut + 0.28, 1.9, 2.1, pal.stone, pal.accent, PATTERN.masonry);
    for (const du of [-0.42, 0.42]) sp.post(nu + du, vOut + 0.04, 0.055, 1.9, 2.08, pal.wood);
    sp.slab(nu - 0.44, nu + 0.44, vOut - 0.18, vOut + 0.22, 2.1, 2.28, pal.roof, shade(pal.roof, 1.08));
  }
  void cylinder;
}
