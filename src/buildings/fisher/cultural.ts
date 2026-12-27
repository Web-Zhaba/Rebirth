import {
  conicalThatchRoof,
  curvedHipRoof,
  drawWindow3D,
  edgeSpace,
  localBox,
  miniGable,
  quadMesh,
  saddleThatchRoof,
  steppedMerlons,
} from "../../map/culturalRoofs";
import {
  DOOR,
  PATTERN,
  band,
  clamp,
  cornerPosts,
  cylinder,
  offsetRing,
  prism,
  pyramid,
  revolve,
  rgb,
  roofOf,
  shade,
  shiftRoof,
  square,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import type { StyleIdentity } from "../../sim/cultureCatalog";
import { barrel, beam, ccw, crate, eavesRoof, mix, part, pick, range, rect, type Ctx } from "../../map/townKit";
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

export function buildCulturalFisher(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const pal = makePal(c, s);
  const near = c.opts.lod !== "far";
  const { hl, hw } = c;
  const deck = 0.6;
  const pileCol =
    arch === "courtyard" || arch === "terrace"
      ? pal.stone
      : arch === "sahel"
        ? pal.wall
        : arch === "pagoda"
          ? pal.accent
          : arch === "stilt"
            ? pal.bamboo
            : shade(pal.wood, 0.78);
  const deckCol = arch === "terrace" ? pal.stone : arch === "stilt" ? pal.bamboo : pal.wood;

  // --- Pier piles & deck ---
  cornerPosts(c.mesh, c.uv, deck - 0.12, pileCol, arch === "courtyard" || arch === "sahel" || arch === "terrace" ? 0.34 : 0.22);
  const inner = offsetRing(c.uv, -0.15) ?? c.uv;
  for (let i = 0; i < inner.length; i++) {
    const a = inner[i], b = inner[(i + 1) % inner.length];
    const n = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.3);
    for (let k = 1; k < n; k++) {
      const p: XY = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      prism(c.mesh, square(p[0], p[1], arch === "courtyard" || arch === "sahel" ? 0.28 : 0.18), 0, deck - 0.12, pileCol, pileCol);
      if (near && arch === "stilt" && k === 1) {
        cylinder(c.mesh, [a[0], a[1], 0.08], [p[0], p[1], deck - 0.14], 0.036, pal.dark, pal.dark, 4);
      }
    }
  }
  const rim = offsetRing(c.uv, 0.05);
  if (rim) prism(c.mesh, rim, deck - 0.3, deck - 0.1, shade(deckCol, 0.58), shade(deckCol, 0.58));
  prism(c.mesh, c.uv, deck - 0.12, deck, deckCol, deckCol, arch === "terrace" ? PATTERN.masonry : PATTERN.boards);

  // Mooring posts at the open +u end.
  const ends = [...inner].sort((p, q) => q[0] - p[0]).slice(0, 2);
  for (const p of ends) {
    cylinder(c.mesh, [p[0], p[1], deck - 0.06], [p[0], p[1], deck + 0.92], arch === "sahel" ? 0.14 : 0.1, pileCol, pal.dark, near ? 7 : 5);
    if (arch === "pagoda" && near) {
      prism(c.mesh, square(p[0], p[1], 0.22), deck + 0.88, deck + 1.08, rgb("#f0d18c"), pal.dark);
      pyramid(c.mesh, square(p[0], p[1], 0.32), deck + 1.08, 0.18, pal.roof);
    }
    if (arch === "sahel") pyramid(c.mesh, square(p[0], p[1], 0.24), deck + 0.88, 0.26, pal.clay);
  }

  // --- Boathouse hut at back ---
  const h = part(c, [-hl + 0.3, -hw * 0.5, -hl * 0.1, hw * 0.5]);
  const top = deck + 1.92;
  const rise = clamp(h.hw * 0.65, 0.82, 1.25);

  if (arch === "russian") {
    const tRu = (hex: string, f = 0.32) => (c.tint ? mix(rgb(hex), c.tint, f) : rgb(hex));
    const ruPodklet = tRu("#6c5740", 0.3);
    const ruLog = tRu("#8c6d4d", 0.35);
    const ruRoof = tRu("#5c5a52", 0.38);
    const ruRidge = tRu("#4e4032", 0.35);
    const ruTrim = tRu("#c8b99e", 0.28);
    const roof = shiftRoof(roofOf("gable", h.hl, h.hw, rise), h.cu, h.cv);
    band(c.mesh, h.uv, top, roof, 0, null, ruLog, PATTERN.cabin, top, 1, PATTERN.cabin + DOOR, deck);
    eavesRoof(h, roof, top, 0.34, ruRoof);
    cylinder(c.mesh, [h.cu - h.hl - 0.34, h.cv, top + rise + 0.06], [h.cu + h.hl + 0.34, h.cv, top + rise + 0.06], 0.072, ruRidge, ruRidge, 6);
    const sp = edgeSpace(c.mesh, h.uv, 1);
    for (const sSide of [-1, 1]) {
      const pt = sp.point(sSide * h.hw * 0.65, 0.44);
      prism(c.mesh, square(pt[0], pt[1], 0.14), deck, top - 0.1, ruPodklet, ruLog);
      if (near) {
        sp.beam(sSide * h.hw * 0.65, 0.44, top - 0.52, sSide * h.hw * 0.65, 0.02, top - 0.14, 0.038, ruPodklet, 4);
      }
    }
    miniGable(c.mesh, sp, 0, h.hw * 0.72, -0.05, 0.58, top - 0.14, 0.62, 0.14, ruRoof, ruLog, ruTrim, false);
    sp.beam(0, -0.06, top + 0.54, 0, 0.84, top + 0.54, 0.055, ruRidge, 6);
  } else if (arch === "nordic") {
    const roof = shiftRoof(roofOf("gable", h.hl, h.hw, rise + 0.18), h.cu, h.cv);
    band(c.mesh, h.uv, top, roof, 0, null, pal.wall, PATTERN.boards, top, 1, PATTERN.boards + DOOR, deck);
    if (near) {
      const glassCol = rgb("#2b3640");
      for (const i of [0, 2, 3]) {
        const wsp = edgeSpace(c.mesh, h.uv, i);
        if (wsp.e.len >= 1.6) {
          drawWindow3D(wsp, 0, deck + 0.62, top - 0.36, Math.min(0.32, wsp.e.len * 0.22), pal.accent, glassCol, shade(pal.accent, 0.92));
        }
      }
    }
    eavesRoof(h, roof, top, 0.32, pal.roof);
    const sp = edgeSpace(c.mesh, h.uv, 1);
    miniGable(c.mesh, sp, 0, h.hw * 0.55, -0.02, 0.42, top - 0.22, 0.55, 0.12, pal.roof, pal.wall, pal.accent, near);
  } else if (arch === "timberframe") {
    const roof = shiftRoof(roofOf("gambrel", h.hl, h.hw, rise + 0.1), h.cu, h.cv);
    band(c.mesh, h.uv, top, roof, 0, null, pal.wall, PATTERN.house, top, 1, PATTERN.house + DOOR, deck);
    eavesRoof(h, roof, top, 0.28, pal.roof);
    cornerPosts(c.mesh, h.uv, top, pal.dark, 0.16, deck);
  } else if (arch === "pagoda") {
    const pSeat = pagodaRoofSeat(h.hl, h.hw, top, 1.05, 0.48, 0.36);
    band(c.mesh, h.uv, top, shiftRoof(roofOf("flat", h.hl, h.hw, 0), h.cu, h.cv), 0, null, pal.wall, PATTERN.house, top, 1, PATTERN.house + DOOR, deck);
    cornerPosts(c.mesh, h.uv, pSeat.cornerTop, pal.accent, 0.16, deck);
    curvedHipRoof(c.mesh, h.cu, h.cv, h.hl, h.hw, pSeat.zEave, 1.05, 0.48, 0.36, pal.roof, pal.accent, near, false);
  } else if (arch === "stilt") {
    band(c.mesh, h.uv, top, shiftRoof(roofOf("flat", h.hl, h.hw, 0), h.cu, h.cv), 0, null, pal.wall, PATTERN.boards, top, 1, PATTERN.boards + DOOR, deck);
    cornerPosts(c.mesh, h.uv, top, pal.bamboo, 0.16, deck);
    const zEaveS = saddleRoofSeat(h.hw, top, 1.18, 0.38);
    saddleThatchRoof(c.mesh, h.cu, h.cv, h.hl, h.hw, zEaveS, 1.18, 0.38, 0.24, pal.roof, pal.bamboo, near);
  } else if (arch === "courtyard") {
    band(c.mesh, h.uv, top, shiftRoof(roofOf("flat", h.hl, h.hw, 0), h.cu, h.cv), 0, null, pal.wall, PATTERN.plain, top, 1, PATTERN.plain + DOOR, deck);
    localBox(c.mesh, h.cu - h.hl - 0.04, h.cv - h.hw - 0.04, h.cu + h.hl + 0.04, h.cv + h.hw + 0.04, top - 0.22, top, pal.accent, pal.accent);
    localBox(c.mesh, h.cu - h.hl - 0.04, h.cv - h.hw - 0.04, h.cu + h.hl + 0.04, h.cv + h.hw + 0.04, top, top + 0.12, pal.wall, shade(pal.wall, 1.14));
    if (near) steppedMerlons(c.mesh, h.uv, top + 0.06, 0.18, 0.26, pal.wall, pal.accent);
    else {
      for (const p of h.uv) prism(c.mesh, square(p[0], p[1], 0.28), top + 0.06, top + 0.5, pal.wall, pal.accent);
    }
  } else if (arch === "sahel") {
    band(c.mesh, h.uv, top, shiftRoof(roofOf("flat", h.hl, h.hw, 0), h.cu, h.cv), 0, null, pal.wall, PATTERN.plain, top, 1, PATTERN.plain + DOOR, deck);
    localBox(c.mesh, h.cu - h.hl - 0.03, h.cv - h.hw - 0.03, h.cu + h.hl + 0.03, h.cv + h.hw + 0.03, top - 0.04, top + 0.16, pal.wall, pal.clay);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const px = h.cu + sx * (h.hl - 0.08), py = h.cv + sy * (h.hw - 0.08);
      pyramid(c.mesh, square(px, py, 0.3), top + 0.14, 0.56, pal.clay);
      if (near) cylinder(c.mesh, [px - 0.22, py, top - 0.45], [px + 0.22, py, top - 0.45], 0.04, pal.dark, pal.dark, 4);
    }
  } else if (arch === "rondavel") {
    const rad = Math.min(h.hl, h.hw) * 0.96;
    revolve(c.mesh, h.cu, h.cv, deck, [[rad, 0], [rad, top - deck]], pal.wall, near ? 12 : 8);
    localBox(c.mesh, h.cu + rad * 0.65, h.cv - 0.38, h.cu + rad * 1.02, h.cv + 0.38, deck, deck + 1.48, pal.dark, pal.dark);
    conicalThatchRoof(c.mesh, h.cu, h.cv, rad * 1.24, top - 0.06, 1.05, pal.roof, pal.accent, near ? 12 : 8);
  } else {
    band(c.mesh, h.uv, top, shiftRoof(roofOf("flat", h.hl, h.hw, 0), h.cu, h.cv), 0, null, pal.stone, PATTERN.masonry, top, 1, PATTERN.masonry + DOOR, deck);
    localBox(c.mesh, h.cu - h.hl - 0.16, h.cv - h.hw - 0.16, h.cu + h.hl + 0.16, h.cv + h.hw + 0.16, top, top + 0.22, shade(pal.stone, 1.08), shade(pal.stone, 1.18));
    quadMesh(c.mesh, [h.cu - h.hl - 0.16, h.cv - h.hw - 0.16, top], [h.cu + h.hl + 0.16, h.cv - h.hw - 0.16, top], [h.cu + h.hl + 0.16, h.cv + h.hw + 0.16, top], [h.cu - h.hl - 0.16, h.cv + h.hw + 0.16, top], pal.dark, undefined, [0, 0, -1]);
    localBox(c.mesh, h.cu - 0.38, h.cv - 0.38, h.cu + 0.38, h.cv + 0.38, top + 0.22, top + 0.56, pal.stone, pal.accent);
    cylinder(c.mesh, [h.cu, h.cv, top + 0.52], [h.cu, h.cv, top + 1.05], 0.045, pal.accent, pal.accent, 5);
  }

  // --- Drying rack (zero floating gaps!) ---
  const ur = hl * 0.42, w = hw * 0.45, topZ = deck + 1.65, lowZ = deck + 0.95;
  const iron = rgb(TOWN_COLORS.iron[0]), silver = mix(iron, rgb(TOWN_COLORS.trim[0]), 0.65);
  const rPostCol = arch === "pagoda" ? pal.accent : arch === "stilt" ? pal.bamboo : pal.wood;
  for (const v of [-w, w]) prism(c.mesh, square(ur, v, 0.12), deck, topZ + 0.08, rPostCol, pal.dark);
  for (const z of [topZ, lowZ]) cylinder(c.mesh, [ur, -w, z], [ur, w, z], 0.048, rPostCol, pal.dark, 5);
  const fish = (v: number, z: number) => {
    const len = range(c, 0.3, 0.42);
    prism(c.mesh, rect(ur - 0.035, v - 0.09, ur + 0.035, v + 0.09), z - len, z + 0.01, silver, shade(silver, 0.8));
  };
  for (let k = 0; k < (near ? 7 : 4); k++) {
    const n = near ? 6 : 3;
    fish(-w + 0.25 + (k * (2 * w - 0.5)) / n, topZ);
  }
  for (let k = 0; k < (near ? 3 : 2); k++) fish(0.3 + (k * (w - 0.6)) / (near ? 2 : 1), lowZ);
  const net = mix(rgb(TOWN_COLORS.canvas[1]), iron, 0.35);
  prism(c.mesh, rect(ur - 0.025, -w + 0.1, ur + 0.025, -0.1), lowZ - 0.6, lowZ + 0.01, net, net);
  if (near) {
    for (let k = 0; k < 4; k++) {
      const v = -w + 0.2 + (k * (w - 0.5)) / 3;
      prism(c.mesh, square(ur, v, 0.08), lowZ - 0.09, lowZ + 0.02, rgb(TOWN_COLORS.hide[0]), rgb(TOWN_COLORS.hide[0]));
    }
  }

  // --- Small boat along +v edge ---
  const ub = hl * 0.45, vb = hw * 0.78, lb = Math.min(2.4, hl * 0.8), wb = 0.8;
  const hullCol = arch === "pagoda" ? pal.accent : arch === "sahel" ? shade(pal.wood, 0.72) : pal.wood;
  const hull = ccw([[ub - lb / 2, vb], [ub - lb / 2 + 0.55, vb - wb / 2], [ub + lb / 2 - 0.55, vb - wb / 2], [ub + lb / 2, vb], [ub + lb / 2 - 0.55, vb + wb / 2], [ub - lb / 2 + 0.55, vb + wb / 2]]);
  prism(c.mesh, hull, deck, deck + 0.4, hullCol, shade(hullCol, 0.56));
  const light = shade(pal.wood, 1.2);
  for (const sOff of [-0.3, 0.3]) prism(c.mesh, rect(ub + sOff - 0.06, vb - wb / 2 + 0.1, ub + sOff + 0.06, vb + wb / 2 - 0.1), deck + 0.38, deck + 0.46, light, light);
  cylinder(c.mesh, [ub - lb / 2 + 0.1, vb - 0.12, deck + 0.44], [ub + lb / 2 - 0.1, vb + 0.22, deck + 0.56], 0.026, light, light, 5);

  // --- Crates, barrels / amphorae, fish basket, rope coil ---
  const vs = -hw + 0.55;
  crate(c, [-hl * 0.3, vs], 0.55, deck);
  if (arch === "courtyard" || arch === "sahel") {
    revolve(c.mesh, hl * 0.05, vs, deck, [[0.18, 0], [0.28, 0.35], [0.16, 0.65], [0, 0.68]], pal.clay, near ? 8 : 6);
    revolve(c.mesh, hl * 0.05 + 0.62, vs, deck, [[0.16, 0], [0.26, 0.32], [0.14, 0.6], [0, 0.62]], pal.clay, near ? 8 : 6);
  } else {
    barrel(c, [hl * 0.05, vs], 0.28, 0.75, deck);
    barrel(c, [hl * 0.05 + 0.62, vs], 0.26, 0.7, deck);
  }
  const basket = arch === "stilt" ? pal.bamboo : pick(c, TOWN_COLORS.thatch);
  const cb: XY = [hl * 0.05 + 0.3, vs + 0.85];
  revolve(c.mesh, cb[0], cb[1], deck, [[0.2, 0], [0.28, 0.2], [0.3, 0.32], [0.24, 0.32], [0, 0.26]], basket, near ? 8 : 6);
  for (const sOff of [-0.1, 0.1]) prism(c.mesh, rect(cb[0] + sOff - 0.03, cb[1] - 0.12, cb[0] + sOff + 0.03, cb[1] + 0.12), deck + 0.24, deck + 0.38, silver, shade(silver, 0.8));
  revolve(c.mesh, hl - 0.7, vs, deck, [[0.3, 0], [0.3, 0.12], [0.18, 0.12], [0.18, 0.02], [0, 0.02]], rgb(TOWN_COLORS.hide[0]), near ? 9 : 6);

  // Exact original workSpots.
  c.workSpot(ur - 0.72, hw * 0.21, 0, deck);
  c.workSpot(ur + 0.72, -hw * 0.25, Math.PI, deck);
  c.workSpot(hl - 0.55, hw * 0.24, 0, deck);
  c.workSpot(cb[0] - 0.72, cb[1], 0, deck);
}
