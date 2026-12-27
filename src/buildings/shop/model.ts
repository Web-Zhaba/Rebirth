import { clamp, cylinder, DOOR, PATTERN, prism, revolve, rgb, ROOF_FAC, shade, square, type P3, type RGB } from "../../map/modelGeometry";
import { quadMesh } from "../../map/culturalRoofs";
import { type Ctx, pick, range, edgeFrame, body, chimney, roofPalette, byEdge, crate, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";
import type { StyleIdentity } from "../../sim/cultureCatalog";

// The shop's 3D model (map/townKit.ts has the shared parts).

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f, a[2] * (1 - f) + b[2] * f];

/** Styled awning/canopy & storefront goods matching each of the 9 cultural architectures. */
function culturalShopFront(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const e = edgeFrame(c.uv, c.door);
  const wall = c.tint ?? rgb(s.token.wall);
  const roof = c.tint ? mixRgb(rgb(s.token.roof), c.tint, 0.4) : rgb(s.token.roof);
  const accent = c.tint ? mixRgb(rgb(s.token.accent), c.tint, 0.35) : rgb(s.token.accent);
  const wood = shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9);
  const stone = c.tint ? mixRgb(rgb("#9f988a"), c.tint, 0.22) : rgb("#9f988a");
  const red = rgb("#9e3d2b");
  const half = e.len / 2 - 0.35;
  const isStilt = arch === "stilt";
  const zFloor = isStilt ? 1.28 : 0;
  // Clear stilt stair (1.02) and sahel portal piers (u=+/-1.18, o=0.58) cleanly!
  const out = isStilt ? 0.52 : arch === "sahel" ? 1.35 : 1.15;
  const zw = isStilt ? 3.25 : 2.78;
  const zo = isStilt ? 2.85 : 2.18;
  const p = (ss: number, o: number, z: number): P3 => [...byEdge(c.uv, c.door, ss, o), z];
  const down: P3 = [0, 0, -1];

  const isRu = arch === "russian";
  const ruStone = isRu && (s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3);
  const colA = isRu ? (ruStone ? rgb("#484e52") : rgb("#5c5a52")) : arch === "pagoda" ? red : arch === "nordic" ? shade(roof, 0.9) : accent;
  const colB = isRu ? (ruStone ? rgb("#53595e") : rgb("#646159")) : arch === "courtyard" || arch === "sahel" ? rgb("#efe3c8") : wall;
  const postCol = isRu ? (ruStone ? rgb("#d6cfc0") : rgb("#6c5740")) : arch === "terrace" ? stone : arch === "pagoda" ? red : arch === "sahel" ? wall : wood;
  const fasciaCol = isRu ? (ruStone ? rgb("#404447") : rgb("#4e4032")) : shade(colA, 0.76);

  // Closed sloped awning deck with bottom soffit so nothing looks wafer-thin from below.
  if (!isStilt) {
    const th = 0.08;
    const stripes = Math.max(2, Math.round((half * 2) / 0.72));
    for (let k = 0; k < stripes; k++) {
      const s0 = -half + (k * 2 * half) / stripes, s1 = -half + ((k + 1) * 2 * half) / stripes;
      const col = arch === "sahel" || arch === "terrace" ? (arch === "terrace" ? roof : wall) : k % 2 ? colA : colB;
      quadMesh(c.mesh, p(s0, 0.0, zw), p(s1, 0.0, zw), p(s1, out, zo), p(s0, out, zo), col, ROOF_FAC);
      quadMesh(c.mesh, p(s0, 0.0, zw - th), p(s0, out, zo - th), p(s1, out, zo - th), p(s1, 0.0, zw - th), shade(col, 0.5), undefined, down);
    }
    // Front fascia edge closing the awning lip.
    quadMesh(c.mesh, p(-half, out, zo), p(half, out, zo), p(half, out, zo - th), p(-half, out, zo - th), fasciaCol);
    // Support posts grounded straight at z=0 (or flanking outside stilt deck).
    for (const ss of [-half, half]) {
      const pt = byEdge(c.uv, c.door, ss, out - 0.06);
      c.grounded(pt, "post", () => {
        if (arch === "rondavel" || arch === "pagoda") {
          cylinder(c.mesh, [pt[0], pt[1], 0], [pt[0], pt[1], zo], 0.09, postCol, postCol, 6);
        } else if (isRu) {
          prism(c.mesh, square(pt[0], pt[1], ruStone ? 0.24 : 0.16), 0, zo, postCol, postCol, ruStone ? PATTERN.masonry : PATTERN.plain);
        } else {
          prism(c.mesh, square(pt[0], pt[1], arch === "terrace" || arch === "sahel" ? 0.24 : 0.14), 0, zo, postCol, postCol, arch === "terrace" ? PATTERN.masonry : PATTERN.plain);
        }
      });
    }
    // Extra cultural flourish anchored to awning posts.
    if (near && arch === "pagoda") {
      const lpOut = out - 0.16;
      const soffitZ = zw - 0.08 - (zw - zo) * (lpOut / out);
      for (const ss of [-half + 0.35, half - 0.35]) {
        const lp = byEdge(c.uv, c.door, ss, lpOut);
        cylinder(c.mesh, [lp[0], lp[1], soffitZ + 0.04], [lp[0], lp[1], zo - 0.44], 0.02, shade(accent, 0.5), shade(accent, 0.5), 4);
        revolve(c.mesh, lp[0], lp[1], zo - 0.56, [[0.07, 0], [0.15, 0.14], [0.13, 0.26], [0.05, 0.34]], rgb("#efc26b"), 8);
      }
    }
    if (near && arch === "sahel") {
      for (let t = -2; t <= 2; t++) {
        const ss = t * (half * 0.4);
        cylinder(c.mesh, p(ss, 0.0, zw - 0.04), p(ss, out + 0.22, zo - 0.02), 0.05, accent, accent, 4);
      }
    }
    if (near && (isRu || arch === "nordic")) {
      // Painted overhanging sign board fixed beneath left corner of awning beam.
      const sp = byEdge(c.uv, c.door, -half + 0.45, out - 0.1);
      cylinder(c.mesh, [sp[0], sp[1], zo - 0.04], [sp[0], sp[1], zo - 0.25], 0.025, isRu ? rgb("#404447") : shade(accent, 0.5), isRu ? rgb("#404447") : shade(accent, 0.5), 4);
      prism(c.mesh, square(sp[0], sp[1], 0.28), zo - 0.52, zo - 0.22, isRu ? rgb("#6c5740") : accent, isRu ? rgb("#c8b99e") : accent);
    }
  }

  // Shop wares outside flanking the doorway (never blocking stair/porch!).
  const goodsU = arch === "sahel" ? [-1.95, 1.95] : [-1.55, 1.55];
  for (const ss of goodsU) {
    if (Math.abs(ss) > half - 0.25) continue;
    const pt = byEdge(c.uv, c.door, ss, isStilt ? -0.42 : 0.52);
    c.grounded(pt, "rest", () => {
      if (arch === "courtyard" || arch === "sahel" || arch === "rondavel") {
        revolve(c.mesh, pt[0], pt[1], zFloor, [[0.2, 0], [0.3, 0.3], [0.16, 0.58], [0.22, 0.72]], shade(roof, 0.96), near ? 8 : 6);
      } else {
        crate(c, pt, 0.6, zFloor);
        prism(c.mesh, square(pt[0], pt[1], 0.36), zFloor + 0.6, zFloor + 0.85, colA, shade(colA, 1.1));
      }
    });
  }
}

