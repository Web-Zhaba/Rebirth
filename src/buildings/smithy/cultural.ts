import type { ArchStyle, StyleIdentity } from "../../sim/cultureCatalog";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  drawWindow3D,
  drawWindowFrame,
  edgeRoofMinZ,
  edgeSpace,
  localBox,
  quadMesh,
  saddleThatchRoof,
  safeCornerZ,
  steppedMerlons,
  windowLayoutFor,
} from "../../map/culturalRoofs";
import {
  band,
  clamp,
  cylinder,
  GATE,
  NOFAC,
  offsetRing,
  PATTERN,
  planeRoof,
  pointInRing,
  prism,
  pyramid,
  revolve,
  rgb,
  ROOF_FAC,
  roofOf,
  roofSurface,
  shade,
  shiftRoof,
  square,
  triangulate,
  type Mesh,
  type P3,
  type RGB,
  type Roof,
  type XY,
} from "../../map/modelGeometry";
import {
  ccw,
  frameOf,
  logStack,
  part,
  pick,
  rect,
  slabIn,
  splitLot,
  beam,
  type Ctx,
  type Rect,
} from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

const NO_SMOKE = new Set<ArchStyle>(["stilt", "courtyard", "sahel", "rondavel"]);
const suppressesSmoke = (s: StyleIdentity): boolean =>
  s.climate === "dry-hot" || s.climate === "humid-hot" || NO_SMOKE.has(s.token.arch);

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
  iron: RGB;
  ember: RGB;
  brick: RGB;
  water: RGB;
}

function isRussianStone(s: StyleIdentity): boolean {
  return s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3;
}

function paletteFor(c: Ctx, s: StyleIdentity): Pal {
  const { climate, materialProfileId: m, token: t } = s;
  const matWall = rgb(m === "brick" ? "#b36f54" : m === "stone" ? "#aba394" : m === "earth" ? "#cca982" : "#9c7c57");
  const baseWall = mixRgb(matWall, rgb(t.wall), 0.78);
  const climWall = climate === "dry-hot" ? mixRgb(baseWall, rgb("#efe3c8"), 0.14) : climate === "cold" ? shade(baseWall, 0.94) : baseWall;
  if (t.arch === "russian") {
    const ruStone = isRussianStone(s);
    const blend = (hex: string, f = 0.22): RGB => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
    return {
      wall: ruStone ? blend("#d6cfc0", 0.18) : blend("#8c6d4d", 0.24),
      roof: ruStone ? blend("#484e52", 0.2) : blend("#5c5a52", 0.22),
      accent: ruStone ? blend("#c8b99e", 0.18) : blend("#6c5740", 0.22),
      dark: ruStone ? blend("#404447", 0.2) : blend("#4e4032", 0.2),
      wood: blend("#6c5740", 0.22),
      stone: blend(ruStone ? "#7d7a72" : "#7f7b72", 0.18),
      iron: rgb("#404447"),
      ember: rgb(TOWN_COLORS.ember[0]),
      brick: blend("#80503d", 0.18),
      water: rgb(TOWN_COLORS.water[0]),
    };
  }
  const wall = c.tint ?? climWall;
  const roof = c.tint ? mixRgb(rgb(t.roof), c.tint, 0.4) : rgb(t.roof);
  const accent = c.tint ? mixRgb(rgb(t.accent), c.tint, 0.35) : rgb(t.accent);
  return {
    wall,
    roof,
    accent,
    dark: shade(accent, 0.56),
    wood: shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.22) : rgb("#9f988a"),
    iron: rgb(TOWN_COLORS.iron[0]),
    ember: rgb(TOWN_COLORS.ember[0]),
    brick: mixRgb(pick(c, TOWN_COLORS.clay), rgb(TOWN_COLORS.stone[1]), 0.42),
    water: rgb(TOWN_COLORS.water[0]),
  };
}

/** Prism with a downward soffit cap when raised above ground so overhangs never look hollow. */
function closedSlabIn(
  c: Ctx,
  F: ReturnType<typeof frameOf>,
  s0: number,
  s1: number,
  d0: number,
  d1: number,
  z0: number,
  z1: number,
  col: RGB,
  topCol: RGB = shade(col, 1.08),
  pat: number = PATTERN.plain,
): void {
  const poly = ccw([F.at(s0, d0), F.at(s1, d0), F.at(s1, d1), F.at(s0, d1)]);
  prism(c.mesh, poly, z0, z1, col, topCol, pat);
  if (z0 > 0.02) {
    const bot = shade(col, 0.52);
    quadMesh(
      c.mesh,
      [poly[0][0], poly[0][1], z0],
      [poly[3][0], poly[3][1], z0],
      [poly[2][0], poly[2][1], z0],
      [poly[1][0], poly[1][1], z0],
      bot,
      undefined,
      [0, 0, -1],
    );
  }
}

/** Closed rectangular box with optional bottom soffit when elevated. */
function closedLocalBox(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, col: RGB, topCol: RGB = shade(col, 1.08)): void {
  localBox(mesh, x0, y0, x1, y1, z0, z1, col, topCol);
  if (z0 > 0.02) {
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1), vo = Math.min(y0, y1), vi = Math.max(y0, y1);
    quadMesh(mesh, [lo, vo, z0], [lo, vi, z0], [hi, vi, z0], [hi, vo, z0], shade(col, 0.52), undefined, [0, 0, -1]);
  }
}

function drawPlinth(mesh: Mesh, uv: readonly XY[], h: number, col: RGB, pat: number = PATTERN.masonry): void {
  const outer = offsetRing(uv, 0.08);
  if (!outer) return;
  if (!mesh.m.plinthColor) mesh.m.plinthColor = col;
  band(mesh, outer, h, planeRoof([]), 0, null, col, pat, h);
  for (let i = 0; i < uv.length; i++) {
    const j = (i + 1) % uv.length;
    mesh.flat([uv[i][0], uv[i][1], h], [uv[j][0], uv[j][1], h], [outer[j][0], outer[j][1], h], shade(col, 1.12));
    mesh.flat([uv[i][0], uv[i][1], h], [outer[j][0], outer[j][1], h], [outer[i][0], outer[i][1], h], shade(col, 1.12));
  }
}

