import { clamp, cylinder, PATTERN, prism, pyramid, revolve, rgb, shade, square, type RGB } from "../../map/modelGeometry";
import { curvedHipRoof, isNearRect, quadMesh } from "../../map/culturalRoofs";
import { body, beam, edgeBox, frameOf, part, pick, splitLot, type Ctx, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";
import type { StyleIdentity } from "../../sim/cultureCatalog";

// A village fire watch: masonry equipment shed, timber alarm tower and an open water tub.
// The tub sits in the middle of the street-facing yard, between clear lanes for the brigade.

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f, a[2] * (1 - f) + b[2] * f];

/** Mirror of culturalForm.ts roof ridge heights so the fire watchtower clears every style's steep roof. */
function actualRoofTop(eaves: number, h: Ctx, s: StyleIdentity, fallbackTop: number): number {
  const arch = s.token.arch;
  const wid = Math.min(h.hl, h.hw) * 2;
  const cold = s.climate === "cold";
  const mc = s.climate === "mountain-coast";
  if (arch === "nordic") {
    const e = clamp(eaves, 2.5, 6.2);
    return e + clamp(wid * (cold ? 0.6 : mc ? 0.54 : 0.56), 1.9, 4.6);
  }
  if (arch === "timberframe") {
    const full = Math.min(h.hl, h.hw) >= 2.2;
    const e = full ? clamp(Math.max(eaves, 4.1), 3.8, 6.4) : clamp(eaves, 2.7, 5.5);
    return e + clamp(wid * 0.5, 1.9, 4.4);
  }
  if (arch === "stilt") {
    const full = Math.min(h.hl, h.hw) >= 2.2;
    const deck = full ? 1.48 : 0.42;
    const wallH = full ? clamp(Math.max(eaves - 0.65, 2.55), 2.5, 4.4) : clamp(eaves, 2.5, 4.2);
    const e = deck + wallH;
    const rise = clamp(wid * (cold ? 0.62 : 0.54), 2.1, 4.4);
    const flare = s.cultureId === "culture.pacific" ? 0.95 : 0.72;
    return e + rise + flare + 0.2;
  }
  if (arch === "pagoda") {
    const full = Math.min(h.hl, h.hw) >= 2.7;
    const e = clamp(eaves, 2.9, 6.2);
    if (full) {
      const uMin = Math.min(h.hl * 0.62, h.hw * 0.62);
      return e + 0.3 + clamp(uMin * 2 * 0.42, 1.6, 3.0) + 0.52;
    }
    return e + clamp(wid * (cold ? 0.46 : 0.38), 1.6, 3.5) + 0.52;
  }
  if (arch === "rondavel") {
    const e = clamp(Math.min(eaves, 3.8), 2.5, 4.4);
    const rV = Math.min(h.hl, h.hw) * 0.93;
    return e + clamp(rV * (cold ? 0.95 : 0.8), 2.3, 4.2) + 0.85;
  }
  if (arch === "courtyard" && s.cultureId === "culture.straits") {
    return clamp(Math.max(eaves, 3.3), 3.1, 6.2) + clamp(wid * 0.28, 1.1, 2.6);
  }
  return fallbackTop;
}

