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
  type Mesh,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import type { ArchStyle, StyleIdentity } from "../../sim/cultureCatalog";
import { beam, body, inRect, mix, part, pick, range, rebuildPosts, rect, splitLot, type Ctx, type Rect } from "../../map/townKit";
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

function cappedBox(mesh: Mesh, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, side: RGB, top: RGB): void {
  localBox(mesh, u0, v0, u1, v1, z0, z1, side, top);
  quadMesh(mesh, [u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0], shade(side, 0.5), undefined, [0, 0, -1]);
}

function drawYardFence(c: Ctx, yard: Rect, street: number, arch: ArchStyle, pal: Pal, near: boolean): void {
  const ring = rect(yard[0] + 0.12, yard[1] + 0.12, yard[2] - 0.12, yard[3] - 0.12);
  const houseSide = (street + 2) % 4;
  const isWall = arch === "courtyard" || arch === "sahel" || arch === "pagoda" || arch === "terrace";
  const fCol = isWall ? (arch === "terrace" ? pal.stone : pal.wall) : arch === "stilt" ? pal.bamboo : arch === "nordic" ? pal.wall : arch === "russian" ? (c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.3) : rgb("#8c6d4d")) : pal.wood;
  const cCol = arch === "pagoda" ? pal.roof : arch === "russian" ? (c.tint ? mix(rgb("#7b6044"), c.tint, 0.3) : rgb("#7b6044")) : arch === "sahel" ? pal.clay : shade(fCol, 1.12);

  for (let i = 0; i < 4; i++) {
    if (i === houseSide) continue;
    const a = ring[i], b = ring[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lerp = (t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const runs: [number, number][] = i === street && len > 4.2 ? [[0, 0.5 - 1.25 / len], [0.5 + 1.25 / len, 1]] : [[0, 1]];
    for (const [t0, t1] of runs) {
      const p0 = lerp(t0), p1 = lerp(t1);
      const rlen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (rlen < 0.25) continue;
      if (isWall) {
        const h = arch === "pagoda" ? 0.96 : arch === "terrace" ? 0.88 : 1.02;
        beam(c, p0, p1, 0, h, arch === "terrace" ? 0.28 : 0.22, fCol);
        beam(c, p0, p1, h, h + 0.1, arch === "terrace" ? 0.34 : 0.28, cCol);
        for (const p of [p0, p1]) {
          prism(c.mesh, square(p[0], p[1], arch === "sahel" ? 0.38 : 0.32), 0, h + (arch === "sahel" ? 0.44 : 0.24), fCol, cCol);
          if (arch === "sahel") pyramid(c.mesh, square(p[0], p[1], 0.38), h + 0.44, 0.32, cCol);
          if (arch === "courtyard") prism(c.mesh, square(p[0], p[1], 0.36), h + 0.04, h + 0.16, pal.accent, pal.accent);
        }
      } else {
        const h = arch === "russian" ? 0.96 : 0.88;
        const postCol = arch === "nordic" ? pal.accent : arch === "stilt" ? pal.bamboo : arch === "russian" ? (c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740")) : pal.wood;
        const n = near ? Math.max(1, Math.round(rlen / 1.8)) : 1;
        for (let k = 0; k <= n; k++) {
          const p: XY = [p0[0] + ((p1[0] - p0[0]) * k) / n, p0[1] + ((p1[1] - p0[1]) * k) / n];
          if (arch === "stilt" || arch === "rondavel") cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], h + 0.14], 0.055, postCol, pal.dark, 5);
          else prism(c.mesh, square(p[0], p[1], 0.13), 0, h + 0.12, postCol, cCol);
        }
        const zs = near ? [0.36, 0.76] : [0.56];
        for (const z of zs) {
          if (arch === "stilt" || arch === "rondavel") cylinder(c.mesh, [p0[0], p0[1], z], [p1[0], p1[1], z], 0.036, arch === "stilt" ? pal.bamboo : pal.straw, pal.dark, 4);
          else beam(c, p0, p1, z, z + 0.07, 0.06, fCol);
        }
      }
    }
  }

  // Gate arch on street side
  const sp = edgeSpace(c.mesh, ring, street);
  if (sp.e.len < 4.4) return;
  const gHalf = 1.25;
  const gTop = 2.35;
  for (const side of [-1, 1]) {
    const u = side * gHalf;
    if (arch === "pagoda") {
      sp.slab(u - 0.2, u + 0.2, -0.2, 0.2, 0, 0.26, pal.stone, shade(pal.stone, 1.1));
      const p = sp.point(u, 0);
      cylinder(c.mesh, [p[0], p[1], 0.26], [p[0], p[1], gTop], 0.11, pal.accent, pal.dark, 7);
    } else if (arch === "sahel") {
      sp.slab(u - 0.34, u + 0.34, -0.34, 0.34, 0, gTop, pal.wall, pal.clay);
      const p = sp.point(u, 0);
      pyramid(c.mesh, square(p[0], p[1], 0.56), gTop, 0.56, pal.clay);
    } else if (arch === "courtyard" || arch === "terrace") {
      sp.slab(u - 0.3, u + 0.3, -0.3, 0.3, 0, gTop, fCol, cCol);
      if (arch === "courtyard") sp.slab(u - 0.32, u + 0.32, -0.32, 0.32, gTop - 0.32, gTop - 0.14, pal.accent, pal.accent);
    } else if (arch === "russian") {
      const ruField = c.tint ? mix(rgb("#7f7b72"), c.tint, 0.22) : rgb("#7f7b72");
      const ruPodklet = c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740");
      sp.slab(u - 0.22, u + 0.22, -0.22, 0.22, 0, 0.18, ruField, shade(ruField, 1.08));
      sp.slab(u - 0.14, u + 0.14, -0.14, 0.14, 0.18, gTop, ruPodklet, cCol);
      if (near) sp.beam(u, 0, gTop - 0.58, u > 0 ? u - 0.44 : u + 0.44, 0, gTop - 0.14, 0.042, ruPodklet, 4);
    } else {
      const p = sp.point(u, 0);
      cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], gTop], 0.1, arch === "stilt" ? pal.bamboo : arch === "nordic" ? pal.accent : pal.wood, pal.dark, 6);
    }
  }
  if (arch === "russian") {
    const ruRoof = c.tint ? mix(rgb("#5c5a52"), c.tint, 0.38) : rgb("#5c5a52");
    const ruLog = c.tint ? mix(rgb("#8c6d4d"), c.tint, 0.35) : rgb("#8c6d4d");
    const ruRidge = c.tint ? mix(rgb("#4e4032"), c.tint, 0.35) : rgb("#4e4032");
    const ruTrim = c.tint ? mix(rgb("#c8b99e"), c.tint, 0.28) : rgb("#c8b99e");
    sp.slab(-gHalf - 0.1, gHalf + 0.1, -0.14, 0.14, gTop - 0.16, gTop + 0.04, cCol, ruLog);
    miniGable(c.mesh, sp, 0, gHalf + 0.18, -0.46, 0.46, gTop - 0.02, 0.68, 0.16, ruRoof, ruLog, ruTrim, false);
    c.mesh.flat(sp.at(-(gHalf + 0.18), -0.46, gTop - 0.02), sp.at(gHalf + 0.18, -0.46, gTop - 0.02), sp.at(0, -0.46, gTop + 0.62), ruLog, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
    sp.beam(0, -0.56, gTop + 0.7, 0, 0.72, gTop + 0.7, 0.064, ruRidge, 6);
  }
  else if (arch === "nordic") {
    miniGable(c.mesh, sp, 0, gHalf + 0.18, -0.46, 0.46, gTop - 0.04, 0.72, 0.16, pal.roof, pal.wall, pal.accent, near);
    c.mesh.flat(sp.at(-(gHalf + 0.18), -0.46, gTop - 0.04), sp.at(gHalf + 0.18, -0.46, gTop - 0.04), sp.at(0, -0.46, gTop + 0.64), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  }
  else if (arch === "timberframe") {
    miniGable(c.mesh, sp, 0, gHalf + 0.16, -0.44, 0.44, gTop - 0.04, 0.68, 0.16, pal.roof, pal.wall, pal.dark, false);
    c.mesh.flat(sp.at(-(gHalf + 0.16), -0.44, gTop - 0.04), sp.at(gHalf + 0.16, -0.44, gTop - 0.04), sp.at(0, -0.44, gTop + 0.6), pal.wall, undefined, [-sp.e.n[0], -sp.e.n[1], 0]);
  }
  else if (arch === "pagoda") {
    sp.beam(-gHalf, 0, gTop - 0.06, gHalf, 0, gTop - 0.06, 0.1, pal.accent, 5);
    sp.slab(-0.1, 0.1, -0.1, 0.1, gTop - 0.06, gTop + 0.65, pal.accent, pal.accent);
    const p = sp.point(0, 0);
    curvedHipRoof(c.mesh, p[0], p[1], street === 0 || street === 2 ? gHalf + 0.1 : 0.62, street === 0 || street === 2 ? 0.62 : gHalf + 0.1, gTop, 0.72, 0.4, 0.3, pal.roof, pal.accent, near, false);
  } else if (arch === "stilt") {
    sp.beam(-gHalf, 0, gTop - 0.06, gHalf, 0, gTop - 0.06, 0.09, pal.bamboo, 5);
    const p = sp.point(0, 0);
    const alongU = street === 0 || street === 2;
    saddleThatchRoof(c.mesh, p[0], p[1], alongU ? 1.28 : 0.58, alongU ? 0.58 : 1.28, gTop - 0.02, 0.78, 0.22, 0.2, pal.roof, pal.bamboo, near);
  } else if (arch === "courtyard" || arch === "terrace") {
    sp.slab(-gHalf - 0.32, gHalf + 0.32, -0.34, 0.34, gTop - 0.06, gTop + 0.2, arch === "terrace" ? shade(pal.stone, 1.08) : pal.wall, arch === "terrace" ? shade(pal.stone, 1.18) : pal.accent);
    quadMesh(c.mesh, sp.at(-gHalf - 0.32, -0.34, gTop - 0.06), sp.at(gHalf + 0.32, -0.34, gTop - 0.06), sp.at(gHalf + 0.32, 0.34, gTop - 0.06), sp.at(-gHalf - 0.32, 0.34, gTop - 0.06), pal.dark, undefined, [0, 0, -1]);
  }
}

export function buildCulturalGumno(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const pal = makePal(c, s);
  const near = c.opts.lod !== "far";

  const { house, yard, street } = splitLot(c, 0.6);
  const h = part(c, house);
  const eaves = clamp(c.height * 0.32, 1.7, 2.2);
  const rise = clamp(Math.min(h.hw, h.hl) * 2 * range(c, 0.6, 0.72), 3, 5.5);
  const logs = c.r() < 0.4;
  const pat = logs ? PATTERN.logs : PATTERN.boards;
  body(h, {
    eaves,
    roof: c.r() < 0.6 ? "gable" : "halfhip",
    rise,
    overhang: 0.5,
    wall: pick(c, logs ? TOWN_COLORS.logs : TOWN_COLORS.planks),
    roofC: pick(c, TOWN_COLORS.thatch),
    pat,
    doorPat: pat + GATE,
    plinth: false,
  });

  // --- Styled threshing floor pad at yard center ---
  const yCenter = inRect(yard, 0.5, 0.5);
  const yMin = Math.min(yard[2] - yard[0], yard[3] - yard[1]);
  const floorR = yMin * 0.32;
  if (arch === "pagoda" || arch === "timberframe") {
    cappedBox(c.mesh, yCenter[0] - floorR, yCenter[1] - floorR, yCenter[0] + floorR, yCenter[1] + floorR, 0, 0.08, pal.stone, shade(pal.stone, 1.1));
  } else if (arch === "stilt") {
    cappedBox(c.mesh, yCenter[0] - floorR, yCenter[1] - floorR, yCenter[0] + floorR, yCenter[1] + floorR, 0, 0.14, pal.bamboo, shade(pal.bamboo, 1.12));
  } else {
    const rimCol = arch === "terrace" ? pal.stone : arch === "courtyard" || arch === "sahel" ? pal.wall : pal.wood;
    revolve(c.mesh, yCenter[0], yCenter[1], 0, [[floorR, 0], [floorR, 0.08], [0, 0.08]], pick(c, TOWN_COLORS.soil), near ? 12 : 8);
    if (near) revolve(c.mesh, yCenter[0], yCenter[1], 0.06, [[floorR + 0.08, 0], [floorR + 0.08, 0.14], [floorR - 0.12, 0.14], [floorR - 0.12, 0]], rimCol, 12);
  }

  // --- Grain stacks, granary silos & drying canopies (p1, p2 inside yard) ---
  const p1 = inRect(yard, 0.25, 0.55);
  const p2 = inRect(yard, 0.75, 0.45);
  const rr = yMin * 0.2;

  if (arch === "russian") {
    const ruPodklet = c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740");
    const ruRidge = c.tint ? mix(rgb("#4e4032"), c.tint, 0.35) : rgb("#4e4032");
    for (const [p, k] of [[p1, 1], [p2, 0.85]] as [XY, number][]) {
      // Low timber dunnage crib (подстожье) lifting grain stack off damp earth.
      revolve(c.mesh, p[0], p[1], 0, [[rr * 1.02 * k, 0], [rr * 1.02 * k, 0.14], [0, 0.14]], ruPodklet, near ? 10 : 6);
      revolve(c.mesh, p[0], p[1], 0.12, [[rr * k, 0], [rr * 1.06 * k, rr * 0.65 * k], [rr * 0.65 * k, rr * 1.45 * k], [0, rr * 1.95 * k]], pal.straw, near ? 10 : 6);
      // Central wooden stozhar pole rising through stack peak.
      cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], rr * 2.35 * k], 0.06, ruRidge, ruRidge, 5);
    }
  } else if (arch === "nordic") {
    // Nordic hesja hay-drying ladder rack + golden stack.
    revolve(c.mesh, p2[0], p2[1], 0, [[rr * 0.88, 0], [rr * 0.92, rr * 0.6], [0, rr * 1.85]], pal.straw, near ? 9 : 6);
    for (const sOff of [-0.9, 0.9]) {
      prism(c.mesh, square(p1[0] + sOff, p1[1], 0.12), 0, 2.05, pal.wood, pal.accent);
    }
    for (const z of near ? [0.55, 1.05, 1.55] : [1.05]) beam(c, [p1[0] - 0.9, p1[1]], [p1[0] + 0.9, p1[1]], z, z + 0.08, 0.08, pal.wood);
    localBox(c.mesh, p1[0] - 0.78, p1[1] - 0.24, p1[0] + 0.78, p1[1] + 0.24, 0.35, 1.65, pal.straw, shade(pal.straw, 1.08));
    cappedBox(c.mesh, p1[0] - 1.02, p1[1] - 0.34, p1[0] + 1.02, p1[1] + 0.34, 1.98, 2.08, pal.roof, pal.roof);
  } else if (arch === "timberframe") {
    // Open oak-post hay barrack canopy over rectangular bales.
    for (const sx of [-0.75, 0.75]) for (const sy of [-0.65, 0.65]) {
      prism(c.mesh, square(p1[0] + sx, p1[1] + sy, 0.14), 0, 2.05, pal.dark, pal.dark);
    }
    localBox(c.mesh, p1[0] - 0.56, p1[1] - 0.48, p1[0] + 0.56, p1[1] + 0.48, 0, 1.15, pal.straw, shade(pal.straw, 1.1));
    cappedBox(c.mesh, p1[0] - 0.9, p1[1] - 0.8, p1[0] + 0.9, p1[1] + 0.8, 2.05, 2.15, pal.roof, pal.roof);
    pyramid(c.mesh, rect(p1[0] - 0.9, p1[1] - 0.8, p1[0] + 0.9, p1[1] + 0.8), 2.15, 0.78, pal.roof);
    localBox(c.mesh, p2[0] - rr * 0.7, p2[1] - rr * 0.7, p2[0] + rr * 0.7, p2[1] + rr * 0.7, 0, rr * 1.1, pal.straw, shade(pal.straw, 1.08));
  } else if (arch === "pagoda") {
    // Rice-straw sheaves bound with crimson bands + raised bamboo winnowing table.
    for (const [p, k] of [[p1, 1], [p2, 0.85]] as [XY, number][]) {
      revolve(c.mesh, p[0], p[1], 0, [[rr * k, 0], [rr * 0.92 * k, rr * 0.85 * k], [rr * 0.4 * k, rr * 1.55 * k], [0, rr * 1.8 * k]], pal.straw, near ? 9 : 6);
      if (near) revolve(c.mesh, p[0], p[1], rr * 0.75 * k, [[rr * 0.94 * k, 0], [rr * 0.9 * k, 0.14]], pal.accent, 8);
    }
  } else if (arch === "stilt") {
    // Sweeping saddleThatchRoof shade shelter over raised bamboo grain rack (posts capped strictly under curved soffit).
    const eaveZ = 1.92, rise = 0.92, oh = 0.28, flare = 0.22;
    const uN = clamp(0.82 / (0.85 + oh), 0, 1);
    const tN = clamp(0.72 / (0.75 + oh), 0, 1);
    const zR = eaveZ + rise + flare * uN * uN;
    const roofAtPost = zR - (zR - (eaveZ - 0.42)) * Math.pow(tN, 0.72);
    const postTop = Math.min(eaveZ, roofAtPost - 0.12);
    for (const sx of [-0.82, 0.82]) for (const sy of [-0.72, 0.72]) {
      cylinder(c.mesh, [p1[0] + sx, p1[1] + sy, 0], [p1[0] + sx, p1[1] + sy, postTop], 0.08, pal.bamboo, pal.dark, 5);
    }
    cappedBox(c.mesh, p1[0] - 0.85, p1[1] - 0.75, p1[0] + 0.85, p1[1] + 0.75, 0.4, 0.52, pal.bamboo, pal.straw);
    saddleThatchRoof(c.mesh, p1[0], p1[1], 0.85, 0.75, eaveZ, rise, oh, flare, pal.roof, pal.bamboo, near);
    revolve(c.mesh, p2[0], p2[1], 0, [[rr * 0.82, 0], [rr * 0.85, rr * 0.65], [0, rr * 1.5]], pal.straw, near ? 8 : 6);
  } else if (arch === "courtyard") {
    // Domed earthen beehive grain silo + turquoise collar band!
    revolve(c.mesh, p1[0], p1[1], 0, [[rr * 0.96, 0], [rr * 1.0, rr * 0.9], [rr * 0.8, rr * 1.6], [rr * 0.35, rr * 2.1], [0, rr * 2.28]], pal.wall, near ? 10 : 6);
    if (near) revolve(c.mesh, p1[0], p1[1], rr * 0.9, [[rr * 1.03, 0], [rr * 1.03, 0.16]], pal.accent, 10);
    revolve(c.mesh, p2[0], p2[1], 0, [[rr * 0.8, 0], [rr * 0.85, rr * 0.55], [0, rr * 1.45]], pal.straw, near ? 8 : 6);
  } else if (arch === "sahel") {
    // Iconic tapered Sahel mudbrick granary bin with projecting torons & conical thatch hat!
    revolve(c.mesh, p1[0], p1[1], 0, [[rr * 0.88, 0], [rr * 0.98, 0.32], [rr * 0.86, 1.55], [rr * 0.72, 2.0]], pal.wall, near ? 10 : 6);
    conicalThatchRoof(c.mesh, p1[0], p1[1], rr * 0.98, 1.92, 0.88, pal.roof, pal.clay, near ? 10 : 6);
    if (near) cylinder(c.mesh, [p1[0] - rr * 1.05, p1[1], 1.45], [p1[0] + rr * 1.05, p1[1], 1.45], 0.05, pal.dark, pal.dark, 4);
    revolve(c.mesh, p2[0], p2[1], 0, [[rr * 0.78, 0], [rr * 0.82, rr * 0.55], [0, rr * 1.38]], pal.straw, near ? 8 : 6);
  } else if (arch === "rondavel") {
    // Raised miniature thatched circular basket-granary on stone piers!
    for (const sx of [-0.55, 0.55]) for (const sy of [-0.55, 0.55]) {
      prism(c.mesh, square(p1[0] + sx, p1[1] + sy, 0.24), 0, 0.45, pal.stone, pal.stone);
    }
    cappedBox(c.mesh, p1[0] - 0.72, p1[1] - 0.72, p1[0] + 0.72, p1[1] + 0.72, 0.45, 0.56, pal.wood, pal.wood);
    revolve(c.mesh, p1[0], p1[1], 0.56, [[rr * 0.72, 0], [rr * 0.84, 0.85], [rr * 0.76, 1.3]], pal.straw, near ? 10 : 6);
    conicalThatchRoof(c.mesh, p1[0], p1[1], rr * 1.05, 1.8, 0.85, pal.roof, pal.accent, near ? 10 : 6);
    revolve(c.mesh, p2[0], p2[1], 0, [[rr * 0.78, 0], [rr * 0.85, rr * 0.6], [0, rr * 1.45]], pal.straw, near ? 8 : 6);
  } else {
    // Highland terrace stone-pier winnowing canopy + stepped grain piles.
    for (const sx of [-0.75, 0.75]) for (const sy of [-0.65, 0.65]) {
      prism(c.mesh, square(p1[0] + sx, p1[1] + sy, 0.3), 0, 1.92, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
    }
    cappedBox(c.mesh, p1[0] - 0.96, p1[1] - 0.86, p1[0] + 0.96, p1[1] + 0.86, 1.92, 2.1, shade(pal.stone, 1.08), shade(pal.stone, 1.18));
    localBox(c.mesh, p1[0] - 0.5, p1[1] - 0.42, p1[0] + 0.5, p1[1] + 0.42, 0, 0.72, pal.straw, shade(pal.straw, 1.12));
    localBox(c.mesh, p2[0] - rr * 0.8, p2[1] - rr * 0.8, p2[0] + rr * 0.8, p2[1] + rr * 0.8, 0, 0.42, pal.stone, pal.straw, PATTERN.masonry);
    localBox(c.mesh, p2[0] - rr * 0.56, p2[1] - rr * 0.56, p2[0] + rr * 0.56, p2[1] + rr * 0.56, 0.42, 1.02, pal.straw, shade(pal.straw, 1.1));
  }

  drawYardFence(c, yard, street, arch, pal, near);
  if (c.opts.upgrading) rebuildPosts(c, h.uv, eaves, pal.wood);
}
