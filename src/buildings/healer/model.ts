import { clamp, cylinder, DOOR, PATTERN, prism, revolve, rgb, shade, square, type RGB, type XY } from "../../map/modelGeometry";
import { type Ctx, pick, range, rect, edgeFrame, edgeBox, body, chimney, splitLot, part, byEdge, frameOf, slabIn, beam, fence, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";
import type { StyleIdentity } from "../../sim/cultureCatalog";

// The infirmary's 3D model (map/townKit.ts has the shared parts).

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f, a[2] * (1 - f) + b[2] * f];

/** Cultural perimeter yard enclosure matching each of the 9 traditions. */
function culturalFence(c: Ctx, r: [number, number, number, number], street: number, s: StyleIdentity): void {
  const arch = s.token.arch;
  const wall = c.tint ?? rgb(s.token.wall);
  const accent = c.tint ? mixRgb(rgb(s.token.accent), c.tint, 0.35) : rgb(s.token.accent);
  const roof = c.tint ? mixRgb(rgb(s.token.roof), c.tint, 0.4) : rgb(s.token.roof);
  const stone = c.tint ? mixRgb(rgb("#9f988a"), c.tint, 0.22) : rgb("#9f988a");
  const wood = shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9);
  const ring = rect(r[0] + 0.1, r[1] + 0.1, r[2] - 0.1, r[3] - 0.1);
  const house = (street + 2) % 4;
  const ruStone = arch === "russian" && (s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3);
  const solidWall = arch === "courtyard" || arch === "sahel" || arch === "terrace" || ruStone;
  const fCol = solidWall
    ? arch === "terrace" ? stone : ruStone ? (c.tint ? mixRgb(rgb("#d6cfc0"), c.tint, 0.2) : rgb("#d6cfc0")) : shade(wall, 0.94)
    : arch === "pagoda" ? rgb("#9e3d2b")
      : arch === "russian" ? (c.tint ? mixRgb(rgb("#6c5740"), c.tint, 0.22) : rgb("#6c5740"))
        : arch === "stilt" ? shade(roof, 0.85)
          : wood;
  const fCap = arch === "courtyard" ? accent : arch === "sahel" ? shade(wall, 1.14) : arch === "terrace" ? accent : ruStone ? rgb("#7d7a72") : arch === "russian" ? rgb("#4e4032") : shade(fCol, 1.08);
  const fH = arch === "courtyard" || arch === "sahel" ? 1.15 : arch === "terrace" ? 0.95 : 1.02;

  for (let i = 0; i < 4; i++) {
    if (i === house) continue;
    const a = ring[i], b = ring[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lerp = (t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const runs: [number, number][] = i === street && len > 3 ? [[0, 0.5 - 0.8 / len], [0.5 + 0.8 / len, 1]] : [[0, 1]];
    for (const [t0, t1] of runs) {
      if (solidWall) {
        const p0 = lerp(t0), p1 = lerp(t1);
        beam(c, p0, p1, 0, fH, 0.22, fCol);
        beam(c, p0, p1, fH, fH + 0.12, 0.28, fCap);
        for (const p of [p0, p1]) {
          prism(c.mesh, square(p[0], p[1], 0.34), 0, fH + 0.28, fCol, fCap);
          if (arch === "sahel") revolve(c.mesh, p[0], p[1], fH + 0.26, [[0.16, 0], [0, 0.38]], shade(roof, 1.12), 6);
        }
      } else {
        const n = Math.max(1, Math.round(((t1 - t0) * len) / 1.6));
        const pts: XY[] = [];
        for (let k = 0; k <= n; k++) {
          const p = lerp(t0 + ((t1 - t0) * k) / n);
          pts.push(p);
          if (arch === "rondavel" || arch === "stilt") {
            cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], fH], 0.06, fCol, fCol, 5);
          } else {
            prism(c.mesh, square(p[0], p[1], arch === "russian" ? 0.14 : 0.11), 0, fH + (arch === "russian" ? 0.16 : 0), fCol, fCap);
          }
        }
        for (let k = 0; k < n; k++) {
          const zs = arch === "pagoda" ? [0.35, 0.72, 0.94] : arch === "rondavel" ? [0.32, 0.62, 0.88] : [0.45, 0.85];
          for (const z of zs) beam(c, pts[k], pts[k + 1], z, z + 0.07, 0.055, fCol);
        }
      }
    }
  }
}

