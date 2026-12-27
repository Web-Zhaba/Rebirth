// Nine deeply crafted cultural-climatic architectural grammars built on the existing lot footprint.
// Handles real-world OSM complex foundations (L/U/T/trapezoids/polygons) cleanly with concave-safe slabs,
// polygon-faithful curved roofs, interior pole-of-inaccessibility towers, and packed compound huts.
import { edgeFrame, frontEdge } from "../buildings/facade";
import type { ArchStyle, StyleIdentity } from "../sim/cultureCatalog";
import { TOWN_COLORS } from "../ui/palette";
import {
  archBay,
  bochkaRoof,
  boxFitsInRing,
  conicalThatchRoof,
  curvedHipRoof,
  curvedPolygonRoof,
  deepestPoint,
  drawWindow3D,
  drawWindowFrame,
  edgeDistance,
  edgeRoofMinZ,
  edgeSpace,
  edgeStair,
  insetRectFor,
  isNearRect,
  localBox,
  miniGable,
  packRondavelsInRing,
  polySlab,
  saddleThatchRoof,
  safeCornerZ,
  steppedMerlons,
  windcatcher,
  windowLayoutFor,
  type EdgeSpace,
} from "./culturalRoofs";
import {
  DOOR,
  GATE,
  NOFAC,
  PATTERN,
  ROOF_FAC,
  band,
  clamp,
  cylinder,
  offsetRing,
  planeRoof,
  pointInRing,
  prism,
  pyramid,
  revolve,
  rgb,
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
} from "./modelGeometry";
import type { Body, Ctx, EntryOpts } from "./townKit";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

const NO_SMOKE_ARCH = new Set<ArchStyle>(["stilt", "courtyard", "sahel", "rondavel"]);

export const cultureSuppressesChimney = (s?: StyleIdentity | null): boolean =>
  !!s && (s.climate === "dry-hot" || s.climate === "humid-hot" || NO_SMOKE_ARCH.has(s.token.arch));