function roofSafePosts(mesh: Mesh, uv: readonly XY[], eaves: number, roof: Roof, col: RGB, side: number, z0: number): void {
  const inner = offsetRing(uv, -0.15) ?? uv;
  const n = uv.length;
  for (let i = 0; i < n; i++) {
    const p = uv[(i + n - 1) % n], pt = uv[i], q = uv[(i + 1) % n];
    const a1 = Math.atan2(pt[1] - p[1], pt[0] - p[0]), a2 = Math.atan2(q[1] - pt[1], q[0] - pt[0]);
    let turn = Math.abs(a2 - a1);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    if (turn < 0.4) continue;
    const z1 = Math.min(eaves - 0.08, safeCornerZ(roof, eaves, inner[i][0], inner[i][1], side * 0.5) - 0.05);
    if (z1 > z0 + 0.1) prism(mesh, square(inner[i][0], inner[i][1], side), z0, z1, col, col);
  }
}

function drawWallWindows(mesh: Mesh, uv: readonly XY[], doorEdge: number, zMin: number, zMax: number, frameCol: RGB, sillCol: RGB, skipGate = true): void {
  const glassCol = rgb("#2c3844");
  for (let i = 0; i < uv.length; i++) {
    const sp = edgeSpace(mesh, uv, i);
    if (sp.e.len < 2.1) continue;
    const n = Math.max(1, Math.min(3, Math.floor((sp.e.len - 1.2) / 2.4) + 1));
    const span = Math.min(sp.e.len - 1.4, (n - 1) * 2.4);
    const wz0 = Math.max(zMin, zMax - 1.15);
    const wz1 = zMax;
    if (wz1 <= wz0 + 0.38) continue;
    for (let k = 0; k < n; k++) {
      const u = n === 1 ? 0 : -span / 2 + (k * span) / (n - 1);
      if (skipGate && i === doorEdge && Math.abs(u) < 1.65) continue;
      drawWindow3D(sp, u, wz0, wz1, 0.38, frameCol, glassCol, sillCol);
    }
  }
}

function drawEavesRoof(h: Ctx, roof: Roof, eaves: number, overhang: number, col: RGB): void {
  const ring = overhang > 0 ? offsetRing(h.uv, overhang) : null;
  const tris = ring ? triangulate(ring) : null;
  if (ring && tris) {
    roofSurface(h.mesh, tris, eaves, roof, col, ROOF_FAC);
    band(h.mesh, ring, eaves, roof, 0, -0.18, shade(col, 0.62), PATTERN.plain, 0);
  } else {
    roofSurface(h.mesh, h.tris, eaves, roof, col, ROOF_FAC);
  }
}

/** Wedge bellows resting behind/beside the forge hearth feeding air via a tuyere pipe. */
function drawBellows(c: Ctx, F: ReturnType<typeof frameOf>, s: number, d: number, zBase: number, pal: Pal, near: boolean): void {
  if (!near) return;
  const hideCol = rgb(TOWN_COLORS.hide[0]);
  closedSlabIn(c, F, s - 0.22, s + 0.22, d - 0.24, d + 0.16, zBase, zBase + 0.06, pal.wood, shade(pal.wood, 1.12));
  closedSlabIn(c, F, s - 0.19, s + 0.19, d - 0.2, d + 0.14, zBase + 0.06, zBase + 0.26, shade(hideCol, 0.85), hideCol);
  const b0 = F.at(s, d - 0.24), b1 = F.at(s, d + 0.18);
  beam(c, b0, b1, zBase + 0.24, zBase + 0.34, 0.36, shade(pal.wood, 1.1));
  // Tuyere nozzle pipe pointing into the firebox.
  const n0 = F.at(s + 0.18, d - 0.05), n1 = F.at(s + 0.48, d - 0.05);
  cylinder(c.mesh, [n0[0], n0[1], zBase + 0.16], [n1[0], n1[1], zBase + 0.16], 0.05, pal.iron, pal.iron, 5);
}