// Healer: a white house with a green roof, a green-cross sign at the gate, an herb garden and a drying rack in front.
function healer(c: Ctx): void {
  const style = c.opts.culture;
  const near = c.opts.lod !== "far";
  const { house, yard, street } = splitLot(c, 0.62);
  const h = part(c, house);
  const eaves = clamp(c.height * 0.7, 2.8, 3.4);
  const rise = clamp(Math.min(h.hw, h.hl) * 2 * range(c, 0.3, 0.38), 1.2, 3);
  const r = body(h, { eaves, roof: c.r() < 0.6 ? "hip" : "halfhip", rise, overhang: 0.4, wall: pick(c, TOWN_COLORS.trim), roofC: pick(c, TOWN_COLORS.healerRoof), pat: PATTERN.house, doorPat: PATTERN.house + DOOR, plinth: true });
  const stoneCol = pick(c, TOWN_COLORS.stone);
  if (!style) {
    chimney(h, r, eaves, eaves + rise + 0.4, h.cu + h.hl * 0.4, h.cv, 0.5, stoneCol);
  } else {
    // Styled buildings may return constant peakZ in r.rise(): anchor chimney deeply from eaves-0.4 so it never floats.
    const noSmoke = style.climate === "dry-hot" || style.climate === "humid-hot" || style.token.arch === "stilt" || style.token.arch === "courtyard" || style.token.arch === "sahel" || style.token.arch === "rondavel";
    if (!noSmoke) {
      const chU = h.cu + h.hl * 0.4, chV = h.cv;
      const wid = Math.min(h.hl, h.hw) * 2;
      const isRu = style.token.arch === "russian";
      const ruStone = isRu && (style.materialProfileId === "stone" || style.materialProfileId === "brick" || style.eraBand >= 3);
      const cold = style.climate === "cold";
      const mc = style.climate === "mountain-coast";
      const arch = style.token.arch;
      const realRidge =
        arch === "timberframe"
          ? clamp(Math.max(eaves, 4.1), 3.8, 6.4) + clamp(wid * 0.5, 1.9, 4.4)
          : arch === "nordic"
            ? clamp(eaves, 2.5, 6.2) + clamp(wid * (cold ? 0.6 : mc ? 0.54 : 0.56), 1.9, 4.6)
            : isRu
              ? ruStone
                ? clamp(Math.max(eaves, 4.35), 3.0, 6.4) + clamp(wid * (cold ? 0.34 : 0.3), 1.25, 2.85)
                : clamp(Math.max(eaves, 3.55), 2.6, 6.2) + clamp(wid * (cold ? 0.56 : mc ? 0.5 : 0.52), 1.85, 4.35) + 0.42
              : arch === "pagoda"
                ? clamp(eaves, 2.9, 6.2) + clamp(wid * (cold ? 0.46 : 0.38), 1.6, 3.5) + 0.52
                : eaves + Math.max(rise, r.rise(chU, chV));
      const top = Math.max(eaves + rise + 0.85, realRidge + 0.85);
      const chCol = isRu ? (ruStone ? rgb("#d6cfc0") : rgb("#80503d")) : stoneCol;
      // Anchor stack to z=0 inside the wall shell so L/timberframe/rotated roofs never leave a floating stub.
      prism(c.mesh, square(chU, chV, 0.5), 0, top, chCol, shade(chCol, 0.45), isRu && !ruStone ? PATTERN.masonry : PATTERN.plain);
      prism(c.mesh, square(chU, chV, 0.66), top - 0.3, top - 0.12, isRu ? rgb("#404447") : shade(chCol, 0.88), isRu ? rgb("#484e52") : shade(chCol, 0.96));
      c.mesh.emit(chU, chV, top);
    }
  }

  // Green-cross healer sign at the gate, framed to match the cultural architecture.
  const gate = rect(yard[0], yard[1], yard[2], yard[3]);
  const sl = edgeFrame(gate, street).len * 0.32;
  const post = byEdge(gate, street, sl, -0.3), cross = rgb(TOWN_COLORS.cross[0]);
  const ruIsStone = style?.token.arch === "russian" && (style.materialProfileId === "stone" || style.materialProfileId === "brick" || style.eraBand >= 3);
  const board = style ? (style.token.arch === "pagoda" ? rgb("#efe8d2") : style.token.arch === "russian" ? rgb("#d6cfc0") : c.tint ?? rgb("#efe8d2")) : rgb(TOWN_COLORS.trim[0]);
  const postCol = style
    ? style.token.arch === "pagoda" ? rgb("#9e3d2b")
      : style.token.arch === "russian" ? (ruIsStone ? rgb("#484e52") : rgb("#5c4936"))
        : style.token.arch === "terrace" ? rgb("#9f988a")
          : shade(c.tint ?? rgb(style.token.accent), 0.78)
    : shade(board, 0.6);
  prism(c.mesh, square(post[0], post[1], style ? 0.14 : 0.1), 0, style ? 2.35 : 2.3, postCol, postCol);
  prism(c.mesh, edgeBox(gate, street, sl - 0.42, sl + 0.42, -0.26, -0.2), 1.45, 2.3, board, board);
  if (style && near) {
    // Small protective cap roof/trim matching the style on top of the healer sign.
    const capCol = style.token.arch === "pagoda" ? rgb("#9e3d2b") : style.token.arch === "russian" ? (ruIsStone ? rgb("#484e52") : rgb("#5c5a52")) : c.tint ? mixRgb(rgb(style.token.roof), c.tint, 0.4) : rgb(style.token.roof);
    prism(c.mesh, edgeBox(gate, street, sl - 0.5, sl + 0.5, -0.3, -0.14), 2.3, 2.44, capCol, capCol);
  }
  prism(c.mesh, edgeBox(gate, street, sl - 0.3, sl + 0.3, -0.2, -0.16), 1.78, 1.97, cross, cross);
  prism(c.mesh, edgeBox(gate, street, sl - 0.095, sl + 0.095, -0.2, -0.16), 1.58, 2.17, cross, cross);

  // Herb beds & drying rack styled per cultural material palette.
  const F = frameOf(yard, street), { L, D } = F;
  const soil = pick(c, TOWN_COLORS.soil);
  const arch = style?.token.arch;
  const bedCol = style
    ? arch === "terrace" || arch === "timberframe" || ruIsStone ? (ruIsStone ? rgb("#7f7b72") : rgb("#9f988a"))
      : arch === "courtyard" || arch === "sahel" ? shade(c.tint ?? rgb(style.token.wall), 0.92)
        : arch === "pagoda" ? rgb("#9e3d2b")
          : arch === "russian" ? rgb("#6c5740")
            : soil
    : soil;
  const bedPat = style && (arch === "terrace" || arch === "timberframe" || ruIsStone) ? PATTERN.masonry : PATTERN.plain;
  const wood = style ? (arch === "russian" ? rgb("#6c5740") : shade(mixRgb(rgb("#765336"), rgb(style.token.accent), 0.2), 0.9)) : pick(c, TOWN_COLORS.planks);
  const rows = D >= 2.8 ? [0.4, D - 1.2] : [0.4], path = 1.1;
  for (const d0 of rows)
    for (const [s0, s1] of [[-L / 2 + 0.4, -path], [path, L / 2 - 0.4]]) {
      if (s1 - s0 < 0.8) continue;
      slabIn(c, F, s0, s1, d0, d0 + 0.6, 0, style ? 0.28 : 0.22, bedCol, pick(c, TOWN_COLORS.foliage), bedPat);
      const m = F.at((s0 + s1) / 2, d0 + 0.3);
      if (c.r() < 0.7 && (!style || near)) {
        prism(c.mesh, square(m[0], m[1], 0.25), style ? 0.28 : 0.22, style ? 0.46 : 0.4, pick(c, TOWN_COLORS.flowers), pick(c, TOWN_COLORS.flowers));
      }
    }
  if (rows.length > 1 && L / 2 - 0.6 - path >= 1.2) {
    const d = (D - 0.2) / 2, a = F.at(-L / 2 + 0.6, d), b = F.at(-path - 0.3, d);
    const rackCol = arch === "pagoda" ? rgb("#9e3d2b") : wood;
    for (const p of [a, b]) {
      if (arch === "stilt" || arch === "rondavel") cylinder(c.mesh, [p[0], p[1], 0], [p[0], p[1], 1.72], 0.06, rackCol, rackCol, 5);
      else prism(c.mesh, square(p[0], p[1], 0.1), 0, 1.7, rackCol, rackCol);
    }
    beam(c, a, b, 1.6, 1.68, 0.06, rackCol);
    for (const t of [0.25, 0.5, 0.75]) {
      const p: XY = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      prism(c.mesh, square(p[0], p[1], 0.18), 1.1, 1.6, pick(c, TOWN_COLORS.foliage), pick(c, TOWN_COLORS.foliage));
    }
    if (style && near && (arch === "russian" || arch === "nordic" || arch === "pagoda" || arch === "stilt")) {
      // Little weather cap bar protecting drying medicinal herbs.
      const barCol = arch === "russian" ? (ruIsStone ? rgb("#484e52") : rgb("#5c5a52")) : c.tint ? mixRgb(rgb(style.token.roof), c.tint, 0.4) : rgb(style.token.roof);
      beam(c, a, b, 1.68, 1.84, 0.32, barCol);
    }
  }
  if (style) culturalFence(c, yard, street, style);
  else fence(c, yard, street);
}

export const healerModel: TownModel = { build: healer, seat: "terrace" };