/** Keeps rich cultural pigments crisp while letting paid materials and climate shift tone naturally. */
function paletteFor(c: Ctx, s: StyleIdentity): { wall: RGB; roof: RGB; accent: RGB; dark: RGB; wood: RGB; stone: RGB } {
  const { climate, materialProfileId: m, token: t } = s;
  const matWall = rgb(m === "brick" ? "#b36f54" : m === "stone" ? "#aba394" : m === "earth" ? "#cca982" : "#9c7c57");
  const baseWall = mixRgb(matWall, rgb(t.wall), 0.78);
  const climWall =
    climate === "dry-hot"
      ? mixRgb(baseWall, rgb("#efe3c8"), 0.14)
      : climate === "cold"
        ? shade(baseWall, 0.94)
        : baseWall;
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

function drawEavesRoof(c: Ctx, roof: Roof, eaves: number, overhang: number, col: RGB): void {
  const ring = overhang > 0 ? offsetRing(c.uv, overhang) : null;
  const tris = ring ? triangulate(ring) : null;
  if (ring && tris) {
    roofSurface(c.mesh, tris, eaves, roof, col, ROOF_FAC);
    band(c.mesh, ring, eaves, roof, 0, -0.18, shade(col, 0.62), PATTERN.plain, 0);
  } else {
    roofSurface(c.mesh, c.tris, eaves, roof, col, ROOF_FAC);
  }
}

/** Places a rooftop era crown safely inside any polygon (using deepestPoint on concave shapes). */
function drawEraCrown(
  c: Ctx,
  roof: Roof,
  eaves: number,
  s: StyleIdentity,
  pal: ReturnType<typeof paletteFor>,
  opts?: { skipCrown?: boolean; lightUv?: readonly XY[]; lightDoor?: number; skipLights?: boolean; at?: XY; crownZ?: number; maxHalf?: XY },
): void {
  if (!opts?.skipCrown && (s.role === "civic" || s.role === "industry" || s.role === "work") && s.eraBand >= 3 && Math.min(c.hw, c.hl) > 1.65) {
    const dp = opts?.at ? { x: opts.at[0], y: opts.at[1], dist: Math.max(opts.maxHalf?.[0] ?? 0.8, opts.maxHalf?.[1] ?? 0.8, 0.8) } : deepestPoint(c.uv, [c.cu, c.cv]);
    const w = opts?.maxHalf ? clamp(Math.min(c.hw * 0.24, opts.maxHalf[1]), 0.36, opts.maxHalf[1]) : clamp(Math.min(c.hw * 0.24, dp.dist * 0.42), 0.45, 1.0);
    const l = opts?.maxHalf ? clamp(Math.min(c.hl * 0.30, opts.maxHalf[0]), 0.42, opts.maxHalf[0]) : clamp(Math.min(c.hl * 0.30, dp.dist * 0.52), 0.6, 1.6);
    if (opts?.at || (dp.dist >= 0.8 && boxFitsInRing(dp.x, dp.y, l, w, c.uv, 0.1))) {
      const pts: XY[] = [[dp.x - l, dp.y - w], [dp.x + l, dp.y - w], [dp.x + l, dp.y + w], [dp.x - l, dp.y + w]];
      const baseEaves = opts?.crownZ ?? eaves;
      const z = baseEaves + roof.rise(dp.x, dp.y);
      const zBot = Math.min(z - 0.5, baseEaves + Math.min(...pts.map(([x, y]) => roof.rise(x, y))) - 0.15);
      const dark = shade(pal.wall, 0.62);
      if (s.eraBand === 3) {
        prism(c.mesh, pts, zBot, z + 0.55, dark, pal.accent);
        prism(c.mesh, pts, z + 0.55, z + 0.72, pal.accent, shade(pal.accent, 1.15));
      } else {
        prism(c.mesh, pts, zBot, z + 0.78, dark, dark);
        const H = (p: XY): P3 => [...p, z + 0.8 + (p[1] - dp.y + w) * 0.26];
        c.mesh.flat(H(pts[0]), H(pts[1]), H(pts[2]), pal.accent);
        c.mesh.flat(H(pts[0]), H(pts[2]), H(pts[3]), pal.accent);
        for (let j = 0; j < 4; j++) {
          const k = (j + 1) % 4;
          const u = H(pts[j]), v = H(pts[k]);
          c.mesh.flat([...pts[j], z + 0.76], [...pts[k], z + 0.76], v, dark);
          c.mesh.flat([...pts[j], z + 0.76], v, u, dark);
        }
      }
    }
  }
  const lightUv = opts?.lightUv ?? c.uv;
  const lightDoor = opts?.lightDoor ?? c.door;
  if (!opts?.skipLights && s.eraBand === 5 && c.opts.lod !== "far" && lightDoor >= 0) {
    const sp = edgeSpace(c.mesh, lightUv, lightDoor);
    if (sp.e.len > 3.2) {
      const top = Math.min(eaves - 0.3, 2.9);
      for (const u of [-1.18, 1.18]) {
        sp.slab(u - 0.14, u + 0.14, 0.04, 0.26, top - 0.34, top - 0.1, rgb("#f0d18c"), pal.dark);
        sp.slab(u - 0.06, u + 0.06, 0.0, 0.28, top - 0.1, top - 0.02, pal.dark, pal.dark);
      }
    }
  }
}

function drawDoorTrim(basePat: number, b: Body): number {
  const kind = b.doorPat - b.pat;
  if (kind === GATE) return basePat + GATE;
  if (kind === DOOR) return basePat + DOOR;
  return basePat;
}

function drawCoreBand(
  mesh: Mesh,
  coreUv: readonly XY[],
  eaves: number,
  roof: Roof,
  wall: RGB,
  pat: number,
  doorIdx: number,
  doorPat: number,
  floor = 0,
): void {
  band(mesh, coreUv, eaves, roof, 0, null, wall, pat, eaves, doorIdx, doorPat, floor);
}

/** Compat helper returning styled Body parameters (used by fallback callers). */
export function cultureBody(c: Ctx, b: Body, s: StyleIdentity): Body {
  const pal = paletteFor(c, s);
  const arch = s.token.arch;
  const dry = s.climate === "dry-hot";
  const cold = s.climate === "cold";
  const wet = s.climate === "humid-hot";
  const roof =
    arch === "courtyard" && s.cultureId !== "culture.straits"
      ? "flat"
      : arch === "sahel"
        ? "flat"
        : arch === "timberframe"
          ? "gambrel"
          : arch === "nordic" || arch === "russian"
            ? "gable"
            : s.token.crown;
  const pitch = arch === "nordic" || arch === "russian" ? 0.56 : arch === "stilt" ? 0.54 : arch === "timberframe" ? 0.48 : cold ? 0.5 : wet ? 0.42 : 0.34;
  const pat =
    arch === "russian"
      ? PATTERN.cabin
      : arch === "nordic"
        ? s.cultureId === "culture.north"
          ? PATTERN.boards
          : PATTERN.cabin
        : arch === "stilt"
          ? PATTERN.boards
          : arch === "timberframe" || arch === "pagoda" || arch === "terrace"
            ? PATTERN.house
            : PATTERN.plain;
  return {
    ...b,
    roof,
    rise: roof === "flat" ? 0 : clamp(Math.min(c.hw, c.hl) * 2 * pitch, 1.1, 4.6),
    overhang: arch === "pagoda" || arch === "stilt" ? 0.95 : arch === "nordic" || arch === "russian" ? 0.62 : dry ? 0.14 : 0.42,
    wall: pal.wall,
    roofC: pal.roof,
    pat,
    doorPat: drawDoorTrim(pat, b),
    plinth: arch !== "stilt" && arch !== "sahel" && s.materialProfileId !== "earth" && (arch === "russian" || arch === "nordic" || arch === "terrace" || arch === "timberframe" || b.plinth),
    noStep: true,
  };
}

/** Shared concave-safe stone/wood base plinth around any polygon ring. */
function drawBasePlinth(mesh: Mesh, uv: readonly XY[], h: number, col: RGB, pat: number = PATTERN.masonry): void {
  const outer = offsetRing(uv, 0.08);
  if (!outer) return;
  if (!mesh.m.plinthColor) mesh.m.plinthColor = col;
  band(mesh, outer, h, planeRoof([]), 0, null, col, pat, h);
  for (let i = 0; i < uv.length; i++) {
    const j = (i + 1) % uv.length;
    mesh.flat([uv[i][0], uv[i][1], h], [uv[j][0], uv[j][1], h], [outer[j][0], outer[j][1], h], shade(col, 1.14));
    mesh.flat([uv[i][0], uv[i][1], h], [outer[j][0], outer[j][1], h], [outer[i][0], outer[i][1], h], shade(col, 1.14));
  }
}

/** Corner posts capped individually beneath a sloping roof so log tails never poke through overhanging eaves. */
function roofSafeCornerPosts(mesh: Mesh, uv: readonly XY[], eaves: number, roof: Roof, col: RGB, side: number, z0: number): void {
  const inner = offsetRing(uv, -0.15) ?? uv;
  const n = uv.length;
  for (let i = 0; i < n; i++) {
    const p = uv[(i + n - 1) % n], c = uv[i], q = uv[(i + 1) % n];
    const a1 = Math.atan2(c[1] - p[1], c[0] - p[0]), a2 = Math.atan2(q[1] - c[1], q[0] - c[0]);
    let turn = Math.abs(a2 - a1);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    if (turn < 0.4) continue;
    const z1 = Math.min(eaves - 0.08, safeCornerZ(roof, eaves, inner[i][0], inner[i][1], side * 0.5) - 0.06);
    if (z1 > z0 + 0.1) prism(mesh, square(inner[i][0], inner[i][1], side), z0, z1, col, col);
  }
}

/** Draw dark timber framing (posts, horizontal beams, optional X-braces) along an edge face. */
function frameHalfTimber(sp: EdgeSpace, z0: number, z1: number, col: RGB, vOut: number, bays: number, near: boolean, xBrace: boolean): void {
  if (sp.e.len < 1.1 || z1 <= z0 + 0.3) return;
  const hw = sp.e.len / 2 - 0.04;
  sp.slab(-hw, hw, vOut - 0.02, vOut + 0.08, z0, z0 + 0.14, col, col);
  sp.slab(-hw, hw, vOut - 0.02, vOut + 0.08, z1 - 0.14, z1, col, col);
  for (let i = 0; i <= bays; i++) {
    const u = -hw + (i * hw * 2) / bays;
    sp.slab(u - 0.08, u + 0.08, vOut - 0.02, vOut + 0.08, z0, z1, col, col);
    // Keep X-braces on outer bays of 3+ bay walls so narrow walls and middle bays stay open for windows.
    if (near && xBrace && bays >= 3 && i < bays && (i === 0 || i === bays - 1)) {
      const uNext = -hw + ((i + 1) * hw * 2) / bays;
      sp.beam(u, vOut + 0.05, z0 + 0.12, uNext, vOut + 0.05, z1 - 0.12, 0.05, col, 4);
      sp.beam(uNext, vOut + 0.05, z0 + 0.12, u, vOut + 0.05, z1 - 0.12, 0.05, col, 4);
    }
  }
}

function drawKubyshka(mesh: Mesh, x: number, y: number, z0: number, z1: number, col: RGB, near: boolean): void {
  const h = z1 - z0;
  if (h < 0.5) return;
  const seg = near ? 10 : 6;
  revolve(
    mesh,
    x,
    y,
    z0,
    [
      [0.14, 0], [0.14, h * 0.14], [0.11, h * 0.22],
      [0.21, h * 0.42], [0.22, h * 0.56], [0.11, h * 0.76],
      [0.14, h * 0.88], [0.16, h],
    ],
    col,
    seg,
  );
}

// =====================================================================
// 1. RUSSIAN TIMBER & WHITE-STONE ("Русский Север" — сруб, повал, тёс; "Белокаменное зодчество" — лопатки, поребрик, глава)
// =====================================================================
function buildRussian(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const isStone =
    s.materialProfileId === "stone" ||
    s.materialProfileId === "brick" ||
    (s.eraBand >= 3 && s.role === "civic");
  const near = c.opts.lod !== "far";
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const hasGate = b.doorPat - b.pat === GATE;
  const hasOpening = hasDoor || hasGate;
  const wid = Math.min(c.hl, c.hw) * 2;
  const tint = (hex: string, f = 0.30): RGB => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
  const ironDark = rgb("#404447");

  const drawChimney = (roof: Roof, eaves: number, rZ: number, shaftCol: RGB, collarCol: RGB, avoid?: { x: number; y: number; r: number }) => {
    if (cultureSuppressesChimney(s) || !hasDoor) return;
    const dp = deepestPoint(c.uv, [c.cu, c.cv]);
    const cu = rectShape ? c.cu + c.hl * 0.34 : dp.x + (avoid ? avoid.r + 0.85 : 0.45);
    const cv = rectShape ? c.cv - c.hw * 0.24 : dp.y;
    const sq = square(cu, cv, 0.74);
    if (!sq.every(([x, y]) => pointInRing(x, y, c.uv) && (!avoid || Math.hypot(x - avoid.x, y - avoid.y) > avoid.r + 0.18))) return;
    const base = eaves + Math.min(...sq.map(([x, y]) => roof.rise(x, y))) - 0.45;
    const top = Math.max(base + 1.5, rZ + 0.92);
    prism(c.mesh, sq, base, top, shaftCol, shade(shaftCol, 0.42));
    prism(c.mesh, square(cu, cv, 0.90), top - 0.26, top - 0.10, collarCol, collarCol);
    // Simple dark-iron spark hood ("дымник") on four slim iron corner posts.
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      prism(c.mesh, square(cu + sx * 0.28, cv + sy * 0.28, 0.055), top - 0.02, top + 0.36, ironDark, ironDark);
    }
    prism(c.mesh, square(cu, cv, 0.98), top + 0.32, top + 0.38, ironDark, ironDark);
    pyramid(c.mesh, square(cu, cv, 0.98), top + 0.38, 0.36, ironDark);
    c.mesh.emit(cu, cv, top + 0.38);
  };

  const drawEra5Lights = (eaves: number, dark: RGB) => {
    if (s.eraBand !== 5 || !near || c.door < 0) return;
    const sp = edgeSpace(c.mesh, c.uv, c.door);
    if (sp.e.len <= 3.2) return;
    const top = Math.min(eaves - 0.3, 2.9);
    for (const u of [-1.24, 1.24]) {
      sp.slab(u - 0.12, u + 0.12, 0.0, 0.24, top - 0.32, top - 0.08, rgb("#d8c394"), dark);
      sp.slab(u - 0.06, u + 0.06, -0.02, 0.27, top - 0.08, top, dark, dark);
    }
  };

  if (isStone) {
    // Austere whitewashed limestone ("белокаменное зодчество" — Новгород, Псков, Владимир-Суздаль).
    const lime = tint("#d6cfc0", 0.28);
    const limeTrim = tint("#cfc7b7", 0.28);
    const pilasterCol = shade(lime, 1.04);
    const rubble = tint("#7d7a72", 0.20);
    const ironRoof = tint("#484e52", 0.25);
    const verdigris = tint("#4f6d63", 0.22);
    const roofCol = s.role === "civic" && s.eraBand >= 5 ? verdigris : s.role === "civic" && s.eraBand === 4 ? mixRgb(ironRoof, verdigris, 0.45) : ironRoof;
    const glassCol = rgb("#3a4046");
    const plinthH = 0.50;
    const eaves = clamp(Math.max(b.eaves, s.role === "civic" ? 4.35 : 3.2), 3.0, 6.4);
    const pitch = s.climate === "cold" ? 0.34 : 0.30;
    const rise = clamp(wid * pitch, 1.25, 2.85);
    const roof = shiftRoof(roofOf(rectShape ? "hip" : "halfhip", c.hl, c.hw, rise), c.cu, c.cv);

    drawBasePlinth(c.mesh, c.uv, plinthH, rubble, PATTERN.masonry);
    drawCoreBand(c.mesh, c.uv, eaves, roof, lime, PATTERN.plain, c.door, drawDoorTrim(PATTERN.plain, b), plinthH);

    // Flat vertical pilasters ("лопатки"), horizontal dentil cornice belt ("поребрик") & deep-set recessed windows.
    for (let i = 0; i < c.uv.length; i++) {
      const sp = edgeSpace(c.mesh, c.uv, i);
      if (sp.e.len < 1.2) continue;
      const hw = sp.e.len / 2;
      // Continuous restrained stone cornice belt anchored into the top of every wall.
      sp.slab(-hw - 0.04, hw + 0.04, -0.02, 0.13, eaves - 0.22, eaves, limeTrim, shade(limeTrim, 1.06));
      if (near) {
        const bays = Math.max(1, Math.min(4, Math.floor((sp.e.len - 0.8) / 3.4)));
        // Corner and bay-dividing vertical pilasters ("лопатки").
        for (let k = 0; k <= bays; k++) {
          const u = -hw + 0.16 + (k * (sp.e.len - 0.32)) / bays;
          if (i === c.door && hasOpening && Math.abs(u) < (hasGate ? 1.65 : 1.25)) continue;
          sp.slab(u - 0.14, u + 0.14, -0.02, 0.09, plinthH - 0.04, eaves - 0.20, pilasterCol, limeTrim);
        }
        // Restrained stone dentil teeth ("поребрик") seated flush under the cornice.
        const dentils = Math.max(2, Math.floor((sp.e.len - 0.5) / 0.72));
        for (let k = 0; k < dentils; k++) {
          const u = -hw + 0.28 + ((k + 0.5) * (sp.e.len - 0.56)) / dentils;
          sp.slab(u - 0.12, u + 0.12, -0.02, 0.10, eaves - 0.38, eaves - 0.22, shade(limeTrim, 0.92), limeTrim);
        }
        // Deep-set narrow stone window frames & recessed dark panes.
        if (sp.e.len >= 1.55) {
          for (let k = 0; k < bays; k++) {
            const u = -hw + 0.16 + ((k + 0.5) * (sp.e.len - 0.32)) / bays;
            if (i === c.door && hasOpening && Math.abs(u) < (hasGate ? 1.85 : 1.55)) continue;
            const wz0 = plinthH + 0.95;
            const wz1 = Math.min(eaves - 0.78, wz0 + 1.28);
            if (wz1 <= wz0 + 0.45) continue;
            sp.slab(u - 0.38, u + 0.38, -0.02, 0.08, wz0 - 0.10, wz1 + 0.12, limeTrim, shade(limeTrim, 1.06));
            sp.slab(u - 0.24, u + 0.24, 0.005, 0.055, wz0, wz1, glassCol, glassCol);
            sp.slab(u - 0.44, u + 0.44, -0.02, 0.12, wz0 - 0.14, wz0 - 0.02, shade(rubble, 1.15), shade(rubble, 1.22));
          }
        }
      }
    }

    drawEavesRoof(c, roof, eaves, 0.38, roofCol);
    const rZ = eaves + roof.rise(c.cu, c.cv);
    if (rectShape) {
      const rHalf = Math.max(0.25, Math.abs(c.hl - c.hw));
      const alongU = c.hl >= c.hw;
      const a: P3 = alongU ? [c.cu - rHalf, c.cv, rZ + 0.04] : [c.cu, c.cv - rHalf, rZ + 0.04];
      const bPt: P3 = alongU ? [c.cu + rHalf, c.cv, rZ + 0.04] : [c.cu, c.cv + rHalf, rZ + 0.04];
      cylinder(c.mesh, a, bPt, 0.08, ironDark, ironDark, 5);
    }

    // Modest stone arched entrance portal ("перспективный портал") using archBay.
    if (c.door >= 0 && hasDoor) {
      const sp = edgeSpace(c.mesh, c.uv, c.door);
      addEntry({ halfWidth: 0.80, depth: 0.56, topZ: 0.28, tread: shade(rubble, 1.15), side: rubble, kind: "step" });
      if (sp.e.len >= 2.8) {
        const pTop = Math.min(eaves - 0.38, 2.95);
        const zSpring = Math.min(1.62, pTop - 0.72);
        if (pTop > 2.05) {
          // Flanking lower step cheeks clear of addEntry ([-0.80, 0.80] x [0, 0.56]) + upper threshold flush with plinthH.
          sp.slab(-1.16, -0.80, -0.06, 0.52, 0, 0.28, rubble, shade(rubble, 1.16), PATTERN.masonry);
          sp.slab(0.80, 1.16, -0.06, 0.52, 0, 0.28, rubble, shade(rubble, 1.16), PATTERN.masonry);
          sp.slab(-1.16, 1.16, -0.06, 0.34, 0.28, plinthH, rubble, shade(rubble, 1.18), PATTERN.masonry);
          for (const side of [-1, 1]) {
            sp.slab(side < 0 ? -1.16 : 0.78, side < 0 ? -0.78 : 1.16, -0.06, 0.30, plinthH - 0.02, pTop, lime, limeTrim);
            sp.slab(side < 0 ? -1.04 : 0.74, side < 0 ? -0.74 : 1.04, -0.06, 0.30, plinthH - 0.02, zSpring, limeTrim, limeTrim);
          }
          archBay(sp, 0, 0.78, 0.30, -0.06, zSpring, pTop, lime, limeTrim, false);
          // Stepped hood cornice capping the portal with closed underside.
          sp.slab(-1.26, 1.26, -0.06, 0.40, pTop - 0.04, pTop + 0.14, limeTrim, shade(limeTrim, 1.06));
          sp.slab(-1.12, 1.12, -0.06, 0.34, pTop + 0.14, pTop + 0.26, roofCol, roofCol);
        }
      }
    }

    // Secular white-stone chambers ("белокаменные палаты") keep clean hip/halfhip roofs;
    // the monumental stone drum & helmet dome sit exclusively on townhall (cultureCourt.ts).
    drawChimney(roof, eaves, rZ, limeTrim, shade(rubble, 0.95));
    drawEra5Lights(eaves, ironDark);
    return roof;
  }

  // Northern Russian wooden architecture ("Русский Север" — Кижи, подклет, обло, повал, тёс, охлупень).
  const fieldstone = tint("#7f7b72", 0.20);
  const podkletWood = tint("#6c5740", 0.24);
  const logWall = s.climate === "cold" ? tint("#7f6447", 0.24) : tint("#8c6d4d", 0.24);
  const logDark = tint("#5f4c38", 0.22);
  const postWood = tint("#6f5940", 0.22);
  const ridgeDark = tint("#4e4032", 0.18);
  const roofGrey = tint("#5c5a52", 0.22);
  const roofGreyAlt = tint("#646159", 0.22);
  const trimCream = tint("#c8b99e", 0.18);
  const chimneyCol = s.role === "industry" || s.role === "work" ? tint("#80503d", 0.20) : tint("#cfc8ba", 0.18);
  const chimneyBand = tint("#80503d", 0.20);

  const hasPodklet = (s.role === "dwelling" || s.role === "civic") && b.eaves >= 2.8;
  const plinthH = 0.38;
  // Keep podklet strictly below the PATTERN.cabin shader window sill (0.90 m) so ground-floor panes are never clipped.
  const podkletH = hasPodklet ? 0.78 : plinthH;
  const eaves = clamp(Math.max(b.eaves, hasPodklet ? 3.55 : 2.6), 2.6, 6.2);
  const pitch = s.climate === "cold" ? 0.56 : s.climate === "mountain-coast" ? 0.50 : 0.52;
  const rise = clamp(wid * pitch, 1.85, 4.35);
  const roof = shiftRoof(roofOf(rectShape ? "gable" : "halfhip", c.hl, c.hw, rise), c.cu, c.cv);

  // Heavy fieldstone/boulder foundation + dark weathered pine podklet + weathered amber-brown log walls.
  drawBasePlinth(c.mesh, c.uv, plinthH, fieldstone, PATTERN.masonry);
  if (hasPodklet) {
    band(c.mesh, c.uv, podkletH, planeRoof([]), 0, null, podkletWood, PATTERN.cabin, podkletH, -1, PATTERN.cabin, plinthH);
  }
  drawCoreBand(c.mesh, c.uv, eaves, roof, logWall, PATTERN.cabin, c.door, drawDoorTrim(PATTERN.cabin, b), podkletH);
  // Thick notched corner log tails ("в обло"), tucked safely beneath the sloping roof eaves.
  const tails = offsetRing(c.uv, 0.18);
  if (tails) roofSafeCornerPosts(c.mesh, tails, eaves, roof, logDark, 0.34, plinthH);

  // Subtle flared upper log eaves ("повал") & shader-aligned window trim ("наличники").
  if (near) {
    const wTrim = s.role === "dwelling" || s.role === "civic" ? trimCream : logDark;
    for (let i = 0; i < c.uv.length; i++) {
      const sp = edgeSpace(c.mesh, c.uv, i);
      if (sp.e.len < 1.8) continue;
      const a = sp.e.len / 2 - 0.14;
      // Tuck both corbel courses strictly under the overhanging roof slope so nothing pokes through the shingles.
      const roofAtOuter = edgeRoofMinZ(roof, eaves, sp, 0.17);
      const zPovalTop = Math.min(eaves, roofAtOuter - 0.06);
      const zPovalMid = Math.min(eaves - 0.15, zPovalTop - 0.14);
      if (zPovalTop > podkletH + 0.6) {
        sp.slab(-a, a, -0.02, 0.09, zPovalMid - 0.14, zPovalMid, shade(logWall, 0.88), logDark);
        sp.slab(-a - 0.04, a + 0.04, -0.02, 0.17, zPovalMid, zPovalTop, logDark, shade(logDark, 0.9));
      }
      // Align every 3D window frame pixel-for-pixel with PATTERN.cabin windows from townMesh.wgsl.
      const wins = windowLayoutFor(sp.e.len, eaves, PATTERN.cabin, hasDoor, i === c.door);
      for (const w of wins) {
        if (w.z0 < podkletH - 0.02 || w.z1 > zPovalMid - 0.08) continue;
        drawWindowFrame(sp, w.u, w.z0, w.z1, w.ww, wTrim);
      }
    }
  }

  // Broad overhanging steep silver-grey aspen plank roof ("самцово-слеговая" кровля из тёса).
  drawEavesRoof(c, roof, eaves, 0.68, roofGrey);
  const rZ = eaves + roof.rise(c.cu, c.cv);
  let peakZ = rZ + 0.42;

  if (rectShape) {
    const ext = c.hl + 0.88;
    const eaveOutZ = eaves + roof.rise(c.cu, c.cv + c.hw + 0.68);
    // Heavy dark carved timber ridge-log ("охлупень") resting snugly on the crest.
    cylinder(c.mesh, [c.cu - ext, c.cv, rZ + 0.06], [c.cu + ext, c.cv, rZ + 0.06], 0.14, ridgeDark, shade(ridgeDark, 0.85), 6);
    for (const side of [-1, 1]) {
      const gx = c.cu + side * (c.hl + 0.66);
      // Clean tapered weathered-timber bargeboards ("причелины") hugging the exact overhanging roof edge.
      cylinder(c.mesh, [gx, c.cv - c.hw - 0.68, eaveOutZ - 0.04], [gx, c.cv, rZ + 0.08], 0.105, ridgeDark, ridgeDark, 5);
      cylinder(c.mesh, [gx, c.cv + c.hw + 0.68, eaveOutZ - 0.04], [gx, c.cv, rZ + 0.08], 0.105, ridgeDark, ridgeDark, 5);
      // Austere dark-timber carved crest ends on the "охлупень" (NOT bright red).
      localBox(c.mesh, gx + side * 0.04 - 0.14, c.cv - 0.08, gx + side * 0.04 + 0.20 * side, c.cv + 0.08, rZ + 0.02, rZ + 0.42, ridgeDark, shade(ridgeDark, 0.9));
      if (near) {
        // Subtle purlin ends ("слеги") projecting cleanly from the gable face beneath the roof overhang.
        for (const fy of [-0.52, 0.52]) {
          const py = c.cv + fy * c.hw;
          const pz = eaves + roof.rise(c.cu, py) - 0.16;
          cylinder(c.mesh, [c.cu + side * (c.hl - 0.08), py, pz], [gx + side * 0.04, py, pz], 0.085, logDark, shade(logDark, 0.8), 6);
        }
      }
    }
  } else {
    const dp = deepestPoint(c.uv, [c.cu, c.cv]);
    const topR = eaves + roof.rise(dp.x, dp.y);
    cylinder(c.mesh, [dp.x, dp.y, topR - 0.12], [dp.x, dp.y, topR + 0.42], 0.09, ridgeDark, shade(ridgeDark, 0.85), 6);
    peakZ = topR + 0.42;
  }

  // Dignified northern porch ("крыльцо"): stout chamfered octagonal posts, knee-braces & silver-grey gable canopy.
  if (c.door >= 0 && hasDoor) {
    const sp = edgeSpace(c.mesh, c.uv, c.door);
    addEntry({ halfWidth: 0.76, depth: 0.58, topZ: 0.42, tread: shade(postWood, 1.05), side: fieldstone, kind: "porch" });
    if ((s.role === "dwelling" || s.role === "civic") && sp.e.len >= 3.4) {
      const pw = Math.min(2.18, sp.e.len * 0.36);
      const pd = 1.36;
      const deckZ = 0.56;
      const pTop = Math.min(eaves - 0.24, 2.68);
      sp.slab(-pw, pw, -0.04, pd, 0, deckZ - 0.08, fieldstone, shade(fieldstone, 1.12), PATTERN.masonry);
      sp.slab(-pw - 0.02, pw + 0.02, -0.04, pd + 0.02, deckZ - 0.08, deckZ, logDark, shade(postWood, 1.1), PATTERN.boards);
      edgeStair(sp, 0, 0.82, pd, pd + 0.72, 0, deckZ, shade(postWood, 1.1), logDark);
      const postUs = pw > 1.5 ? [-pw + 0.18, -0.96, 0.96, pw - 0.18] : [-pw + 0.18, pw - 0.18];
      for (const u of postUs) {
        const pt = sp.point(u, pd - 0.18);
        // Stout chamfered octagonal timber post with solid plinth & capital blocks (NO bulbous candy kubyshka!).
        sp.slab(u - 0.13, u + 0.13, pd - 0.31, pd - 0.05, deckZ - 0.02, deckZ + 0.18, logDark, logDark);
        cylinder(c.mesh, [pt[0], pt[1], deckZ + 0.16], [pt[0], pt[1], pTop - 0.16], 0.105, postWood, postWood, 8);
        sp.slab(u - 0.13, u + 0.13, pd - 0.31, pd - 0.05, pTop - 0.18, pTop, logDark, logDark);
        // Solid diagonal knee-braces tying each post inward to the porch wall-beam.
        if (near) {
          sp.beam(u, pd - 0.18, pTop - 0.52, u * 0.86, pd - 0.18, pTop - 0.08, 0.055, logDark, 4);
          if (Math.abs(u) >= pw - 0.35) {
            sp.beam(u, pd - 0.18, pTop - 0.52, u, pd - 0.66, pTop - 0.08, 0.055, logDark, 4);
          }
        }
      }
      // Solid header tie-beam spanning between the posts beneath the plank canopy.
      sp.slab(-pw + 0.06, pw - 0.06, pd - 0.28, pd - 0.08, pTop - 0.16, pTop + 0.02, logDark, logDark);
      if (near) {
        for (const side of [-1, 1]) {
          const uA = side * 0.96, uB = side * (pw - 0.12);
          if (Math.abs(uB - uA) > 0.22) {
            sp.slab(uA, uB, pd - 0.22, pd - 0.12, deckZ + 0.68, deckZ + 0.78, postWood, shade(postWood, 1.08));
            sp.slab(uA, uB, pd - 0.21, pd - 0.13, deckZ + 0.22, deckZ + 0.30, logDark, logDark);
          }
          sp.slab(side * (pw - 0.20), side * (pw - 0.10), -0.02, pd - 0.16, deckZ + 0.68, deckZ + 0.78, postWood, shade(postWood, 1.08));
        }
      }
      // Modest overhanging silver-grey plank gable canopy ("двускатный" навес, NO red bochka!).
      miniGable(c.mesh, sp, 0, pw, -0.02, pd, pTop, 0.96, 0.24, roofGreyAlt, logWall, ridgeDark, false);
    }
  }

  // Restrained weathered stove chimney ("печная труба") with simple dark-iron "дымник".
  drawChimney(roof, eaves, rZ, chimneyCol, chimneyBand);
  drawEra5Lights(eaves, ironDark);

  if (s.eraBand >= 4 && s.role !== "dwelling" && s.role !== "civic") {
    drawEraCrown(c, roof, eaves, s, { wall: logWall, roof: roofGrey, accent: trimCream, dark: ridgeDark, wood: postWood, stone: fieldstone });
  }
  const effRoof: Roof = { rise: (u, v) => Math.max(roof.rise(u, v), peakZ - eaves), lines: roof.lines };
  return effRoof;
}

