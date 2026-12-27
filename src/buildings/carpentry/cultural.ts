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
  prism,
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

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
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
  };
}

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
    quadMesh(c.mesh, [poly[0][0], poly[0][1], z0], [poly[3][0], poly[3][1], z0], [poly[2][0], poly[2][1], z0], [poly[1][0], poly[1][1], z0], shade(col, 0.52), undefined, [0, 0, -1]);
  }
}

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

/** Covered lumber awning running along the street yard with closed soffit and style-authentic posts. */
function drawLumberAwning(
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
  const zTop = (i: number) => (flat || (i !== wallEdge && i !== (wallEdge + 1) % 4) ? low : high);
  const topPts: P3[] = pts.map((p, i) => [p[0], p[1], zTop(i)]);
  const thick = arch === "stilt" ? 0.16 : 0.12;
  const botPts: P3[] = pts.map((p, i) => [p[0], p[1], zTop(i) - thick]);
  c.mesh.flat(topPts[0], topPts[1], topPts[2], roofCol, ROOF_FAC);
  c.mesh.flat(topPts[0], topPts[2], topPts[3], roofCol, ROOF_FAC);
  c.mesh.flat(botPts[0], botPts[2], botPts[1], shade(roofCol, 0.5), undefined, [0, 0, -1]);
  c.mesh.flat(botPts[0], botPts[3], botPts[2], shade(roofCol, 0.5), undefined, [0, 0, -1]);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quadMesh(c.mesh, topPts[i], topPts[j], botPts[j], botPts[i], trimCol);
  }
  const posts = [-L / 2 + 0.22, -L * 0.16, L * 0.16, L / 2 - 0.22];
  for (const s of posts) {
    const p = F.at(s, 0.18);
    if (arch === "russian") {
      prism(c.mesh, square(p[0], p[1], 0.26), 0, 0.24, rgb("#7d7a72"), shade(rgb("#7d7a72"), 1.1), PATTERN.masonry);
      prism(c.mesh, square(p[0], p[1], 0.18), 0.24, low + 0.02, postCol, postCol);
    } else if (arch === "pagoda") {
      revolve(c.mesh, p[0], p[1], 0, [[0.18, 0], [0.18, 0.16], [0, 0.16]], shade(trimCol, 0.9), 6);
      cylinder(c.mesh, [p[0], p[1], 0.15], [p[0], p[1], low + 0.02], 0.095, postCol, postCol, 6);
    } else if (arch === "sahel" || arch === "courtyard") {
      prism(c.mesh, square(p[0], p[1], 0.32), 0, low + 0.02, postCol, shade(postCol, 1.1));
    } else if (arch === "terrace") {
      prism(c.mesh, square(p[0], p[1], 0.3), 0, 0.72, postCol, shade(postCol, 1.12), PATTERN.masonry);
      prism(c.mesh, square(p[0], p[1], 0.22), 0.72, low + 0.02, shade(postCol, 1.08), postCol, PATTERN.masonry);
    } else if (arch === "stilt") {
      cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], low + 0.02], 0.085, postCol, postCol, 5);
    } else {
      prism(c.mesh, square(p[0], p[1], 0.16), 0, low + 0.02, postCol, postCol);
    }
    if (near && (arch === "nordic" || arch === "timberframe" || arch === "russian")) {
      const inner = F.at(s, 0.72);
      cylinder(c.mesh, [p[0], p[1], low - 0.56], [inner[0], inner[1], low - 0.08], 0.055, arch === "russian" ? shade(postCol, 0.85) : postCol, postCol, 4);
    }
  }
  closedSlabIn(c, F, -L / 2 + 0.12, L / 2 - 0.12, 0.1, 0.26, low - 0.24, low, arch === "russian" ? shade(postCol, 0.78) : postCol, trimCol);
  if (near && arch === "sahel") {
    for (const s of posts) {
      const a = F.at(s, 0.14), b = F.at(s, -0.34);
      cylinder(c.mesh, [a[0], a[1], low - 0.08], [b[0], b[1], low - 0.08], 0.045, trimCol, trimCol, 4);
    }
  } else if (near && arch === "courtyard" && D >= 2.2) {
    const halfSpan = Math.min(1.5, L * 0.16 - 0.16);
    if (halfSpan >= 0.45) {
      const ysp = edgeSpace(c.mesh, rect(yard[0], yard[1], yard[2], yard[3]), street);
      archBay(ysp, 0, halfSpan, -0.04, -0.26, low - 0.7, low - 0.1, postCol, trimCol, true);
    }
  }
}

