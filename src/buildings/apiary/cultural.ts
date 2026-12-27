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
import type { ArchStyle, StyleIdentity } from "../../sim/cultureCatalog";
import { beam, mix, range, rect, type Ctx } from "../../map/townKit";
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

/** Closed box cap with downward bottom soffit so overhangs never show open bottoms. */
function cappedBox(mesh: Mesh, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, side: RGB, top: RGB): void {
  localBox(mesh, u0, v0, u1, v1, z0, z1, side, top);
  quadMesh(mesh, [u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0], shade(side, 0.5), undefined, [0, 0, -1]);
}

/** Closed low perimeter fence/wall along 3 sides (leaving street -v open or gate gap). */
function perimeter(
  c: Ctx,
  arch: ArchStyle,
  pal: Pal,
  near: boolean,
): void {
  const u0 = -c.hl + 0.14, u1 = c.hl - 0.14, v0 = -c.hw + 0.14, v1 = c.hw - 0.14;
  // Sides: back (+v), left (-u), right (+u); front (-v) gets short flanking gate wings.
  const segs: [XY, XY][] = [
    [[u0, v1], [u1, v1]],
    [[u0, v0], [u0, v1]],
    [[u1, v0], [u1, v1]],
    [[u0, v0], [-1.1, v0]],
    [[1.1, v0], [u1, v0]],
  ];
  const isAdobe = arch === "courtyard" || arch === "sahel";
  const isStone = arch === "terrace";
  const wallCol = isAdobe ? pal.wall : isStone ? pal.stone : arch === "pagoda" ? pal.wall : pal.wood;
  const capCol = arch === "pagoda" ? pal.roof : arch === "russian" ? (c.tint ? mix(rgb("#7b6044"), c.tint, 0.3) : rgb("#7b6044")) : arch === "sahel" ? pal.clay : shade(wallCol, 1.12);

  for (const [a, b] of segs) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.3) continue;
    if (isAdobe || isStone || arch === "pagoda") {
      const h = arch === "pagoda" ? 0.62 : isStone ? 0.58 : 0.72;
      beam(c, a, b, 0, h, isStone ? 0.24 : 0.18, wallCol);
      beam(c, a, b, h, h + 0.09, isStone ? 0.3 : 0.24, capCol);
      // Corner/end piers grounded at z=0.
      for (const p of [a, b]) {
        const pw = arch === "sahel" ? 0.3 : 0.26;
        prism(c.mesh, square(p[0], p[1], pw), 0, h + (arch === "sahel" ? 0.36 : 0.2), wallCol, capCol);
        if (arch === "sahel") pyramid(c.mesh, square(p[0], p[1], pw), h + 0.36, 0.26, capCol);
        if (arch === "courtyard") prism(c.mesh, square(p[0], p[1], pw + 0.04), h + 0.04, h + 0.14, pal.accent, pal.accent);
      }
    } else if (arch === "stilt" || arch === "rondavel") {
      const h = 0.68;
      const n = near ? Math.max(1, Math.round(len / 1.1)) : 1;
      for (let k = 0; k <= n; k++) {
        const p: XY = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], h + (k === 0 || k === n ? 0.18 : 0)], 0.045, arch === "stilt" ? pal.bamboo : pal.wood, pal.dark, 5);
      }
      for (const z of near ? [0.22, 0.44, 0.64] : [0.42]) {
        cylinder(c.mesh, [a[0], a[1], z], [b[0], b[1], z], 0.032, arch === "stilt" ? pal.bamboo : pal.straw, pal.dark, 4);
      }
    } else {
      // Russian wattle, Nordic plank-rail, Timberframe oak fence.
      const h = arch === "russian" ? 0.72 : 0.66;
      const postCol = arch === "nordic" ? pal.accent : arch === "russian" ? (c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740")) : pal.wood;
      const railCol = arch === "russian" ? (c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.3) : rgb("#8c6d4d")) : arch === "nordic" ? pal.wall : pal.wood;
      const n = near ? Math.max(1, Math.round(len / 1.4)) : 1;
      for (let k = 0; k <= n; k++) {
        const p: XY = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        prism(c.mesh, square(p[0], p[1], 0.1), 0, h + 0.08, postCol, capCol);
      }
      const zs = near ? (arch === "russian" ? [0.22, 0.44, 0.64] : [0.3, 0.6]) : [0.46];
      for (const z of zs) beam(c, a, b, z, z + 0.06, 0.055, railCol);
    }
  }
}