// =====================================================================
// 2. NORDIC / TAIGA TIMBER (Falu-red / cedar boards, steep gable, drying rack, stone chimney)
// =====================================================================
function buildNordic(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const pat = s.cultureId === "culture.north" ? PATTERN.boards : PATTERN.cabin;
  const pitch = s.climate === "cold" ? 0.60 : s.climate === "mountain-coast" ? 0.54 : 0.56;
  const wid = Math.min(c.hl, c.hw) * 2;
  const eaves = clamp(b.eaves, 2.5, 6.2);
  const rise = clamp(wid * pitch, 1.9, 4.6);
  const roof = shiftRoof(roofOf(rectShape ? "gable" : "halfhip", c.hl, c.hw, rise), c.cu, c.cv);
  const plinthH = 0.44;
  drawBasePlinth(c.mesh, c.uv, plinthH, pal.stone);
  drawCoreBand(c.mesh, c.uv, eaves, roof, pal.wall, pat, c.door, drawDoorTrim(pat, b), plinthH);
  const tails = offsetRing(c.uv, 0.14);
  if (tails) roofSafeCornerPosts(c.mesh, tails, eaves, roof, shade(pal.accent, 0.9), 0.28, plinthH);
  // Windows on every Nordic dwelling/civic facade: crisp 3D windows for vertical-board walls, shader-aligned frames for logs.
  if (near) {
    const glassCol = rgb("#2b3640");
    for (let i = 0; i < c.uv.length; i++) {
      const sp = edgeSpace(c.mesh, c.uv, i);
      if (sp.e.len < 2.2) continue;
      const roofSafe = edgeRoofMinZ(roof, eaves, sp, 0.10) - 0.08;
      if (pat === PATTERN.boards) {
        const usable = sp.e.len - 1.5;
        const n = Math.max(1, Math.min(4, Math.floor(usable / 2.4) + 1));
        const span = Math.min(usable, (n - 1) * 2.4);
        const floors = roofSafe >= 5.3 ? [0.95, 3.65] : [0.95];
        for (const wz0 of floors) {
          const wz1 = Math.min(roofSafe - 0.28, wz0 + 1.08);
          if (wz1 <= wz0 + 0.45) continue;
          for (let k = 0; k < n; k++) {
            const u = n === 1 ? 0 : -span / 2 + (k * span) / (n - 1);
            if (i === c.door && hasDoor && Math.abs(u) < 1.25 && wz0 < 2.4) continue;
            drawWindow3D(sp, u, wz0, wz1, 0.42, pal.accent, glassCol, shade(pal.accent, 0.92));
          }
        }
      } else {
        const wins = windowLayoutFor(sp.e.len, eaves, pat, hasDoor, i === c.door);
        for (const w of wins) {
          if (w.z0 < plinthH + 0.05 || w.z1 > roofSafe - 0.12) continue;
          drawWindowFrame(sp, w.u, w.z0, w.z1, w.ww, pal.accent);
        }
      }
    }
  }
  drawEavesRoof(c, roof, eaves, 0.58, pal.roof);
  const rZ = eaves + roof.rise(c.cu, c.cv);
  if (rectShape) {
    const ext = c.hl + 0.68;
    const eaveOutZ = eaves + roof.rise(c.cu, c.cv + c.hw + 0.58);
    cylinder(c.mesh, [c.cu - ext, c.cv, rZ + 0.04], [c.cu + ext, c.cv, rZ + 0.04], 0.12, pal.accent, shade(pal.accent, 0.8), 6);
    for (const side of [-1, 1]) {
      const gx = c.cu + side * (c.hl + 0.58);
      // Follow the exact overhanging roof edge down to eaveOutZ so bargeboards never detach or float.
      cylinder(c.mesh, [gx, c.cv - c.hw - 0.58, eaveOutZ - 0.02], [gx, c.cv, rZ + 0.06], 0.095, pal.accent, pal.accent, 5);
      cylinder(c.mesh, [gx, c.cv + c.hw + 0.58, eaveOutZ - 0.02], [gx, c.cv, rZ + 0.06], 0.095, pal.accent, pal.accent, 5);
    }
  }
  if (c.door >= 0 && hasDoor) {
    const sp = edgeSpace(c.mesh, c.uv, c.door);
    addEntry({ halfWidth: 0.72, depth: 0.55, topZ: 0.32, tread: shade(pal.wood, 1.1), side: pal.stone, kind: "porch" });
    if ((s.role === "dwelling" || s.role === "civic") && sp.e.len >= 3.4) {
      const pw = Math.min(2.3, sp.e.len * 0.40);
      const pd = 1.24;
      const deckZ = 0.34;
      const pTop = Math.min(eaves - 0.25, 2.58);
      sp.slab(-pw, pw, 0.0, pd, 0, deckZ, shade(pal.stone, 0.92), shade(pal.wood, 1.1));
      edgeStair(sp, 0, 0.78, pd, pd + 0.58, 0, deckZ, shade(pal.wood, 1.12), shade(pal.wood, 0.75));
      const posts = pw > 1.38 ? [-pw + 0.12, -0.92, 0.92, pw - 0.12] : [-pw + 0.12, pw - 0.12];
      for (const u of posts) {
        sp.post(u, pd - 0.14, 0.09, deckZ, pTop, pal.accent);
        if (near) sp.beam(u, pd - 0.14, pTop - 0.55, u * 0.85, pd - 0.14, pTop - 0.06, 0.055, pal.accent, 4);
      }
      if (near) {
        for (const side of [-1, 1]) {
          sp.slab(side * 0.92, side * (pw - 0.1), pd - 0.18, pd - 0.08, deckZ + 0.62, deckZ + 0.72, pal.accent);
          sp.slab(side * 0.92, side * (pw - 0.1), pd - 0.18, pd - 0.08, deckZ + 0.18, deckZ + 0.26, shade(pal.accent, 0.85));
          sp.slab(side * (pw - 0.16), side * (pw - 0.06), 0.05, pd - 0.12, deckZ + 0.62, deckZ + 0.72, pal.accent);
          if (s.cultureId === "culture.north") {
            sp.slab(side * 0.92, side * (pw - 0.1), pd - 0.12, pd - 0.04, pTop - 0.45, pTop - 0.36, pal.accent);
          }
        }
      }
      miniGable(c.mesh, sp, 0, pw, 0.0, pd, pTop, 0.86, 0.22, pal.roof, shade(pal.wall, 0.95), pal.accent, false);
    }
    if (near && sp.e.len > 1.8) {
      const a = sp.e.len / 2 - 0.14;
      const zFriezeTop = Math.min(eaves - 0.12, edgeRoofMinZ(roof, eaves, sp, 0.14) - 0.05);
      if (zFriezeTop > plinthH + 0.8) {
        sp.slab(-a, a, 0.01, 0.14, zFriezeTop - 0.14, zFriezeTop, pal.accent);
      }
    }
  }
  if (!cultureSuppressesChimney(s) && hasDoor) {
    const dp = deepestPoint(c.uv, [c.cu, c.cv]);
    const cu = rectShape ? c.cu + c.hl * 0.32 : dp.x;
    const cv = rectShape ? c.cv + c.hw * 0.24 : dp.y;
    const sq = square(cu, cv, 0.72);
    if (sq.every(([x, y]) => pointInRing(x, y, c.uv))) {
      const base = eaves + Math.min(...sq.map(([x, y]) => roof.rise(x, y))) - 0.3;
      const top = Math.max(base + 1.4, rZ + 1.15);
      prism(c.mesh, sq, base, top, pal.stone, shade(pal.stone, 0.42), PATTERN.masonry);
      prism(c.mesh, square(cu, cv, 0.94), top - 0.32, top - 0.12, shade(pal.stone, 0.85), shade(pal.stone, 1.05));
      c.mesh.emit(cu, cv, top);
    }
  }
  drawEraCrown(c, roof, eaves, s, pal);
  return roof;
}

// =====================================================================
// 3. TIMBERFRAME (Jettied 2nd storey, half-timber X-bracing, gambrel + dormer)
// =====================================================================
function buildTimberframe(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const fullForm = (s.role === "dwelling" || s.role === "civic" || s.role === "exchange") && Math.min(c.hl, c.hw) >= 2.2;
  const eaves = fullForm ? clamp(Math.max(b.eaves, 4.1), 3.8, 6.4) : clamp(b.eaves, 2.7, 5.5);
  const splitZ = eaves * 0.50;
  const rise = clamp(Math.min(c.hl, c.hw) * 2 * 0.50, 1.9, 4.4);
  const roof = shiftRoof(roofOf(rectShape ? "gambrel" : "halfhip", c.hl, c.hw, rise), c.cu, c.cv);

  // Masonry ground storey inset on rectangles (or flush + offsetRing(-0.2) on arbitrary polygons!).
  // Use PATTERN.plain so ground/upper 3D windows line up cleanly inside the half-timber bays without clipped shader grids.
  const plinthH = 0.42;
  const insetGround = fullForm ? (rectShape ? insetRectFor(c.uv, c.door, 0.18, 0.32, 0.22) : offsetRing(c.uv, -0.22)) : null;
  const groundUv = insetGround ?? c.uv;
  const groundDoor = groundUv === c.uv ? c.door : frontEdge(groundUv, c.front);
  const glassCol = rgb("#2c3844");
  const frameCol = shade(pal.accent, 0.96);
  drawBasePlinth(c.mesh, groundUv, plinthH, pal.stone);
  band(c.mesh, groundUv, splitZ, planeRoof([]), 0, null, shade(pal.wall, 0.9), PATTERN.plain, splitZ, groundDoor, drawDoorTrim(PATTERN.plain, b), plinthH);

  // Jettied overhanging upper floor (steps out past the ground wall around ANY polygon!).
  band(c.mesh, c.uv, eaves, roof, 0, null, pal.wall, PATTERN.plain, eaves, -1, PATTERN.plain, splitZ);
  if (groundUv !== c.uv && groundUv.length === c.uv.length) {
    const down: P3 = [0, 0, -1];
    for (let i = 0; i < c.uv.length; i++) {
      const j = (i + 1) % c.uv.length;
      c.mesh.flat([groundUv[i][0], groundUv[i][1], splitZ], [c.uv[i][0], c.uv[i][1], splitZ], [c.uv[j][0], c.uv[j][1], splitZ], pal.dark, undefined, down);
      c.mesh.flat([groundUv[i][0], groundUv[i][1], splitZ], [c.uv[j][0], c.uv[j][1], splitZ], [groundUv[j][0], groundUv[j][1], splitZ], pal.dark, undefined, down);
    }
  }
  if (near) {
    // Crisp ground-floor windows seated between the plinth and the jetty overhang.
    for (let i = 0; i < groundUv.length; i++) {
      const gsp = edgeSpace(c.mesh, groundUv, i);
      if (gsp.e.len < 2.1) continue;
      const gBays = Math.max(1, Math.min(4, Math.floor((gsp.e.len - 0.8) / 2.4)));
      const hw = gsp.e.len / 2 - 0.45;
      const wz0 = Math.max(plinthH + 0.34, splitZ - 1.18);
      const wz1 = splitZ - 0.32;
      if (wz1 <= wz0 + 0.36) continue;
      for (let k = 0; k < gBays; k++) {
        const u = gBays === 1 ? 0 : -hw + ((k + 0.5) * hw * 2) / gBays;
        if (i === groundDoor && hasDoor && Math.abs(u) < 1.25) continue;
        drawWindow3D(gsp, u, wz0, wz1, 0.38, frameCol, glassCol, shade(pal.stone, 1.15));
      }
    }
  }
  for (let i = 0; i < c.uv.length; i++) {
    const sp = edgeSpace(c.mesh, c.uv, i);
    const bays = Math.max(2, Math.min(5, Math.round(sp.e.len / 2.2)));
    // Tuck the upper timber wall-plate and posts strictly underneath the steep gambrel eaves slope.
    const zFrameTop = Math.min(eaves, edgeRoofMinZ(roof, eaves, sp, 0.09) - 0.05);
    frameHalfTimber(sp, splitZ, zFrameTop, pal.accent, 0.01, bays, near, true);
    if (near && bays >= 2 && zFrameTop - splitZ >= 1.15) {
      const hw = sp.e.len / 2 - 0.04;
      const bayW = (hw * 2) / bays;
      const winHalfW = Math.min(0.40, bayW * 0.29);
      const wz0 = splitZ + 0.34;
      const wz1 = zFrameTop - 0.30;
      for (let k = 0; k < bays; k++) {
        // Leave X-braced outer corner bays clean on 3+ bay walls; center windows inside open bays.
        if (bays >= 3 && (k === 0 || k === bays - 1)) continue;
        const u = -hw + (k + 0.5) * bayW;
        drawWindow3D(sp, u, wz0, wz1, winHalfW, frameCol, glassCol, shade(frameCol, 0.9));
      }
    }
    if (near && fullForm && sp.e.len >= 1.8) {
      for (let k = 0; k <= bays; k++) {
        const u = -sp.e.len / 2 + 0.25 + (k * (sp.e.len - 0.5)) / bays;
        sp.slab(u - 0.08, u + 0.08, -0.34, 0.14, splitZ - 0.22, splitZ, pal.accent, pal.accent);
      }
    }
  }

  drawEavesRoof(c, roof, eaves, 0.36, pal.roof);
  const rZ = eaves + roof.rise(c.cu, c.cv);

  // Projecting street-front dormer gable (guarded by box-inside check so it never pokes past L/U concave wings).
  if (c.door >= 0 && hasDoor) {
    const sp = edgeSpace(c.mesh, c.uv, c.door);
    addEntry({ halfWidth: 0.72, depth: 0.52, topZ: 0.22, tread: shade(pal.stone, 1.12), side: shade(pal.stone, 0.88), kind: "step" });
    const dw = Math.min(1.55, sp.e.len * 0.22);
    const backOk = [-dw, 0, dw].every((u) => pointInRing(...sp.point(u, -1.65), c.uv));
    if (fullForm && sp.e.len >= 4.2 && backOk) {
      const dTop = eaves + rise * 0.62;
      sp.slab(-dw, dw, -1.65, 0.12, eaves - 0.05, dTop, pal.wall, pal.roof);
      if (near) {
        sp.slab(-0.34, 0.34, 0.12, 0.18, eaves + 0.34, dTop - 0.42, pal.dark, pal.dark);
        sp.slab(-dw - 0.05, dw + 0.05, 0.08, 0.19, dTop - 0.08, dTop + 0.06, pal.accent, pal.accent);
        sp.beam(0, -0.1, dTop + 0.42, 0, 0.88, dTop + 0.42, 0.075, pal.accent, 5);
      }
      miniGable(c.mesh, sp, 0, dw, -1.65, 0.16, dTop, 1.25, 0.22, pal.roof, pal.wall, pal.accent, false);
    }
    if (near && groundUv !== c.uv && groundDoor >= 0) {
      const gsp = edgeSpace(c.mesh, groundUv, groundDoor);
      gsp.slab(-0.68, 0.68, 0.01, 0.12, 2.02, 2.2, pal.accent);
      gsp.slab(-0.72, -0.56, 0.01, 0.1, plinthH, 2.1, pal.accent);
      gsp.slab(0.56, 0.72, 0.01, 0.1, plinthH, 2.1, pal.accent);
    }
  }
  if (!cultureSuppressesChimney(s) && hasDoor) {
    const dp = deepestPoint(c.uv, [c.cu, c.cv]);
    const cu = rectShape ? c.cu - c.hl * 0.34 : dp.x;
    const cv = rectShape ? c.cv - c.hw * 0.22 : dp.y;
    const sq = square(cu, cv, 0.68);
    if (sq.every(([x, y]) => pointInRing(x, y, c.uv))) {
      const top = rZ + 1.05;
      prism(c.mesh, sq, eaves, top, shade(pal.roof, 0.78), shade(pal.roof, 0.45), PATTERN.masonry);
      for (const o of [-0.15, 0.15]) {
        cylinder(c.mesh, [cu + o, cv, top], [cu + o, cv, top + 0.35], 0.1, pal.roof, shade(pal.roof, 0.4), near ? 6 : 4);
      }
      c.mesh.emit(cu, cv, top + 0.3);
    }
  }
  drawEraCrown(c, roof, eaves, s, pal, { lightUv: groundUv, lightDoor: groundDoor });
  return roof;
}

