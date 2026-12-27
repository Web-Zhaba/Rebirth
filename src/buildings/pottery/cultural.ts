import type { ArchStyle, StyleIdentity } from "../../sim/cultureCatalog";
import {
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
  part,
  pick,
  rect,
  slabIn,
  splitLot,
  type Ctx,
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
  clay: RGB;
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
      clay: blend("#80503d", 0.18),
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
    clay: mixRgb(pick(c, TOWN_COLORS.clay), rgb(t.accent), 0.16),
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

function pot(c: Ctx, p: XY, z: number, col: RGB, k = 1, seg = 8): void {
  revolve(c.mesh, p[0], p[1], z, [[0.12 * k, 0], [0.2 * k, 0.15 * k], [0.16 * k, 0.32 * k], [0.1 * k, 0.38 * k], [0, 0.38 * k]], col, seg);
}

/** Regional kiln placed solidly on the left yard bay. */
function drawKiln(c: Ctx, F: ReturnType<typeof frameOf>, s: StyleIdentity, pal: Pal, arch: ArchStyle, near: boolean): void {
  const { L, D } = F;
  const ks = -L * 0.24, kd = D * 0.52;
  const kp = F.at(ks, kd);
  const kr = clamp(Math.min(L * 0.14, D * 0.34), 0.9, 1.28);
  const seg = near ? 12 : 8;
  const iron = rgb(TOWN_COLORS.iron[0]);

  if (arch === "russian") {
    // Weathered lime-plastered beehive brick kiln with muted brick firebox & dark forged iron spark hood (дымник).
    const lime = rgb("#cfc8ba");
    const ironCap = rgb("#404447");
    revolve(c.mesh, kp[0], kp[1], 0, [[kr, 0], [kr, 0.55], [kr * 0.92, kr * 0.95], [kr * 0.48, kr * 1.4], [0, kr * 1.65]], lime, seg);
    if (near) revolve(c.mesh, kp[0], kp[1], 0.55, [[kr + 0.04, 0], [kr + 0.04, 0.1], [0, 0.1]], ironCap, seg);
    slabIn(c, F, ks - 0.35, ks + 0.35, kd - kr - 0.2, kd - kr * 0.4, 0, 0.72, pal.clay, shade(pal.clay, 0.75), PATTERN.masonry);
    const chimTop = kr * 1.65 + 0.65;
    prism(c.mesh, square(kp[0], kp[1], 0.58), kr * 1.28, chimTop, pal.clay, shade(pal.clay, 0.45), PATTERN.masonry);
    closedLocalBox(hOrC(c), kp[0] - 0.44, kp[1] - 0.44, kp[0] + 0.44, kp[1] + 0.44, chimTop + 0.26, chimTop + 0.34, ironCap, ironCap);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      prism(c.mesh, square(kp[0] + sx * 0.22, kp[1] + sy * 0.22, 0.06), chimTop, chimTop + 0.3, ironCap, ironCap);
    }
    pyramid(c.mesh, square(kp[0], kp[1], 0.88), chimTop + 0.34, 0.36, ironCap);
    if (!suppressesSmoke(s)) c.mesh.emit(kp[0], kp[1], chimTop + 0.24);
  } else if (arch === "nordic") {
    // Heavy fieldstone cylindrical bottle-kiln with thick masonry firebox & iron chimney cap.
    revolve(c.mesh, kp[0], kp[1], 0, [[kr, 0], [kr * 0.96, 1.05], [kr * 0.52, 1.85], [kr * 0.38, 2.38], [0, 2.38]], pal.stone, seg);
    slabIn(c, F, ks - 0.36, ks + 0.36, kd - kr - 0.24, kd - kr * 0.4, 0, 0.75, shade(pal.stone, 0.78), pal.stone, PATTERN.masonry);
    revolve(c.mesh, kp[0], kp[1], 2.28, [[kr * 0.48, 0], [kr * 0.48, 0.14], [0, 0.14]], shade(iron, 0.9), seg);
    if (!suppressesSmoke(s)) c.mesh.emit(kp[0], kp[1], 2.42);
  } else if (arch === "timberframe") {
    // Classic tapered brick bottle-kiln belted by dark iron tension hoops.
    revolve(c.mesh, kp[0], kp[1], 0, [[kr, 0], [kr * 0.94, 0.95], [kr * 0.58, 1.75], [kr * 0.34, 2.55], [0, 2.55]], pal.clay, seg);
    if (near) {
      for (const hz of [0.55, 1.15]) {
        const hr = hz < 1 ? kr * 0.98 : kr * 0.82;
        revolve(c.mesh, kp[0], kp[1], hz, [[hr + 0.04, 0], [hr + 0.04, 0.08], [0, 0.08]], iron, seg);
      }
    }
    slabIn(c, F, ks - 0.36, ks + 0.36, kd - kr - 0.24, kd - kr * 0.4, 0, 0.74, shade(pal.clay, 0.75), pal.clay, PATTERN.masonry);
    revolve(c.mesh, kp[0], kp[1], 2.46, [[kr * 0.44, 0], [kr * 0.44, 0.16], [0, 0.16]], shade(pal.clay, 0.7), seg);
    if (!suppressesSmoke(s)) c.mesh.emit(kp[0], kp[1], 2.62);
  } else if (arch === "pagoda") {
    // Authentic East Asian multi-chamber climbing dragon-kiln ("longyao") stepping upward with end flue.
    const k0 = ks - kr * 1.1, k1 = ks + kr * 0.9;
    const steps = 3;
    for (let i = 0; i < steps; i++) {
      const f0 = i / steps, f1 = (i + 1) / steps;
      const sa = k0 + (k1 - k0) * f0, sb = k0 + (k1 - k0) * f1;
      const kh = 0.95 + i * 0.34;
      slabIn(c, F, sa, sb, kd - 0.62, kd + 0.62, 0, kh * 0.62, shade(pal.clay, 0.92 + i * 0.05), pal.clay, PATTERN.masonry);
      // Vaulted barrel ridge cap over each chamber.
      const ca = F.at((sa + sb) / 2, kd);
      revolve(c.mesh, ca[0], ca[1], kh * 0.56, [[0.62, 0], [0.56, kh * 0.28], [0.28, kh * 0.5], [0, kh * 0.54]], shade(pal.clay, 0.85 + i * 0.05), near ? 10 : 6);
      if (near && i < steps - 1) {
        slabIn(c, F, sa + 0.22, sa + 0.44, kd - 0.68, kd - 0.56, 0, 0.52, shade(pal.dark, 0.7), pal.dark);
      }
    }
    const flue = F.at(k1 - 0.18, kd);
    prism(c.mesh, square(flue[0], flue[1], 0.52), 0, 2.52, shade(pal.stone, 0.78), shade(pal.stone, 0.4), PATTERN.masonry);
    closedLocalBox(c.mesh, flue[0] - 0.36, flue[1] - 0.36, flue[0] + 0.36, flue[1] + 0.36, 2.42, 2.56, pal.accent, pal.roof);
    if (!suppressesSmoke(s)) c.mesh.emit(flue[0], flue[1], 2.56);
  } else if (arch === "stilt") {
    // Open-pit bamboo-and-thatch firing clamp shade canopy (no smoke).
    const pCol = shade(pal.wood, 0.76);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const pp = F.at(ks + sx * 1.15, kd + sy * 0.95);
      cylinder(c.mesh, [pp[0], pp[1], 0], [pp[0], pp[1], 1.98], 0.08, pCol, pCol, 5);
    }
    // Pit ring of stones + stacked unglazed clay pots inside the firing pit.
    revolve(c.mesh, kp[0], kp[1], 0, [[0.92, 0], [0.92, 0.24], [0.68, 0.24], [0.68, 0.06], [0, 0.06]], shade(pal.stone, 0.8), near ? 10 : 6);
    pot(c, kp, 0.06, shade(pal.clay, 0.88), 1.35, 6);
    if (near) {
      pot(c, F.at(ks - 0.36, kd + 0.2), 0.06, shade(pal.clay, 0.72), 1.0, 6);
      pot(c, F.at(ks + 0.36, kd - 0.16), 0.06, pal.clay, 1.05, 6);
    }
    // Gabled thatch shade canopy hovering above the pit kiln.
    closedSlabIn(c, F, ks - 1.32, ks + 1.32, kd - 1.12, kd + 1.12, 1.92, 2.08, pal.roof, shade(pal.roof, 1.08));
    pyramid(c.mesh, ccw([F.at(ks - 1.36, kd - 1.16), F.at(ks + 1.36, kd - 1.16), F.at(ks + 1.36, kd + 1.16), F.at(ks - 1.36, kd + 1.16)]), 2.08, 0.78, pal.roof);
  } else if (arch === "courtyard") {
    // Mudbrick domed updraft kiln with stepped firing wall & turquoise vent ring (no smoke).
    revolve(c.mesh, kp[0], kp[1], 0, [[kr, 0], [kr, 0.6], [kr * 0.86, kr * 1.1], [kr * 0.42, kr * 1.52], [kr * 0.3, kr * 1.66], [0, kr * 1.66]], shade(pal.wall, 0.94), seg);
    revolve(c.mesh, kp[0], kp[1], kr * 1.52, [[kr * 0.36, 0], [kr * 0.36, 0.12], [0, 0.12]], pal.accent, seg);
    slabIn(c, F, ks - 0.38, ks + 0.38, kd - kr - 0.22, kd - kr * 0.3, 0, 0.72, shade(pal.wall, 0.82), pal.accent);
  } else if (arch === "sahel") {
    // Sahelian adobe beehive clamp kiln ringed with clay collars & ash mound (no smoke).
    revolve(c.mesh, kp[0], kp[1], 0, [[kr, 0], [kr * 0.92, 0.52], [kr * 0.68, 1.12], [kr * 0.34, 1.48], [0, 1.56]], shade(pal.wall, 0.9), seg);
    if (near) {
      revolve(c.mesh, kp[0], kp[1], 0.58, [[kr * 0.94, 0], [kr * 0.94, 0.12], [0, 0.12]], shade(pal.roof, 1.1), seg);
      const a = F.at(ks - kr * 0.9, kd), b = F.at(ks + kr * 0.9, kd);
      cylinder(c.mesh, [a[0], a[1], 0.92], [b[0], b[1], 0.92], 0.045, pal.accent, pal.accent, 4);
    }
    slabIn(c, F, ks - 0.34, ks + 0.34, kd - kr - 0.18, kd - kr * 0.35, 0, 0.66, shade(pal.roof, 0.82), pal.wall);
  } else if (arch === "rondavel") {
    // Low circular bonfire pit-kiln with ceramic vessels under a thatched umbrella shade (no smoke).
    revolve(c.mesh, kp[0], kp[1], 0, [[0.98, 0], [0.98, 0.28], [0.72, 0.28], [0.72, 0.06], [0, 0.06]], shade(pal.clay, 0.78), seg);
    pot(c, kp, 0.06, pal.clay, 1.45, 7);
    if (near) {
      pot(c, F.at(ks - 0.38, kd + 0.22), 0.06, shade(pal.clay, 0.82), 1.05, 6);
      pot(c, F.at(ks + 0.38, kd - 0.16), 0.06, shade(pal.clay, 1.1), 1.1, 6);
    }
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      const px = kp[0] + Math.cos(a) * 1.12, py = kp[1] + Math.sin(a) * 1.12;
      cylinder(c.mesh, [px, py, 0], [px, py, 1.98], 0.075, pal.wood, pal.wood, 5);
    }
    conicalThatchRoof(c.mesh, kp[0], kp[1], 1.56, 1.92, 1.05, pal.roof, pal.accent, near ? 12 : 8);
  } else {
    // terrace: dressed-stone cross-draft hillside kiln stepping up to a square stone flue.
    slabIn(c, F, ks - 1.1, ks + 1.05, kd - 0.82, kd + 0.82, 0, 0.92, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
    slabIn(c, F, ks - 0.82, ks + 0.82, kd - 0.68, kd + 0.68, 0.92, 1.48, shade(pal.stone, 0.95), pal.accent, PATTERN.masonry);
    const chim = F.at(ks - 0.42, kd);
    prism(c.mesh, square(chim[0], chim[1], 0.62), 1.4, 2.75, pal.stone, shade(pal.stone, 0.42), PATTERN.masonry);
    closedLocalBox(c.mesh, chim[0] - 0.42, chim[1] - 0.42, chim[0] + 0.42, chim[1] + 0.42, 2.66, 2.82, pal.accent, pal.roof);
    if (!suppressesSmoke(s)) c.mesh.emit(chim[0], chim[1], 2.82);
  }
}