/** Carpentry yard: sawhorse with log, carpenter's workbench, stickered plank stack & log pile. */
function drawCarpentryYard(c: Ctx, yard: Rect, street: number, pal: Pal, arch: ArchStyle, near: boolean): void {
  const F = frameOf(yard, street), { L, D } = F;
  const wood = pick(c, TOWN_COLORS.planks), light = shade(pick(c, TOWN_COLORS.logs), 1.25);
  const logCol = pick(c, TOWN_COLORS.logs);
  const dm = D * 0.56;

  // Left: sawhorse carrying a freshly trimmed log.
  const sx0 = -L * 0.4, sx1 = -L * 0.16;
  for (const s of [sx0 + 0.25, sx1 - 0.25]) {
    const a = F.at(s, dm - 0.32), b = F.at(s, dm + 0.32), top = F.at(s, dm);
    cylinder(c.mesh, [a[0], a[1], 0], [top[0], top[1], 0.8], 0.055, wood, wood, 5);
    cylinder(c.mesh, [b[0], b[1], 0], [top[0], top[1], 0.8], 0.055, wood, wood, 5);
  }
  const l0 = F.at(sx0, dm), l1 = F.at(sx1, dm);
  cylinder(c.mesh, [l0[0], l0[1], 0.94], [l1[0], l1[1], 0.94], 0.16, logCol, light, near ? 8 : 5);
  // Connecting horizontal ridge rail linking both A-frames cleanly under the log.
  const r0 = F.at(sx0 + 0.2, dm), r1 = F.at(sx1 - 0.2, dm);
  cylinder(c.mesh, [r0[0], r0[1], 0.78], [r1[0], r1[1], 0.78], 0.045, wood, wood, 4);

  // Center-left: sturdy workbench with vise block & mallet.
  const bw0 = -L * 0.11, bw1 = L * 0.11;
  closedSlabIn(c, F, bw0, bw1, dm - 0.34, dm + 0.34, 0.76, 0.88, shade(light, 0.92), light, PATTERN.boards);
  for (const s of [bw0 + 0.14, bw1 - 0.14]) {
    for (const d of [dm - 0.24, dm + 0.24]) {
      const p = F.at(s, d);
      prism(c.mesh, square(p[0], p[1], 0.1), 0, 0.76, pal.wood, pal.wood);
    }
  }
  if (near) {
    closedSlabIn(c, F, bw0 + 0.24, bw0 + 0.56, dm - 0.1, dm + 0.1, 0.88, 0.98, arch === "pagoda" ? pal.accent : shade(pal.wood, 0.8), pal.accent);
    slabIn(c, F, bw0 + 0.14, bw1 - 0.14, dm - 0.2, dm + 0.2, 0.22, 0.28, shade(pal.wood, 0.9), pal.wood);
    for (const s of [bw0 + 0.14, bw1 - 0.14]) {
      for (const d of [dm - 0.2, dm + 0.2]) {
        const lp = F.at(s, d);
        prism(c.mesh, square(lp[0], lp[1], 0.09), 0, 0.28, pal.wood, pal.wood);
      }
    }
  }

  // Center-right: stickered stack of sawn planks.
  const p0 = F.at(L * 0.16, dm), p1 = F.at(L * 0.34, dm);
  for (let k = 0; k < (near ? 4 : 2); k++) {
    const z0 = k * 0.22, z1 = z0 + 0.18;
    if (k === 0) beam(c, p0, p1, z0, z1, 0.94, light);
    else closedSlabIn(c, F, L * 0.16, L * 0.34, dm - (0.47 - k * 0.04), dm + (0.47 - k * 0.04), z0, z1, k % 2 ? light : shade(light, 0.92), light);
  }

  // Far right: round log stack ready for milling.
  logStack(c, F.at(L * 0.37, dm), F.at(L * 0.47, dm), near ? 3 : 2, 0.15);
}