// =====================================================================
// 4. PAGODA (Upturned curved-eave roof, wrap-around engawa deck, polygon-safe on L/U/T!)
// =====================================================================
function buildPagoda(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const fullVeranda = (s.role === "dwelling" || s.role === "civic") && Math.min(c.hl, c.hw) >= 2.7;
  const deckZ = fullVeranda ? 0.56 : 0.36;
  const eaves = clamp(b.eaves, 2.9, 6.2);
  const isTwoTier = fullVeranda && (s.role === "civic" || (c.opts.level ?? 1) >= 2 || b.eaves >= 4.4);
  const insetPoly = fullVeranda
    ? rectShape
      ? insetRectFor(c.uv, c.door, 0.62, 1.02, 0.72)
      : offsetRing(c.uv, -0.68)
    : null;
  const coreUv = insetPoly ?? c.uv;
  const coreDoor = coreUv === c.uv ? c.door : frontEdge(coreUv, c.front);

  // Concave-safe raised timber engawa deck (uses ear-clipped c.tris, never prism!).
  const deckCol = shade(pal.wood, 0.92);
  if (fullVeranda) {
    polySlab(c.mesh, c.uv, c.tris, deckZ - 0.16, deckZ, pal.accent, shade(deckCol, 1.12), PATTERN.boards);
    for (let i = 0; i < c.uv.length; i++) {
      const f = edgeFrame(c.uv, i);
      const steps = Math.max(1, Math.round(f.len / 2.6));
      for (let k = 0; k <= steps; k++) {
        const px = c.uv[i][0] + f.t[0] * (f.len * k) / steps - f.n[0] * 0.18;
        const py = c.uv[i][1] + f.t[1] * (f.len * k) / steps - f.n[1] * 0.18;
        prism(c.mesh, square(px, py, 0.38), 0, deckZ - 0.14, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
      }
    }
  } else {
    drawBasePlinth(c.mesh, c.uv, deckZ, pal.stone);
  }

  const lowerEaves = isTwoTier ? eaves * 0.64 : eaves;
  const flatTop = planeRoof([]);
  drawCoreBand(c.mesh, coreUv, lowerEaves, flatTop, pal.wall, PATTERN.plain, coreDoor, drawDoorTrim(PATTERN.plain, b), deckZ);
  if (near) {
    for (let i = 0; i < coreUv.length; i++) {
      const csp = edgeSpace(c.mesh, coreUv, i);
      if (csp.e.len < 1.2) continue;
      const bays = Math.max(2, Math.min(5, Math.round(csp.e.len / 1.8)));
      frameHalfTimber(csp, deckZ, lowerEaves, pal.accent, 0.01, bays, true, false);
      const zMid = deckZ + (lowerEaves - deckZ) * 0.56;
      csp.slab(-csp.e.len / 2 + 0.06, csp.e.len / 2 - 0.06, 0.01, 0.06, zMid, zMid + 0.08, pal.accent);
      for (let k = 0; k < bays; k++) {
        const u0 = -csp.e.len / 2 + 0.16 + (k * (csp.e.len - 0.32)) / bays;
        const u1 = u0 + (csp.e.len - 0.32) / bays - 0.16;
        if (i === coreDoor && u0 < 0.7 && u1 > -0.7) continue;
        csp.slab(u0, u1, 0.005, 0.025, deckZ + 0.62, zMid - 0.05, rgb("#efe8d2"), rgb("#efe8d2"));
      }
    }
  }

  // Outer colonnade posts + low horizontal engawa railings hugging ANY polygon outline.
  if (fullVeranda && coreUv !== c.uv) {
    for (let i = 0; i < c.uv.length; i++) {
      const sp = edgeSpace(c.mesh, c.uv, i);
      if (sp.e.len < 0.8) continue;
      const hw = sp.e.len / 2 - 0.18;
      const isFront = i === c.door;
      const nPosts = Math.max(2, Math.round(sp.e.len / 2.5));
      for (let k = 0; k <= nPosts; k++) {
        const u = -hw + (k * hw * 2) / nPosts;
        if (isFront && hasDoor && Math.abs(u) < 0.72) continue;
        sp.post(u, -0.18, 0.095, deckZ, lowerEaves + 0.02, pal.accent);
        if (near) sp.slab(u - 0.24, u + 0.24, -0.4, 0.12, lowerEaves - 0.22, lowerEaves - 0.04, pal.accent);
      }
      sp.slab(-hw - 0.12, hw + 0.12, -0.28, -0.06, lowerEaves - 0.22, lowerEaves, pal.accent);
      if (near && hw > 0.3) {
        if (isFront && hasDoor) {
          for (const side of [-1, 1]) {
            const uIn = side * 1.0, uOut = side * hw;
            if (Math.abs(uOut - uIn) < 0.4) continue;
            sp.slab(uIn, uOut, -0.23, -0.13, deckZ + 0.56, deckZ + 0.65, pal.accent);
            sp.slab(uIn, uOut, -0.22, -0.14, deckZ + 0.28, deckZ + 0.35, shade(pal.accent, 0.85));
            sp.post(uIn, -0.18, 0.08, deckZ, deckZ + 0.72, pal.accent);
          }
        } else {
          sp.slab(-hw, hw, -0.23, -0.13, deckZ + 0.56, deckZ + 0.65, pal.accent);
          sp.slab(-hw, hw, -0.22, -0.14, deckZ + 0.28, deckZ + 0.35, shade(pal.accent, 0.85));
        }
      }
    }
  }

  // Curved upturned-eave roof: crisp rectangular hip for rectangles, polygon-faithful curved roof for L/U/T!
  let peakZ: number;
  const drawTierRoof = (zEave: number, riseH: number, oh: number, lift: number) => {
    if (!rectShape) return curvedPolygonRoof(c.mesh, c.uv, c.tris, zEave, riseH, oh, lift, pal.roof, pal.accent, near);
    // Drop zEave slightly so the concave soffit rests solidly on the perimeter colonnade/wall-plate at (hl, hw).
    const tWall = (oh + 0.18) / (Math.min(c.hl, c.hw) + oh);
    const eaveDrop = clamp(riseH * Math.pow(tWall, 1.55) - 0.14, 0, 0.55);
    return curvedHipRoof(c.mesh, c.cu, c.cv, c.hl, c.hw, zEave - eaveDrop, riseH, oh, lift, pal.roof, pal.accent, near);
  };

  let crownRoof: Roof = { rise: () => Math.max(0.5, peakZ - eaves), lines: [] };
  if (isTwoTier) {
    peakZ = drawTierRoof(lowerEaves - 0.05, 1.35, rectShape ? 0.96 : 0.78, 0.6);
    const dp = deepestPoint(c.uv, [c.cu, c.cv]);
    const uHl = rectShape ? c.hl * 0.62 : clamp(dp.dist * 0.62, 1.4, c.hl * 0.62);
    const uHw = rectShape ? c.hw * 0.62 : clamp(dp.dist * 0.62, 1.4, c.hw * 0.62);
    if (boxFitsInRing(dp.x, dp.y, uHl, uHw, c.uv, 0.05)) {
      const upperUv: XY[] = [
        [dp.x - uHl, dp.y - uHw], [dp.x + uHl, dp.y - uHw],
        [dp.x + uHl, dp.y + uHw], [dp.x - uHl, dp.y + uHw],
      ];
      const uTop = Math.max(eaves + 0.35, lowerEaves + 1.55);
      band(c.mesh, upperUv, uTop, flatTop, 0, null, pal.wall, PATTERN.plain, uTop, -1, PATTERN.plain, lowerEaves - 0.18);
      for (let i = 0; i < 4; i++) {
        const usp = edgeSpace(c.mesh, upperUv, i);
        usp.slab(-usp.e.len / 2, usp.e.len / 2, 0.0, 0.08, uTop - 0.18, uTop - 0.02, pal.accent);
        if (near && usp.e.len >= 1.8) {
          const wz1 = uTop - 0.28;
          const wz0 = Math.max(lowerEaves + 0.22, wz1 - 0.85);
          if (wz1 - wz0 >= 0.42) {
            const glassCol = rgb("#2b3640");
            const wins = Math.max(1, Math.min(3, Math.floor((usp.e.len - 0.7) / 1.9)));
            const span = (wins - 1) * 1.9;
            for (let k = 0; k < wins; k++) {
              const u = wins === 1 ? 0 : -span / 2 + k * 1.9;
              drawWindow3D(usp, u, wz0, wz1, 0.34, pal.accent, glassCol, shade(pal.accent, 0.9));
            }
          }
        }
      }
      const rise2 = clamp(Math.min(uHl, uHw) * 2 * 0.42, 1.6, 3.0);
      const tWall2 = Math.min(uHl, uHw) / (Math.min(uHl, uHw) + 0.95);
      const sagAtWall2 = rise2 * Math.pow(1 - tWall2, 1.55);
      const liftAtWall2 = 0.68 * 0.14 * Math.pow(tWall2, 2.8);
      const zEave2 = uTop + 0.10 - sagAtWall2 - liftAtWall2;
      peakZ = Math.max(peakZ, curvedHipRoof(c.mesh, dp.x, dp.y, uHl, uHw, zEave2, rise2, 0.95, 0.68, pal.roof, pal.accent, near));
      crownRoof = shiftRoof(roofOf("hip", uHl, uHw, Math.max(0.2, zEave2 + rise2 - eaves)), dp.x, dp.y);
    }
  } else {
    const rise = clamp(Math.min(c.hl, c.hw) * 2 * (s.climate === "cold" ? 0.46 : 0.38), 1.6, 3.5);
    peakZ = drawTierRoof(eaves - 0.06, rise, rectShape ? 1.02 : 0.8, 0.64);
    const tW = (1.02 + 0.18) / (Math.min(c.hl, c.hw) + 1.02);
    const drop = rectShape ? clamp(rise * Math.pow(tW, 1.55) - 0.14, 0, 0.55) : 0;
    crownRoof = rectShape
      ? shiftRoof(roofOf("hip", c.hl, c.hw, Math.max(0.2, rise - 0.06 - drop)), c.cu, c.cv)
      : { rise: () => Math.max(0.2, rise - 0.06), lines: [] };
  }

  if (c.door >= 0 && hasDoor) {
    const sp = edgeSpace(c.mesh, c.uv, c.door);
    addEntry({ halfWidth: 0.78, depth: 0.56, topZ: Math.min(0.12, deckZ * 0.22), tread: shade(pal.stone, 1.15), side: shade(pal.stone, 0.85), kind: "step" });
    edgeStair(sp, 0, 0.9, -0.04, 0.62, 0, deckZ, shade(pal.wood, 1.15), shade(pal.stone, 0.88), near ? pal.accent : undefined);
  }
  const riseEff = Math.max(0.5, peakZ - eaves);
  const roof: Roof = { rise: () => riseEff, lines: [] };
  if (s.eraBand >= 4) drawEraCrown(c, crownRoof, eaves, s, pal, { lightUv: coreUv, lightDoor: coreDoor });
  return roof;
}

// =====================================================================
// 5. STILT HOUSE (Cross-braced stilts, wrap-around slatted veranda, polygon-safe deck & roof!)
// =====================================================================
function buildStilt(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const fullStilt = (s.role === "dwelling" || s.role === "civic" || s.role === "exchange") && Math.min(c.hl, c.hw) >= 2.2;
  const deckZ = fullStilt ? (s.role === "civic" ? 1.48 : 1.28) : 0.42;
  const wallH = fullStilt ? clamp(Math.max(b.eaves - 0.65, 2.55), 2.5, 4.4) : clamp(b.eaves, 2.5, 4.2);
  const eaves = deckZ + wallH;
  const insetPoly = fullStilt && s.role !== "exchange"
    ? rectShape
      ? insetRectFor(c.uv, c.door, 0.58, 1.05, 0.68)
      : offsetRing(c.uv, -0.62)
    : null;
  const coreUv = insetPoly ?? c.uv;
  const coreDoor = coreUv === c.uv ? c.door : frontEdge(coreUv, c.front);

  const poleCol = shade(pal.wood, 0.72);
  const deckCol = shade(pal.wood, 1.05);
  if (fullStilt) {
    if (rectShape) {
      const nu = Math.max(2, Math.round((c.hl * 2) / 2.6));
      const nv = Math.max(2, Math.round((c.hw * 2) / 2.6));
      const xs = Array.from({ length: nu + 1 }, (_, i) => c.cu - c.hl + 0.28 + ((c.hl * 2 - 0.56) * i) / nu);
      const ys = Array.from({ length: nv + 1 }, (_, j) => c.cv - c.hw + 0.28 + ((c.hw * 2 - 0.56) * j) / nv);
      for (let i = 0; i <= nu; i++) {
        for (let j = 0; j <= nv; j++) {
          if (i > 0 && i < nu && j > 0 && j < nv && nu < 4) continue;
          cylinder(c.mesh, [xs[i], ys[j], 0], [xs[i], ys[j], deckZ], 0.13, poleCol, poleCol, 5);
        }
      }
      if (near) {
        for (const y of [ys[0], ys[nv]]) {
          cylinder(c.mesh, [xs[0], y, 0.18], [xs[1], y, deckZ - 0.12], 0.055, pal.dark, pal.dark, 5);
          cylinder(c.mesh, [xs[1], y, 0.18], [xs[0], y, deckZ - 0.12], 0.055, pal.dark, pal.dark, 5);
          if (nu >= 2) {
            cylinder(c.mesh, [xs[nu], y, 0.18], [xs[nu - 1], y, deckZ - 0.12], 0.055, pal.dark, pal.dark, 5);
            cylinder(c.mesh, [xs[nu - 1], y, 0.18], [xs[nu], y, deckZ - 0.12], 0.055, pal.dark, pal.dark, 5);
          }
        }
      }
    } else {
      // Stilts follow every real perimeter vertex & edge bay of L/U/T/irregular foundations!
      for (let i = 0; i < c.uv.length; i++) {
        const sp = edgeSpace(c.mesh, c.uv, i);
        const segs = Math.max(1, Math.round(sp.e.len / 2.6));
        for (let k = 0; k < segs; k++) {
          const u = -sp.e.len / 2 + (sp.e.len * k) / segs;
          const p = sp.point(u, -0.22);
          cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], deckZ], 0.13, poleCol, poleCol, 5);
        }
        if (near && sp.e.len >= 2.2) {
          const a = sp.point(-sp.e.len / 2, -0.22);
          const d = sp.point(sp.e.len / 2, -0.22);
          cylinder(c.mesh, [a[0], a[1], 0.18], [d[0], d[1], deckZ - 0.12], 0.05, pal.dark, pal.dark, 4);
        }
      }
    }
    polySlab(c.mesh, c.uv, c.tris, deckZ - 0.18, deckZ, pal.dark, deckCol, PATTERN.boards);
  } else {
    polySlab(c.mesh, c.uv, c.tris, 0, deckZ, poleCol, deckCol, PATTERN.boards);
  }

  drawCoreBand(c.mesh, coreUv, eaves, planeRoof([]), pal.wall, PATTERN.boards, coreDoor, drawDoorTrim(PATTERN.boards, b), deckZ);
  // Crisp 3D windows on vertical-board stilt walls (PATTERN.boards has no shader window grid).
  if (near) {
    const glassCol = rgb("#2b3640");
    const hasGate = b.doorPat - b.pat === GATE;
    const hasOpening = hasDoor || hasGate;
    for (let i = 0; i < coreUv.length; i++) {
      const csp = edgeSpace(c.mesh, coreUv, i);
      if (csp.e.len < 2.2) continue;
      const wz0 = deckZ + 0.92;
      const wz1 = Math.min(eaves - 0.38, wz0 + 1.05);
      if (wz1 <= wz0 + 0.42) continue;
      const usable = csp.e.len - 1.5;
      const n = Math.max(1, Math.min(4, Math.floor(usable / 2.4) + 1));
      const span = Math.min(usable, (n - 1) * 2.4);
      for (let k = 0; k < n; k++) {
        const u = n === 1 ? 0 : -span / 2 + (k * span) / (n - 1);
        if (i === coreDoor && hasOpening && Math.abs(u) < (hasGate ? 1.65 : 1.25)) continue;
        drawWindow3D(csp, u, wz0, wz1, 0.38, pal.accent, glassCol, shade(pal.accent, 0.92));
      }
    }
  }
  if (fullStilt && coreUv !== c.uv) {
    for (let i = 0; i < c.uv.length; i++) {
      const sp = edgeSpace(c.mesh, c.uv, i);
      if (sp.e.len < 0.8) continue;
      const hw = sp.e.len / 2 - 0.2;
      const isFront = i === c.door;
      const nPosts = Math.max(2, Math.round(sp.e.len / 2.2));
      for (let k = 0; k <= nPosts; k++) {
        const u = -hw + (k * hw * 2) / nPosts;
        if (isFront && hasDoor && Math.abs(u) < 0.78) continue;
        sp.post(u, -0.18, 0.075, deckZ, eaves + 0.04, poleCol, false);
      }
      sp.slab(-hw - 0.1, hw + 0.1, -0.26, -0.1, eaves - 0.18, eaves + 0.04, poleCol, poleCol);
      if (near && hw > 0.3) {
        const zTop = deckZ + 0.88, zBot = deckZ + 0.22;
        if (isFront && hasDoor) {
          for (const side of [-1, 1]) {
            const uIn = side * 0.96, uOut = side * hw;
            if (Math.abs(uOut - uIn) < 0.4) continue;
            sp.slab(uIn, uOut, -0.22, -0.14, zTop - 0.07, zTop, pal.accent);
            sp.slab(uIn, uOut, -0.22, -0.14, zBot, zBot + 0.07, pal.accent);
            const slats = Math.max(2, Math.round(Math.abs(uOut - uIn) / 0.34));
            for (let m = 0; m <= slats; m++) sp.post(uIn + ((uOut - uIn) * m) / slats, -0.18, 0.035, zBot, zTop, pal.wood);
            sp.slab(uIn, uOut, -0.26, -0.16, eaves - 0.42, eaves - 0.16, shade(pal.accent, 0.86));
          }
        } else {
          sp.slab(-hw, hw, -0.22, -0.14, zTop - 0.07, zTop, pal.accent);
          sp.slab(-hw, hw, -0.22, -0.14, zBot, zBot + 0.07, pal.accent);
          const slats = Math.max(3, Math.round((hw * 2) / 0.38));
          for (let m = 0; m <= slats; m++) sp.post(-hw + (m * hw * 2) / slats, -0.18, 0.035, zBot, zTop, pal.wood);
        }
      }
    }
  }

  // Saddle thatch roof on rectangles; curved polygon thatch hugging L/U/T/trapezoids!
  const rise = clamp(Math.min(c.hl, c.hw) * 2 * (s.climate === "cold" ? 0.62 : 0.54), 2.1, 4.4);
  const flare = s.cultureId === "culture.pacific" ? 0.95 : 0.72;
  let stiltRoofZ = eaves - 0.08;
  if (rectShape) {
    // Ensure roof soffit clears the flat outer wall top (`eaves`) on wide non-fullStilt/exchange lots.
    const tMax = c.hw / (c.hw + 1.08);
    const kMax = Math.pow(tMax, 0.72);
    stiltRoofZ = Math.max(eaves - 0.08, eaves + 0.24 + (rise + 0.42) * kMax - rise);
  } else {
    const offRing = offsetRing(c.uv, 0.85) ?? c.uv;
    const maxD = Math.max(0.8, deepestPoint(offRing).dist);
    const sagAtWall = rise * 0.86 * Math.pow(Math.min(1, 0.85 / maxD), 1.35);
    stiltRoofZ = Math.max(eaves - 0.08, eaves + 0.18 - sagAtWall);
  }
  const peakZ = rectShape
    ? saddleThatchRoof(c.mesh, c.cu, c.cv, c.hl, c.hw, stiltRoofZ, rise, 1.08, flare, pal.roof, pal.accent, near)
    : curvedPolygonRoof(c.mesh, c.uv, c.tris, stiltRoofZ, rise * 0.86, 0.85, 0.24, pal.roof, pal.accent, near);

  if (c.door >= 0 && hasDoor) {
    const sp = edgeSpace(c.mesh, c.uv, c.door);
    addEntry({ halfWidth: 0.74, depth: 0.55, topZ: 0.12, tread: deckCol, side: poleCol, kind: "step" });
    edgeStair(sp, 0, 0.82, -0.02, 1.02, 0, deckZ, deckCol, poleCol, pal.accent);
  }
  const riseEff = Math.max(0.6, peakZ - eaves);
  const roof: Roof = { rise: () => riseEff, lines: [] };
  const crownRoof: Roof = rectShape
    ? {
        rise: (u, v) => {
          const uN = clamp(Math.abs(u - c.cu) / (c.hl + 1.08), 0, 1);
          const t = clamp(Math.abs(v - c.cv) / (c.hw + 1.08), 0, 1);
          const zR = stiltRoofZ + rise + flare * uN * uN;
          return zR - (zR - (stiltRoofZ - 0.42)) * Math.pow(t, 0.72) - eaves;
        },
        lines: [],
      }
    : { rise: () => Math.max(0.3, stiltRoofZ + rise * 0.86 - eaves), lines: [] };
  if (s.eraBand >= 4) drawEraCrown(c, crownRoof, eaves, s, pal, { lightUv: coreUv, lightDoor: coreDoor });
  return roof;
}