/** Computes street-front core inset matching culturalForm.ts civic geometry so apparatus doors seat flush on the real wall. */
function doorWallOffset(h: Ctx, s: StyleIdentity, street: number): { o: number; z0: number; z1: number } {
  const rect = isNearRect(h.uv);
  const minHalf = Math.min(h.hl, h.hw);
  const span = street === 0 || street === 2 ? h.hl * 2 : h.hw * 2;
  const depth = street === 0 || street === 2 ? h.hw * 2 : h.hl * 2;
  const fits = (back: number, front: number, side: number) => rect && span - side * 2 >= 2.4 && depth - front - back >= 2.2;
  const arch = s.token.arch;
  if (arch === "pagoda" && minHalf >= 2.7 && fits(0.62, 1.02, 0.72)) return { o: -1.02, z0: 0.56, z1: 2.35 };
  if (arch === "stilt" && minHalf >= 2.2 && fits(0.58, 1.05, 0.68)) return { o: -1.05, z0: 1.48, z1: 3.72 };
  if (arch === "courtyard" && minHalf >= 2.5 && fits(0, 1.28, 0)) return { o: -1.28, z0: 0.24, z1: 2.75 };
  if (arch === "terrace" && minHalf >= 2.5 && fits(0.36, 1.18, 0.36)) return { o: -1.18, z0: 0.72, z1: 2.75 };
  if (arch === "timberframe" && minHalf >= 2.2 && fits(0.18, 0.32, 0.22)) return { o: -0.32, z0: 0, z1: 2.02 };
  if (arch === "russian") {
    const ruStone = s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3;
    return { o: ruStone ? 0.08 : 0.04, z0: ruStone ? 0.5 : 0.38, z1: 2.75 };
  }
  return { o: 0.001, z0: 0, z1: 2.75 };
}

