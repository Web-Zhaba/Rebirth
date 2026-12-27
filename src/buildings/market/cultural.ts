// Nine bespoke market stall & bazaar architectures across all ARCH_STYLE_IDS.
// Preserves exact seller workSpots layout (behind both rows facing the central aisle) and grounds every post/counter.
import type { StyleIdentity } from "../../sim/cultureCatalog";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  edgeSpace,
  localBox,
  quadMesh,
} from "../../map/culturalRoofs";
import {
  PATTERN,
  ROOF_FAC,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type P3,
  type RGB,
} from "../../map/modelGeometry";
import { barrel, pick, range, rect, type Ctx } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

function palOf(c: Ctx, s: StyleIdentity) {
  const wall = c.tint ?? rgb(s.token.wall);
  const roof = c.tint ? mixRgb(rgb(s.token.roof), c.tint, 0.4) : rgb(s.token.roof);
  const accent = c.tint ? mixRgb(rgb(s.token.accent), c.tint, 0.35) : rgb(s.token.accent);
  return {
    wall,
    roof,
    accent,
    dark: shade(accent, 0.54),
    wood: shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb("#9f988a"), c.tint, 0.22) : rgb("#9f988a"),
    red: c.tint ? mixRgb(rgb("#9e3d2b"), c.tint, 0.35) : rgb("#9e3d2b"),
  };
}

/** Box with bottom face closed so overhanging slabs/lintels never stay open-bottomed. */
function closedBox(c: Ctx, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, col: RGB, top?: RGB, pat: number = PATTERN.plain): void {
  localBox(c.mesh, u0, v0, u1, v1, z0, z1, col, top, pat);
  quadMesh(c.mesh, [u0, v0, z0], [u0, v1, z0], [u1, v1, z0], [u1, v0, z0], shade(col, 0.52), undefined, [0, 0, -1]);
}

/** Shared counter goods & side prop placed firmly on the stall floor. */
function goodsOnCounter(c: Ctx, cu: number, front: number, side: number, hw: number, zTop: number, accent: RGB): void {
  for (const du of [-0.6, 0, 0.6]) {
    if (Math.abs(du) < hw - 0.2 && c.r() < 0.82) {
      const col = c.r() < 0.35 ? accent : pick(c, TOWN_COLORS.goods);
      prism(c.mesh, square(cu + du, front + side * 0.35, 0.38), zTop, zTop + range(c, 0.16, 0.36), col, shade(col, 1.1));
    }
  }
}

/** Closed sloped shed awning from back (zB) to front (zF) with underside soffit cap. */
function closedAwning(c: Ctx, u0: number, u1: number, vB: number, vF: number, zB: number, zF: number, colA: RGB, colB: RGB, n = 4): void {
  const th = 0.06, down: P3 = [0, 0, -1];
  for (let s = 0; s < n; s++) {
    const a = u0 + ((u1 - u0) * s) / n;
    const b = u0 + ((u1 - u0) * (s + 1)) / n;
    const col = s % 2 ? colA : colB;
    quadMesh(c.mesh, [a, vB, zB], [b, vB, zB], [b, vF, zF], [a, vF, zF], col, ROOF_FAC);
    quadMesh(c.mesh, [a, vB, zB - th], [a, vF, zF - th], [b, vF, zF - th], [b, vB, zB - th], shade(col, 0.52), undefined, down);
  }
  const edgeCol = shade(colA, 0.72);
  quadMesh(c.mesh, [u0, vF, zF], [u1, vF, zF], [u1, vF, zF - th], [u0, vF, zF - th], edgeCol);
  quadMesh(c.mesh, [u0, vB, zB], [u1, vB, zB], [u1, vB, zB - th], [u0, vB, zB - th], edgeCol);
  quadMesh(c.mesh, [u0, vB, zB], [u0, vF, zF], [u0, vF, zF - th], [u0, vB, zB - th], edgeCol);
  quadMesh(c.mesh, [u1, vB, zB], [u1, vF, zF], [u1, vF, zF - th], [u1, vB, zB - th], edgeCol);
}