// =====================================================================
// 6. COURTYARD (Flat terraced roof, stepped merlons, arched arcade, interior-safe pergola & windcatcher)
// =====================================================================
function buildCourtyard(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const isMed = s.cultureId === "culture.straits";
  const hasArcade = (s.role === "dwelling" || s.role === "civic") && rectShape && Math.min(c.hl, c.hw) >= 2.5;
  const eaves = clamp(Math.max(b.eaves, 3.3), 3.1, 6.2);
  const coreUv = hasArcade ? insetRectFor(c.uv, c.door, 0.0, 1.28, 0.0) ?? c.uv : c.uv;
  const coreDoor = coreUv === c.uv ? c.door : frontEdge(coreUv, c.front);
  c.mesh.m.plinthEarth = !isMed;
  c.mesh.m.plinthColor = shade(pal.wall, 0.88);

  const flat = planeRoof([]);
  const hipRise = clamp(Math.min(c.hl, c.hw) * 2 * 0.28, 1.1, 2.6);
  const roof = isMed ? shiftRoof(roofOf("hip", c.hl, c.hw, hipRise), c.cu, c.cv) : flat;

  drawCoreBand(c.mesh, coreUv, eaves, isMed ? flat : roof, pal.wall, PATTERN.plain, coreDoor, drawDoorTrim(PATTERN.plain, b), 0);
  if (near) {
    const doorKind = b.doorPat - b.pat;
    for (let i = 0; i < c.uv.length; i++) {
      if (hasArcade && i === c.door) continue;
      const sp = edgeSpace(c.mesh, c.uv, i);
      if (sp.e.len < 1.2) continue;
      const a = sp.e.len / 2 - 0.12;
      const isLeftSide = hasArcade && i === (c.door + 1) % 4;
      const isRightSide = hasArcade && i === (c.door + 3) % 4;
      const cLo = isLeftSide ? -sp.e.len / 2 + 1.28 : -a;
      const cHi = isRightSide ? sp.e.len / 2 - 1.28 : a;
      if (cHi > cLo + 0.1) sp.slab(cLo, cHi, 0.0, 0.08, eaves - 0.34, eaves - 0.12, pal.accent);
      if (sp.e.len > 3.5) {
        for (const u of [-a * 0.56, a * 0.56]) {
          if (i === c.door && doorKind > 0 && Math.abs(u) < (doorKind === GATE ? 1.80 : 1.00)) continue;
          if (isLeftSide && u - 0.34 < -sp.e.len / 2 + 1.28) continue;
          if (isRightSide && u + 0.34 > sp.e.len / 2 - 1.28) continue;
          sp.slab(u - 0.34, u + 0.34, 0.0, 0.07, eaves - 1.55, eaves - 0.72, shade(pal.accent, 0.42), pal.accent);
          sp.slab(u - 0.42, u + 0.42, 0.02, 0.13, eaves - 0.72, eaves - 0.62, pal.accent);
        }
      }
      if (!isMed && i !== c.door && sp.e.len > 3.2) {
        for (const u of [-a * 0.45, a * 0.45]) {
          if (isLeftSide && u < -sp.e.len / 2 + 1.28) continue;
          if (isRightSide && u > sp.e.len / 2 - 1.28) continue;
          sp.beam(u, -0.05, eaves - 0.06, u, 0.48, eaves - 0.1, 0.055, pal.wood, 5);
        }
      }
    }
  }

  if (hasArcade && coreUv !== c.uv && c.door >= 0) {
    const sp = edgeSpace(c.mesh, c.uv, c.door);
    const vIn = -1.28;
    const hw = sp.e.len / 2;
    const zDeck = 0.24, zSpring = Math.min(eaves - 1.15, 2.15), zLintel = eaves;
    sp.slab(-hw, hw, vIn, 0, 0, zDeck, shade(pal.wall, 0.86), shade(pal.wall, 1.06));
    sp.slab(-hw, hw, vIn, 0.02, zLintel - 0.18, zLintel, shade(pal.wall, 0.72), pal.roof);
    const bays = sp.e.len >= 10 ? 5 : 3;
    const bayW = (sp.e.len - 0.56) / bays;
    for (let k = 0; k <= bays; k++) {
      const u = -hw + 0.28 + k * bayW;
      sp.slab(u - 0.22, u + 0.22, -0.34, 0.0, zDeck, zLintel, pal.wall, pal.wall);
      sp.slab(u - 0.26, u + 0.26, -0.38, 0.04, zSpring - 0.14, zSpring, pal.accent);
    }
    for (let k = 0; k < bays; k++) {
      const uMid = -hw + 0.28 + (k + 0.5) * bayW;
      archBay(sp, uMid, bayW / 2 - 0.18, 0.0, -0.34, zSpring, zLintel - 0.1, pal.wall, pal.accent, !isMed);
    }
    if (!isMed && near && sp.e.len >= 6.8 && c.hw >= 3.2) {
      const ssp = edgeSpace(c.mesh, c.uv, (c.door + 1) % 4);
      const stairU = Math.max(0.25, -ssp.e.len / 2 + 1.85);
      if (stairU + 0.42 < ssp.e.len / 2 - 0.35) {
        edgeStair(ssp, stairU, 0.38, -0.02, 1.08, 0, Math.min(eaves, 3.0), shade(pal.wall, 1.06), shade(pal.wall, 0.85));
      }
    }
  }

  let topZ = eaves;
  let wcCrown: { at: XY; z: number; half: number } | null = null;
  if (isMed) {
    drawEavesRoof(c, roof, eaves, 0.58, pal.roof);
    topZ = eaves + hipRise;
  } else {
    roofSurface(c.mesh, c.tris, eaves, flat, shade(pal.roof, 0.96), NOFAC);
    steppedMerlons(c.mesh, c.uv, eaves, 0.42, 0.48, pal.wall, shade(pal.roof, 1.06));
    topZ = eaves + 0.9;
    const dp = deepestPoint(c.uv, [c.cu, c.cv]);
    const wantsWindcatcher = s.cultureId === "culture.gardens" || s.role === "civic" || (c.opts.level ?? 1) >= 2 || s.eraBand >= 3;
    const wcSide = clamp(Math.min(c.hl, c.hw) * 0.42, 1.35, 2.5);
    const wx = rectShape ? c.cu + c.hl * 0.34 : dp.x;
    const wy = rectShape ? c.cv + c.hw * 0.22 : dp.y;
    const wcClamped = Math.min(wcSide, dp.dist * 1.15);
    const wcFits = wantsWindcatcher && wcClamped >= 1.0 && boxFitsInRing(wx, wy, wcClamped * 0.55, wcClamped * 0.55, c.uv, 0.08);
    // Open slatted rooftop pergola positioned safely inside any real polygon roof (avoids colliding with windcatcher).
    if ((hasArcade || (!wantsWindcatcher && dp.dist >= 2.2)) && Math.min(c.hl, c.hw) >= 2.8) {
      const px = rectShape ? c.cu - c.hl * 0.24 : dp.x;
      const py = rectShape ? c.cv + c.hw * 0.16 : dp.y;
      const pw = Math.min(1.45, c.hl * 0.32, rectShape ? 99 : dp.dist * 0.48);
      const pd = Math.min(1.15, c.hw * 0.32, rectShape ? 99 : dp.dist * 0.42);
      const clearOfWc = !wcFits || px + pw + 0.2 < wx - (wcClamped / 2 + 0.36);
      if (clearOfWc && boxFitsInRing(px, py, pw + 0.15, pd + 0.15, c.uv, 0.15)) {
        const pz = eaves + 2.05;
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          localBox(c.mesh, px + sx * pw - 0.1, py + sy * pd - 0.1, px + sx * pw + 0.1, py + sy * pd + 0.1, eaves, pz, pal.wall, pal.accent);
        }
        localBox(c.mesh, px - pw - 0.15, py - pd - 0.12, px + pw + 0.15, py - pd + 0.12, pz, pz + 0.18, pal.accent, pal.wood);
        localBox(c.mesh, px - pw - 0.15, py + pd - 0.12, px + pw + 0.15, py + pd + 0.12, pz, pz + 0.18, pal.accent, pal.wood);
        if (near) {
          const rafters = 5;
          for (let r = 0; r < rafters; r++) {
            const rx = px - pw + (r * pw * 2) / (rafters - 1);
            localBox(c.mesh, rx - 0.06, py - pd - 0.24, rx + 0.06, py + pd + 0.24, pz + 0.04, pz + 0.18, pal.wood, pal.wood);
          }
        }
        topZ = Math.max(topZ, pz + 0.18);
      }
    }
    // Badgir windcatcher tower placed safely via deepestPoint on L/U/T foundations!
    if (wcFits) {
      const wh = s.role === "civic" ? 3.2 : 2.35;
      windcatcher(c.mesh, wx, wy, eaves, wcClamped, wh, pal.wall, pal.accent, near);
      wcCrown = { at: [wx, wy], z: eaves + wh + 0.24, half: wcClamped * 0.38 };
      topZ = Math.max(topZ, wcCrown.z);
    }
  }

  if (c.door >= 0 && hasDoor) {
    addEntry({ halfWidth: 0.72, depth: 0.45, topZ: 0.22, tread: shade(pal.wall, 1.1), side: shade(pal.wall, 0.85), kind: "step" });
  }
  const effRoof: Roof = isMed ? roof : { rise: () => Math.max(0, topZ - eaves), lines: [] };
  if (s.eraBand >= 3 && s.role === "civic" && !isMed) {
    drawEraCrown(
      c,
      flat,
      eaves,
      s,
      pal,
      wcCrown
        ? { at: wcCrown.at, crownZ: wcCrown.z, maxHalf: [wcCrown.half, wcCrown.half], lightUv: coreUv, lightDoor: coreDoor }
        : { crownZ: eaves + 0.15, lightUv: coreUv, lightDoor: coreDoor },
    );
  } else if (s.eraBand === 5) {
    drawEraCrown(c, effRoof, eaves, s, pal, { lightUv: coreUv, lightDoor: coreDoor });
  }
  return effRoof;
}