const hOrC = (c: Ctx): Mesh => c.mesh;

/** Covered drying shelves stocked with freshly turned pots & floor jars. */
function drawDryingRack(c: Ctx, F: ReturnType<typeof frameOf>, pal: Pal, arch: ArchStyle, near: boolean): void {
  const { L, D } = F;
  const s0 = L * 0.06, s1 = L * 0.34, dm = D * 0.56;
  const postCol = arch === "terrace" ? pal.stone : arch === "pagoda" ? pal.accent : pal.wood;
  const shelfCol = arch === "courtyard" || arch === "sahel" ? shade(pal.wall, 0.88) : pick(c, TOWN_COLORS.planks);
  const hTop = 1.65;

  // Four corner shelf posts grounded solidly at z=0.
  for (const s of [s0, s1]) for (const d of [dm - 0.34, dm + 0.34]) {
    const p = F.at(s, d);
    prism(c.mesh, square(p[0], p[1], arch === "terrace" ? 0.16 : 0.11), 0, hTop + 0.04, postCol, postCol);
  }
  // Two horizontal plank drying shelves.
  for (const z of [0.68, 1.24]) {
    closedSlabIn(c, F, s0 - 0.05, s1 + 0.05, dm - 0.38, dm + 0.38, z, z + 0.08, shelfCol, shade(shelfCol, 1.1));
  }
  // Slanted protective rain/sun cap over the drying pots (closed soffit!).
  closedSlabIn(c, F, s0 - 0.18, s1 + 0.18, dm - 0.52, dm + 0.52, hTop, hTop + 0.14, pal.roof, shade(pal.roof, 1.08));

  const potCol = arch === "pagoda" ? rgb("#7d9d8b") : arch === "courtyard" ? rgb("#e2cfa8") : pal.clay;
  for (const f of [0.22, 0.5, 0.78]) {
    const sp = s0 + (s1 - s0) * f;
    pot(c, F.at(sp, dm), 0.76, potCol, 0.92, near ? 8 : 5);
    if (near) pot(c, F.at(sp, dm), 1.32, shade(potCol, 1.08), 0.78, 7);
  }
  // Large finished floor amphorae on the right apron.
  for (const [fs, fd, k] of [[0.41, 0.34, 1.35], [0.43, 0.72, 1.45]] as const) {
    pot(c, F.at(L * fs, D * fd), 0, shade(potCol, 0.94), k, near ? 8 : 5);
  }
}