/** Cultural alarm lookout tower, gate doors, water vessel and equipment rack across all 9 styles. */
function culturalDepotYard(c: Ctx, h: Ctx, F: ReturnType<typeof frameOf>, street: number, s: StyleIdentity, eaves: number, roofTop: number): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const wall = c.tint ?? rgb(s.token.wall);
  const roof = c.tint ? mixRgb(rgb(s.token.roof), c.tint, 0.4) : rgb(s.token.roof);
  const accent = c.tint ? mixRgb(rgb(s.token.accent), c.tint, 0.35) : rgb(s.token.accent);
  const dark = shade(accent, 0.52);
  const wood = shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9);
  const stone = c.tint ? mixRgb(rgb("#9f988a"), c.tint, 0.22) : rgb("#9f988a");
  const red = rgb("#954b37"), brass = rgb("#c69a54");
  const isRu = arch === "russian";
  const ruStone = isRu && (s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3);
  const ruBlend = (hex: string, f = 0.2): RGB => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
  const ruIron = ruBlend("#484e52", 0.2), ruVerd = ruBlend("#4f6d63", 0.2), ruLime = ruBlend("#d6cfc0", 0.18);
  const ruBrick = ruBlend("#80503d", 0.2), ruLog = ruBlend("#7b6044", 0.24), ruPost = ruBlend("#6c5740", 0.22);
  const ruAspen = ruBlend("#5c5a52", 0.22), ruHardware = rgb("#404447");
  const doorCol = arch === "pagoda" ? rgb("#9e3d2b") : isRu ? (ruStone ? ruIron : rgb("#5c4736")) : arch === "sahel" || arch === "courtyard" ? shade(wood, 0.85) : red;
  const strapCol = isRu ? ruHardware : dark;

  // Double apparatus doors seated flush on the real street-facing core wall (accounting for civic verandas/arcades/jetties).
  const dw = doorWallOffset(h, s, street);
  const leafTop = Math.min(dw.z1 - 0.14, dw.z0 + 2.49);
  const strapZs = leafTop - dw.z0 >= 1.9 ? [dw.z0 + 0.4, leafTop - 0.54] : [dw.z0 + 0.36, leafTop - 0.38];
  prism(c.mesh, edgeBox(h.uv, street, -1.48, 1.48, dw.o, dw.o + 0.12), dw.z0, dw.z1, strapCol, strapCol);
  for (const [a, b] of [[-1.3, -0.045], [0.045, 1.3]]) {
    prism(c.mesh, edgeBox(h.uv, street, a, b, dw.o + 0.12, dw.o + 0.17), dw.z0 + 0.08, leafTop, doorCol, doorCol, PATTERN.boards);
    for (const z of strapZs) prism(c.mesh, edgeBox(h.uv, street, a, b, dw.o + 0.17, dw.o + 0.205), z, z + 0.085, strapCol, strapCol);
  }

  // Lookout alarm tower anchored slightly beside center so it never collides with central turrets/domes!
  const sideShift = arch === "pagoda" || arch === "courtyard" || arch === "sahel" || arch === "terrace" ? h.hl * 0.46 : 0;
  const u = h.cu - sideShift, v = h.cv;
  const tBase = arch === "stilt" ? 0 : Math.max(2.9, eaves - 0.1);
  const estTop = Math.max(roofTop, actualRoofTop(eaves, h, s, roofTop));
  // Ensure the alarm watchtower & open bell gallery rise clearly above every style's real steep roof ridge.
  const shaftTop = isRu
    ? Math.max(ruStone ? 6.6 : 7.6, estTop + (ruStone ? 0.55 : 0.45))
    : arch === "sahel"
      ? Math.max(5.6, estTop + 0.4)
      : arch === "pagoda"
        ? Math.max(5.3, estTop + 0.45)
        : Math.max(5.2, estTop + 0.45);
  const tShaftCol = isRu ? (ruStone ? ruLime : ruLog) : arch === "courtyard" || arch === "sahel" ? wall : arch === "terrace" ? stone : arch === "pagoda" ? rgb("#9e3d2b") : wood;
  const tPat = isRu ? (ruStone ? PATTERN.masonry : PATTERN.cabin) : arch === "terrace" ? PATTERN.masonry : arch === "courtyard" || arch === "sahel" ? PATTERN.plain : PATTERN.boards;
  const postCol = isRu ? (ruStone ? ruIron : ruPost) : arch === "pagoda" ? rgb("#9e3d2b") : dark;
  const beamCol = isRu ? (ruStone ? ruHardware : rgb("#4e4032")) : dark;
  prism(c.mesh, square(u, v, 1.68), arch === "stilt" ? 0 : tBase - 1.5, shaftTop, tShaftCol, shade(tShaftCol, 0.78), tPat);
  if (isRu) {
    // Watchman's gallery collar (балкон-обход) with closed underside soffit & subtle brick/timber belt.
    if (ruStone) {
      prism(c.mesh, square(u, v, 1.78), shaftTop - 1.45, shaftTop - 1.24, ruBrick, ruBrick, PATTERN.masonry);
    }
    const gSq = square(u, v, 2.04);
    prism(c.mesh, gSq, shaftTop - 0.18, shaftTop + 0.04, ruStone ? ruIron : ruPost, ruStone ? ruIron : ruPost);
    quadMesh(c.mesh, [gSq[0][0], gSq[0][1], shaftTop - 0.18], [gSq[3][0], gSq[3][1], shaftTop - 0.18], [gSq[2][0], gSq[2][1], shaftTop - 0.18], [gSq[1][0], gSq[1][1], shaftTop - 0.18], shade(ruStone ? ruIron : ruPost, 0.5), undefined, [0, 0, -1]);
    if (near) {
      for (const sd of [-0.94, 0.94]) {
        beam(c, [u - 0.94, v + sd], [u + 0.94, v + sd], shaftTop + 0.56, shaftTop + 0.64, 0.06, beamCol);
        beam(c, [u + sd, v - 0.94], [u + sd, v + 0.94], shaftTop + 0.56, shaftTop + 0.64, 0.06, beamCol);
        for (const t of [-0.9, 0, 0.9]) {
          prism(c.mesh, square(u + t, v + sd, 0.06), shaftTop + 0.04, shaftTop + 0.58, beamCol, beamCol);
          if (t !== -0.9 && t !== 0.9) prism(c.mesh, square(u + sd, v + t, 0.06), shaftTop + 0.04, shaftTop + 0.58, beamCol, beamCol);
        }
      }
    }
  }
  for (const dx of [-0.71, 0.71]) for (const dy of [-0.71, 0.71]) {
    if (arch === "stilt" || arch === "rondavel") cylinder(c.mesh, [u + dx, v + dy, shaftTop], [u + dx, v + dy, shaftTop + 1.18], 0.1, beamCol, beamCol, 5);
    else prism(c.mesh, square(u + dx, v + dy, 0.19), shaftTop, shaftTop + 1.18, postCol, beamCol);
  }
  // Tie-beams uniting posts + yoke crossbar + hanger stem welded into roof cap above!
  for (const dy of [-0.71, 0.71]) cylinder(c.mesh, [u - 0.75, v + dy, shaftTop + 1.05], [u + 0.75, v + dy, shaftTop + 1.05], 0.06, beamCol, beamCol, 5);
  cylinder(c.mesh, [u, v - 0.75, shaftTop + 1.05], [u, v + 0.75, shaftTop + 1.05], 0.06, beamCol, beamCol, 5);
  cylinder(c.mesh, [u, v, shaftTop + 1.28], [u, v, shaftTop + 0.68], 0.045, beamCol, beamCol, 4);
  revolve(c.mesh, u, v, shaftTop + 0.2, [[0.38, 0], [0.31, 0.09], [0.22, 0.43], [0.11, 0.57], [0, 0.57]], brass, near ? 8 : 6);
  // Roof cap styled per tradition (all overhanging caps closed underneath!).
  const capZ = shaftTop + 1.15;
  const capCol = isRu ? (ruStone ? ruVerd : ruAspen) : roof;
  if (arch === "pagoda") {
    for (const dx of [-0.71, 0.71]) for (const dy of [-0.71, 0.71]) {
      prism(c.mesh, square(u + dx, v + dy, 0.19), shaftTop + 1.0, capZ + 0.35, rgb("#9e3d2b"), dark);
    }
    curvedHipRoof(c.mesh, u, v, 0.86, 0.86, capZ - 0.12, 0.96, 0.44, 0.34, roof, rgb("#9e3d2b"), near, false);
  } else if (arch === "courtyard") {
    prism(c.mesh, square(u, v, 1.98), capZ - 0.06, capZ + 0.26, wall, accent);
    quadMesh(c.mesh, [u - 0.99, v - 0.99, capZ - 0.06], [u - 0.99, v + 0.99, capZ - 0.06], [u + 0.99, v + 0.99, capZ - 0.06], [u + 0.99, v - 0.99, capZ - 0.06], shade(wall, 0.52), undefined, [0, 0, -1]);
    revolve(c.mesh, u, v, capZ + 0.24, [[0.72, 0], [0.76, 0.28], [0.5, 0.68], [0, 1.05]], accent, near ? 10 : 6);
  } else if (arch === "sahel") {
    prism(c.mesh, square(u, v, 1.96), capZ - 0.06, capZ + 0.3, wall, shade(wall, 1.12));
    quadMesh(c.mesh, [u - 0.98, v - 0.98, capZ - 0.06], [u - 0.98, v + 0.98, capZ - 0.06], [u + 0.98, v + 0.98, capZ - 0.06], [u + 0.98, v - 0.98, capZ - 0.06], shade(wall, 0.52), undefined, [0, 0, -1]);
    revolve(c.mesh, u, v, capZ + 0.28, [[0.58, 0], [0.3, 0.72], [0, 1.25]], shade(roof, 1.12), 6);
    if (near) for (const o of [-0.45, 0.45]) cylinder(c.mesh, [u - 1.15, v + o, capZ + 0.1], [u + 1.15, v + o, capZ + 0.1], 0.055, accent, accent, 4);
  } else if (arch === "rondavel") {
    revolve(c.mesh, u, v, capZ, [[1.28, 0], [0, 0]], shade(capCol, 0.48), 8);
    revolve(c.mesh, u, v, capZ, [[1.28, 0], [0, 1.12]], capCol, 8);
  } else if (isRu) {
    // Authentic hipped metal/aspen каланча cap with closed underside soffit & slender iron finial (zero red!).
    const sqCap = square(u, v, 2.02);
    prism(c.mesh, sqCap, capZ - 0.06, capZ + 0.12, shade(capCol, 0.78), capCol);
    quadMesh(c.mesh, [sqCap[0][0], sqCap[0][1], capZ - 0.06], [sqCap[3][0], sqCap[3][1], capZ - 0.06], [sqCap[2][0], sqCap[2][1], capZ - 0.06], [sqCap[1][0], sqCap[1][1], capZ - 0.06], shade(capCol, 0.48), undefined, [0, 0, -1]);
    const capH = ruStone ? 1.28 : 1.44;
    pyramid(c.mesh, square(u, v, 2.28), capZ + 0.12, capH, capCol);
    quadMesh(c.mesh, [u - 1.14, v - 1.14, capZ + 0.12], [u - 1.14, v + 1.14, capZ + 0.12], [u + 1.14, v + 1.14, capZ + 0.12], [u + 1.14, v - 1.14, capZ + 0.12], shade(capCol, 0.46), undefined, [0, 0, -1]);
    cylinder(c.mesh, [u, v, capZ + capH + 0.04], [u, v, capZ + capH + 0.68], 0.04, beamCol, beamCol, 4);
  } else if (arch === "terrace") {
    prism(c.mesh, square(u, v, 2.02), capZ - 0.04, capZ + 0.24, accent, stone, PATTERN.masonry);
    quadMesh(c.mesh, [u - 1.01, v - 1.01, capZ - 0.04], [u - 1.01, v + 1.01, capZ - 0.04], [u + 1.01, v + 1.01, capZ - 0.04], [u + 1.01, v - 1.01, capZ - 0.04], shade(accent, 0.5), undefined, [0, 0, -1]);
    prism(c.mesh, square(u, v, 1.24), capZ + 0.24, capZ + 0.72, stone, accent, PATTERN.masonry);
  } else {
    const sqCap = square(u, v, 1.96);
    prism(c.mesh, sqCap, capZ - 0.06, capZ + 0.12, shade(capCol, 0.72), capCol);
    quadMesh(c.mesh, [sqCap[0][0], sqCap[0][1], capZ - 0.06], [sqCap[3][0], sqCap[3][1], capZ - 0.06], [sqCap[2][0], sqCap[2][1], capZ - 0.06], [sqCap[1][0], sqCap[1][1], capZ - 0.06], shade(capCol, 0.48), undefined, [0, 0, -1]);
    pyramid(c.mesh, square(u, v, 2.2), capZ + 0.12, arch === "nordic" ? 1.52 : 1.05, capCol);
    quadMesh(c.mesh, [u - 1.1, v - 1.1, capZ + 0.12], [u - 1.1, v + 1.1, capZ + 0.12], [u + 1.1, v + 1.1, capZ + 0.12], [u + 1.1, v - 1.1, capZ + 0.12], shade(capCol, 0.46), undefined, [0, 0, -1]);
  }

  // Water tub (or carved masonry cistern in desert/mountain traditions!).
  const [x, y] = F.at(0, 1.15);
  const seg = near ? 12 : 8;
  const masonryTub = arch === "courtyard" || arch === "sahel" || arch === "terrace";
  if (masonryTub) {
    const tubCol = arch === "terrace" ? stone : shade(wall, 0.94);
    revolve(c.mesh, x, y, 0, [[0.86, 0], [0.88, 0.92], [0.7, 0.92], [0.68, 0.72]], tubCol, arch === "terrace" ? 8 : seg);
    revolve(c.mesh, x, y, 0.72, [[0.68, 0], [0, 0]], pick(c, TOWN_COLORS.water), arch === "terrace" ? 8 : seg);
    if (arch === "courtyard") revolve(c.mesh, x, y, 0.76, [[0.89, 0], [0.89, 0.12]], accent, seg);
  } else {
    const tubCol = isRu ? ruPost : arch === "pagoda" ? rgb("#9e3d2b") : wood;
    const hoopCol = isRu ? ruHardware : dark;
    revolve(c.mesh, x, y, 0, [[0.74, 0], [0.84, 0.4], [0.88, 0.91], [0.76, 0.91], [0.72, 0.72]], tubCol, seg);
    revolve(c.mesh, x, y, 0.72, [[0.72, 0], [0, 0]], pick(c, TOWN_COLORS.water), seg);
    for (const z of [0.16, 0.64]) revolve(c.mesh, x, y, z, [[0.82, 0], [0.86, 0.09]], hoopCol, seg);
  }

  // Spare pails, ladder rack & fire hooks in the open yard.
  const propWood = isRu ? ruLog : wood;
  const propIron = isRu ? ruHardware : dark;
  for (const side of [-1.4, 1.4]) {
    const p = F.at(side, 1.05);
    revolve(c.mesh, p[0], p[1], 0, [[0.19, 0], [0.24, 0.38], [0.2, 0.38], [0.15, 0.12]], propIron, near ? 8 : 6);
  }
  const rack = F.L * 0.32, back = F.D * 0.76;
  for (const off of [rack - 0.32, rack + 0.32]) {
    const p = F.at(off, back);
    prism(c.mesh, square(p[0], p[1], 0.1), 0, 2.6, propWood, propWood);
  }
  for (let z = 0.35; z < 2.6; z += 0.35) beam(c, F.at(rack - 0.32, back), F.at(rack + 0.32, back), z, z + 0.08, 0.07, propWood);
  const a = F.at(-F.L * 0.39, back), b = F.at(-F.L * 0.15, back);
  for (const p of [a, b]) prism(c.mesh, square(p[0], p[1], 0.1), 0, 1.65, propIron, propIron);
  beam(c, a, b, 1.45, 1.55, 0.08, propWood);
  for (const f of [0.18, 0.5, 0.82]) {
    const p = F.at(-F.L * (0.39 - 0.24 * f), back);
    prism(c.mesh, square(p[0], p[1], 0.06), 0, 1.65, propWood, propWood);
    const tip = F.at(-F.L * (0.39 - 0.24 * f) + 0.25, back);
    beam(c, p, tip, 1.6, 1.67, 0.06, propIron);
  }

  for (const [ss, dd] of [[-2.25, 1.0], [2.25, 1.0], [0, F.D - 0.75]]) {
    const p = F.at(ss, dd);
    c.workSpot(p[0], p[1], Math.atan2(y - p[1], x - p[0]));
  }
}