// =====================================================================
// 7. SAHEL (Deduplicated corner pinnacles, edge piers, bay-aligned torons, interior-safe tower!)
// =====================================================================
function buildSahel(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const hasDoor = b.doorPat - b.pat === DOOR;
  const eaves = clamp(Math.max(b.eaves, 3.6), 3.4, 6.4);
  c.mesh.m.plinthEarth = true;
  c.mesh.m.plinthColor = shade(pal.wall, 0.85);
  const flat = planeRoof([]);
  drawCoreBand(c.mesh, c.uv, eaves, flat, pal.wall, PATTERN.plain, c.door, drawDoorTrim(PATTERN.plain, b), 0);
  roofSurface(c.mesh, c.tris, eaves, flat, shade(pal.roof, 0.92), NOFAC);

  const paraH = 0.56;
  const topCap = shade(pal.wall, 1.14);

  // Exactly ONE monumental corner pinnacle pier per polygon vertex (no duplicate overlapping cones!).
  for (let i = 0; i < c.uv.length; i++) {
    const [vx, vy] = c.uv[i];
    const pW = 0.42;
    const pinH = 1.65;
    prism(c.mesh, square(vx, vy, pW * 2), 0, eaves * 0.58, shade(pal.wall, 0.94), topCap);
    prism(c.mesh, square(vx, vy, pW * 1.62), eaves * 0.58, eaves + paraH + 0.15, pal.wall, topCap);
    revolve(
      c.mesh, vx, vy, eaves + paraH + 0.1,
      [[pW * 0.78, 0], [pW * 0.52, pinH * 0.55], [0.06, pinH], [0, pinH + 0.08]],
      shade(pal.roof, 1.12),
      6,
    );
  }

  // Parapet walls, intermediate buttress piers, portal & bay-aligned timber torons on every edge.
  for (let i = 0; i < c.uv.length; i++) {
    const sp = edgeSpace(c.mesh, c.uv, i);
    const hw = sp.e.len / 2;
    sp.slab(-hw, hw, -0.24, 0.04, eaves, eaves + paraH, pal.wall, topCap);
    const count = Math.max(1, Math.round(sp.e.len / 2.6));
    const pierUs: number[] = [-hw, hw];
    for (let k = 1; k < count; k++) {
      const u = -hw + (k * hw * 2) / count;
      if (i === c.door && hasDoor && Math.abs(u) < 1.35) continue;
      pierUs.push(u);
      const pierW = 0.30, pierOut = 0.28, pinH = 1.25;
      sp.slab(u - pierW, u + pierW, -0.18, pierOut, 0, eaves * 0.58, shade(pal.wall, 0.94), topCap);
      sp.slab(u - pierW * 0.8, u + pierW * 0.8, -0.18, pierOut * 0.74, eaves * 0.58, eaves + paraH + 0.15, pal.wall, topCap);
      const cp = sp.point(u, 0.02);
      revolve(c.mesh, cp[0], cp[1], eaves + paraH + 0.1, [[pierW * 0.78, 0], [pierW * 0.52, pinH * 0.55], [0.06, pinH], [0, pinH + 0.08]], shade(pal.roof, 1.02), 6);
    }
    if (i === c.door && hasDoor && sp.e.len >= 3.2) {
      for (const side of [-1, 1]) {
        const pu = side * 1.18;
        sp.slab(pu - 0.34, pu + 0.34, -0.02, 0.58, 0, eaves + paraH + 0.4, shade(pal.wall, 0.96), topCap);
        const cp = sp.point(pu, 0.26);
        revolve(c.mesh, cp[0], cp[1], eaves + paraH + 0.36, [[0.3, 0], [0.18, 0.65], [0, 1.1]], shade(pal.roof, 1.16), 8);
      }
      sp.slab(-1.45, 1.45, 0.0, 0.54, Math.min(2.75, eaves - 0.45), Math.min(3.15, eaves - 0.05), pal.wall, topCap);
      sp.slab(-1.45, 1.45, 0.0, 0.52, 0, 0.22, shade(pal.wall, 0.85), topCap);
    }
    if (near && sp.e.len >= 1.8) {
      const torons = Math.max(2, Math.floor((sp.e.len - 0.8) / 1.05));
      for (const zf of [0.46, 0.70, 0.88]) {
        const tz = eaves * zf;
        for (let k = 0; k < torons; k++) {
          const u = -hw + 0.48 + ((k + 0.5) * (sp.e.len - 0.96)) / torons;
          if (i === c.door && hasDoor && Math.abs(u) < 1.48 && tz < 3.25) continue;
          if (pierUs.some((pu) => Math.abs(u - pu) < 0.48)) continue;
          sp.beam(u, -0.04, tz, u, 0.46, tz, 0.065, pal.accent, 4);
        }
      }
    }
  }

  // Grand stepped central adobe tower placed safely at deepestPoint on L/U/T real foundations!
  let maxTop = eaves + paraH + 1.85;
  let towerCrown: { at: XY; z: number; half: number } | null = null;
  if (s.role === "civic" || (c.opts.level ?? 1) >= 2) {
    const dp = deepestPoint(c.uv, [c.cu, c.cv]);
    const tw = clamp(Math.min(Math.min(c.hl, c.hw) * 0.48, dp.dist * 0.72), 1.05, 2.4);
    if (boxFitsInRing(dp.x, dp.y, tw, tw, c.uv, 0.05)) {
      const th = s.role === "civic" ? 2.8 : 1.7;
      towerCrown = { at: [dp.x, dp.y], z: eaves + th, half: Math.max(0.45, Math.min(tw - 0.52, tw * 0.55)) };
      localBox(c.mesh, dp.x - tw, dp.y - tw, dp.x + tw, dp.y + tw, eaves, eaves + th, pal.wall, topCap);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        revolve(c.mesh, dp.x + sx * (tw - 0.15), dp.y + sy * (tw - 0.15), eaves + th, [[0.32, 0], [0.16, 0.7], [0, 1.25]], shade(pal.roof, 1.15), 6);
      }
      if (near) {
        for (const dz of [eaves + th * 0.45, eaves + th * 0.78]) {
          for (const o of [-tw * 0.45, 0, tw * 0.45]) {
            cylinder(c.mesh, [dp.x - tw - 0.4, dp.y + o, dz], [dp.x + tw + 0.4, dp.y + o, dz], 0.06, pal.accent, pal.accent, 4);
          }
        }
      }
      maxTop = Math.max(maxTop, eaves + th + 1.25);
    }
  }

  if (c.door >= 0 && hasDoor) {
    addEntry({ halfWidth: 0.72, depth: 0.5, topZ: 0.2, tread: shade(pal.wall, 1.1), side: shade(pal.wall, 0.85), kind: "step" });
  }
  const effRoof: Roof = { rise: () => maxTop - eaves, lines: [] };
  if (s.eraBand >= 3 && s.role === "civic") {
    drawEraCrown(
      c,
      flat,
      eaves,
      s,
      pal,
      towerCrown
        ? { at: towerCrown.at, crownZ: towerCrown.z, maxHalf: [towerCrown.half, towerCrown.half] }
        : { crownZ: eaves + 0.2 },
    );
  } else if (s.eraBand === 5) drawEraCrown(c, effRoof, eaves, s, pal);
  return effRoof;
}

// =====================================================================
// 8. RONDAVEL (Cylindrical round hut on lots; multi-hut stone compound packed INSIDE L/U/T polygons!)
// =====================================================================
function buildSingleRondavel(
  c: Ctx,
  cx: number,
  cy: number,
  rDrum: number,
  rVeranda: number,
  eaves: number,
  coneH: number,
  pal: ReturnType<typeof paletteFor>,
  seg: number,
  doorAngle: number | null,
  near: boolean,
  isSwahili: boolean,
): void {
  const deckZ = 0.28;
  revolve(c.mesh, cx, cy, 0, [[rVeranda, 0], [rVeranda, deckZ], [0, deckZ]], isSwahili ? pal.stone : shade(pal.wall, 0.84), seg);
  revolve(c.mesh, cx, cy, deckZ, [[rDrum + 0.03, 0], [rDrum + 0.03, 0.88]], pal.accent, seg);
  revolve(c.mesh, cx, cy, deckZ + 0.88, [[rDrum, 0], [rDrum, eaves - deckZ - 0.88]], pal.wall, seg);
  revolve(c.mesh, cx, cy, eaves - 0.14, [[rDrum + 0.08, 0], [rDrum + 0.08, 0.14]], pal.accent, seg);
  if (doorAngle !== null) {
    const dx = Math.cos(doorAngle), dy = Math.sin(doorAngle);
    const tx = -dy, ty = dx;
    const at = (u: number, v: number): XY => [cx + dx * v + tx * u, cy + dy * v + ty * u];
    const poly = (hw: number, v0: number, v1: number): XY[] => [at(-hw, v1), at(hw, v1), at(hw, v0), at(-hw, v0)];
    const fCol = isSwahili ? pal.accent : shade(pal.wood, 0.65);
    prism(c.mesh, poly(0.68, rDrum - 0.12, rDrum + 0.16), deckZ, deckZ + 2.15, fCol, fCol);
    prism(c.mesh, poly(0.5, rDrum - 0.08, rDrum + 0.19), deckZ, deckZ + 1.98, shade(pal.wood, 0.35), shade(pal.wood, 0.35), PATTERN.boards);
  }
  const nPosts = isSwahili ? 8 : 10;
  for (let k = 0; k < nPosts; k++) {
    const a = (k / nPosts) * Math.PI * 2 + (doorAngle ?? 0) + Math.PI / nPosts;
    if (doorAngle !== null && Math.abs(Math.atan2(Math.sin(a - doorAngle), Math.cos(a - doorAngle))) < 0.42) continue;
    const px = cx + Math.cos(a) * (rVeranda - 0.16);
    const py = cy + Math.sin(a) * (rVeranda - 0.16);
    cylinder(c.mesh, [px, py, deckZ], [px, py, eaves + 0.04], 0.075, pal.wood, pal.wood, 6);
  }
  if (near) {
    for (let k = 0; k < 6; k++) {
      const a0 = (doorAngle ?? 0) + Math.PI * 0.45 + (k / 6) * Math.PI * 1.1;
      const a1 = (doorAngle ?? 0) + Math.PI * 0.45 + ((k + 1) / 6) * Math.PI * 1.1;
      const rB = rVeranda - 0.24;
      cylinder(c.mesh, [cx + Math.cos(a0) * rB, cy + Math.sin(a0) * rB, deckZ + 0.42], [cx + Math.cos(a1) * rB, cy + Math.sin(a1) * rB, deckZ + 0.42], 0.14, shade(pal.wall, 0.78), shade(pal.wall, 0.9), 5);
    }
    for (let k = 0; k < 4; k++) {
      const a = (doorAngle ?? 0) + Math.PI * 0.42 + k * Math.PI * 0.38;
      const dx = Math.cos(a), dy = Math.sin(a), tx = -dy, ty = dx;
      const at = (u: number, v: number): XY => [cx + dx * v + tx * u, cy + dy * v + ty * u];
      prism(c.mesh, [at(-0.22, rDrum + 0.08), at(0.22, rDrum + 0.08), at(0.22, rDrum - 0.04), at(-0.22, rDrum - 0.04)], deckZ + 1.18, deckZ + 1.72, pal.dark, pal.accent);
    }
  }
  conicalThatchRoof(c.mesh, cx, cy, rVeranda + 0.34, eaves - 0.06, coneH, pal.roof, pal.accent, seg);
}

function buildRondavel(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const seg = near ? 18 : 10;
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const isSwahili = s.cultureId === "culture.swahili";
  const minH = Math.min(c.hl, c.hw);
  const maxH = Math.max(c.hl, c.hw);
  const eaves = clamp(Math.min(b.eaves, 3.8), 2.5, 4.4);
  const doorAngle = c.door >= 0 ? Math.atan2(edgeFrame(c.uv, c.door).n[1], edgeFrame(c.uv, c.door).n[0]) : -Math.PI / 2;
  c.mesh.m.plinthEarth = true;
  c.mesh.m.plinthColor = shade(pal.wall, 0.85);

  let peakH = 3.2;
  if (!rectShape) {
    // Authentic walled compound following the EXACT real foundation outline + packed wing rondavels!
    polySlab(c.mesh, c.uv, c.tris, 0, 0.24, pal.stone, shade(pal.wall, 0.86), PATTERN.masonry);
    band(c.mesh, c.uv, 1.38, planeRoof([]), 0, null, shade(pal.wall, 0.94), PATTERN.plain, 1.38, c.door, drawDoorTrim(PATTERN.plain, b), 0.24);
    const huts = packRondavelsInRing(c.uv);
    if (huts.length) {
      huts.forEach((h, i) => {
        const rV = h.r * 0.92;
        const rD = h.r * 0.64;
        const coneH = clamp(rV * (i === 0 ? 0.88 : 0.78), 1.9, 4.1);
        buildSingleRondavel(c, h.x, h.y, rD, rV, i === 0 ? eaves : eaves * 0.88, coneH, pal, i === 0 ? seg : Math.max(10, seg - 4), i === 0 && hasDoor ? doorAngle : null, near, isSwahili);
        peakH = Math.max(peakH, coneH + 0.85);
      });
    } else {
      // Ultra-narrow polygon fallback: simple conical-trimmed flat roof matching exact ring.
      drawCoreBand(c.mesh, c.uv, eaves, planeRoof([]), pal.wall, PATTERN.plain, c.door, drawDoorTrim(PATTERN.plain, b), 0.24);
      roofSurface(c.mesh, c.tris, eaves, planeRoof([]), pal.roof, ROOF_FAC);
      peakH = 0.8;
    }
  } else if (maxH / Math.max(1, minH) >= 1.75 && maxH >= 5.2 && (s.role === "civic" || s.role === "granary" || s.role === "exchange")) {
    const rMain = minH * 0.64, rMainV = minH * 0.90;
    const coneMain = clamp(rMainV * 0.86, 2.5, 4.3);
    buildSingleRondavel(c, c.cu, c.cv, rMain, rMainV, eaves, coneMain, pal, seg, hasDoor ? doorAngle : null, near, isSwahili);
    const rSide = minH * 0.44, rSideV = minH * 0.65;
    const coneSide = clamp(rSideV * 0.82, 1.9, 3.2);
    const longU = c.hl >= c.hw;
    const off = (longU ? c.hl : c.hw) - rSideV - 0.1;
    for (const side of [-1, 1]) {
      const sx = longU ? c.cu + side * off : c.cu;
      const sy = longU ? c.cv : c.cv + side * off;
      buildSingleRondavel(c, sx, sy, rSide, rSideV, eaves * 0.86, coneSide, pal, Math.max(10, seg - 4), null, near, isSwahili);
      localBox(c.mesh, longU ? Math.min(c.cu, sx) : c.cu - 0.35, longU ? c.cv - 0.35 : Math.min(c.cv, sy), longU ? Math.max(c.cu, sx) : c.cu + 0.35, longU ? c.cv + 0.35 : Math.max(c.cv, sy), 0, 1.45, pal.wall, pal.accent);
    }
    peakH = coneMain + 0.85;
  } else {
    const rDrum = minH * 0.66, rVeranda = minH * 0.93;
    const coneH = clamp(rVeranda * (s.climate === "cold" ? 0.95 : 0.80), 2.3, 4.2);
    buildSingleRondavel(c, c.cu, c.cv, rDrum, rVeranda, eaves, coneH, pal, seg, hasDoor ? doorAngle : null, near, isSwahili);
    peakH = coneH + 0.85;
  }

  if (c.door >= 0 && hasDoor) {
    addEntry({ halfWidth: 0.72, depth: 0.45, topZ: 0.24, tread: shade(pal.wall, 1.05), side: shade(pal.wall, 0.8), kind: "step" });
  }
  const effRoof: Roof = { rise: () => peakH, lines: [] };
  if (s.eraBand >= 4 && s.role === "civic") drawEraCrown(c, effRoof, eaves + 0.2, s, pal, { skipCrown: true, skipLights: true });
  return effRoof;
}