/** Shared forge hearth, bellows, anvil-on-stump, coal heap, charcoal logs, tool rack & quench trough under a styled lean-to. */
function drawYardEquipment(
  c: Ctx,
  F: ReturnType<typeof frameOf>,
  eaves: number,
  pal: Pal,
  opts: {
    arch: ArchStyle;
    near: boolean;
    hearthCol: RGB;
    hoodCol: RGB;
    troughCol: RGB;
    roofLow: number;
    roofHigh: number;
    flatCanopy?: boolean;
  },
): void {
  const { L, D } = F;
  const { arch, near, hearthCol, hoodCol, troughCol, roofLow, roofHigh, flatCanopy } = opts;
  const roofAt = (d: number) => (flatCanopy ? roofLow : roofLow + (roofHigh - roofLow) * (d / D));
  const wall = D - 0.12;
  const reach = L / 2 - 0.22;
  const gate = clamp(reach - 1.5, 0.65, 1.18);

  if (reach - gate >= 1.35) {
    const fs = -(gate + 0.72), fd = wall - 0.65;
    // Forge base hearth (solidly grounded at z=0).
    slabIn(c, F, fs - 0.65, fs + 0.65, fd - 0.65, fd + 0.55, 0, 0.85, hearthCol, shade(hearthCol, 1.1), arch === "stilt" || arch === "sahel" ? PATTERN.plain : PATTERN.masonry);
    slabIn(c, F, fs - 0.45, fs + 0.45, fd - 0.45, fd + 0.35, 0.85, 0.94, shade(pal.iron, 0.8), pal.ember);

    // Distinct hood / flue silhouette matching each architectural tradition.
    const flueTop = roofAt(wall - 0.55) + 0.04;
    if (arch === "courtyard") {
      // Domed mudbrick forge kiln hood with vent collar (no smoke).
      const kp = F.at(fs, fd);
      revolve(c.mesh, kp[0], kp[1], 0.92, [[0.58, 0], [0.54, 0.36], [0.34, 0.78], [0.22, 0.98], [0.22, 1.12], [0, 1.12]], hoodCol, near ? 10 : 6);
    } else if (arch === "sahel") {
      // Conical earthen forge hood with protruding stabilization twigs.
      const kp = F.at(fs, fd);
      revolve(c.mesh, kp[0], kp[1], 0.92, [[0.56, 0], [0.42, 0.55], [0.22, 1.1], [0.16, 1.25], [0, 1.25]], hoodCol, near ? 8 : 5);
      if (near) {
        const a = F.at(fs - 0.56, fd), b = F.at(fs + 0.56, fd);
        cylinder(c.mesh, [a[0], a[1], 1.38], [b[0], b[1], 1.38], 0.04, pal.accent, pal.accent, 4);
      }
    } else if (arch === "rondavel") {
      // Low open stone curb hood with twin clay pot bellows beside the hearth.
      const kp = F.at(fs - 0.55, fd);
      revolve(c.mesh, kp[0], kp[1], 0, [[0.2, 0], [0.24, 0.28], [0.18, 0.48], [0.22, 0.54], [0, 0.54]], shade(pal.brick, 1.05), near ? 8 : 5);
      slabIn(c, F, fs - 0.36, fs + 0.36, wall - 0.52, wall, 0.85, 1.55, hoodCol, shade(hoodCol, 0.7));
    } else if (arch === "stilt") {
      // Low terracotta-rimmed firebrick back wall & curved clay baffle (no enclosed chimney).
      slabIn(c, F, fs - 0.52, fs + 0.52, wall - 0.48, wall, 0.85, 1.55, hoodCol, shade(hoodCol, 0.82));
      closedSlabIn(c, F, fs - 0.56, fs + 0.56, wall - 0.62, wall + 0.04, 1.55, 1.66, shade(pal.roof, 0.86), shade(pal.roof, 0.96));
    } else {
      // Enclosed forge hood + flue rising solidly into the canopy soffit.
      closedSlabIn(c, F, fs - 0.56, fs + 0.56, fd - 0.52, wall, 1.52, 1.68, hoodCol, shade(hoodCol, 0.75));
      slabIn(c, F, fs - 0.42, fs + 0.42, wall - 0.55, wall, 0.92, Math.max(1.7, flueTop), shade(hoodCol, 0.92), shade(hoodCol, 0.62));
      // Corner iron tie rods holding the front hood lip solidly to the masonry hearth.
      if (near) {
        for (const ox of [-0.48, 0.48]) {
          const p = F.at(fs + ox, fd - 0.46);
          cylinder(c.mesh, [p[0], p[1], 0.84], [p[0], p[1], 1.56], 0.035, pal.iron, pal.iron, 4);
        }
      }
    }

    // Wedge bellows beside the hearth (outside rondavel which uses pot bellows).
    if (arch !== "rondavel" && reach - gate >= 2.2) {
      drawBellows(c, F, fs - 0.92, fd, 0.52, pal, near);
      slabIn(c, F, fs - 1.12, fs - 0.72, fd - 0.22, fd + 0.14, 0, 0.52, shade(pal.wood, 0.85), pal.wood);
    }

    // Anvil on heavy stump (or dressed stone plinth for terrace/courtyard).
    const ad = Math.max(0.5, fd - 0.65 - 0.82), a0 = F.at(fs, ad);
    if (arch === "terrace" || arch === "courtyard") {
      slabIn(c, F, fs - 0.28, fs + 0.28, ad - 0.28, ad + 0.28, 0, 0.5, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
    } else {
      revolve(c.mesh, a0[0], a0[1], 0, [[0.28, 0], [0.28, 0.5], [0, 0.5]], pick(c, TOWN_COLORS.logs), near ? 8 : 5);
    }
    slabIn(c, F, fs - 0.1, fs + 0.1, ad - 0.1, ad + 0.1, 0.5, 0.62, pal.iron, pal.iron);
    slabIn(c, F, fs - 0.34, fs + 0.26, ad - 0.14, ad + 0.14, 0.62, 0.78, pal.iron, shade(pal.iron, 1.35));
    closedSlabIn(c, F, fs + 0.26, fs + 0.46, ad - 0.1, ad + 0.1, 0.64, 0.78, pal.iron, shade(pal.iron, 1.35));
    closedSlabIn(c, F, fs + 0.46, fs + 0.62, ad - 0.05, ad + 0.05, 0.7, 0.78, pal.iron, shade(pal.iron, 1.35));

    if (reach - gate >= 2.55) {
      const cp = F.at(-reach + 0.46, wall - 0.46);
      revolve(c.mesh, cp[0], cp[1], 0, [[0.48, 0], [0.43, 0.15], [0.27, 0.3], [0.1, 0.38], [0, 0.4]], shade(pal.iron, 0.72), near ? 8 : 5);
    }
  }

  // Right bay: charcoal logs, wall tool rack & quench trough.
  if (reach - gate >= 1.45) {
    const r0 = gate + 0.12, r1 = Math.min(r0 + 1.9, reach - 0.12);
    logStack(c, F.at(r0 + 0.2, wall - 0.55), F.at(r1 - 0.1, wall - 0.55), near ? 3 : 2, 0.15);
    if (near) {
      const rPostCol = arch === "terrace" ? pal.stone : pal.wood;
      for (const s of [r0 + 0.04, r1 - 0.04]) {
        const rp = F.at(s, wall - 0.04);
        prism(c.mesh, square(rp[0], rp[1], 0.08), 0, 1.66, rPostCol, rPostCol);
      }
      closedSlabIn(c, F, r0, r1, wall - 0.1, wall + 0.02, 1.58, 1.68, pal.wood, pal.dark);
      const n = Math.max(3, Math.round((r1 - r0) / 0.55));
      for (let k = 0; k < n; k++) {
        const s = r0 + ((k + 0.5) * (r1 - r0)) / n;
        closedSlabIn(c, F, s - 0.03, s + 0.03, wall - 0.06, wall, 1.1, 1.6, pal.iron, pal.iron);
        if (k % 2) closedSlabIn(c, F, s - 0.1, s + 0.1, wall - 0.07, wall + 0.02, 1.0, 1.16, pal.iron, shade(pal.iron, 1.3));
      }
    }
    const ts = (r0 + r1) / 2;
    if (wall - 1.1 >= 1.1) {
      if (arch === "courtyard" || arch === "sahel" || arch === "rondavel") {
        // Round ceramic / carved stone quench basin.
        const tp = F.at(ts, 0.8);
        revolve(c.mesh, tp[0], tp[1], 0, [[0.34, 0], [0.42, 0.36], [0.35, 0.44], [0.28, 0.36], [0, 0.36]], troughCol, near ? 10 : 6);
        revolve(c.mesh, tp[0], tp[1], 0.37, [[0.3, 0], [0, 0.01]], pal.water, near ? 10 : 6);
      } else {
        slabIn(c, F, ts - 0.45, ts + 0.45, 0.56, 0.98, 0, 0.42, troughCol, pal.water, arch === "terrace" ? PATTERN.masonry : PATTERN.boards);
      }
    }
  }
  void eaves;
}

/** Pitched yard lean-to canopy with closed underside soffit, posts & fascia beam. */
function drawYardCanopy(
  c: Ctx,
  yard: Rect,
  street: number,
  low: number,
  high: number,
  roofCol: RGB,
  postCol: RGB,
  trimCol: RGB,
  arch: ArchStyle,
  near: boolean,
  flat = false,
): void {
  const F = frameOf(yard, street), { L, D } = F;
  const wallEdge = (street + 2) % 4;
  const pts = rect(yard[0], yard[1], yard[2], yard[3]);
  const zTop = (i: number) => (flat || i !== wallEdge && i !== (wallEdge + 1) % 4 ? low : high);
  const topPts: P3[] = pts.map((p, i) => [p[0], p[1], zTop(i)]);
  const thick = arch === "stilt" ? 0.16 : 0.12;
  const soffit = shade(roofCol, 0.5);
  const botPts: P3[] = pts.map((p, i) => [p[0], p[1], zTop(i) - thick]);
  c.mesh.flat(topPts[0], topPts[1], topPts[2], roofCol, ROOF_FAC);
  c.mesh.flat(topPts[0], topPts[2], topPts[3], roofCol, ROOF_FAC);
  c.mesh.flat(botPts[0], botPts[2], botPts[1], soffit, undefined, [0, 0, -1]);
  c.mesh.flat(botPts[0], botPts[3], botPts[2], soffit, undefined, [0, 0, -1]);
  // Perimeter fascia rim closing roof thickness on all four sides.
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quadMesh(c.mesh, topPts[i], topPts[j], botPts[j], botPts[i], trimCol);
  }

  const reach = L / 2 - 0.22;
  const gate = clamp(reach - 1.5, 0.65, 1.18);
  const posts = [-L / 2 + 0.14, L / 2 - 0.14];
  if (reach - gate > 2.2) posts.push(-(gate + reach) / 2, (gate + reach) / 2);

  for (const s of posts) {
    const p = F.at(s, 0.14);
    if (arch === "russian") {
      // Stout chamfered timber post (or masonry pier) on fieldstone footing with knee-brace.
      prism(c.mesh, square(p[0], p[1], 0.26), 0, 0.24, rgb("#7d7a72"), shade(rgb("#7d7a72"), 1.1), PATTERN.masonry);
      prism(c.mesh, square(p[0], p[1], 0.18), 0.24, low + 0.02, postCol, postCol);
    } else if (arch === "pagoda") {
      revolve(c.mesh, p[0], p[1], 0, [[0.18, 0], [0.18, 0.16], [0, 0.16]], shade(trimCol, 0.9), 6);
      cylinder(c.mesh, [p[0], p[1], 0.15], [p[0], p[1], low + 0.02], 0.095, postCol, postCol, 6);
    } else if (arch === "sahel" || arch === "courtyard") {
      prism(c.mesh, square(p[0], p[1], arch === "sahel" ? 0.34 : 0.3), 0, low + 0.02, postCol, shade(postCol, 1.1));
    } else if (arch === "terrace") {
      prism(c.mesh, square(p[0], p[1], 0.3), 0, 0.72, postCol, shade(postCol, 1.12), PATTERN.masonry);
      prism(c.mesh, square(p[0], p[1], 0.22), 0.72, low + 0.02, shade(postCol, 1.08), postCol, PATTERN.masonry);
    } else if (arch === "stilt") {
      cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], low + 0.02], 0.085, postCol, postCol, 5);
    } else {
      prism(c.mesh, square(p[0], p[1], 0.16), 0, low + 0.02, postCol, postCol);
    }
    if (near && (arch === "nordic" || arch === "timberframe" || arch === "russian")) {
      const inner = F.at(s, 0.65);
      cylinder(c.mesh, [p[0], p[1], low - 0.58], [inner[0], inner[1], low - 0.08], 0.055, arch === "russian" ? shade(postCol, 0.85) : postCol, postCol, 4);
    }
  }
  // Tie beam linking street-edge posts cleanly under the soffit.
  closedSlabIn(c, F, -L / 2 + 0.08, L / 2 - 0.08, 0.06, 0.22, low - 0.24, low, arch === "russian" ? shade(postCol, 0.78) : postCol, trimCol);
  // Subtle style accents on canopy edge.
  if (near && arch === "sahel") {
    for (const s of posts) {
      const a = F.at(s, 0.12), b = F.at(s, -0.32);
      cylinder(c.mesh, [a[0], a[1], low - 0.08], [b[0], b[1], low - 0.08], 0.045, trimCol, trimCol, 4);
    }
  } else if (near && arch === "courtyard" && D >= 2.2) {
    const halfSpan = Math.min(1.4, gate);
    if (halfSpan >= 0.5) {
      const ysp = edgeSpace(c.mesh, rect(yard[0], yard[1], yard[2], yard[3]), street);
      for (const sd of [-1, 1]) {
        const pier = F.at(sd * (halfSpan + 0.14), 0.14);
        prism(c.mesh, square(pier[0], pier[1], 0.28), 0, low + 0.02, postCol, shade(postCol, 1.1));
      }
      archBay(ysp, 0, halfSpan, -0.04, -0.26, low - 0.72, low - 0.1, postCol, trimCol, true);
    }
  }
  void D;
}