function depot(c: Ctx): void {
  const { house, yard, street } = splitLot(c, 0.63);
  const h = part(c, house), F = frameOf(yard, street);
  const timber = pick(c, TOWN_COLORS.planks), stone = pick(c, TOWN_COLORS.stone);
  const red = rgb("#954b37"), dark = rgb("#514035"), brass = rgb("#c69a54");
  const eaves = 3.2;
  const r = body(h, { eaves, roof: "gable", rise: 1.65, overhang: 0.25,
    wall: stone, roofC: red, pat: PATTERN.masonry, doorPat: PATTERN.masonry, plinth: false });
  if (c.opts.culture) {
    culturalDepotYard(c, h, F, street, c.opts.culture, eaves, eaves + r.rise(h.cu, h.cv));
    return;
  }
  // Masonry is a separate shader pattern, so the two leaves are actual boards.
  const gate = street;
  prism(c.mesh, edgeBox(h.uv, gate, -1.48, 1.48, .001, .12), 0, 2.75, dark, dark);
  for (const [a, b] of [[-1.3, -.045], [.045, 1.3]]) {
    prism(c.mesh, edgeBox(h.uv, gate, a, b, .12, .17), .08, 2.57, red, red, PATTERN.boards);
    for (const z of [.48, 1.95]) prism(c.mesh, edgeBox(h.uv, gate, a, b, .17, .205), z, z + .085, dark, dark);
  }

  // Square lookout rising above the shed's ridge, capped by a small wooden pyramidal roof.
  const tower = [h.cu, h.cv] as const;
  const [u, v] = tower;
  prism(c.mesh, square(u, v, 1.65), 3.1, 5.2, timber, shade(timber, 0.75), PATTERN.boards);
  for (const x of [-0.71, 0.71]) for (const y of [-0.71, 0.71])
    prism(c.mesh, square(u + x, v + y, 0.19), 5.2, 6.35, dark, dark);
  // Alarm bell beneath the roof; yoke crossbar & continuous hanger rod anchor bell and clapper solidly to posts and roof cap.
  for (const dy of [-0.71, 0.71]) cylinder(c.mesh, [u - 0.75, v + dy, 6.2], [u + 0.75, v + dy, 6.2], 0.06, dark, dark, 5);
  cylinder(c.mesh, [u, v - 0.75, 6.2], [u, v + 0.75, 6.2], 0.06, dark, dark, 5);
  cylinder(c.mesh, [u, v, 6.32], [u, v, 5.42], 0.045, dark, dark, 4);
  revolve(c.mesh, u, v, 5.38, [[0.38, 0], [0.31, .09], [.22, .43], [.11, .57], [0, .57]], brass, 8);
  revolve(c.mesh, u, v, 5.31, [[0, 0], [.08, .02], [.08, .11], [0, .17]], dark, 6);
  const capSq = square(u, v, 1.92);
  prism(c.mesh, capSq, 6.25, 6.36, shade(red, .75), red);
  quadMesh(c.mesh, [capSq[0][0], capSq[0][1], 6.25], [capSq[3][0], capSq[3][1], 6.25], [capSq[2][0], capSq[2][1], 6.25], [capSq[1][0], capSq[1][1], 6.25], shade(red, 0.45), undefined, [0, 0, -1]);
  revolve(c.mesh, u, v, 6.36, [[1.15, 0], [0, .91]], red, 4);

  const [x, y] = F.at(0, 1.15);
  revolve(c.mesh, x, y, 0, [[0.74, 0], [.84, .40], [.88, .91], [.76, .91], [.72, .72]], timber, 12);
  revolve(c.mesh, x, y, .72, [[.72, 0], [0, 0]], pick(c, TOWN_COLORS.water), 12);
  for (const z of [.16, .64]) revolve(c.mesh, x, y, z, [[.82, 0], [.86, .09]], dark, 12);
  // Spare pails, a ladder and long fire hooks hang in the open yard.
  for (const s of [-1.4, 1.4]) {
    const p = F.at(s, 1.05);
    revolve(c.mesh, p[0], p[1], 0, [[.19, 0], [.24, .38], [.20, .38], [.15, .12]], dark, 8);
  }
  const rack = F.L * .32, back = F.D * .76;
  for (const s of [rack - .32, rack + .32]) {
    const p = F.at(s, back);
    prism(c.mesh, square(p[0], p[1], .1), 0, 2.6, timber, timber);
  }
  for (let z = .35; z < 2.6; z += .35) beam(c, F.at(rack - .32, back), F.at(rack + .32, back), z, z + .08, .07, timber);
  const a = F.at(-F.L * .39, back), b = F.at(-F.L * .15, back);
  for (const p of [a, b]) prism(c.mesh, square(p[0], p[1], .10), 0, 1.65, dark, dark);
  beam(c, a, b, 1.45, 1.55, .08, timber);
  for (const f of [.18, .5, .82]) {
    const p = F.at(-F.L * (.39 - .24 * f), back);
    prism(c.mesh, square(p[0], p[1], .06), .2, 1.65, timber, timber);
    const tip = F.at(-F.L * (.39 - .24 * f) + .25, back);
    beam(c, p, tip, 1.6, 1.67, .06, dark);
  }

  // Authored positions keep all three firefighters outside, away from the water and equipment.
  for (const [s, d] of [[-2.25, 1.0], [2.25, 1.0], [0, F.D - .75]]) {
    const p = F.at(s, d);
    c.workSpot(p[0], p[1], Math.atan2(y - p[1], x - p[0]));
  }
}

export const fireDepotModel: TownModel = { build: depot, seat: "terrace" };