export function buildCulturalCarpentry(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const pal = paletteFor(c, s);
  const { house, yard, street } = splitLot(c, 0.58);
  const h = part(c, house);
  const eaves = clamp(c.height * 0.68, 2.9, 4.1);
  const wid = Math.min(h.hw, h.hl) * 2;
  const rise = clamp(wid * (arch === "nordic" || arch === "russian" ? 0.48 : 0.36), 1.4, 2.8);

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
      const tails = offsetRing(h.uv, 0.15);
      if (tails) roofSafePosts(h.mesh, tails, eaves, roof, pal.wood, 0.32, 0.42);
    }
    drawEavesRoof(h, roof, eaves, 0.56, pal.roof);
    const rZ = eaves + rise;
    cylinder(h.mesh, [h.cu - h.hl - 0.72, h.cv, rZ + 0.09], [h.cu + h.hl + 0.72, h.cv, rZ + 0.09], 0.13, pal.dark, pal.dark, 6);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.54);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.56);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.54, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.095, pal.dark, pal.dark, 5);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.54, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.095, pal.dark, pal.dark, 5);
      }
    }
    drawLumberAwning(c, yard, street, 2.28, eaves - 0.22, pal.roof, ruStone ? pal.wall : pal.wood, pal.dark, arch, near);
  } else if (arch === "nordic") {
    const roof = shiftRoof(roofOf("gable", h.hl, h.hw, rise * 1.1), h.cu, h.cv);
    const pat = s.cultureId === "culture.north" ? PATTERN.boards : PATTERN.cabin;
    drawPlinth(h.mesh, h.uv, 0.44, pal.stone);
    band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, pat, eaves, h.door, pat + GATE, 0.44);
    const tails = offsetRing(h.uv, 0.13);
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
    drawEavesRoof(h, roof, eaves, 0.52, pal.roof);
    const rZ = eaves + rise * 1.1;
    cylinder(h.mesh, [h.cu - h.hl - 0.65, h.cv, rZ + 0.08], [h.cu + h.hl + 0.65, h.cv, rZ + 0.08], 0.11, pal.accent, pal.accent, 5);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.5);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.52);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.5, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.085, pal.accent, pal.accent, 4);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.5, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.085, pal.accent, pal.accent, 4);
      }
    }
    drawLumberAwning(c, yard, street, 2.28, eaves - 0.2, shade(pal.roof, 0.88), pal.wood, pal.accent, arch, near);
  } else if (arch === "timberframe") {
    const splitZ = eaves * 0.52;
    const roof = shiftRoof(roofOf("gambrel", h.hl, h.hw, rise * 1.08), h.cu, h.cv);
    const groundUv = offsetRing(h.uv, -0.18) ?? h.uv;
    drawPlinth(h.mesh, groundUv, 0.36, pal.stone);
    band(h.mesh, groundUv, splitZ, planeRoof([]), 0, null, shade(pal.wall, 0.9), PATTERN.plain, splitZ, h.door, PATTERN.plain + GATE, 0.36);
    band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, PATTERN.plain, eaves, -1, PATTERN.plain, splitZ);
    const down: P3 = [0, 0, -1];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      h.mesh.flat([groundUv[i][0], groundUv[i][1], splitZ], [h.uv[i][0], h.uv[i][1], splitZ], [h.uv[j][0], h.uv[j][1], splitZ], pal.dark, undefined, down);
      h.mesh.flat([groundUv[i][0], groundUv[i][1], splitZ], [h.uv[j][0], h.uv[j][1], splitZ], [groundUv[j][0], groundUv[j][1], splitZ], pal.dark, undefined, down);
    }
    if (near) {
      drawWallWindows(h.mesh, groundUv, h.door, 0.68, splitZ - 0.26, pal.accent, shade(pal.stone, 1.15), true);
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
        const wz0 = splitZ + 0.26, wz1 = zFrameTop - 0.24;
        if (wz1 > wz0 + 0.36) {
          for (let k = 1; k < bays; k++) {
            drawWindow3D(sp, -hw + (k + 0.5) * bayW, wz0, wz1, Math.min(0.36, bayW * 0.28), pal.accent, glassCol, shade(pal.accent, 0.9));
          }
        }
      }
      // Hoist beam jutting out over the yard from the upper loft gable wall.
      const fsp = edgeSpace(h.mesh, h.uv, h.door);
      fsp.beam(0, -0.1, eaves - 0.35, 0, 1.05, eaves - 0.35, 0.08, pal.accent, 5);
    }
    drawEavesRoof(h, roof, eaves, 0.36, pal.roof);
    drawLumberAwning(c, yard, street, 2.26, eaves - 0.24, pal.roof, pal.accent, pal.dark, arch, near);
  } else if (arch === "pagoda") {
    drawPlinth(h.mesh, h.uv, 0.44, pal.stone);
    band(h.mesh, h.uv, eaves, planeRoof([]), 0, null, pal.wall, PATTERN.plain, eaves, h.door, PATTERN.plain + GATE, 0.44);
    if (near) {
      for (let i = 0; i < 4; i++) {
        const sp = edgeSpace(h.mesh, h.uv, i);
        const hw = sp.e.len / 2 - 0.05;
        sp.slab(-hw, hw, 0, 0.08, eaves - 0.18, eaves, pal.accent);
        sp.slab(-hw, hw, 0, 0.08, 0.44, 0.58, pal.accent);
        for (const u of [-hw, -hw * 0.45, hw * 0.45, hw]) {
          sp.slab(u - 0.08, u + 0.08, 0, 0.08, 0.44, eaves, pal.accent);
        }
      }
    }
    const riseP = clamp(wid * 0.36, 1.5, 2.6);
    const oh = 0.82;
    const tWall = oh / (Math.min(h.hl, h.hw) + oh);
    const drop = clamp(riseP * Math.pow(tWall, 1.55) + 0.06, 0.08, 0.62);
    curvedHipRoof(h.mesh, h.cu, h.cv, h.hl, h.hw, eaves - drop, riseP, oh, 0.54, pal.roof, pal.accent, near);
    drawLumberAwning(c, yard, street, 2.3, eaves - 0.2, pal.roof, pal.accent, pal.dark, arch, near);
  } else if (arch === "stilt") {
    const deckZ = 0.92;
    const wallTop = deckZ + 2.35;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      cylinder(h.mesh, [h.cu + sx * (h.hl - 0.35), h.cv + sy * (h.hw - 0.35), 0], [h.cu + sx * (h.hl - 0.35), h.cv + sy * (h.hw - 0.35), deckZ], 0.13, shade(pal.wood, 0.7), pal.wood, 5);
    }
    cylinder(h.mesh, [h.cu, h.cv - h.hw + 0.35, 0], [h.cu, h.cv - h.hw + 0.35, deckZ], 0.12, shade(pal.wood, 0.7), pal.wood, 5);
    cylinder(h.mesh, [h.cu, h.cv + h.hw - 0.35, 0], [h.cu, h.cv + h.hw - 0.35, deckZ], 0.12, shade(pal.wood, 0.7), pal.wood, 5);
    if (near) {
      for (const sx of [-1, 1]) {
        cylinder(h.mesh, [h.cu + sx * (h.hl - 0.35), h.cv - h.hw + 0.35, 0.1], [h.cu + sx * (h.hl - 0.35), h.cv + h.hw - 0.35, deckZ - 0.08], 0.05, pal.dark, pal.dark, 4);
      }
    }
    closedLocalBox(h.mesh, h.cu - h.hl, h.cv - h.hw, h.cu + h.hl, h.cv + h.hw, deckZ - 0.16, deckZ, pal.dark, shade(pal.wood, 1.06));
    band(h.mesh, h.uv, wallTop, planeRoof([]), 0, null, pal.wall, PATTERN.boards, wallTop, h.door, PATTERN.boards + GATE, deckZ);
    const dsp = edgeSpace(h.mesh, h.uv, h.door);
    dsp.slab(-1.0, 1.0, 0, 0.65, 0, deckZ * 0.55, shade(pal.wood, 0.8), shade(pal.wood, 1.05));
    saddleThatchRoof(h.mesh, h.cu, h.cv, h.hl, h.hw, wallTop - 0.05, clamp(wid * 0.44, 1.8, 2.7), 0.82, 0.54, pal.roof, pal.accent, near);
    drawLumberAwning(c, yard, street, 2.24, wallTop - 0.25, pal.roof, shade(pal.wood, 0.76), pal.accent, arch, near);
  } else if (arch === "courtyard") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.86);
    const flat = planeRoof([]);
    band(h.mesh, h.uv, eaves, flat, 0, null, pal.wall, PATTERN.plain, eaves, h.door, PATTERN.plain + GATE, 0);
    roofSurface(h.mesh, h.tris, eaves, flat, shade(pal.roof, 0.95), NOFAC);
    steppedMerlons(h.mesh, h.uv, eaves, 0.38, 0.4, pal.wall, shade(pal.roof, 1.08));
    if (near) {
      const sp = edgeSpace(h.mesh, h.uv, h.door);
      sp.slab(-sp.e.len / 2 + 0.1, sp.e.len / 2 - 0.1, 0, 0.08, eaves - 0.3, eaves - 0.12, pal.accent);
    }
    drawLumberAwning(c, yard, street, 2.38, 2.38, shade(pal.roof, 0.96), pal.wall, pal.accent, arch, near, true);
  } else if (arch === "sahel") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.84);
    const flat = planeRoof([]);
    const eavesS = clamp(c.height * 0.72, 3.3, 4.3);
    band(h.mesh, h.uv, eavesS, flat, 0, null, pal.wall, PATTERN.plain, eavesS, h.door, PATTERN.plain + GATE, 0);
    roofSurface(h.mesh, h.tris, eavesS, flat, shade(pal.roof, 0.9), NOFAC);
    const topCap = shade(pal.wall, 1.12);
    for (const [vx, vy] of h.uv) {
      prism(h.mesh, square(vx, vy, 0.72), 0, eavesS * 0.56, shade(pal.wall, 0.93), topCap);
      prism(h.mesh, square(vx, vy, 0.56), eavesS * 0.56, eavesS + 0.48, pal.wall, topCap);
      revolve(h.mesh, vx, vy, eavesS + 0.42, [[0.28, 0], [0.16, 0.62], [0, 1.15]], shade(pal.roof, 1.12), 6);
    }
    if (near) {
      for (let i = 0; i < 4; i++) {
        const sp = edgeSpace(h.mesh, h.uv, i);
        const hw = sp.e.len / 2 - 0.5;
        const cnt = Math.max(2, Math.floor((hw * 2) / 1.2));
        for (let k = 0; k <= cnt; k++) {
          const u = -hw + (k * hw * 2) / cnt;
          if (i === h.door && Math.abs(u) < 1.3) continue;
          sp.beam(u, -0.02, eavesS * 0.72, u, 0.44, eavesS * 0.72, 0.055, pal.accent, 4);
        }
      }
    }
    drawLumberAwning(c, yard, street, 2.38, 2.38, shade(pal.roof, 0.86), pal.wall, pal.accent, arch, near, true);
  } else if (arch === "rondavel") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.86);
    const rDrum = Math.min(h.hl, h.hw) * 0.82;
    const wallH = 2.8;
    const coneH = clamp(rDrum * 1.05, 2.1, 2.85);
    revolve(h.mesh, h.cu, h.cv, 0, [[rDrum + 0.25, 0], [rDrum + 0.25, 0.24], [0, 0.24]], shade(pal.wall, 0.84), near ? 16 : 10);
    revolve(h.mesh, h.cu, h.cv, 0.24, [[rDrum, 0], [rDrum, 0.82]], pal.accent, near ? 16 : 10);
    revolve(h.mesh, h.cu, h.cv, 1.06, [[rDrum - 0.02, 0], [rDrum - 0.02, wallH - 1.06]], pal.wall, near ? 16 : 10);
    const dsp = edgeSpace(h.mesh, h.uv, h.door);
    const dAt = dsp.point(0, -h.hw + rDrum * 0.85);
    prism(h.mesh, square(dAt[0], dAt[1], 1.2), 0.24, 2.1, shade(pal.wood, 0.4), pal.accent);
    conicalThatchRoof(h.mesh, h.cu, h.cv, rDrum + 0.72, wallH - 0.06, coneH, pal.roof, pal.accent, near ? 14 : 10);
    drawLumberAwning(c, yard, street, 2.18, wallH - 0.26, shade(pal.roof, 0.92), pal.wood, pal.accent, arch, near);
  } else {
    // terrace: stepped dressed-stone podium, gable roof with ridge beam & flush bargeboards & stone-pillared lumber loggia.
    const step1 = 0.38, step2 = 0.68;
    drawPlinth(h.mesh, h.uv, step1, pal.stone, PATTERN.masonry);
    roofSurface(h.mesh, h.tris, step1, planeRoof([]), shade(pal.stone, 1.12), NOFAC);
    const inner = offsetRing(h.uv, -0.22) ?? h.uv;
    band(h.mesh, inner, step2, planeRoof([]), 0, null, shade(pal.stone, 1.08), PATTERN.masonry, step2, -1, PATTERN.masonry, 0);
    const tRise = clamp(wid * 0.34, 1.4, 2.3);
    const roof = shiftRoof(roofOf("gable", h.hl - 0.22, h.hw - 0.22, tRise), h.cu, h.cv);
    band(h.mesh, inner, eaves, roof, 0, null, pal.wall, PATTERN.house, eaves, h.door, PATTERN.house + GATE, step2);
    drawEavesRoof(h, roof, eaves, 0.48, pal.roof);
    const rZ = eaves + tRise;
    const ext = h.hl + 0.56;
    cylinder(h.mesh, [h.cu - ext, h.cv, rZ + 0.04], [h.cu + ext, h.cv, rZ + 0.04], 0.1, pal.accent, pal.accent, 6);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.48);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.46);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.48, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.04], 0.08, pal.accent, pal.accent, 5);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.48, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.04], 0.08, pal.accent, pal.accent, 5);
      }
    }
    drawLumberAwning(c, yard, street, 2.3, eaves - 0.24, pal.roof, pal.stone, pal.accent, arch, near);
  }
  drawCarpentryYard(c, yard, street, pal, arch, near);
}