// Shop: a house with a striped awning over its front and goods on crates under it.
function shop(c: Ctx): void {
  const wid = c.hw * 2;
  const eaves = clamp(c.height * 0.6, 2.8, 4.2);
  const plastered = c.r() < 0.6;
  const wall = pick(c, plastered ? TOWN_COLORS.plaster : TOWN_COLORS.logs);
  const pat = plastered ? PATTERN.house : PATTERN.cabin;
  const rise = clamp(wid * range(c, 0.32, 0.42), 1.2, 3.5);
  const r = body(c, { eaves, roof: c.r() < 0.6 ? "gable" : "halfhip", rise, overhang: 0.35, wall, roofC: pick(c, roofPalette(c, false)), pat, doorPat: pat + DOOR, plinth: true });
  if (c.r() < 0.7) {
    if (!c.opts.culture) {
      chimney(c, r, eaves, eaves + rise + 0.5, range(c, -0.3, 0.3) * c.hl, 0.2 * c.hw, 0.6, pick(c, TOWN_COLORS.stone));
    } else {
      const chU = range(c, -0.3, 0.3) * c.hl, chV = 0.2 * c.hw;
      const stoneCol = pick(c, TOWN_COLORS.stone);
      const s = c.opts.culture;
      const noSmoke = s.climate === "dry-hot" || s.climate === "humid-hot" || s.token.arch === "stilt" || s.token.arch === "courtyard" || s.token.arch === "sahel" || s.token.arch === "rondavel";
      if (!noSmoke) {
        const mWid = Math.min(c.hl, c.hw) * 2;
        const arch = s.token.arch;
        const cold = s.climate === "cold";
        const mc = s.climate === "mountain-coast";
        const isRu = arch === "russian";
        const ruStone = isRu && (s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3);
        const realRidge =
          arch === "timberframe"
            ? Math.max(eaves + rise, 4.1 + mWid * 0.52)
            : arch === "nordic"
              ? clamp(eaves, 2.5, 6.2) + clamp(mWid * (cold ? 0.6 : mc ? 0.54 : 0.56), 1.9, 4.6)
              : isRu
                ? ruStone
                  ? clamp(Math.max(eaves, 3.2), 3.0, 6.4) + clamp(mWid * (cold ? 0.34 : 0.3), 1.25, 2.85)
                  : clamp(Math.max(eaves, 3.55), 2.6, 6.2) + clamp(mWid * (cold ? 0.56 : mc ? 0.5 : 0.52), 1.85, 4.35) + 0.42
                : arch === "pagoda"
                  ? clamp(eaves, 2.9, 6.2) + clamp(mWid * (cold ? 0.46 : 0.38), 1.6, 3.5) + 0.52
                  : eaves + Math.max(rise, r.rise(chU, chV));
        const top = Math.max(eaves + rise + 0.9, realRidge + 0.9);
        const chCol = isRu ? (ruStone ? rgb("#d6cfc0") : rgb("#80503d")) : stoneCol;
        // Anchor stack to z=0 inside the wall shell so L/timberframe/rotated roofs never leave a floating stub.
        prism(c.mesh, square(chU, chV, 0.6), 0, top, chCol, shade(chCol, 0.45), isRu && !ruStone ? PATTERN.masonry : PATTERN.plain);
        prism(c.mesh, square(chU, chV, 0.78), top - 0.32, top - 0.12, isRu ? rgb("#404447") : shade(chCol, 0.88), isRu ? rgb("#484e52") : shade(chCol, 0.96));
        c.mesh.emit(chU, chV, top);
      }
    }
  }
  if (c.door < 0) return;
  if (c.opts.culture) {
    culturalShopFront(c, c.opts.culture);
    return;
  }
  const e = edgeFrame(c.uv, c.door);
  const half = e.len / 2 - 0.3, out = 1.1, zw = 2.75, zo = 2.15;
  const stripes = Math.max(2, Math.round((half * 2) / 0.7));
  const a = pick(c, TOWN_COLORS.goods), b = pick(c, TOWN_COLORS.trim);
  for (let k = 0; k < stripes; k++) {
    const s0 = -half + (k * 2 * half) / stripes, s1 = -half + ((k + 1) * 2 * half) / stripes;
    const p = (s: number, o: number, z: number): [number, number, number] => [...byEdge(c.uv, c.door, s, o), z];
    const col = k % 2 ? a : b;
    c.mesh.flat(p(s0, 0.02, zw), p(s1, 0.02, zw), p(s1, out, zo), col);
    c.mesh.flat(p(s0, 0.02, zw), p(s1, out, zo), p(s0, out, zo), col);
  }
  const wood = pick(c, TOWN_COLORS.planks);
  for (const s of [-half, half]) {
    const p = byEdge(c.uv, c.door, s, out - 0.05);
    c.grounded(p, "post", () => prism(c.mesh, square(p[0], p[1], 0.08), 0, zo, wood, wood));
  }
  for (const s of [-1.5, 1.5]) {
    if (Math.abs(s) > half - 0.3) continue;
    const p = byEdge(c.uv, c.door, s, 0.5);
    c.grounded(p, "rest", () => {
      crate(c, p, 0.6);
      prism(c.mesh, square(p[0], p[1], 0.35), 0.6, 0.85, pick(c, TOWN_COLORS.goods), pick(c, TOWN_COLORS.goods));
    });
  }
}

export const shopModel: TownModel = { build: shop };