export function buildCulturalPottery(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const pal = paletteFor(c, s);
  const { house, yard, street } = splitLot(c, 0.5);
  const h = part(c, house);
  const F = frameOf(yard, street);
  const eaves = clamp(c.height * 0.66, 2.7, 3.4);
  const wid = Math.min(h.hw, h.hl) * 2;
  const rise = clamp(wid * (arch === "nordic" || arch === "russian" ? 0.5 : 0.36), 1.3, 2.4);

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
    drawEavesRoof(h, roof, eaves, 0.48, pal.roof);
    const rZ = eaves + rise;
    cylinder(h.mesh, [h.cu - h.hl - 0.6, h.cv, rZ + 0.08], [h.cu + h.hl + 0.6, h.cv, rZ + 0.08], 0.12, pal.dark, pal.dark, 6);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.48);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.48);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.48, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.085, pal.dark, pal.dark, 5);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.48, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.08], 0.085, pal.dark, pal.dark, 5);
      }
    }
  } else if (arch === "nordic") {
    const roof = shiftRoof(roofOf("gable", h.hl, h.hw, rise * 1.1), h.cu, h.cv);
    const pat = s.cultureId === "culture.north" ? PATTERN.boards : PATTERN.cabin;
    drawPlinth(h.mesh, h.uv, 0.42, pal.stone);
    band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, pat, eaves, h.door, pat + GATE, 0.42);
    const tails = offsetRing(h.uv, 0.12);
    if (tails) roofSafePosts(h.mesh, tails, eaves, roof, pal.accent, 0.26, 0.42);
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
    drawEavesRoof(h, roof, eaves, 0.46, pal.roof);
    const rZ = eaves + rise * 1.1;
    cylinder(h.mesh, [h.cu - h.hl - 0.56, h.cv, rZ + 0.07], [h.cu + h.hl + 0.56, h.cv, rZ + 0.07], 0.1, pal.accent, pal.accent, 5);
    if (near) {
      const eaveOutZ = eaves + roof.rise(h.cu, h.cv + h.hw + 0.46);
      for (const sd of [-1, 1]) {
        const gx = h.cu + sd * (h.hl + 0.46);
        cylinder(h.mesh, [gx, h.cv - h.hw - 0.46, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.07], 0.08, pal.accent, pal.accent, 4);
        cylinder(h.mesh, [gx, h.cv + h.hw + 0.46, eaveOutZ - 0.02], [gx, h.cv, rZ + 0.07], 0.08, pal.accent, pal.accent, 4);
      }
    }
  } else if (arch === "timberframe") {
    const splitZ = eaves * 0.52;
    const roof = shiftRoof(roofOf("gambrel", h.hl, h.hw, rise * 1.08), h.cu, h.cv);
    const groundUv = offsetRing(h.uv, -0.18) ?? h.uv;
    drawPlinth(h.mesh, groundUv, 0.36, pal.stone);
    band(h.mesh, groundUv, splitZ, planeRoof([]), 0, null, shade(pal.stone, 0.96), PATTERN.masonry, splitZ, h.door, PATTERN.masonry + GATE, 0.36);
    band(h.mesh, h.uv, eaves, roof, 0, null, pal.wall, PATTERN.plain, eaves, -1, PATTERN.plain, splitZ);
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
        for (const u of [-hw, 0, hw]) sp.slab(u - 0.07, u + 0.07, 0, 0.07, splitZ, zFrameTop, pal.accent);
        const wz0 = splitZ + 0.22, wz1 = zFrameTop - 0.2;
        if (wz1 > wz0 + 0.36 && hw > 0.75) {
          for (const u of [-hw * 0.5, hw * 0.5]) {
            drawWindow3D(sp, u, wz0, wz1, Math.min(0.36, hw * 0.28), pal.accent, glassCol, shade(pal.accent, 0.9));
          }
        }
      }
    }
    drawEavesRoof(h, roof, eaves, 0.34, pal.roof);
  } else if (arch === "pagoda") {
    drawPlinth(h.mesh, h.uv, 0.42, pal.stone);
    band(h.mesh, h.uv, eaves, planeRoof([]), 0, null, pal.wall, PATTERN.plain, eaves, h.door, PATTERN.plain + GATE, 0.42);
    if (near) {
      for (let i = 0; i < 4; i++) {
        const sp = edgeSpace(h.mesh, h.uv, i);
        const hw = sp.e.len / 2 - 0.05;
        sp.slab(-hw, hw, 0, 0.08, eaves - 0.18, eaves, pal.accent);
        for (const u of [-hw, 0, hw]) {
          if (i === h.door && u === 0) continue;
          sp.slab(u - 0.08, u + 0.08, 0, 0.08, 0.42, eaves, pal.accent);
        }
      }
    }
    const riseP = clamp(wid * 0.38, 1.35, 2.3);
    const oh = 0.72;
    const tWall = oh / (Math.min(h.hl, h.hw) + oh);
    const drop = clamp(riseP * Math.pow(tWall, 1.55) + 0.06, 0.08, 0.58);
    curvedHipRoof(h.mesh, h.cu, h.cv, h.hl, h.hw, eaves - drop, riseP, oh, 0.48, pal.roof, pal.accent, near);
  } else if (arch === "stilt") {
    const deckZ = 0.78;
    const wallTop = deckZ + 2.08;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      cylinder(h.mesh, [h.cu + sx * (h.hl - 0.3), h.cv + sy * (h.hw - 0.3), 0], [h.cu + sx * (h.hl - 0.3), h.cv + sy * (h.hw - 0.3), deckZ], 0.12, shade(pal.wood, 0.7), pal.wood, 5);
    }
    closedLocalBox(h.mesh, h.cu - h.hl, h.cv - h.hw, h.cu + h.hl, h.cv + h.hw, deckZ - 0.14, deckZ, pal.dark, shade(pal.wood, 1.05));
    band(h.mesh, h.uv, wallTop, planeRoof([]), 0, null, pal.wall, PATTERN.boards, wallTop, h.door, PATTERN.boards + GATE, deckZ);
    const dsp = edgeSpace(h.mesh, h.uv, h.door);
    dsp.slab(-0.9, 0.9, 0, 0.48, 0, deckZ * 0.55, shade(pal.wood, 0.8), shade(pal.wood, 1.05));
    saddleThatchRoof(h.mesh, h.cu, h.cv, h.hl, h.hw, wallTop - 0.05, clamp(wid * 0.44, 1.6, 2.45), 0.72, 0.48, pal.roof, pal.accent, near);
  } else if (arch === "courtyard") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.86);
    const flat = planeRoof([]);
    band(h.mesh, h.uv, eaves, flat, 0, null, pal.wall, PATTERN.plain, eaves, h.door, PATTERN.plain + GATE, 0);
    roofSurface(h.mesh, h.tris, eaves, flat, shade(pal.roof, 0.95), NOFAC);
    steppedMerlons(h.mesh, h.uv, eaves, 0.36, 0.38, pal.wall, shade(pal.roof, 1.08));
    if (near) {
      const sp = edgeSpace(h.mesh, h.uv, h.door);
      sp.slab(-sp.e.len / 2 + 0.1, sp.e.len / 2 - 0.1, 0, 0.08, eaves - 0.3, eaves - 0.12, pal.accent);
    }
  } else if (arch === "sahel") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.84);
    const flat = planeRoof([]);
    const eavesS = clamp(c.height * 0.72, 3.0, 3.75);
    band(h.mesh, h.uv, eavesS, flat, 0, null, pal.wall, PATTERN.plain, eavesS, h.door, PATTERN.plain + GATE, 0);
    roofSurface(h.mesh, h.tris, eavesS, flat, shade(pal.roof, 0.9), NOFAC);
    const topCap = shade(pal.wall, 1.12);
    for (const [vx, vy] of h.uv) {
      prism(h.mesh, square(vx, vy, 0.68), 0, eavesS * 0.56, shade(pal.wall, 0.93), topCap);
      prism(h.mesh, square(vx, vy, 0.52), eavesS * 0.56, eavesS + 0.46, pal.wall, topCap);
      revolve(h.mesh, vx, vy, eavesS + 0.4, [[0.26, 0], [0.16, 0.6], [0, 1.1]], shade(pal.roof, 1.12), 6);
    }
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
  } else if (arch === "rondavel") {
    h.mesh.m.plinthEarth = true;
    h.mesh.m.plinthColor = shade(pal.wall, 0.86);
    const rDrum = Math.min(h.hl, h.hw) * 0.84;
    const wallH = 2.6;
    const coneH = clamp(rDrum * 1.12, 1.9, 2.55);
    revolve(h.mesh, h.cu, h.cv, 0, [[rDrum + 0.25, 0], [rDrum + 0.25, 0.24], [0, 0.24]], shade(pal.wall, 0.84), near ? 16 : 10);
    revolve(h.mesh, h.cu, h.cv, 0.24, [[rDrum, 0], [rDrum, 0.78]], pal.accent, near ? 16 : 10);
    revolve(h.mesh, h.cu, h.cv, 1.02, [[rDrum - 0.02, 0], [rDrum - 0.02, wallH - 1.02]], pal.wall, near ? 16 : 10);
    const dsp = edgeSpace(h.mesh, h.uv, h.door);
    const dAt = dsp.point(0, -h.hw + rDrum * 0.85);
    prism(h.mesh, square(dAt[0], dAt[1], 1.15), 0.24, 1.95, shade(pal.wood, 0.4), pal.accent);
    conicalThatchRoof(h.mesh, h.cu, h.cv, rDrum + 0.65, wallH - 0.06, coneH, pal.roof, pal.accent, near ? 14 : 10);
  } else {
    const step1 = 0.36, step2 = 0.64;
    drawPlinth(h.mesh, h.uv, step1, pal.stone, PATTERN.masonry);
    roofSurface(h.mesh, h.tris, step1, planeRoof([]), shade(pal.stone, 1.12), NOFAC);
    const inner = offsetRing(h.uv, -0.22) ?? h.uv;
    band(h.mesh, inner, step2, planeRoof([]), 0, null, shade(pal.stone, 1.08), PATTERN.masonry, step2, -1, PATTERN.masonry, 0);
    const tRise = clamp(wid * 0.34, 1.25, 2.0);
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
  }

  drawKiln(c, F, s, pal, arch, near);
  drawDryingRack(c, F, pal, arch, near);
  void rect;
}