/** Builds a distinctive 9-style market square while preserving the exact canonical workSpot grid. */
export function buildCulturalMarket(c: Ctx, s: StyleIdentity): void {
  const pal = palOf(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;

  // Ground paving matching the architectural tradition.
  const floorCol =
    arch === "russian"
      ? s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3
        ? shade(rgb("#8a857b"), 1.0)
        : shade(pick(c, TOWN_COLORS.soil), 1.38)
      : arch === "terrace" || arch === "timberframe"
        ? shade(pal.stone, 1.02)
        : arch === "courtyard" || arch === "sahel"
          ? shade(pal.wall, 0.92)
          : arch === "rondavel"
            ? shade(pal.wall, 0.76)
            : shade(pick(c, TOWN_COLORS.soil), 1.45);
  const floorPat =
    arch === "terrace" || arch === "timberframe" || (arch === "russian" && (s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3))
      ? PATTERN.masonry
      : PATTERN.earth;
  prism(c.mesh, c.uv, 0, 0.04, floorCol, floorCol, floorPat);

  const cols = Math.max(1, Math.floor((c.hl * 2 - 0.6) / 3));
  const sw = (c.hl * 2 - 0.6) / cols;
  const stallU = (k: number) => -c.hl + 0.3 + sw * (k + 0.5);
  const frontV = c.hw - 2.2;

  for (const side of [-1, 1]) {
    for (let k = 0; k < cols; k++) {
      const cu = stallU(k), back = side * (c.hw - 0.3), front = side * frontV;
      const hw = sw / 2 - 0.25;
      const v0 = Math.min(back, front - side * 0.3), v1 = Math.max(back, front - side * 0.3);
      const vMid = (v0 + v1) / 2;
      const counter = rect(cu - hw + 0.1, Math.min(front, front + side * 0.7), cu + hw - 0.1, Math.max(front, front + side * 0.7));
      const cWood =
        arch === "russian"
          ? rgb("#7b6044")
          : arch === "pagoda" ? pal.accent : arch === "sahel" || arch === "courtyard" ? shade(pal.wall, 0.95) : pal.wood;
      const cTop = arch === "terrace" ? shade(pal.stone, 1.15) : shade(cWood, 1.12);
      const cPat = arch === "sahel" || arch === "courtyard" ? PATTERN.plain : arch === "terrace" ? PATTERN.masonry : PATTERN.boards;
      prism(c.mesh, counter, 0.03, 0.92, cWood, cTop, cPat);
      goodsOnCounter(c, cu, front, side, hw, 0.92, arch === "russian" ? rgb("#c8b99e") : pal.accent);
      if (c.r() < 0.6) {
        if (arch === "courtyard" || arch === "sahel") {
          revolve(c.mesh, cu + hw - 0.35, back - side * 0.5, 0.03, [[0.18, 0], [0.28, 0.32], [0.16, 0.62], [0.2, 0.76]], shade(pal.roof, 0.95), near ? 8 : 6);
        } else {
          barrel(c, [cu + hw - 0.35, back - side * 0.5]);
        }
      }

      switch (arch) {
        case "russian": {
          // Authentic Russian торговые ряды: stone arcaded Гостиный двор (era>=3/stone) or weathered pine rows with silver-grey тёс gables.
          const isStone = s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3;
          const blend = (hex: string, f = 0.22): RGB => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
          if (isStone) {
            const lime = blend("#d6cfc0", 0.18), rubble = blend("#7d7a72", 0.18);
            const roofCol = blend("#484e52", 0.2), trimCol = blend("#c8b99e", 0.18);
            const top = 2.75;
            for (const u of [cu - hw, cu + hw]) for (const v of [back, front - side * 0.3]) {
              localBox(c.mesh, u - 0.2, v - 0.2, u + 0.2, v + 0.2, 0, 0.42, rubble, shade(rubble, 1.1), PATTERN.masonry);
              localBox(c.mesh, u - 0.17, v - 0.17, u + 0.17, v + 0.17, 0.42, top, lime, shade(lime, 1.04));
            }
            const stallFace = side < 0 ? 2 : 0;
            const sp = edgeSpace(c.mesh, rect(cu - hw, v0, cu + hw, v1), stallFace);
            archBay(sp, 0, Math.max(0.45, hw - 0.14), 0.12, -0.14, top - 0.62, top - 0.08, lime, trimCol, true);
            closedBox(c, cu - hw - 0.16, v0 - 0.16, cu + hw + 0.16, v1 + 0.16, top - 0.12, top + 0.08, lime, trimCol);
            const zRidge = top + 0.72;
            const oh = 0.22;
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge], [cu + hw + oh, vMid, zRidge], [cu + hw + oh, v0 - oh, top + 0.04], [cu - hw - oh, v0 - oh, top + 0.04], roofCol, ROOF_FAC);
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge], [cu + hw + oh, vMid, zRidge], [cu + hw + oh, v1 + oh, top + 0.04], [cu - hw - oh, v1 + oh, top + 0.04], shade(roofCol, 0.92), ROOF_FAC);
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge - 0.08], [cu - hw - oh, v0 - oh, top - 0.04], [cu + hw + oh, v0 - oh, top - 0.04], [cu + hw + oh, vMid, zRidge - 0.08], shade(roofCol, 0.48), undefined, [0, 0, -1]);
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge - 0.08], [cu + hw + oh, v1 + oh, top - 0.04], [cu - hw - oh, v1 + oh, top - 0.04], [cu + hw + oh, vMid, zRidge - 0.08], shade(roofCol, 0.48), undefined, [0, 0, -1]);
            for (const uu of [cu - hw, cu + hw]) {
              c.mesh.flat([uu, v0, top + 0.04], [uu, v1, top + 0.04], [uu, vMid, zRidge - 0.02], lime);
            }
          } else {
            const boulder = blend("#7f7b72", 0.2), post = blend("#6c5740", 0.22), logs = blend("#8c6d4d", 0.22);
            const aspen = blend(k % 2 ? "#5c5a52" : "#646159", 0.2), ridge = blend("#4e4032", 0.2);
            const top = 2.65;
            for (const u of [cu - hw, cu + hw]) for (const v of [back, front - side * 0.3]) {
              localBox(c.mesh, u - 0.16, v - 0.16, u + 0.16, v + 0.16, 0, 0.22, boulder, shade(boulder, 1.1), PATTERN.masonry);
              prism(c.mesh, square(u, v, 0.16), 0.22, top, post, ridge);
              if (near) {
                const vIn = v === back ? back - side * 0.38 : v + side * 0.38;
                cylinder(c.mesh, [u, v, top - 0.56], [u, vIn, top - 0.08], 0.05, ridge, ridge, 4);
              }
            }
            closedBox(c, cu - hw - 0.08, v0 - 0.08, cu + hw + 0.08, v1 + 0.08, top - 0.16, top + 0.04, post, ridge, PATTERN.boards);
            const zRidge = top + 0.9;
            const oh = 0.24;
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge], [cu + hw + oh, vMid, zRidge], [cu + hw + oh, v0 - oh, top - 0.02], [cu - hw - oh, v0 - oh, top - 0.02], aspen, ROOF_FAC);
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge], [cu + hw + oh, vMid, zRidge], [cu + hw + oh, v1 + oh, top - 0.02], [cu - hw - oh, v1 + oh, top - 0.02], shade(aspen, 0.92), ROOF_FAC);
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge - 0.08], [cu - hw - oh, v0 - oh, top - 0.1], [cu + hw + oh, v0 - oh, top - 0.1], [cu + hw + oh, vMid, zRidge - 0.08], shade(aspen, 0.48), undefined, [0, 0, -1]);
            quadMesh(c.mesh, [cu - hw - oh, vMid, zRidge - 0.08], [cu + hw + oh, v1 + oh, top - 0.1], [cu - hw - oh, v1 + oh, top - 0.1], [cu + hw + oh, vMid, zRidge - 0.08], shade(aspen, 0.48), undefined, [0, 0, -1]);
            for (const uu of [cu - hw, cu + hw]) {
              c.mesh.flat([uu, v0, top], [uu, v1, top], [uu, vMid, zRidge - 0.02], logs);
            }
            cylinder(c.mesh, [cu - hw - oh - 0.06, vMid, zRidge + 0.04], [cu + hw + oh + 0.06, vMid, zRidge + 0.04], 0.075, ridge, ridge, 5);
          }
          break;
        }
        case "nordic": {
          // Steep slate/plank booth with dark timber posts & hanging painted trade sign!
          const top = 2.7;
          for (const u of [cu - hw, cu + hw]) for (const v of [back, front - side * 0.3]) {
            prism(c.mesh, square(u, v, 0.16), 0, top, pal.wood, pal.wood);
          }
          const roofC = shade(pal.roof, 0.85);
          // Pitched gable canopy running along the row (v-ridge).
          const zRidge = top + 0.92;
          quadMesh(c.mesh, [cu - hw - 0.18, vMid, zRidge], [cu + hw + 0.18, vMid, zRidge], [cu + hw + 0.18, v0 - 0.16, top - 0.08], [cu - hw - 0.18, v0 - 0.16, top - 0.08], roofC, ROOF_FAC);
          quadMesh(c.mesh, [cu - hw - 0.18, vMid, zRidge], [cu + hw + 0.18, vMid, zRidge], [cu + hw + 0.18, v1 + 0.16, top - 0.08], [cu - hw - 0.18, v1 + 0.16, top - 0.08], shade(roofC, 0.92), ROOF_FAC);
          // Underside soffits closing the canopy roof.
          quadMesh(c.mesh, [cu - hw - 0.18, vMid, zRidge - 0.08], [cu - hw - 0.18, v0 - 0.16, top - 0.16], [cu + hw + 0.18, v0 - 0.16, top - 0.16], [cu + hw + 0.18, vMid, zRidge - 0.08], shade(roofC, 0.48), undefined, [0, 0, -1]);
          quadMesh(c.mesh, [cu - hw - 0.18, vMid, zRidge - 0.08], [cu + hw + 0.18, v1 + 0.16, top - 0.16], [cu - hw - 0.18, v1 + 0.16, top - 0.16], [cu + hw + 0.18, vMid, zRidge - 0.08], shade(roofC, 0.48), undefined, [0, 0, -1]);
          // Gable end triangles.
          for (const uu of [cu - hw, cu + hw]) {
            c.mesh.flat([uu, v0, top - 0.06], [uu, v1, top - 0.06], [uu, vMid, zRidge - 0.02], pal.wall);
          }
          localBox(c.mesh, cu - hw - 0.18, vMid - 0.08, cu + hw + 0.18, vMid + 0.08, zRidge - 0.06, zRidge + 0.08, pal.accent);
          // Hanging wooden shop sign attached straight beneath the aisle eave on the left post.
          if (near) {
            const sgV = front - side * 0.3;
            localBox(c.mesh, cu - hw - 0.02, sgV - 0.06, cu - hw + 0.65, sgV + 0.06, top - 0.48, top - 0.38, pal.dark);
            localBox(c.mesh, cu - hw + 0.16, sgV - 0.04, cu - hw + 0.56, sgV + 0.04, top - 0.88, top - 0.46, pal.accent);
          }
          break;
        }
        case "timberframe": {
          // Half-timbered market hall stall with plastered back wall, X-braces, and tiled gambrel/hip hood!
          const top = 2.65;
          for (const u of [cu - hw, cu + hw]) for (const v of [back, front - side * 0.3]) {
            prism(c.mesh, square(u, v, 0.18), 0, top, pal.accent, pal.accent);
          }
          localBox(c.mesh, cu - hw, back - side * 0.12, cu + hw, back + side * 0.12, 0, top, pal.wall, pal.accent, PATTERN.plain);
          if (near) {
            cylinder(c.mesh, [cu - hw, back, 0.25], [cu + hw, back, top - 0.25], 0.045, pal.accent, pal.accent, 4);
            cylinder(c.mesh, [cu + hw, back, 0.25], [cu - hw, back, top - 0.25], 0.045, pal.accent, pal.accent, 4);
          }
          localBox(c.mesh, cu - hw - 0.08, v0 - 0.08, cu + hw + 0.08, v1 + 0.08, top - 0.14, top + 0.08, pal.accent, pal.accent, PATTERN.plain);
          const pTop = [cu - hw - 0.22, cu + hw + 0.22, v0 - 0.18, v1 + 0.18] as const;
          pyramid(c.mesh, [[pTop[0], pTop[2]], [pTop[1], pTop[2]], [pTop[1], pTop[3]], [pTop[0], pTop[3]]], top + 0.06, 0.92, pal.roof);
          quadMesh(c.mesh, [pTop[0], pTop[2], top + 0.06], [pTop[0], pTop[3], top + 0.06], [pTop[1], pTop[3], top + 0.06], [pTop[1], pTop[2], top + 0.06], shade(pal.roof, 0.48), undefined, [0, 0, -1]);
          break;
        }
        case "pagoda": {
          // Lacquered red posts, upturned curved-eave tiled roof & hanging warm paper lanterns!
          const top = 2.55;
          for (const u of [cu - hw + 0.05, cu + hw - 0.05]) for (const v of [back, front - side * 0.3]) {
            cylinder(c.mesh, [u, v, 0], [u, v, top + 0.08], 0.09, pal.red, pal.red, 6);
          }
          localBox(c.mesh, cu - hw, v0, cu + hw, v1, top - 0.18, top + 0.02, pal.red, pal.accent);
          curvedHipRoof(c.mesh, cu, vMid, hw, (v1 - v0) / 2, top - 0.04, 0.96, 0.42, 0.34, pal.roof, pal.red, near);
          if (near) {
            const lv = front - side * 0.3;
            for (const lu of [cu - hw + 0.28, cu + hw - 0.28]) {
              // Cord anchors straight into the tie beam directly above so lantern never floats.
              cylinder(c.mesh, [lu, lv, top - 0.02], [lu, lv, top - 0.62], 0.025, pal.dark, pal.dark, 4);
              revolve(c.mesh, lu, lv, top - 0.72, [[0.08, 0], [0.16, 0.14], [0.14, 0.28], [0.06, 0.36]], rgb("#efc26b"), 8);
            }
          }
          break;
        }
        case "stilt": {
          // Raised bamboo deck platform + thin bamboo poles + sweeping palm-thatch gable canopy!
          const top = 2.38;
          for (const u of [cu - hw, cu + hw]) for (const v of [back, front - side * 0.3]) {
            cylinder(c.mesh, [u, v, 0], [u, v, top], 0.075, pal.wood, pal.wood, 5);
          }
          // Woven bamboo rear wind-mat anchored to rear posts.
          localBox(c.mesh, cu - hw, back - 0.05, cu + hw, back + 0.05, 0.08, top - 0.12, shade(pal.roof, 0.85), pal.roof, PATTERN.boards);
          localBox(c.mesh, cu - hw - 0.1, v0 - 0.06, cu + hw + 0.1, v1 + 0.06, top - 0.1, top + 0.04, pal.wood, pal.wood);
          closedAwning(c, cu - hw - 0.28, cu + hw + 0.28, back + side * 0.18, front - side * 0.65, top + 0.72, top - 0.08, pal.roof, shade(pal.roof, 0.88), 3);
          // Rear struts supporting raised back edge of thatch without poking through the sloping top.
          for (const u of [cu - hw, cu + hw]) cylinder(c.mesh, [u, back, top], [u, back, top + 0.6], 0.065, pal.wood, pal.wood, 5);
          break;
        }
        case "courtyard": {
          // Arched plastered souk bays with turquoise trim & draped striped cloth awnings!
          const top = 2.65;
          for (const u of [cu - hw, cu + hw]) {
            localBox(c.mesh, u - 0.18, v0, u + 0.18, v1, 0, top, pal.wall, shade(pal.wall, 1.1));
          }
          localBox(c.mesh, cu - hw - 0.18, v0 - 0.04, cu + hw + 0.18, v1 + 0.04, top - 0.26, top + 0.18, pal.wall, shade(pal.roof, 1.02));
          localBox(c.mesh, cu - hw - 0.2, v0 - 0.06, cu + hw + 0.2, v1 + 0.06, top + 0.02, top + 0.14, pal.accent);
          // Cloth awning stretched out across the stall from back to aisle!
          closedAwning(c, cu - hw + 0.12, cu + hw - 0.12, back, front - side * 0.55, top - 0.28, 2.08, pal.accent, rgb("#efe3c8"), 4);
          // Slender front posts anchoring the stretched awning edge.
          for (const u of [cu - hw + 0.18, cu + hw - 0.18]) {
            cylinder(c.mesh, [u, front - side * 0.45, 0], [u, front - side * 0.45, 2.08], 0.06, pal.wood, pal.wood, 5);
          }
          break;
        }
        case "sahel": {
          // Massive battered mudbrick shade piers + flat earth roof slab + protruding timber pole torons!
          const top = 2.58;
          for (const u of [cu - hw, cu + hw]) {
            localBox(c.mesh, u - 0.24, back - 0.18, u + 0.24, back + 0.18, 0, top + 0.35, pal.wall, shade(pal.wall, 1.15));
            localBox(c.mesh, u - 0.2, front - side * 0.42, u + 0.2, front - side * 0.12, 0, top, shade(pal.wall, 0.94), shade(pal.wall, 1.1));
          }
          closedBox(c, cu - hw - 0.24, v0 - 0.18, cu + hw + 0.24, v1 + 0.18, top - 0.2, top + 0.14, pal.wall, shade(pal.roof, 0.96), PATTERN.plain);
          if (near) {
            for (let t = -2; t <= 2; t++) {
              const u = cu + t * (hw * 0.4);
              cylinder(c.mesh, [u, v0 - 0.38, top - 0.02], [u, v1 + 0.38, top - 0.02], 0.055, pal.accent, pal.accent, 4);
            }
          }
          // Rounded clay pinnacle tips on back corners.
          for (const u of [cu - hw, cu + hw]) {
            revolve(c.mesh, u, back, top + 0.32, [[0.18, 0], [0.09, 0.42], [0, 0.65]], shade(pal.roof, 1.12), 6);
          }
          break;
        }
        case "rondavel": {
          // Circular thatched umbrella kiosk centered on each stall bay!
          const seg = near ? 12 : 8;
          const postH = 2.28;
          cylinder(c.mesh, [cu, vMid, 0], [cu, vMid, postH + 0.1], 0.14, pal.wood, pal.wood, 6);
          for (const u of [cu - hw * 0.72, cu + hw * 0.72]) {
            cylinder(c.mesh, [u, back - side * 0.12, 0], [u, back - side * 0.12, postH - 0.06], 0.075, pal.wood, pal.wood, 5);
          }
          // Tie crossbar uniting center umbrella pole to back support posts.
          cylinder(c.mesh, [cu - hw * 0.75, back - side * 0.12, postH - 0.08], [cu + hw * 0.75, back - side * 0.12, postH - 0.08], 0.065, pal.wood, pal.wood, 5);
          cylinder(c.mesh, [cu, back - side * 0.12, postH - 0.08], [cu, vMid, postH - 0.08], 0.065, pal.wood, pal.wood, 5);
          const rad = Math.min(hw + 0.35, 1.85);
          conicalThatchRoof(c.mesh, cu, vMid, rad, postH - 0.12, 1.18, pal.roof, pal.accent, seg);
          break;
        }
        case "terrace": {
          // Heavy cut-stone pillared plaza stalls with stepped stone lintel & terracotta tile slab roof!
          const top = 2.65;
          for (const u of [cu - hw + 0.04, cu + hw - 0.04]) for (const v of [back, front - side * 0.3]) {
            localBox(c.mesh, u - 0.18, v - 0.18, u + 0.18, v + 0.18, 0, top, pal.stone, shade(pal.stone, 1.14), PATTERN.masonry);
            localBox(c.mesh, u - 0.24, v - 0.24, u + 0.24, v + 0.24, 0, 0.42, shade(pal.stone, 0.9), pal.stone, PATTERN.masonry);
          }
          closedBox(c, cu - hw - 0.2, v0 - 0.2, cu + hw + 0.2, v1 + 0.2, top - 0.16, top + 0.12, pal.accent, pal.stone, PATTERN.plain);
          closedBox(c, cu - hw - 0.1, v0 - 0.1, cu + hw + 0.1, v1 + 0.1, top + 0.12, top + 0.36, pal.roof, shade(pal.roof, 1.08), PATTERN.plain);
          localBox(c.mesh, cu - hw * 0.45, v0 - 0.05, cu + hw * 0.45, v1 + 0.05, top + 0.36, top + 0.56, pal.accent, shade(pal.accent, 1.15));
          break;
        }
      }
    }
  }

  for (let k = 0; k < cols; k++) {
    for (const side of [-1, 1]) c.workSpot(stallU(k), side * (frontV + 1.15), -side * Math.PI / 2, 0.03);
  }
}