/** Draw furnace chimney + optional smoke matching culture suppression rules. */
function drawForgeChimney(
  h: Ctx,
  roof: Roof,
  eaves: number,
  topZ: number,
  cx: number,
  cy: number,
  side: number,
  col: RGB,
  capCol: RGB,
  s: StyleIdentity,
  arch: ArchStyle,
  near: boolean,
): number {
  const sq = square(cx, cy, side);
  if (!sq.every(([a, b]) => pointInRing(a, b, h.uv))) return eaves;
  const base = eaves + Math.min(...sq.map(([a, b]) => roof.rise(a, b))) - 0.35;
  const z = Math.max(base + 1.2, topZ);
  prism(h.mesh, sq, base, z, col, shade(col, 0.4), PATTERN.masonry);
  const cSq = square(cx, cy, side + 0.2);
  prism(h.mesh, cSq, z - 0.32, z - 0.12, capCol, shade(capCol, 1.08));
  let finalTop = z;
  if (arch === "russian") {
    const hood = shade(capCol, 0.62);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      prism(h.mesh, square(cx + sx * (side * 0.38), cy + sy * (side * 0.38), 0.07), z, z + 0.38, hood, hood);
    }
    const hs = side + 0.3;
    closedLocalBox(h.mesh, cx - hs / 2, cy - hs / 2, cx + hs / 2, cy + hs / 2, z + 0.34, z + 0.4, hood, hood);
    pyramid(h.mesh, square(cx, cy, hs), z + 0.4, 0.42, hood);
    finalTop = z + 0.82;
  } else if (arch === "timberframe") {
    for (const ox of [-side * 0.22, side * 0.22]) {
      cylinder(h.mesh, [cx + ox, cy, z], [cx + ox, cy, z + 0.38], 0.12, capCol, shade(capCol, 0.4), near ? 6 : 4);
    }
    finalTop = z + 0.38;
  }
  if (!suppressesSmoke(s)) h.mesh.emit(cx, cy, z + (arch === "russian" ? 0.32 : 0.05));
  return finalTop;
}