// =====================================================================
// 9. TERRACE (Stepped stone terrace podium, pillared loggia, interior-safe clerestory / step-gable / dome)
// =====================================================================
function buildTerrace(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  const pal = paletteFor(c, s);
  const near = c.opts.lod !== "far";
  const rectShape = isNearRect(c.uv);
  const hasDoor = b.doorPat - b.pat === DOOR;
  const isMeso = s.cultureId === "culture.two_coasts";
  const isSteppe = s.cultureId === "culture.steppe";
  const fullTerrace = (s.role === "dwelling" || s.role === "civic") && rectShape && Math.min(c.hl, c.hw) >= 2.5;
  const step1 = 0.38;
  const step2 = fullTerrace ? 0.72 : 0.38;
  const eaves = clamp(Math.max(b.eaves, 3.2), 3.1, 6.0);

  drawBasePlinth(c.mesh, c.uv, step1, pal.stone, PATTERN.masonry);
  const upperPad = fullTerrace ? offsetRing(c.uv, -0.26) ?? c.uv : c.uv;
  if (fullTerrace) {
    band(c.mesh, upperPad, step2, planeRoof([]), 0, null, shade(pal.stone, 1.08), PATTERN.masonry, step2, -1, PATTERN.masonry, step1);
    roofSurface(c.mesh, triangulate(upperPad) ?? c.tris, step2, planeRoof([]), shade(pal.stone, 1.18), NOFAC);
  }

  const coreUv = fullTerrace ? insetRectFor(c.uv, c.door, 0.36, 1.18, 0.36) ?? upperPad : c.uv;
  const coreDoor = coreUv === c.uv ? c.door : frontEdge(coreUv, c.front);
  const pitch = isMeso ? 0.0 : isSteppe ? 0.24 : 0.30;
  const wid = Math.min(c.hl, c.hw) * 2;
  const rise = isMeso ? 0 : clamp(wid * pitch, 1.1, 2.5);
  const roof = isMeso ? planeRoof([]) : shiftRoof(roofOf(isSteppe || !rectShape ? "halfhip" : "gable", c.hl - 0.15, c.hw - 0.15, rise), c.cu, c.cv);

  drawCoreBand(c.mesh, coreUv, eaves, isMeso ? planeRoof([]) : roof, pal.wall, PATTERN.house, coreDoor, drawDoorTrim(PATTERN.house, b), step2);
  if (fullTerrace && hasDoor && coreDoor >= 0) {
    // Full-height wooden door seated squarely atop the 0.72 m podium (shader door starts at z=0).
    const dsp = edgeSpace(c.mesh, coreUv, coreDoor);
    const doorTop = Math.min(eaves - 0.28, step2 + 1.98);
    if (doorTop > step2 + 1.1) {
      dsp.slab(-0.52, 0.52, -0.01, 0.055, step2, doorTop, shade(pal.wood, 0.55), pal.wood, PATTERN.boards);
      dsp.slab(-0.62, 0.62, -0.01, 0.085, doorTop, doorTop + 0.11, pal.accent, pal.accent);
      dsp.slab(-0.62, -0.52, -0.01, 0.075, step2, doorTop, pal.accent, pal.accent);
      dsp.slab(0.52, 0.62, -0.01, 0.075, step2, doorTop, pal.accent, pal.accent);
    }
  }
  if (fullTerrace && c.door >= 0) {
    const sp = edgeSpace(c.mesh, upperPad, c.door);
    const hw = sp.e.len / 2 - 0.18;
    const zBeam = eaves - 0.34;
    const pillars = Math.max(3, Math.min(5, Math.round(sp.e.len / 2.2) + 1));
    for (let k = 0; k < pillars; k++) {
      const u = -hw + (k * hw * 2) / (pillars - 1);
      if (hasDoor && Math.abs(u) < 0.72) continue;
      sp.slab(u - 0.22, u + 0.22, -0.34, 0.04, step2, step2 + 0.9, shade(pal.stone, 1.05), pal.stone, PATTERN.masonry);
      sp.slab(u - 0.18, u + 0.18, -0.30, 0.0, step2 + 0.9, zBeam, shade(pal.stone, 1.12), pal.stone, PATTERN.masonry);
    }
    sp.slab(-hw - 0.12, hw + 0.12, -0.36, 0.06, zBeam, zBeam + 0.20, pal.wood, pal.wood);
    sp.slab(-hw - 0.14, hw + 0.14, -0.38, 0.08, zBeam + 0.20, eaves, pal.accent, pal.accent);
    edgeStair(sp, 0, 0.96, -0.02, 0.72, 0, step2, shade(pal.stone, 1.22), shade(pal.stone, 0.88));
  }

  if (near) {
    for (let i = 0; i < coreUv.length; i++) {
      const csp = edgeSpace(c.mesh, coreUv, i);
      if (csp.e.len < 0.9) continue;
      csp.slab(-csp.e.len / 2 + 0.05, csp.e.len / 2 - 0.05, 0.0, 0.1, eaves - 0.28, eaves - 0.06, pal.accent);
    }
  }

  const dp = deepestPoint(c.uv, [c.cu, c.cv]);
  let peakZ = eaves;
  if (isMeso) {
    roofSurface(c.mesh, c.tris, eaves, roof, shade(pal.roof, 0.95), NOFAC);
    steppedMerlons(c.mesh, c.uv, eaves, 0.36, 0.32, pal.stone, pal.accent);
    const tHl = clamp(Math.min(c.hl * 0.56, dp.dist * 0.72), 0.9, c.hl * 0.56);
    const tHw = clamp(Math.min(c.hw * 0.56, dp.dist * 0.72), 0.9, c.hw * 0.56);
    if (boxFitsInRing(dp.x, dp.y, tHl, tHw, c.uv, 0.05)) {
      localBox(c.mesh, dp.x - tHl, dp.y - tHw, dp.x + tHl, dp.y + tHw, eaves, eaves + 1.45, pal.wall, pal.stone);
      localBox(c.mesh, dp.x - tHl - 0.14, dp.y - tHw - 0.14, dp.x + tHl + 0.14, dp.y + tHw + 0.14, eaves + 1.15, eaves + 1.52, pal.accent, pal.roof);
      peakZ = eaves + 1.52;
    }
  } else if (isSteppe) {
    drawEavesRoof(c, roof, eaves, 0.52, pal.roof);
    const rDome = clamp(Math.min(Math.min(c.hl, c.hw) * 0.42, dp.dist * 0.65), 0.85, 2.2);
    if (dp.dist >= rDome + 0.1) {
      const zDrumBot = eaves + Math.min(
        roof.rise(dp.x - rDome, dp.y),
        roof.rise(dp.x + rDome, dp.y),
        roof.rise(dp.x, dp.y - rDome),
        roof.rise(dp.x, dp.y + rDome),
      ) - 0.28;
      const zDrumTop = eaves + roof.rise(dp.x, dp.y) + 0.65;
      revolve(c.mesh, dp.x, dp.y, zDrumBot, [[rDome, 0], [rDome, zDrumTop - zDrumBot]], pal.wall, 12);
      revolve(c.mesh, dp.x, dp.y, zDrumTop - 0.25, [[rDome + 0.08, 0], [rDome + 0.08, 0.25]], pal.accent, 12);
      revolve(c.mesh, dp.x, dp.y, zDrumTop, [[rDome * 1.06, 0], [rDome * 0.94, rDome * 0.42], [rDome * 0.6, rDome * 0.85], [0, rDome * 1.15]], shade(pal.roof, 1.08), near ? 14 : 8);
      cylinder(c.mesh, [dp.x, dp.y, zDrumTop + rDome * 1.1], [dp.x, dp.y, zDrumTop + 0.65 + rDome * 1.1], 0.07, pal.accent, pal.accent, 6);
      peakZ = zDrumTop + 0.65 + rDome * 1.1;
    }
  } else {
    drawEavesRoof(c, roof, eaves, 0.60, pal.roof);
    if (rectShape) {
      const rZ = eaves + rise;
      const ext = c.hl + 0.62;
      const eaveOutZ = eaves + roof.rise(c.cu, c.cv + c.hw + 0.60);
      // Clean timber/gold ridge beam & flush gable bargeboards instead of bulky stone parapet blocks on the roof crest.
      cylinder(c.mesh, [c.cu - ext, c.cv, rZ + 0.05], [c.cu + ext, c.cv, rZ + 0.05], 0.095, pal.accent, shade(pal.accent, 0.85), 6);
      for (const side of [-1, 1]) {
        const gx = c.cu + side * (c.hl + 0.58);
        cylinder(c.mesh, [gx, c.cv - c.hw - 0.60, eaveOutZ - 0.02], [gx, c.cv, rZ + 0.05], 0.075, pal.wood, shade(pal.wood, 0.85), 5);
        cylinder(c.mesh, [gx, c.cv + c.hw + 0.60, eaveOutZ - 0.02], [gx, c.cv, rZ + 0.05], 0.075, pal.wood, shade(pal.wood, 0.85), 5);
      }
    }
    // Raised central clerestory attic lantern placed safely inside any complex polygon!
    const lHl = rectShape ? c.hl * 0.46 : clamp(dp.dist * 0.56, 0.9, c.hl * 0.46);
    const lHw = rectShape ? c.hw * 0.42 : clamp(dp.dist * 0.52, 0.9, c.hw * 0.42);
    if ((fullTerrace || !rectShape) && boxFitsInRing(dp.x, dp.y, lHl, lHw, c.uv, 0.08)) {
      const zR = eaves + roof.rise(dp.x, dp.y);
      const down: P3 = [0, 0, -1];
      const soffitRing = (x0: number, y0: number, x1: number, y1: number, pad: number, z: number, col: RGB) => {
        const ox0 = x0 - pad, oy0 = y0 - pad, ox1 = x1 + pad, oy1 = y1 + pad;
        c.mesh.flat([ox0, oy0, z], [ox1, oy0, z], [x1, y0, z], col, undefined, down);
        c.mesh.flat([ox0, oy0, z], [x1, y0, z], [x0, y0, z], col, undefined, down);
        c.mesh.flat([ox1, oy0, z], [ox1, oy1, z], [x1, y1, z], col, undefined, down);
        c.mesh.flat([ox1, oy0, z], [x1, y1, z], [x1, y0, z], col, undefined, down);
        c.mesh.flat([ox1, oy1, z], [ox0, oy1, z], [x0, y1, z], col, undefined, down);
        c.mesh.flat([ox1, oy1, z], [x0, y1, z], [x1, y1, z], col, undefined, down);
        c.mesh.flat([ox0, oy1, z], [ox0, oy0, z], [x0, y0, z], col, undefined, down);
        c.mesh.flat([ox0, oy1, z], [x0, y0, z], [x0, y1, z], col, undefined, down);
      };
      localBox(c.mesh, dp.x - lHl, dp.y - lHw, dp.x + lHl, dp.y + lHw, eaves + 0.25, zR + 0.85, pal.wall, pal.stone);
      localBox(c.mesh, dp.x - lHl - 0.14, dp.y - lHw - 0.14, dp.x + lHl + 0.14, dp.y + lHw + 0.14, zR + 0.82, zR + 0.96, pal.accent, pal.accent);
      soffitRing(dp.x - lHl, dp.y - lHw, dp.x + lHl, dp.y + lHw, 0.14, zR + 0.82, shade(pal.accent, 0.65));
      pyramid(c.mesh, [[dp.x - lHl - 0.28, dp.y - lHw - 0.28], [dp.x + lHl + 0.28, dp.y - lHw - 0.28], [dp.x + lHl + 0.28, dp.y + lHw + 0.28], [dp.x - lHl - 0.28, dp.y + lHw + 0.28]], zR + 0.96, 0.84, pal.roof);
      soffitRing(dp.x - lHl - 0.14, dp.y - lHw - 0.14, dp.x + lHl + 0.14, dp.y + lHw + 0.14, 0.14, zR + 0.96, shade(pal.roof, 0.55));
      peakZ = Math.max(peakZ, zR + 1.8);
    } else if (rectShape) {
      peakZ = eaves + rise + 0.145;
    } else {
      peakZ = eaves + roof.rise(dp.x, dp.y);
    }
  }

  if (c.door >= 0 && hasDoor) {
    addEntry({ halfWidth: 0.72, depth: 0.5, topZ: 0.24, tread: shade(pal.stone, 1.18), side: shade(pal.stone, 0.88), kind: "step" });
  }
  const effRoof: Roof = isMeso ? { rise: () => peakZ - eaves, lines: [] } : { rise: (u, v) => Math.max(roof.rise(u, v), peakZ - eaves), lines: roof.lines };
  if (isMeso && s.eraBand >= 3 && s.role === "civic") {
    drawEraCrown(c, planeRoof([]), peakZ, s, pal, { lightUv: coreUv, lightDoor: coreDoor });
  } else if (isMeso && s.eraBand === 5) {
    drawEraCrown(c, effRoof, eaves, s, pal, { lightUv: coreUv, lightDoor: coreDoor });
  } else if (s.eraBand === 5 && c.opts.lod !== "far" && coreDoor >= 0) {
    const sp = edgeSpace(c.mesh, coreUv, coreDoor);
    if (sp.e.len > 3.2) {
      const top = Math.min(eaves - 0.3, 2.9);
      for (const u of [-1.18, 1.18]) {
        sp.slab(u - 0.14, u + 0.14, 0.04, 0.26, top - 0.34, top - 0.1, rgb("#f0d18c"), pal.dark);
        sp.slab(u - 0.06, u + 0.06, 0.0, 0.28, top - 0.1, top - 0.02, pal.dark, pal.dark);
      }
    }
  }
  return effRoof;
}

/** Main entry point called by townKit.ts `body()` whenever `c.opts.culture` is set. */
export function buildCulturalBody(c: Ctx, b: Body, s: StyleIdentity, addEntry: (o: EntryOpts) => void): Roof {
  switch (s.token.arch) {
    case "russian":
      return buildRussian(c, b, s, addEntry);
    case "nordic":
      return buildNordic(c, b, s, addEntry);
    case "timberframe":
      return buildTimberframe(c, b, s, addEntry);
    case "pagoda":
      return buildPagoda(c, b, s, addEntry);
    case "stilt":
      return buildStilt(c, b, s, addEntry);
    case "courtyard":
      return buildCourtyard(c, b, s, addEntry);
    case "sahel":
      return buildSahel(c, b, s, addEntry);
    case "rondavel":
      return buildRondavel(c, b, s, addEntry);
    case "terrace":
      return buildTerrace(c, b, s, addEntry);
  }
}

export function cultureRelief(_c: Ctx, _b: Body, _roof: Roof, _s: StyleIdentity): void {
  // Handled directly inside buildCulturalBody so massing, verandas, arches, and roofs integrate cleanly.
}