export function buildCulturalApiary(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const pal = makePal(c, s);
  const near = c.opts.lod !== "far";
  const rowVs = [-c.hw * 0.45, c.hw * 0.45];
  const hiveUs: number[] = [];
  for (let u = -c.hl * 0.55; u <= c.hl * 0.55 + 1e-6; u += Math.max(0.9, c.hl * 0.55)) hiveUs.push(u);

  const standLo = -c.hl * 0.78;
  const standHi = c.hl * 0.78;

  if (arch === "russian") {
    // Authentic northern weathered pine koloda log hives with sloped grey aspen тёс lids + wattle fence.
    const tRu = (hex: string, f = 0.32) => (c.tint ? mix(rgb(hex), c.tint, f) : rgb(hex));
    const ruField = tRu("#7f7b72", 0.22);
    const ruPodklet = tRu("#6c5740", 0.3);
    const ruLog = tRu("#8c6d4d", 0.35);
    const ruLogDark = tRu("#7b6044", 0.35);
    const ruRoof = tRu("#5c5a52", 0.38);
    const ruRoofAlt = tRu("#646159", 0.38);
    const ruRidge = tRu("#4e4032", 0.35);
    const ruTrim = tRu("#c8b99e", 0.28);
    for (const v of rowVs) {
      cappedBox(c.mesh, standLo, v - 0.32, standHi, v + 0.32, 0.34, 0.44, ruLogDark, ruLog);
      for (const u of [standLo + 0.18, 0, standHi - 0.18]) {
        prism(c.mesh, square(u, v, 0.28), 0, 0.12, ruField, shade(ruField, 1.08));
        prism(c.mesh, square(u, v, 0.16), 0.12, 0.36, ruPodklet, ruLogDark);
      }
      for (const u of hiveUs) {
        const h = range(c, 0.78, 0.96);
        const zLid = 0.44 + h;
        revolve(c.mesh, u, v, 0.44, [[0.24, 0], [0.26, h * 0.55], [0.23, h]], ruLog, near ? 8 : 6);
        // Darkened hive rim & sloped silver-grey aspen plank lid (closed underside soffit).
        cappedBox(c.mesh, u - 0.34, v - 0.31, u + 0.34, v + 0.31, zLid - 0.03, zLid + 0.03, ruLogDark, ruRoofAlt);
        quadMesh(c.mesh, [u - 0.36, v - 0.34, zLid + 0.03], [u + 0.36, v - 0.34, zLid + 0.03], [u + 0.36, v, zLid + 0.24], [u - 0.36, v, zLid + 0.24], ruRoof);
        quadMesh(c.mesh, [u - 0.36, v, zLid + 0.24], [u + 0.36, v, zLid + 0.24], [u + 0.36, v + 0.34, zLid + 0.03], [u - 0.36, v + 0.34, zLid + 0.03], ruRoofAlt);
        quadMesh(c.mesh, [u - 0.36, v - 0.34, zLid + 0.01], [u + 0.36, v - 0.34, zLid + 0.01], [u + 0.36, v, zLid + 0.2], [u - 0.36, v, zLid + 0.2], ruRidge, undefined, [0, 0, -1]);
        quadMesh(c.mesh, [u - 0.36, v, zLid + 0.2], [u + 0.36, v, zLid + 0.2], [u + 0.36, v + 0.34, zLid + 0.01], [u - 0.36, v + 0.34, zLid + 0.01], ruRidge, undefined, [0, 0, -1]);
        c.mesh.flat([u - 0.34, v - 0.3, zLid + 0.03], [u - 0.34, v + 0.3, zLid + 0.03], [u - 0.34, v, zLid + 0.22], ruLogDark, undefined, [-1, 0, 0]);
        c.mesh.flat([u + 0.34, v - 0.3, zLid + 0.03], [u + 0.34, v + 0.3, zLid + 0.03], [u + 0.34, v, zLid + 0.22], ruLogDark, undefined, [1, 0, 0]);
        cylinder(c.mesh, [u - 0.4, v, zLid + 0.26], [u + 0.4, v, zLid + 0.26], 0.038, ruRidge, ruRidge, 5);
      }
    }
    // Weathered-pine honey shelf canopy with modest двускатный aspen тёс roof & охлупень ridge.
    const sp = edgeSpace(c.mesh, rect(-c.hl, -c.hw, c.hl, c.hw), 2);
    for (const du of [-0.72, 0.72]) {
      const p = sp.point(du, -0.25);
      prism(c.mesh, square(p[0], p[1], 0.24), 0, 0.14, ruField, shade(ruField, 1.08));
      prism(c.mesh, square(p[0], p[1], 0.13), 0.14, 1.9, ruPodklet, ruLogDark);
      if (near) {
        sp.beam(du, -0.25, 1.4, du > 0 ? du - 0.38 : du + 0.38, -0.25, 1.84, 0.036, ruPodklet, 4);
      }
    }
    sp.slab(-0.82, 0.82, -0.34, -0.16, 1.76, 1.9, ruLogDark, ruLog);
    sp.slab(-0.78, 0.78, -0.44, -0.06, 0.92, 1.02, ruLog, ruTrim);
    miniGable(c.mesh, sp, 0, 0.86, -0.58, 0.06, 1.86, 0.56, 0.14, ruRoof, ruLog, ruTrim, false);
    c.mesh.flat(sp.at(-0.86, -0.58, 1.86), sp.at(0.86, -0.58, 1.86), sp.at(0, -0.58, 2.38), ruLog, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
    sp.beam(0, -0.68, 2.46, 0, 0.28, 2.46, 0.058, ruRidge, 6);
    perimeter(c, arch, pal, near);
  } else if (arch === "nordic") {
    // Falu-red plank hive boxes on cross-braced stone-footed trestles with overhanging dark slate gable lids.
    for (const v of rowVs) {
      cappedBox(c.mesh, standLo, v - 0.31, standHi, v + 0.31, 0.36, 0.46, pal.accent, pal.accent);
      for (const u of [standLo + 0.2, 0, standHi - 0.2]) {
        prism(c.mesh, square(u, v, 0.26), 0, 0.14, pal.stone, pal.stone);
        prism(c.mesh, square(u, v, 0.13), 0.14, 0.38, pal.wood, pal.wood);
      }
      for (const u of hiveUs) {
        const h = range(c, 0.56, 0.72);
        localBox(c.mesh, u - 0.29, v - 0.27, u + 0.29, v + 0.27, 0.46, 0.46 + h, pal.wall, pal.accent);
        if (near) localBox(c.mesh, u - 0.3, v - 0.28, u + 0.3, v + 0.28, 0.46 + h * 0.48, 0.46 + h * 0.55, pal.accent, pal.accent);
        cappedBox(c.mesh, u - 0.36, v - 0.34, u + 0.36, v + 0.34, 0.46 + h, 0.46 + h + 0.08, pal.roof, pal.roof);
        pyramid(c.mesh, rect(u - 0.36, v - 0.34, u + 0.36, v + 0.34), 0.46 + h + 0.08, 0.26, pal.roof);
      }
    }
    // Tall slate-capped marker post at back center to anchor Nordic silhouette.
    const zTop = 2.05;
    prism(c.mesh, square(0, c.hw - 0.3, 0.18), 0, zTop, pal.wall, pal.accent);
    cappedBox(c.mesh, -0.34, c.hw - 0.64, 0.34, c.hw + 0.04, zTop, zTop + 0.08, pal.roof, pal.roof);
    pyramid(c.mesh, square(0, c.hw - 0.3, 0.68), zTop + 0.08, 0.44, pal.roof);
    perimeter(c, arch, pal, near);
  } else if (arch === "timberframe") {
    // Open half-timbered thatched skep shelter spanning each hive row with steep gable roof & braces.
    for (const v of rowVs) {
      cappedBox(c.mesh, standLo, v - 0.28, standHi, v + 0.28, 0.35, 0.46, pal.wood, shade(pal.wood, 1.08));
      for (const u of [standLo + 0.16, standHi - 0.16]) {
        prism(c.mesh, square(u, v, 0.16), 0, 2.38, pal.dark, pal.dark);
        if (near) {
          const dir = u < 0 ? 1 : -1;
          cylinder(c.mesh, [u, v, 1.38], [u + dir * 0.42, v, 1.82], 0.04, pal.dark, pal.dark, 4);
        }
      }
      // Top beam linking the two gable posts.
      cappedBox(c.mesh, standLo + 0.1, v - 0.08, standHi - 0.1, v + 0.08, 1.78, 1.92, pal.dark, pal.dark);
      // Gable shelter roof over row using miniGable along u (close back gable triangle).
      const rEdge = rect(standLo, v - 0.42, standHi, v + 0.42);
      const sp = edgeSpace(c.mesh, rEdge, 1);
      miniGable(c.mesh, sp, 0, 0.48, -(standHi - standLo), 0, 1.84, 0.72, 0.16, pal.roof, pal.wall, pal.dark, false);
      c.mesh.flat(sp.at(-0.48, -(standHi - standLo), 1.84), sp.at(0.48, -(standHi - standLo), 1.84), sp.at(0, -(standHi - standLo), 1.84 + 0.67), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
      // Golden woven straw skeps seated cleanly on the bench.
      for (const u of hiveUs) {
        const r = range(c, 0.28, 0.34);
        revolve(c.mesh, u, v, 0.46, [[r, 0], [r * 1.02, r * 0.55], [r * 0.82, r * 1.15], [r * 0.42, r * 1.55], [0, r * 1.7]], pal.straw, near ? 9 : 6);
      }
    }
    perimeter(c, arch, pal, near);
  } else if (arch === "pagoda") {
    // Upturned-eave crimson bee pavilion sheltering square slatted lattice hives on stone plinths.
    for (const v of rowVs) {
      localBox(c.mesh, standLo, v - 0.34, standHi, v + 0.34, 0, 0.2, pal.stone, shade(pal.stone, 1.12));
      beam(c, [standLo + 0.08, v], [standHi - 0.08, v], 0.2, 0.42, 0.46, pal.wood);
      for (const u of hiveUs) {
        localBox(c.mesh, u - 0.28, v - 0.26, u + 0.28, v + 0.26, 0.42, 0.96, pal.wood, pal.dark);
        if (near) localBox(c.mesh, u - 0.31, v - 0.29, u + 0.31, v + 0.29, 0.94, 1.02, pal.accent, pal.accent);
      }
    }
    // Unified central lacquered pavilion canopy rising cleanly on 4 corner stone-pad columns.
    const pu = standHi - 0.22, pv = rowVs[1] + 0.4;
    const seatP = pagodaRoofSeat(pu - 0.05, pv - 0.05, 2.08, 1.08, 0.56, 0.38);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const x = sx * pu, y = sy * pv;
        prism(c.mesh, square(x, y, 0.28), 0, 0.24, pal.stone, shade(pal.stone, 1.1));
        cylinder(c.mesh, [x, y, 0.24], [x, y, seatP.cornerTop], 0.095, pal.accent, pal.dark, near ? 8 : 5);
      }
    }
    // Ring beams tying all 4 posts cleanly before curved roof sits on top.
    for (const sy of [-1, 1]) beam(c, [-pu, sy * pv], [pu, sy * pv], 1.94, 2.08, 0.14, pal.accent);
    for (const sx of [-1, 1]) beam(c, [sx * pu, -pv], [sx * pu, pv], 1.94, 2.08, 0.14, pal.accent);
    curvedHipRoof(c.mesh, 0, 0, pu - 0.05, pv - 0.05, seatP.zEave, 1.08, 0.56, 0.38, pal.roof, pal.accent, near, false);
    if (near) {
      // Stone garden lantern by front gate post.
      const lx = -1.1, ly = -c.hw + 0.55;
      prism(c.mesh, square(lx, ly, 0.28), 0, 0.48, pal.stone, pal.stone);
      prism(c.mesh, square(lx, ly, 0.2), 0.48, 0.72, rgb("#f0d18c"), pal.dark);
      cappedBox(c.mesh, lx - 0.24, ly - 0.24, lx + 0.24, ly + 0.24, 0.72, 0.8, pal.stone, pal.stone);
      pyramid(c.mesh, square(lx, ly, 0.48), 0.8, 0.18, pal.stone);
    }
    perimeter(c, arch, pal, near);
  } else if (arch === "stilt") {
    // Raised lashed bamboo hive rack with horizontal hollowed log hives under sweeping saddle thatch roof.
    const deckZ = 0.62;
    for (const v of rowVs) {
      for (const u of [standLo + 0.15, 0, standHi - 0.15]) {
        cylinder(c.mesh, [u, v - 0.24, 0], [u, v - 0.24, deckZ + 0.04], 0.06, pal.bamboo, pal.dark, 5);
        cylinder(c.mesh, [u, v + 0.24, 0], [u, v + 0.24, deckZ + 0.04], 0.06, pal.bamboo, pal.dark, 5);
        if (near) cylinder(c.mesh, [u, v - 0.24, 0.12], [u, v + 0.24, deckZ - 0.04], 0.032, pal.dark, pal.dark, 4);
      }
      cappedBox(c.mesh, standLo, v - 0.34, standHi, v + 0.34, deckZ - 0.06, deckZ + 0.06, pal.bamboo, shade(pal.bamboo, 1.08));
      // Horizontal cylindrical palm-log bee trunks lashed on cross cradle.
      for (const u of hiveUs) {
        cylinder(c.mesh, [u - 0.36, v, deckZ + 0.26], [u + 0.36, v, deckZ + 0.26], 0.21, shade(pal.wood, 0.88), pal.dark, near ? 8 : 5);
        if (near) {
          for (const dx of [-0.22, 0.22]) cylinder(c.mesh, [u + dx, v, deckZ + 0.04], [u + dx, v, deckZ + 0.22], 0.045, pal.bamboo, pal.dark, 4);
        }
      }
    }
    // Tall bamboo corner poles carrying a sweeping saddle-thatch shelter canopy.
    const pu = standHi - 0.2, pv = rowVs[1] + 0.32;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        cylinder(c.mesh, [sx * pu, sy * pv, 0], [sx * pu, sy * pv, 2.02], 0.075, pal.bamboo, pal.dark, 5);
      }
    }
    for (const sy of [-1, 1]) beam(c, [-pu, sy * pv], [pu, sy * pv], 1.88, 2.0, 0.1, pal.bamboo);
    for (const sx of [-1, 1]) beam(c, [sx * pu, -pv], [sx * pu, pv], 1.88, 2.0, 0.1, pal.bamboo);
    const zEaveS = saddleRoofSeat(pv, 2.02, 1.15, 0.42);
    saddleThatchRoof(c.mesh, 0, 0, pu, pv, zEaveS, 1.15, 0.42, 0.24, pal.roof, pal.bamboo, near);
    perimeter(c, arch, pal, near);
  } else if (arch === "courtyard") {
    // Mudbrick hive wall benches packed with horizontal clay-pipe hives + turquoise frieze + pole shade!
    for (const v of rowVs) {
      localBox(c.mesh, standLo, v - 0.38, standHi, v + 0.38, 0, 0.56, pal.wall, shade(pal.wall, 1.08));
      localBox(c.mesh, standLo - 0.02, v - 0.4, standHi + 0.02, v + 0.4, 0.52, 0.62, pal.accent, pal.accent);
      // Stacked horizontal terracotta clay-pipe hives facing outward.
      for (const u of hiveUs) {
        const layers = near ? [0.76, 1.02] : [0.8];
        for (const zc of layers) {
          for (const du of [-0.16, 0.16]) {
            cylinder(c.mesh, [u + du, v - 0.34, zc], [u + du, v + 0.34, zc], 0.13, pal.clay, shade(pal.dark, 0.45), near ? 7 : 5);
          }
        }
        // Mud plaster cap sealing hive pipes cleanly.
        localBox(c.mesh, u - 0.34, v - 0.36, u + 0.34, v + 0.36, 1.1, 1.24, pal.wall, shade(pal.wall, 1.12));
        // Support shoulder connecting cap down to plinth wall cleanly.
        for (const s of [-0.3, 0.3]) localBox(c.mesh, u + s - 0.05, v - 0.34, u + s + 0.05, v + 0.34, 0.56, 1.12, pal.wall, pal.wall);
      }
    }
    // Four corner adobe piers supporting wooden shade-slat pergola overhead.
    const pu = standHi - 0.1, pv = rowVs[1] + 0.36;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        localBox(c.mesh, sx * pu - 0.2, sy * pv - 0.2, sx * pu + 0.2, sy * pv + 0.2, 0, 2.28, pal.wall, pal.accent);
      }
    }
    for (const sy of [-1, 1]) beam(c, [-pu, sy * pv], [pu, sy * pv], 2.08, 2.2, 0.14, pal.wood);
    const slats = near ? 7 : 3;
    for (let k = 0; k < slats; k++) {
      const u = -pu + ((k + 0.5) * pu * 2) / slats;
      beam(c, [u, -pv], [u, pv], 2.16, 2.26, 0.12, pal.wood);
    }
    perimeter(c, arch, pal, near);
  } else if (arch === "sahel") {
    // Battered adobe piers with projecting torons & clay pinnacles sheltering terracotta hive pots!
    const pu = standHi - 0.05, pv = rowVs[1] + 0.34;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const px = sx * pu, py = sy * pv;
        prism(c.mesh, square(px, py, 0.44), 0, 1.4, pal.wall, pal.wall);
        prism(c.mesh, square(px, py, 0.34), 1.4, 2.38, pal.wall, pal.clay);
        pyramid(c.mesh, square(px, py, 0.34), 2.38, 0.42, pal.clay);
        if (near) {
          cylinder(c.mesh, [px - 0.36, py, 1.95], [px + 0.36, py, 1.95], 0.045, pal.dark, pal.dark, 4);
        }
      }
    }
    for (const sy of [-1, 1]) beam(c, [-pu, sy * pv], [pu, sy * pv], 1.98, 2.12, 0.18, pal.wood);
    for (let k = 0; k < (near ? 6 : 3); k++) {
      const u = -pu + ((k + 0.5) * pu * 2) / (near ? 6 : 3);
      beam(c, [u, -pv], [u, pv], 2.08, 2.16, 0.16, pal.straw);
    }
    for (const v of rowVs) {
      localBox(c.mesh, standLo, v - 0.36, standHi, v + 0.36, 0, 0.38, pal.wall, shade(pal.wall, 1.08));
      for (const u of hiveUs) {
        // Plump earthen hive pots nested in clay collar rings.
        revolve(c.mesh, u, v, 0.38, [[0.22, 0], [0.34, 0.24], [0.32, 0.48], [0.16, 0.68], [0, 0.72]], pal.clay, near ? 9 : 6);
        if (near) cylinder(c.mesh, [u, v - 0.36, 0.66], [u, v - 0.24, 0.66], 0.06, pal.dark, pal.dark, 5);
      }
    }
    perimeter(c, arch, pal, near);
  } else if (arch === "rondavel") {
    // Circular stepped earthen plinths holding woven grass skeps capped with pointed thatch sun-hats!
    for (const v of rowVs) {
      // Rounded mud plinth linking the row cleanly.
      localBox(c.mesh, standLo, v - 0.32, standHi, v + 0.32, 0, 0.26, pal.wall, shade(pal.wall, 1.1));
      for (const u of hiveUs) {
        revolve(c.mesh, u, v, 0.26, [[0.46, 0], [0.46, 0.14], [0, 0.14]], pal.stone, near ? 10 : 6);
        const r = range(c, 0.26, 0.32);
        revolve(c.mesh, u, v, 0.4, [[r, 0], [r * 1.04, 0.2], [r * 0.85, 0.42], [0, 0.54]], pal.straw, near ? 9 : 6);
        // Pointed woven grass sun-hat perched on tripod stakes down into plinth.
        for (let k = 0; k < 3; k++) {
          const a = (k / 3) * Math.PI * 2 + 0.4;
          cylinder(c.mesh, [u + Math.cos(a) * 0.38, v + Math.sin(a) * 0.38, 0.24], [u + Math.cos(a) * 0.32, v + Math.sin(a) * 0.32, 1.06], 0.032, pal.wood, pal.dark, 4);
        }
        conicalThatchRoof(c.mesh, u, v, 0.52, 0.96, 0.56, pal.roof, pal.accent, near ? 10 : 6);
      }
    }
    // Tall central thatched shade kiosk peak anchoring the apiary skyline.
    const kx = 0, ky = c.hw - 0.65;
    cylinder(c.mesh, [kx, ky, 0], [kx, ky, 2.42], 0.12, pal.wood, pal.dark, 6);
    conicalThatchRoof(c.mesh, kx, ky, 0.9, 1.65, 0.82, pal.roof, pal.accent, near ? 10 : 6);
    perimeter(c, arch, pal, near);
  } else {
    // TERRACE: Stepped ashlar stone retaining ledges with dark recessed hive niches & flat overhanging capstones!
    for (let rIdx = 0; rIdx < rowVs.length; rIdx++) {
      const v = rowVs[rIdx];
      const baseH = rIdx === 0 ? 0.34 : 0.62;
      localBox(c.mesh, standLo - 0.08, v - 0.42, standHi + 0.08, v + 0.42, 0, baseH, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
      for (const u of hiveUs) {
        // Thick stone niche pillars + dark interior recess + heavy overhanging slab cap (soffit closed!).
        localBox(c.mesh, u - 0.34, v - 0.32, u + 0.34, v + 0.32, baseH, baseH + 0.64, pal.stone, pal.stone, PATTERN.masonry);
        localBox(c.mesh, u - 0.2, v - 0.35, u + 0.2, v - 0.26, baseH + 0.1, baseH + 0.52, pal.dark, pal.dark);
        cappedBox(c.mesh, u - 0.42, v - 0.4, u + 0.42, v + 0.4, baseH + 0.64, baseH + 0.78, shade(pal.stone, 1.08), shade(pal.stone, 1.18));
        if (near) localBox(c.mesh, u - 0.14, v - 0.14, u + 0.14, v + 0.14, baseH + 0.78, baseH + 0.88, pal.accent, pal.accent);
      }
    }
    // Highland ochre wind-pole banner cairn at back right corner.
    const bx = c.hl - 0.65, by = c.hw - 0.58;
    revolve(c.mesh, bx, by, 0, [[0.38, 0], [0.28, 0.32], [0.16, 0.54], [0, 0.54]], pal.stone, 6);
    cylinder(c.mesh, [bx, by, 0.4], [bx, by, 2.38], 0.048, pal.wood, pal.accent, 5);
    localBox(c.mesh, bx - 0.03, by, bx + 0.03, by + 0.48, 1.85, 2.25, pal.accent, pal.accent);
    perimeter(c, arch, pal, near);
  }

  // Exact original workSpots so worker positions never shift.
  for (const u of hiveUs) {
    for (const side of [-1, 1]) c.workSpot(u, side * (c.hw * 0.45 + 0.8), -side * Math.PI / 2, 0);
  }
}