export function buildCulturalSmithy(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const pal = paletteFor(c, s);
  const { house, yard, street } = splitLot(c, 0.58);
  const h = part(c, house);
  const F = frameOf(yard, street);
  const eaves = clamp(c.height * 0.72, 2.75, 3.6);
  const wid = Math.min(h.hw, h.hl) * 2;
  const rise = clamp(wid * (arch === "nordic" || arch === "russian" ? 0.48 : 0.36), 1.3, 2.6);

  if (arch === "russian") {
    const ruStone = isRussianStone(s);
    const roof = shiftRoof(roofOf("gable", h.hl, h.hw, rise), h.cu, h.cv);
    drawPlinth(h.mesh, h.uv, 0.42, pal.stone);
    if (ruStone) {
      band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, PATTERN.plain, eaves, h.door, PATTERN.plain + GATE, 0.42);
      if (near) {
        for (let i = 0; i < 4; i++) {
          const sp = edgeSpace(h.mesh, h.uv, i);
          const hw = sp.e.len / 2 - 0.08;
          for (const u of [-hw, hw]) sp.slab(u - 0.12, u + 0.12, 0, 0.1, 0.42, eaves, shade(pal.wall, 1.03));
        }
      }
    } else {
      band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, PATTERN.cabin, eaves, h.door, PATTERN.cabin + GATE, 0.42);
      const tails = offsetRing(h.uv, 0.14);
      if (tails) roofSafePosts(h.mesh, tails, eaves, roof, pal.wood, 0.3, 0.42);
    }
    drawEavesRoof(h, roof, eaves, 0.5, pal.roof);
    const rZ = eaves + rise;
    cylinder(h.mesh, [h.cu - h.hl - 0.65, h.cv, rZ + 0.08], [h.cu + h.hl + 0.65, h.cv, rZ + 0.08], 0.12, pal.dark, pal.dark, 6);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.5);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.5);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.5, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.09, pal.dark, pal.dark, 5);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.5, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.09, pal.dark, pal.dark, 5);
      }
    }
    drawForgeChimney(h, roof, eaves, rZ + 1.35, h.cu - h.hl * 0.28, h.cv, 1.05, pal.brick, pal.iron, s, arch, near);
    drawYardCanopy(c, yard, street, 2.25, eaves - 0.18, shade(pal.roof, 0.9), ruStone ? pal.wall : pal.wood, pal.dark, arch, near);
    drawYardEquipment(c, F, eaves, pal, { arch, near, hearthCol: pal.brick, hoodCol: shade(pal.brick, 0.82), troughCol: ruStone ? pal.stone : pal.wood, roofLow: 2.25, roofHigh: eaves - 0.18 });
  } else if (arch === "nordic") {
    const roof = shiftRoof(roofOf("gable", h.hl, h.hw, rise * 1.1), h.cu, h.cv);
    const pat = s.cultureId === "culture.north" ? PATTERN.boards : PATTERN.cabin;
    drawPlinth(h.mesh, h.uv, 0.44, pal.stone);
    band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, pat, eaves, h.door, pat + GATE, 0.44);
    const tails = offsetRing(h.uv, 0.12);
    if (tails) roofSafePosts(h.mesh, tails, eaves, roof, pal.accent, 0.26, 0.44);
    if (near) {
      if (pat === PATTERN.boards) {
        drawWallWindows(h.mesh, h.uv, h.door, 0.92, Math.min(eaves - 0.34, 2.02), pal.accent, shade(pal.accent, 0.92), true);
      } else {
        for (let i = 0; i < h.uv.length; i++) {
          const sp = edgeSpace(h.mesh, h.uv, i);
          if (sp.e.len < 2.2) continue;
          const zSafe = edgeRoofMinZ(roof, eaves, sp, 0.09) - 0.12;
          for (const w of windowLayoutFor(sp.e.len, eaves, pat, false, i === h.door)) {
            if (i === h.door && Math.abs(w.u) < 1.85 && w.z0 < 2.8) continue;
            if (w.z0 < 0.5 || w.z1 > zSafe) continue;
            drawWindowFrame(sp, w.u, w.z0, w.z1, w.ww, pal.accent);
          }
        }
      }
    }
    drawEavesRoof(h, roof, eaves, 0.48, shade(pal.roof, 0.82));
    const rZ = eaves + rise * 1.1;
    cylinder(h.mesh, [h.cu - h.hl - 0.58, h.cv, rZ + 0.07], [h.cu + h.hl + 0.58, h.cv, rZ + 0.07], 0.1, pal.accent, pal.accent, 5);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.48);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.48);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.48, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.07], 0.08, pal.accent, pal.accent, 4);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.48, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.07], 0.08, pal.accent, pal.accent, 4);
      }
    }
    drawForgeChimney(h, roof, eaves, rZ + 1.6, h.cu + h.hl * 0.25, h.cv, 1.05, pal.stone, shade(pal.stone, 0.88), s, arch, near);
    drawYardCanopy(c, yard, street, 2.25, eaves - 0.2, shade(pal.roof, 0.78), shade(pal.wood, 0.85), pal.accent, arch, near);
    drawYardEquipment(c, F, eaves, pal, { arch, near, hearthCol: pal.stone, hoodCol: shade(pal.stone, 0.8), troughCol: shade(pal.wood, 0.82), roofLow: 2.25, roofHigh: eaves - 0.2 });
  } else if (arch === "timberframe") {
    const splitZ = eaves * 0.52;
    const roof = shiftRoof(roofOf("gambrel", h.hl, h.hw, rise * 1.08), h.cu, h.cv);
    const groundUv = offsetRing(h.uv, -0.18) ?? h.uv;
    drawPlinth(h.mesh, groundUv, 0.36, pal.stone);
    band(h.mesh, groundUv, splitZ, planeRoof([]), 0, null, pal.stone, PATTERN.masonry, splitZ, h.door, PATTERN.masonry + GATE, 0.36);
    band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, PATTERN.plain, eaves, -1, PATTERN.plain, splitZ);
    // Close jetty soffit underside cleanly.
    const down: P3 = [0, 0, -1];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      h.mesh.flat([groundUv[i][0], groundUv[i][1], splitZ], [h.uv[i][0], h.uv[i][1], splitZ], [h.uv[j][0], h.uv[j][1], splitZ], pal.dark, undefined, down);
      h.mesh.flat([groundUv[i][0], groundUv[i][1], splitZ], [h.uv[j][0], h.uv[j][1], splitZ], [groundUv[j][0], groundUv[j][1], splitZ], pal.dark, undefined, down);
    }
    if (near) {
      const glassCol = rgb("#2c3844");
      for (let i = 0; i < 4; i++) {
        const sp = edgeSpace(h.mesh, h.uv, i);
        const hw = sp.e.len / 2 - 0.04;
        const zFrameTop = Math.min(eaves, edgeRoofMinZ(roof, eaves, sp, 0.07) - 0.04);
        sp.slab(-hw, hw, 0, 0.07, splitZ, splitZ + 0.12, pal.accent);
        sp.slab(-hw, hw, 0, 0.07, zFrameTop - 0.12, zFrameTop, pal.accent);
        const bays = Math.max(2, Math.round(sp.e.len / 2.2));
        for (let k = 0; k <= bays; k++) {
          const u = -hw + (k * hw * 2) / bays;
          sp.slab(u - 0.07, u + 0.07, 0, 0.07, splitZ, zFrameTop, pal.accent);
        }
        sp.beam(-hw, 0.04, splitZ + 0.1, -hw + (hw * 2) / bays, 0.04, zFrameTop - 0.1, 0.045, pal.accent, 4);
        const bayW = (hw * 2) / bays;
        const wz0 = splitZ + 0.24, wz1 = zFrameTop - 0.22;
        if (wz1 > wz0 + 0.36) {
          for (let k = 1; k < bays; k++) {
            drawWindow3D(sp, -hw + (k + 0.5) * bayW, wz0, wz1, Math.min(0.36, bayW * 0.28), pal.accent, glassCol, shade(pal.accent, 0.9));
          }
        }
      }
    }
    drawEavesRoof(h, roof, eaves, 0.34, shade(pal.roof, 0.85));
    const rZ = eaves + rise * 1.08;
    drawForgeChimney(h, roof, eaves, rZ + 1.25, h.cu - h.hl * 0.28, h.cv, 0.96, shade(pal.brick, 0.82), pal.brick, s, arch, near);
    drawYardCanopy(c, yard, street, 2.25, eaves - 0.2, shade(pal.roof, 0.8), pal.accent, shade(pal.accent, 0.9), arch, near);
    drawYardEquipment(c, F, eaves, pal, { arch, near, hearthCol: pal.stone, hoodCol: shade(pal.brick, 0.85), troughCol: shade(pal.wood, 0.78), roofLow: 2.25, roofHigh: eaves - 0.2 });
  } else if (arch === "pagoda") {
    drawPlinth(h.mesh, h.uv, 0.44, pal.stone);
    band(h.mesh, h.uv, eaves, planeRoof([]), 0, null, pal.wall, PATTERN.plain, eaves, h.door, PATTERN.plain + GATE, 0.44);
    if (near) {
      for (let i = 0; i < 4; i++) {
        const sp = edgeSpace(h.mesh, h.uv, i);
        const hw = sp.e.len / 2 - 0.05;
        sp.slab(-hw, hw, 0, 0.08, eaves - 0.18, eaves, pal.accent);
        sp.slab(-hw, hw, 0, 0.08, 0.44, 0.58, pal.accent);
        for (const u of [-hw, 0, hw]) {
          if (i === h.door && u === 0) continue;
          sp.slab(u - 0.08, u + 0.08, 0, 0.08, 0.44, eaves, pal.accent);
        }
      }
    }
    const riseP = clamp(wid * 0.36, 1.4, 2.4);
    const oh = 0.72;
    const tWall = oh / (Math.min(h.hl, h.hw) + oh);
    const drop = clamp(riseP * Math.pow(tWall, 1.55) + 0.06, 0.08, 0.58);
    const peak = curvedHipRoof(h.mesh, h.cu, h.cv, h.hl, h.hw, eaves - drop, riseP, oh, 0.48, shade(pal.roof, 0.9), pal.accent, near);
    // Side brick-and-tile forge chimney rising beside the ridge (smoke only if temperate/cold).
    const cx = h.cu - h.hl * 0.42, cy = h.cv;
    const sq = square(cx, cy, 0.88);
    if (sq.every(([a, b]) => pointInRing(a, b, h.uv))) {
      prism(h.mesh, sq, eaves - 0.1, peak + 0.35, shade(pal.stone, 0.78), shade(pal.stone, 0.4), PATTERN.masonry);
      closedLocalBox(h.mesh, cx - 0.56, cy - 0.56, cx + 0.56, cy + 0.56, peak + 0.25, peak + 0.42, pal.accent, pal.roof);
      if (!suppressesSmoke(s)) h.mesh.emit(cx, cy, peak + 0.42);
    }
    drawYardCanopy(c, yard, street, 2.28, eaves - 0.2, shade(pal.roof, 0.88), pal.accent, pal.dark, arch, near);
    drawYardEquipment(c, F, eaves, pal, { arch, near, hearthCol: pal.stone, hoodCol: shade(pal.stone, 0.78), troughCol: shade(pal.accent, 0.82), roofLow: 2.28, roofHigh: eaves - 0.2 });
  } else if (arch === "stilt") {
    // Raised timber shed on short braced stilts (yard forge stays firmly grounded on earth!).
    const deckZ = 0.78;
    const wallTop = deckZ + 2.15;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      cylinder(h.mesh, [h.cu + sx * (h.hl - 0.3), h.cv + sy * (h.hw - 0.3), 0], [h.cu + sx * (h.hl - 0.3), h.cv + sy * (h.hw - 0.3), deckZ], 0.13, shade(pal.wood, 0.7), pal.wood, 5);
    }
    for (const sx of [-1, 1]) {
      cylinder(h.mesh, [h.cu + sx * (h.hl - 0.3), h.cv - h.hw + 0.3, 0.1], [h.cu + sx * (h.hl - 0.3), h.cv + h.hw - 0.3, deckZ - 0.08], 0.05, pal.dark, pal.dark, 4);
    }
    closedLocalBox(h.mesh, h.cu - h.hl, h.cv - h.hw, h.cu + h.hl, h.cv + h.hw, deckZ - 0.14, deckZ, pal.dark, shade(pal.wood, 1.05));
    band(h.mesh, h.uv, wallTop, planeRoof([]), 0, null, pal.wall, PATTERN.boards, wallTop, h.door, PATTERN.boards + GATE, deckZ);
    // Low timber step block connecting the yard ground to the raised smithy deck.
    const dsp = edgeSpace(h.mesh, h.uv, h.door);
    dsp.slab(-0.9, 0.9, 0, 0.45, 0, deckZ * 0.55, shade(pal.wood, 0.8), shade(pal.wood, 1.05));
    saddleThatchRoof(h.mesh, h.cu, h.cv, h.hl, h.hw, wallTop - 0.05, clamp(wid * 0.42, 1.6, 2.5), 0.72, 0.48, pal.roof, pal.accent, near);
    drawYardCanopy(c, yard, street, 2.2, wallTop - 0.25, pal.roof, shade(pal.wood, 0.76), pal.accent, arch, near);
    drawYardEquipment(c, F, wallTop, pal, { arch, near, hearthCol: pal.brick, hoodCol: shade(pal.brick, 0.85), troughCol: pal.wood, roofLow: 2.2, roofHigh: wallTop - 0.25 });
  } else if (arch === "courtyard") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.86);
    const flat = planeRoof([]);
    band(h.mesh, h.uv, eaves, flat, 0, null, pal.wall, PATTERN.plain, eaves, h.door, PATTERN.plain + GATE, 0);
    roofSurface(h.mesh, h.tris, eaves, flat, shade(pal.roof, 0.95), NOFAC);
    steppedMerlons(h.mesh, h.uv, eaves, 0.36, 0.38, pal.wall, shade(pal.roof, 1.08));
    // Domed desert forge kiln turret seated on the roof (zero smoke!).
    const dpU = h.cu - h.hl * 0.32, dpV = h.cv;
    revolve(h.mesh, dpU, dpV, eaves - 0.1, [[0.85, 0], [0.85, 0.55], [0.68, 1.05], [0.34, 1.48], [0.22, 1.72], [0, 1.72]], pal.wall, near ? 12 : 8);
    revolve(h.mesh, dpU, dpV, eaves + 1.56, [[0.28, 0], [0.28, 0.16], [0, 0.16]], pal.accent, near ? 10 : 6);
    if (near) {
      const sp = edgeSpace(h.mesh, h.uv, h.door);
      sp.slab(-sp.e.len / 2 + 0.1, sp.e.len / 2 - 0.1, 0, 0.08, eaves - 0.3, eaves - 0.12, pal.accent);
    }
    drawYardCanopy(c, yard, street, 2.38, 2.38, shade(pal.roof, 0.96), pal.wall, pal.accent, arch, near, true);
    drawYardEquipment(c, F, eaves, pal, { arch, near, hearthCol: shade(pal.wall, 0.88), hoodCol: shade(pal.wall, 0.92), troughCol: shade(pal.brick, 0.95), roofLow: 2.38, roofHigh: 2.38, flatCanopy: true });
  } else if (arch === "sahel") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.84);
    const flat = planeRoof([]);
    const eavesS = clamp(c.height * 0.76, 3.1, 3.85);
    band(h.mesh, h.uv, eavesS, flat, 0, null, pal.wall, PATTERN.plain, eavesS, h.door, PATTERN.plain + GATE, 0);
    roofSurface(h.mesh, h.tris, eavesS, flat, shade(pal.roof, 0.9), NOFAC);
    const topCap = shade(pal.wall, 1.12);
    for (const [vx, vy] of h.uv) {
      prism(h.mesh, square(vx, vy, 0.68), 0, eavesS * 0.56, shade(pal.wall, 0.93), topCap);
      prism(h.mesh, square(vx, vy, 0.52), eavesS * 0.56, eavesS + 0.45, pal.wall, topCap);
      revolve(h.mesh, vx, vy, eavesS + 0.4, [[0.26, 0], [0.16, 0.6], [0, 1.1]], shade(pal.roof, 1.12), 6);
    }
    // Conical adobe furnace tower on the back wall (no smoke).
    revolve(h.mesh, h.cu - h.hl * 0.25, h.cv, eavesS - 0.1, [[0.78, 0], [0.58, 0.85], [0.34, 1.55], [0, 1.85]], shade(pal.wall, 0.96), near ? 10 : 6);
    if (near) {
      for (let i = 0; i < 4; i++) {
        const sp = edgeSpace(h.mesh, h.uv, i);
        const hw = sp.e.len / 2 - 0.5;
        const cnt = Math.max(2, Math.floor((hw * 2) / 1.2));
        for (let k = 0; k <= cnt; k++) {
          const u = -hw + (k * hw * 2) / cnt;
          if (i === h.door && Math.abs(u) < 1.3) continue;
          sp.beam(u, -0.02, eavesS * 0.72, u, 0.42, eavesS * 0.72, 0.055, pal.accent, 4);
        }
      }
    }
    drawYardCanopy(c, yard, street, 2.38, 2.38, shade(pal.roof, 0.86), pal.wall, pal.accent, arch, near, true);
    drawYardEquipment(c, F, eavesS, pal, { arch, near, hearthCol: shade(pal.wall, 0.9), hoodCol: shade(pal.roof, 1.04), troughCol: shade(pal.brick, 0.92), roofLow: 2.38, roofHigh: 2.38, flatCanopy: true });
  } else if (arch === "rondavel") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.86);
    const rDrum = Math.min(h.hl, h.hw) * 0.82;
    const coneH = clamp(rDrum * 1.05, 1.9, 2.6);
    const wallH = 2.65;
    // Circular forge hut drum seated solidly on the earth pad.
    revolve(h.mesh, h.cu, h.cv, 0, [[rDrum + 0.25, 0], [rDrum + 0.25, 0.24], [0, 0.24]], shade(pal.wall, 0.84), near ? 16 : 10);
    revolve(h.mesh, h.cu, h.cv, 0.24, [[rDrum, 0], [rDrum, 0.78]], pal.accent, near ? 16 : 10);
    revolve(h.mesh, h.cu, h.cv, 1.02, [[rDrum - 0.02, 0], [rDrum - 0.02, wallH - 1.02]], pal.wall, near ? 16 : 10);
    // Forge doorway facing the yard.
    const dsp = edgeSpace(h.mesh, h.uv, h.door);
    const dAt = dsp.point(0, -h.hw + rDrum * 0.85);
    prism(h.mesh, square(dAt[0], dAt[1], 1.15), 0.24, 2.0, shade(pal.wood, 0.4), pal.accent);
    conicalThatchRoof(h.mesh, h.cu, h.cv, rDrum + 0.65, wallH - 0.06, coneH, pal.roof, pal.accent, near ? 14 : 10);
    // Flanking curved work apron lean-to roof spanning from drum into the yard.
    drawYardCanopy(c, yard, street, 2.15, wallH - 0.28, shade(pal.roof, 0.92), pal.wood, pal.accent, arch, near);
    drawYardEquipment(c, F, wallH, pal, { arch, near, hearthCol: pal.stone, hoodCol: shade(pal.wall, 0.85), troughCol: shade(pal.brick, 0.92), roofLow: 2.15, roofHigh: wallH - 0.28 });
  } else {
    // terrace: stepped dressed-stone mountain forge + tall stone furnace flue + pillared forge loggia.
    const step1 = 0.36, step2 = 0.64;
    drawPlinth(h.mesh, h.uv, step1, pal.stone, PATTERN.masonry);
    roofSurface(h.mesh, h.tris, step1, planeRoof([]), shade(pal.stone, 1.12), NOFAC);
    const inner = offsetRing(h.uv, -0.22) ?? h.uv;
    band(h.mesh, inner, step2, planeRoof([]), 0, null, shade(pal.stone, 1.08), PATTERN.masonry, step2, -1, PATTERN.masonry, 0);
    const tRise = clamp(wid * 0.34, 1.3, 2.1);
    const roof = shiftRoof(roofOf("gable", h.hl - 0.22, h.hw - 0.22, tRise), h.cu, h.cv);
    band(h.mesh, inner, eaves, roof, 0, null, pal.wall, PATTERN.house, eaves, h.door, PATTERN.house + GATE, step2);
    drawEavesRoof(h, roof, eaves, 0.46, pal.roof);
    const rZ = eaves + tRise;
    const ext = h.hl + 0.54;
    cylinder(h.mesh, [h.cu - ext, h.cv, rZ + 0.04], [h.cu + ext, h.cv, rZ + 0.04], 0.1, pal.accent, pal.accent, 6);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.46);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.44);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.46, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.04], 0.08, pal.accent, pal.accent, 5);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.46, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.04], 0.08, pal.accent, pal.accent, 5);
      }
    }
    drawForgeChimney(h, roof, eaves, rZ + 1.35, h.cu - h.hl * 0.3, h.cv, 1.0, pal.stone, pal.accent, s, arch, near);
    drawYardCanopy(c, yard, street, 2.28, eaves - 0.22, pal.roof, pal.stone, pal.accent, arch, near);
    drawYardEquipment(c, F, eaves, pal, { arch, near, hearthCol: pal.stone, hoodCol: shade(pal.stone, 0.88), troughCol: pal.stone, roofLow: 2.28, roofHigh: eaves - 0.22 });
  }
}
