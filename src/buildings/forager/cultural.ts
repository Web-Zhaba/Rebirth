import {
  conicalThatchRoof,
  curvedHipRoof,
  edgeSpace,
  localBox,
  miniGable,
  quadMesh,
  saddleThatchRoof,
} from "../../map/culturalRoofs";
import {
  PATTERN,
  clamp,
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
import type { StyleIdentity } from "../../sim/cultureCatalog";
import { beam, mix, pick, rect, type Ctx } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
  straw: RGB;
  bamboo: RGB;
  clay: RGB;
}

function makePal(c: Ctx, s: StyleIdentity): Pal {
  const { climate, materialProfileId: m, token: t } = s;
  const matWall = rgb(m === "brick" ? "#b36f54" : m === "stone" ? "#aba394" : m === "earth" ? "#cca982" : "#9c7c57");
  const baseWall = mix(matWall, rgb(t.wall), 0.78);
  const climWall = climate === "dry-hot" ? mix(baseWall, rgb("#efe3c8"), 0.14) : climate === "cold" ? shade(baseWall, 0.94) : baseWall;
  const wall = c.tint ?? climWall;
  const roof = c.tint ? mix(rgb(t.roof), c.tint, 0.4) : rgb(t.roof);
  const accent = c.tint ? mix(rgb(t.accent), c.tint, 0.35) : rgb(t.accent);
  return {
    wall,
    roof,
    accent,
    dark: shade(accent, 0.56),
    wood: shade(mix(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mix(rgb(TOWN_COLORS.stone[1]), c.tint, 0.22) : rgb("#9f988a"),
    straw: rgb("#c9a959"),
    bamboo: rgb("#b8a164"),
    clay: rgb("#c27a4e"),
  };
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

function cappedBox(mesh: Mesh, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, side: RGB, top: RGB): void {
  localBox(mesh, u0, v0, u1, v1, z0, z1, side, top);
  quadMesh(mesh, [u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0], shade(side, 0.5), undefined, [0, 0, -1]);
}

export function buildCulturalForager(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const pal = makePal(c, s);
  const near = c.opts.lod !== "far";
  const r = Math.min(c.hl, c.hw) * 0.55;
  const cu = -c.hl * 0.3, cv = -c.hw * 0.25;
  const H = clamp(c.height + 0.6, 2.2, 3);
  const sh = r * 0.86;

  // --- Shelter at (cu, cv) ---
  if (arch === "russian") {
    // Authentic northern weathered-pine log gathering booth with fieldstone pads & modest двускатный тёс roof.
    const tRu = (hex: string, f = 0.32) => (c.tint ? mix(rgb(hex), c.tint, f) : rgb(hex));
    const ruField = tRu("#7f7b72", 0.22);
    const ruPodklet = tRu("#6c5740", 0.3);
    const ruLog = tRu("#8c6d4d", 0.35);
    const ruRoof = tRu("#5c5a52", 0.38);
    const ruRidge = tRu("#4e4032", 0.35);
    const ruTrim = tRu("#c8b99e", 0.28);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      prism(c.mesh, square(cu + sx * sh, cv + sy * sh, 0.24), 0, 0.16, ruField, shade(ruField, 1.08));
      prism(c.mesh, square(cu + sx * sh, cv + sy * sh, 0.14), 0.16, 1.54, ruPodklet, ruLog);
    }
    beam(c, [cu - sh, cv + sh], [cu + sh, cv + sh], 0, 0.22, 0.2, ruPodklet);
    beam(c, [cu - sh, cv - sh], [cu - sh, cv + sh], 0, 0.22, 0.2, ruPodklet);
    beam(c, [cu - sh, cv + sh], [cu + sh, cv + sh], 0.22, 1.38, 0.18, ruLog);
    beam(c, [cu - sh, cv - sh], [cu - sh, cv + sh], 0.22, 1.38, 0.18, ruLog);
    if (near) {
      cylinder(c.mesh, [cu + sh, cv - sh, 1.05], [cu + sh, cv - sh + 0.42, 1.48], 0.04, ruPodklet, ruPodklet, 4);
      cylinder(c.mesh, [cu + sh, cv + sh, 1.05], [cu + sh, cv + sh - 0.42, 1.48], 0.04, ruPodklet, ruPodklet, 4);
    }
    const sp = edgeSpace(c.mesh, rect(cu - sh, cv - sh, cu + sh, cv + sh), 0);
    miniGable(c.mesh, sp, 0, sh + 0.1, -sh * 2 - 0.14, 0.1, 1.5, 0.96, 0.18, ruRoof, ruLog, ruTrim, false);
    c.mesh.flat(sp.at(-(sh + 0.1), -sh * 2 - 0.14, 1.5), sp.at(sh + 0.1, -sh * 2 - 0.14, 1.5), sp.at(0, -sh * 2 - 0.14, 2.41), ruLog, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
    sp.beam(0, -sh * 2 - 0.26, 2.51, 0, 0.36, 2.51, 0.062, ruRidge, 6);
  } else if (arch === "nordic") {
    // Steep dark-slate/turf Nordic plank A-frame shelter with Falu-red walls & white bargeboards.
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) prism(c.mesh, square(cu + sx * sh, cv + sy * sh, 0.12), 0, 1.48, pal.accent, pal.accent);
    beam(c, [cu - sh, cv + sh], [cu + sh, cv + sh], 0, 1.46, 0.16, pal.wall);
    const sp = edgeSpace(c.mesh, rect(cu - sh, cv - sh, cu + sh, cv + sh), 0);
    miniGable(c.mesh, sp, 0, sh + 0.08, -sh * 2 - 0.12, 0.1, 1.46, 1.25, 0.18, pal.roof, pal.wall, pal.accent, true);
    c.mesh.flat(sp.at(-(sh + 0.08), -sh * 2 - 0.12, 1.46), sp.at(sh + 0.08, -sh * 2 - 0.12, 1.46), sp.at(0, -sh * 2 - 0.12, 1.46 + 1.2), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  } else if (arch === "timberframe") {
    // Half-timbered pitched shingle booth with diagonal braces on stone pads.
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      prism(c.mesh, square(cu + sx * sh, cv + sy * sh, 0.24), 0, 0.18, pal.stone, pal.stone);
      prism(c.mesh, square(cu + sx * sh, cv + sy * sh, 0.13), 0.18, 1.52, pal.dark, pal.dark);
    }
    beam(c, [cu - sh, cv + sh], [cu + sh, cv + sh], 0.18, 1.48, 0.16, pal.wall);
    const sp = edgeSpace(c.mesh, rect(cu - sh, cv - sh, cu + sh, cv + sh), 0);
    miniGable(c.mesh, sp, 0, sh + 0.06, -sh * 2 - 0.1, 0.08, 1.48, 1.05, 0.2, pal.roof, pal.wall, pal.dark, false);
    c.mesh.flat(sp.at(-(sh + 0.06), -sh * 2 - 0.1, 1.48), sp.at(sh + 0.06, -sh * 2 - 0.1, 1.48), sp.at(0, -sh * 2 - 0.1, 1.48 + 1.0), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  } else if (arch === "pagoda") {
    // Crimson-post mushroom-picking pavilion with sweeping miniature curvedHipRoof.
    const seat = pagodaRoofSeat(sh, sh, 1.62, 1.05, 0.48, 0.34);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      prism(c.mesh, square(cu + sx * sh, cv + sy * sh, 0.26), 0, 0.2, pal.stone, shade(pal.stone, 1.1));
      cylinder(c.mesh, [cu + sx * sh, cv + sy * sh, 0.2], [cu + sx * sh, cv + sy * sh, seat.cornerTop], 0.09, pal.accent, pal.dark, near ? 8 : 5);
    }
    for (const sy of [-1, 1]) beam(c, [cu - sh, cv + sy * sh], [cu + sh, cv + sy * sh], 1.5, 1.62, 0.12, pal.accent);
    for (const sx of [-1, 1]) beam(c, [cu + sx * sh, cv - sh], [cu + sx * sh, cv + sh], 1.5, 1.62, 0.12, pal.accent);
    curvedHipRoof(c.mesh, cu, cv, sh, sh, seat.zEave, 1.05, 0.48, 0.34, pal.roof, pal.accent, near, false);
  } else if (arch === "stilt") {
    // Elevated bamboo gathering deck on stilts with sweeping saddleThatchRoof.
    const deckZ = 0.45;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      cylinder(c.mesh, [cu + sx * sh, cv + sy * sh, 0], [cu + sx * sh, cv + sy * sh, 1.66], 0.075, pal.bamboo, pal.dark, 5);
    }
    cappedBox(c.mesh, cu - sh - 0.06, cv - sh - 0.06, cu + sh + 0.06, cv + sh + 0.06, deckZ - 0.08, deckZ, pal.bamboo, shade(pal.bamboo, 1.08));
    for (const sy of [-1, 1]) beam(c, [cu - sh, cv + sy * sh], [cu + sh, cv + sy * sh], 1.56, 1.66, 0.1, pal.bamboo);
    const zEaveS = saddleRoofSeat(sh, 1.66, 1.15, 0.38);
    saddleThatchRoof(c.mesh, cu, cv, sh, sh, zEaveS, 1.15, 0.38, 0.25, pal.roof, pal.bamboo, near);
  } else if (arch === "courtyard") {
    // Mudbrick open-front shade alcove with turquoise frieze & wooden pole overhang.
    localBox(c.mesh, cu - sh, cv + sh * 0.45, cu + sh, cv + sh, 0, 1.72, pal.wall, shade(pal.wall, 1.1));
    localBox(c.mesh, cu - sh, cv - sh, cu - sh * 0.52, cv + sh * 0.45, 0, 1.72, pal.wall, shade(pal.wall, 1.1));
    localBox(c.mesh, cu + sh * 0.52, cv - sh, cu + sh, cv + sh * 0.45, 0, 1.72, pal.wall, shade(pal.wall, 1.1));
    cappedBox(c.mesh, cu - sh - 0.08, cv - sh - 0.08, cu + sh + 0.08, cv + sh + 0.08, 1.72, 1.98, pal.wall, shade(pal.wall, 1.14));
    localBox(c.mesh, cu - sh - 0.1, cv - sh - 0.1, cu + sh + 0.1, cv + sh + 0.1, 1.66, 1.78, pal.accent, pal.accent);
    if (near) {
      for (const u of [-0.6, 0, 0.6]) cylinder(c.mesh, [cu + u * sh, cv - sh - 0.28, 1.88], [cu + u * sh, cv + sh, 1.88], 0.045, pal.wood, pal.dark, 4);
    }
  } else if (arch === "sahel") {
    // Battered adobe corner piers with torons & pointed clay pinnacles carrying woven pole shade.
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const px = cu + sx * sh, py = cv + sy * sh;
      prism(c.mesh, square(px, py, 0.42), 0, 1.1, pal.wall, pal.wall);
      prism(c.mesh, square(px, py, 0.34), 1.1, 2.02, pal.wall, pal.clay);
      pyramid(c.mesh, square(px, py, 0.34), 2.02, 0.44, pal.clay);
      if (near) cylinder(c.mesh, [px - 0.32, py, 1.56], [px + 0.32, py, 1.56], 0.04, pal.dark, pal.dark, 4);
    }
    cappedBox(c.mesh, cu - sh, cv - sh, cu + sh, cv + sh, 1.62, 1.82, pal.wall, pal.straw);
  } else if (arch === "rondavel") {
    // Circular mud-and-reed gathering hut with lush multi-tiered conicalThatchRoof.
    revolve(c.mesh, cu, cv, 0, [[r * 0.92, 0], [r * 0.92, 1.28]], pal.wall, near ? 12 : 8);
    // Open front shade arc hint.
    localBox(c.mesh, cu - 0.42, cv + r * 0.72, cu + 0.42, cv + r * 0.95, 0, 1.05, pal.dark, pal.dark);
    conicalThatchRoof(c.mesh, cu, cv, r * 1.18, 1.24, H * 0.58, pal.roof, pal.accent, near ? 12 : 8);
  } else {
    // Highland terrace battered stone back-wall shelter with heavy stepped stone slab roof & gold finial!
    localBox(c.mesh, cu - sh, cv + sh * 0.45, cu + sh, cv + sh, 0, 1.72, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
    for (const sx of [-1, 1]) prism(c.mesh, square(cu + sx * sh, cv - sh, 0.34), 0, 1.72, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
    cappedBox(c.mesh, cu - sh - 0.22, cv - sh - 0.22, cu + sh + 0.22, cv + sh + 0.22, 1.72, 1.94, shade(pal.stone, 1.08), shade(pal.stone, 1.18));
    localBox(c.mesh, cu - 0.42, cv - 0.42, cu + 0.42, cv + 0.42, 1.94, 2.28, pal.stone, pal.accent);
    cylinder(c.mesh, [cu, cv, 2.24], [cu, cv, 2.68], 0.048, pal.accent, pal.accent, 5);
  }

  // --- Baskets of berries (exact positions & workSpots) ---
  const basketCol = arch === "courtyard" || arch === "sahel" ? pal.clay : arch === "stilt" ? pal.bamboo : pick(c, TOWN_COLORS.thatch);
  for (const [fu, fv, du, dv] of [[0.55, 0.55, 0.75, 0.1], [0.85, 0.2, -0.78, -0.35]]) {
    const u = fu * c.hl, v = fv * c.hw;
    if (arch === "courtyard" || arch === "sahel") {
      revolve(c.mesh, u, v, 0, [[0.18, 0], [0.3, 0.24], [0.22, 0.36], [0, 0.34]], basketCol, near ? 8 : 6);
    } else {
      revolve(c.mesh, u, v, 0, [[0.22, 0], [0.3, 0.32], [0, 0.32]], basketCol, near ? 8 : 6);
    }
    revolve(c.mesh, u, v, 0.32, [[0.27, 0], [0, 0.07]], pick(c, TOWN_COLORS.berries), near ? 8 : 6);
    c.workSpot(u + du, v + dv, Math.atan2(-dv, -du));
  }

  // --- Mushroom drying tray / rack (exact center & workSpots) ---
  const tu = c.hl * 0.6, tv = -c.hw * 0.55;
  const rackH = arch === "stilt" || arch === "pagoda" || arch === "russian" ? 0.36 : 0.14;
  if (rackH > 0.2) {
    for (const sx of [-0.36, 0.36]) for (const sy of [-0.22, 0.22]) {
      prism(c.mesh, square(tu + sx, tv + sy, 0.07), 0, rackH, arch === "stilt" ? pal.bamboo : pal.wood, pal.dark);
    }
    cappedBox(c.mesh, tu - 0.45, tv - 0.3, tu + 0.45, tv + 0.3, rackH - 0.08, rackH, basketCol, shade(basketCol, 1.08));
  } else {
    prism(c.mesh, rect(tu - 0.45, tv - 0.3, tu + 0.45, tv + 0.3), 0, rackH, basketCol, basketCol);
  }
  const mushCount = near ? 5 : 2;
  const mushPts: [number, number][] = [[-0.25, -0.12], [0, 0.1], [0.25, -0.08], [0.15, 0.15], [-0.2, 0.15]];
  for (let k = 0; k < mushCount; k++) {
    const [du, dv] = mushPts[k];
    revolve(c.mesh, tu + du, tv + dv, rackH, [[0.04, 0], [0.04, 0.07], [0.12, 0.08], [0, 0.14]], rgb(TOWN_COLORS.mushroom[0]), near ? 6 : 5);
  }

  // --- Hearth / fire ring (exact center & workSpot) ---
  const fire: XY = [c.hl * 0.2, c.hw * 0.55];
  const ringCol = arch === "courtyard" || arch === "sahel" ? pal.clay : pal.stone;
  revolve(c.mesh, fire[0], fire[1], 0, [[0.35, 0], [0.35, 0.15], [0.22, 0.15], [0.22, 0.04], [0, 0.04]], ringCol, near ? 9 : 6);
  revolve(c.mesh, fire[0], fire[1], 0.04, [[0.2, 0], [0, 0.03]], rgb(TOWN_COLORS.ember[0]), near ? 8 : 5);
  if (near && (arch === "russian" || arch === "nordic" || arch === "rondavel")) {
    // Grounded cooking tripod poles leaning together over the ember ring.
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      cylinder(c.mesh, [fire[0] + Math.cos(a) * 0.42, fire[1] + Math.sin(a) * 0.42, 0], [fire[0], fire[1], 0.88], 0.025, pal.wood, pal.dark, 4);
    }
  }

  c.workSpot(tu, tv + 1.05, -Math.PI / 2);
  c.workSpot(tu + 0.3, tv - 0.85, Math.PI * 0.6);
  c.workSpot(fire[0] - 0.6, fire[1] + 0.7, -Math.PI / 4);
  c.workSpot(cu, cv + r + 0.8, -Math.PI / 2);
}