/** Builds a distinctive miniature well matching each of the nine architectural styles. */
export function buildCulturalWell(c: Ctx, s: StyleIdentity): void {
  const pal = paletteFor(c, s);
  const red = c.tint ? mixRgb(rgb("#9e3d2b"), c.tint, 0.35) : rgb("#9e3d2b");
  const r = clamp(Math.min(c.hl, c.hw) * 0.56, 0.5, 0.85);
  const water = rgb(TOWN_COLORS.water[0]);
  const near = c.opts.lod !== "far";
  const drawWater = (z: number, radius: number) => revolve(c.mesh, 0, 0, z, [[radius, 0], [0, 0]], water, 12);

  // Shared helper: closed rectangular perimeter frame connecting four posts at z0..z1.
  const rectRing = (hx: number, hy: number, z0: number, z1: number, th: number, col: RGB) => {
    localBox(c.mesh, -hx - th, -hy - th, hx + th, -hy + th, z0, z1, col, col);
    localBox(c.mesh, -hx - th, hy - th, hx + th, hy + th, z0, z1, col, col);
    localBox(c.mesh, -hx - th, -hy - th, -hx + th, hy + th, z0, z1, col, col);
    localBox(c.mesh, hx - th, -hy - th, hx + th, hy + th, z0, z1, col, col);
  };
  const brace = (a: P3, b: P3, rad: number, col: RGB) => cylinder(c.mesh, a, b, rad, col, col, 4);

  switch (s.token.arch) {
    case "russian": {
      // Square notched log-crib ("сруб"), 4 bulbous kubyshka posts joined by a top tie-frame + windlass under tented roof!
      const pOff = r * 0.9;
      localBox(c.mesh, -r, -r, r, r, 0, 0.82, shade(pal.wall, 0.88), pal.wall, PATTERN.cabin);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        prism(c.mesh, square(sx * (r + 0.04), sy * (r + 0.04), 0.22), 0, 0.86, shade(pal.wall, 0.72), shade(pal.wall, 0.82));
        drawKubyshka(c.mesh, sx * pOff, sy * pOff, 0.82, 2.02, pal.accent, near);
      }
      // Solid square tie-beam ("обвязка") uniting all 4 kubyshka pillars + diagonal ceiling rafters under the tent.
      rectRing(pOff, pOff, 1.98, 2.14, 0.09, pal.accent);
      brace([-pOff, -pOff, 2.06], [pOff, pOff, 2.06], 0.06, pal.wood);
      brace([-pOff, pOff, 2.06], [pOff, -pOff, 2.06], 0.06, pal.wood);
      // Windlass support uprights anchored from curb up to the top tie-beams + crank roller.
      for (const sx of [-1, 1]) {
        prism(c.mesh, square(sx * pOff, 0, 0.1), 0.82, 2.02, pal.wood, pal.wood);
      }
      cylinder(c.mesh, [-pOff, 0, 1.48], [pOff, 0, 1.48], 0.06, pal.wood, pal.wood, 6);
      drawWater(0.83, r * 0.72);
      // Solid soffit underside closing the tented roof directly atop the tie-frame.
      revolve(c.mesh, 0, 0, 2.06, [[0, 0], [r * 1.62, 0]], shade(red, 0.5), 8);
      revolve(c.mesh, 0, 0, 2.06, [[r * 1.48, 0], [r * 1.48, 0.12]], pal.accent, 8);
      revolve(c.mesh, 0, 0, 2.14, [[r * 1.62, 0], [0.08, 1.45]], red, 8);
      revolve(c.mesh, 0, 0, 3.49, [[0.14, 0], [0.22, 0.14], [0.16, 0.28], [0, 0.42]], pal.accent, 8);
      break;
    }
    case "nordic": {
      // Round curb, two full-height gable posts reaching the ridgepole, collar ties, eave plates & knee braces!
      const pOff = r + 0.08;
      const hw = 0.78;
      const eaveZ = 2.1;
      const ridgeZ = 3.05;
      revolve(c.mesh, 0, 0, 0, [[r, 0], [r, 0.82], [r * 0.78, 0.82], [r * 0.78, 0.6]], shade(pal.wall, 0.88), 8);
      drawWater(0.6, r * 0.78);
      // Posts run all the way from ground up to the ridgepole (zero floating gap!).
      for (const sx of [-1, 1]) {
        const px = sx * pOff;
        prism(c.mesh, square(px, 0, 0.14), 0, ridgeZ, pal.accent, pal.accent);
        // Horizontal gable tie-beam uniting the front/back eaves across each post.
        localBox(c.mesh, px - 0.07, -hw + 0.06, px + 0.07, hw - 0.06, eaveZ - 0.06, eaveZ + 0.06, pal.accent, pal.accent);
        // Diagonal A-braces connecting each post to both gable eaves and upward slopes.
        brace([px, 0, 1.62], [px, -hw + 0.1, eaveZ], 0.05, pal.accent);
        brace([px, 0, 1.62], [px, hw - 0.1, eaveZ], 0.05, pal.accent);
      }
      // Side eave wall-plates linking the left and right gable frames together.
      for (const sy of [-1, 1]) {
        localBox(c.mesh, -pOff - 0.08, sy * (hw - 0.1) - 0.06, pOff + 0.08, sy * (hw - 0.1) + 0.06, eaveZ - 0.06, eaveZ + 0.06, pal.accent, pal.accent);
      }
      // Windlass roller connecting left & right uprights.
      cylinder(c.mesh, [-pOff, 0, 1.52], [pOff, 0, 1.52], 0.055, pal.wood, pal.wood, 6);
      const rf = roofOf("gable", r + 0.45, hw, ridgeZ - eaveZ);
      const tris = triangulate([[-r - 0.45, -hw], [r + 0.45, -hw], [r + 0.45, hw], [-r - 0.45, hw]]);
      if (tris) roofSurface(c.mesh, tris, eaveZ, rf, pal.roof, ROOF_FAC);
      cylinder(c.mesh, [-r - 0.5, 0, ridgeZ + 0.04], [r + 0.5, 0, ridgeZ + 0.04], 0.06, pal.accent, pal.accent, 5);
      break;
    }
    case "timberframe": {
      const pOff = r * 0.85;
      revolve(c.mesh, 0, 0, 0, [[r, 0], [r, 0.85], [r * 0.8, 0.85], [r * 0.8, 0.62]], pal.stone, 8);
      drawWater(0.62, r * 0.8);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        // Corner posts run all the way to z = 0 outside the octagonal curb (zero floating!).
        prism(c.mesh, square(sx * pOff, sy * pOff, 0.12), 0, 2.2, pal.accent, pal.accent);
        brace([sx * pOff, sy * pOff, 1.62], [sx * pOff * 0.52, sy * pOff, 2.08], 0.045, pal.accent);
        brace([sx * pOff, sy * pOff, 1.62], [sx * pOff, sy * pOff * 0.52, 2.08], 0.045, pal.accent);
      }
      rectRing(pOff, pOff, 2.02, 2.18, 0.075, pal.accent);
      cylinder(c.mesh, [-pOff, 0, 1.48], [pOff, 0, 1.48], 0.055, pal.wood, pal.wood, 6);
      for (const sx of [-1, 1]) prism(c.mesh, square(sx * pOff, 0, 0.08), 0, 2.08, pal.accent, pal.accent);
      // Solid eave plate closing the pyramid underside so it seats squarely across all four posts and tie-beams.
      localBox(c.mesh, -r * 1.25, -r * 1.25, r * 1.25, r * 1.25, 2.08, 2.18, shade(pal.roof, 0.55), pal.roof);
      pyramid(c.mesh, square(0, 0, r * 2.5), 2.18, 1.15, pal.roof);
      break;
    }
    case "pagoda": {
      const pOff = r * 0.9;
      localBox(c.mesh, -r, -r, r, r, 0, 0.78, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
      drawWater(0.79, r * 0.72);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        cylinder(c.mesh, [sx * pOff, sy * pOff, 0], [sx * pOff, sy * pOff, 2.2], 0.075, pal.accent, pal.accent, 6);
        // Dougong-style corner bracket struts linking posts solidly to the perimeter beam.
        brace([sx * pOff, sy * pOff, 1.66], [sx * pOff * 0.48, sy * pOff, 2.02], 0.048, pal.accent);
        brace([sx * pOff, sy * pOff, 1.66], [sx * pOff, sy * pOff * 0.48, 2.02], 0.048, pal.accent);
      }
      // Perimeter top tie-beams uniting all four lacquered corner columns.
      rectRing(pOff, pOff, 1.96, 2.14, 0.07, pal.accent);
      for (const sx of [-1, 1]) prism(c.mesh, square(sx * pOff, 0, 0.08), 0.78, 2.04, pal.accent, pal.accent);
      cylinder(c.mesh, [-pOff, 0, 1.44], [pOff, 0, 1.44], 0.055, pal.wood, pal.wood, 6);
      const wHl = r * 0.95, wOh = 0.56, wRise = 0.85, wLift = 0.44;
      const wT = pOff / (wHl + wOh);
      const wSag = wRise * Math.pow(1 - wT, 1.55);
      const wMidLift = wLift * 0.14 * Math.pow(wT, 2.8);
      const wZEave = 2.09 + 0.14 - wSag - wMidLift;
      curvedHipRoof(c.mesh, 0, 0, wHl, wHl, wZEave, wRise, wOh, wLift, pal.roof, pal.accent, near, true);
      break;
    }
    case "stilt": {
      const pOff = r * 1.12;
      prism(c.mesh, square(0, 0, r * 2.7), 0.35, 0.48, pal.dark, shade(pal.wood, 1.1), PATTERN.boards);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        cylinder(c.mesh, [sx * pOff, sy * pOff, 0], [sx * pOff, sy * pOff, 2.06], 0.06, pal.wood, pal.wood, 6);
        // Diagonal bamboo braces locking the corner posts into the upper ring frame.
        brace([sx * pOff, sy * pOff, 1.62], [sx * pOff * 0.56, sy * pOff, 2.0], 0.04, pal.accent);
        brace([sx * pOff, sy * pOff, 1.62], [sx * pOff, sy * pOff * 0.56, 2.0], 0.04, pal.accent);
      }
      // Bamboo perimeter tie-frame & central cross-rafters directly beneath the conical thatch soffit.
      rectRing(pOff, pOff, 1.94, 2.06, 0.065, pal.accent);
      brace([-pOff, 0, 2.0], [pOff, 0, 2.0], 0.05, pal.accent);
      brace([0, -pOff, 2.0], [0, pOff, 2.0], 0.05, pal.accent);
      revolve(c.mesh, 0, 0, 0.48, [[r * 0.78, 0], [r * 0.78, 0.56], [r * 0.62, 0.56], [r * 0.62, 0.38]], shade(pal.wall, 0.92), 10);
      drawWater(0.86, r * 0.62);
      conicalThatchRoof(c.mesh, 0, 0, r * 1.88, 2.04, 1.38, pal.roof, pal.accent, near ? 14 : 8);
      break;
    }
    case "courtyard": {
      const pOff = r * 0.9;
      revolve(c.mesh, 0, 0, 0, [[r * 1.05, 0], [r * 1.05, 0.86], [r * 0.8, 0.86], [r * 0.8, 0.62]], pal.wall, 8);
      drawWater(0.62, r * 0.8);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        localBox(c.mesh, sx * pOff - 0.14, sy * pOff - 0.14, sx * pOff + 0.14, sy * pOff + 0.14, 0, 2.2, pal.wall, pal.wall);
      }
      // Continuous masonry lintel ring & flush arch haunches embedded into both pier faces and ceiling!
      rectRing(pOff, pOff, 2.04, 2.2, 0.12, pal.wall);
      for (const side of [-1, 1]) {
        const yF = side * pOff, xF = side * pOff;
        brace([-pOff + 0.05, yF, 1.66], [-pOff * 0.34, yF, 2.2], 0.085, pal.accent);
        brace([pOff - 0.05, yF, 1.66], [pOff * 0.34, yF, 2.2], 0.085, pal.accent);
        brace([xF, -pOff + 0.05, 1.66], [xF, -pOff * 0.34, 2.2], 0.085, pal.accent);
        brace([xF, pOff - 0.05, 1.66], [xF, pOff * 0.34, 2.2], 0.085, pal.accent);
      }
      localBox(c.mesh, -r * 1.15, -r * 1.15, r * 1.15, r * 1.15, 2.18, 2.46, pal.wall, pal.roof);
      revolve(c.mesh, 0, 0, 2.46, [[r * 0.72, 0], [r * 0.66, 0.32], [r * 0.38, 0.62], [0, 0.78]], pal.accent, 12);
      break;
    }
    case "sahel": {
      const pOff = r * 0.96;
      revolve(c.mesh, 0, 0, 0, [[r * 1.04, 0], [r * 0.92, 0.88], [r * 0.72, 0.88], [r * 0.72, 0.6]], pal.wall, 8);
      drawWater(0.6, r * 0.72);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        localBox(c.mesh, sx * pOff - 0.16, sy * pOff - 0.16, sx * pOff + 0.16, sy * pOff + 0.16, 0, 2.18, pal.wall, pal.wall);
        revolve(c.mesh, sx * pOff, sy * pOff, 2.18, [[0.2, 0], [0.1, 0.45], [0, 0.85]], shade(pal.roof, 1.15), 6);
      }
      // Solid four-sided adobe-and-timber tie-frame uniting ALL four corner piers along both X and Y!
      rectRing(pOff, pOff, 1.82, 2.02, 0.1, pal.wall);
      for (const sy of [-pOff, -r * 0.45, 0, r * 0.45, pOff]) {
        cylinder(c.mesh, [-r * 1.28, sy, 1.82], [r * 1.28, sy, 1.82], 0.055, pal.accent, pal.accent, 4);
      }
      localBox(c.mesh, -pOff, -pOff, pOff, pOff, 1.88, 2.02, pal.wall, pal.roof);
      break;
    }
    case "rondavel": {
      const pR = r * 1.16;
      const eaveZ = 2.02;
      revolve(c.mesh, 0, 0, 0, [[r * 1.02, 0], [r * 1.02, 0.8], [r * 0.78, 0.8], [r * 0.78, 0.58]], pal.wall, 14);
      revolve(c.mesh, 0, 0, 0, [[r * 1.05, 0], [r * 1.05, 0.34]], pal.accent, 14);
      drawWater(0.58, r * 0.78);
      const pts: XY[] = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const p: XY = [Math.cos(a) * pR, Math.sin(a) * pR];
        pts.push(p);
        cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], eaveZ + 0.02], 0.06, pal.wood, pal.wood, 6);
        // Radial roof tie-beam connecting every post inward to the central hub beneath the cone!
        brace([p[0], p[1], eaveZ - 0.06], [0, 0, eaveZ - 0.06], 0.048, pal.wood);
      }
      // Closed hexagonal hardwood ring-beam ("обвязка") connecting ALL 6 posts together!
      for (let k = 0; k < 6; k++) {
        const a = pts[k], b = pts[(k + 1) % 6];
        brace([a[0], a[1], eaveZ - 0.06], [b[0], b[1], eaveZ - 0.06], 0.065, pal.accent);
      }
      // Windlass spanning directly between posts 0 and 3 (opposite sides!).
      cylinder(c.mesh, [pts[0][0], pts[0][1], 1.44], [pts[3][0], pts[3][1], 1.44], 0.052, pal.wood, pal.wood, 6);
      conicalThatchRoof(c.mesh, 0, 0, r * 1.78, eaveZ, 1.28, pal.roof, pal.accent, near ? 16 : 8);
      break;
    }
    case "terrace": {
      const pOff = r * 0.96;
      localBox(c.mesh, -r * 1.38, -r * 1.38, r * 1.38, r * 1.38, 0, 0.28, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
      localBox(c.mesh, -r * 1.0, -r * 1.0, r * 1.0, r * 1.0, 0.28, 0.88, shade(pal.stone, 1.05), shade(pal.stone, 1.18), PATTERN.masonry);
      drawWater(0.89, r * 0.68);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        localBox(c.mesh, sx * pOff - 0.14, sy * pOff - 0.14, sx * pOff + 0.14, sy * pOff + 0.14, 0.28, 2.15, pal.stone, pal.accent, PATTERN.masonry);
      }
      rectRing(pOff, pOff, 2.04, 2.2, 0.12, pal.stone);
      for (const sx of [-1, 1]) prism(c.mesh, square(sx * pOff, 0, 0.1), 0.88, 2.08, pal.wood, pal.wood);
      cylinder(c.mesh, [-pOff, 0, 1.48], [pOff, 0, 1.48], 0.055, pal.wood, pal.wood, 6);
      localBox(c.mesh, -r * 1.22, -r * 1.22, r * 1.22, r * 1.22, 2.1, 2.28, pal.accent, pal.accent);
      pyramid(c.mesh, square(0, 0, r * 2.75), 2.28, 0.72, pal.roof);
      localBox(c.mesh, -0.26, -0.26, 0.26, 0.26, 2.9, 3.22, pal.accent, shade(pal.accent, 1.15));
      break;
    }
  }
}
