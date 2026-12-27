import {
  PATTERN,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type RGB,
} from "../../map/modelGeometry";
import {
  curvedHipRoof,
  edgeSpace,
  quadMesh,
} from "../../map/culturalRoofs";
import { cabin } from "../../map/townForms";
import type { Ctx } from "../../map/townKit";
import type { StyleIdentity } from "../../sim/cultureCatalog";
import { TOWN_COLORS } from "../../ui/palette";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

function stylePal(c: Ctx, s: StyleIdentity) {
  const t = s.token;
  return {
    wall: c.tint ?? rgb(t.wall),
    roof: c.tint ? mixRgb(rgb(t.roof), c.tint, 0.4) : rgb(t.roof),
    accent: c.tint ? mixRgb(rgb(t.accent), c.tint, 0.35) : rgb(t.accent),
    wood: shade(mixRgb(rgb("#765336"), rgb(t.accent), 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.2) : rgb("#9f988a"),
    bronze: rgb("#b88d42"),
  };
}

/**
 * Museum: reuses the full cultural civic hall via cabin(c) (handling arbitrary L/U/T restored foundations cleanly),
 * then frames the entrance with flanking cultural monument plinths and exhibited relics clear of every porch/stair.
 */
export function buildCulturalMuseum(c: Ctx, s: StyleIdentity): void {
  cabin(c);
  if (c.door < 0) return;
  const sp = edgeSpace(c.mesh, c.uv, c.door);
  if (sp.e.len < 6.4) return;

  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;
  const uOff = Math.min(sp.e.len / 2 - 0.55, 3.65);
  const vOut = 0.55;

  for (const sgn of [-1, 1]) {
    const u = sgn * uOff;
    const pt = sp.point(u, vOut);
    // Stepped museum plinth pedestal grounded firmly at z=0.
    if (arch !== "russian") {
      sp.slab(u - 0.42, u + 0.42, vOut - 0.42, vOut + 0.42, 0, 0.36, shade(pal.stone, 0.94), shade(pal.stone, 1.15), PATTERN.masonry);
      sp.slab(u - 0.32, u + 0.32, vOut - 0.32, vOut + 0.32, 0.36, 1.05, pal.stone, pal.accent, PATTERN.masonry);
    }

    // Distinct exhibited heritage monument crowning each flanking plinth per architectural style.
    switch (arch) {
      case "russian": {
        // Austere whitewashed stone pedestal with grey rubble plinth, pilasters & muted copper/iron helmeted finial.
        const tRu = (hex: string, f = 0.28) => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
        const ruWhite = tRu("#d6cfc0", 0.24);
        const ruRubble = tRu("#7d7a72", 0.22);
        const ruCopper = tRu("#4f6d63", 0.38);
        const ruIron = rgb("#404447");
        const ruBronze = tRu("#8f7a52", 0.25);
        sp.slab(u - 0.44, u + 0.44, vOut - 0.44, vOut + 0.44, 0, 0.38, ruRubble, shade(ruRubble, 1.1), PATTERN.masonry);
        sp.slab(u - 0.32, u + 0.32, vOut - 0.32, vOut + 0.32, 0.38, 1.06, ruWhite, ruRubble, PATTERN.masonry);
        if (near) {
          for (const px of [-0.3, 0.3]) for (const py of [-0.3, 0.3]) {
            sp.slab(u + px - 0.06, u + px + 0.06, vOut + py - 0.06, vOut + py + 0.06, 0.38, 1.06, shade(ruWhite, 0.94), ruRubble);
          }
        }
        revolve(c.mesh, pt[0], pt[1], 1.04, [[0.28, 0], [0.25, 0.38], [0.17, 0.68], [0.06, 0.84], [0, 0.92]], ruBronze, near ? 12 : 6);
        revolve(c.mesh, pt[0], pt[1], 1.72, [[0.18, 0], [0.16, 0.14], [0.06, 0.24], [0, 0.28]], ruCopper, near ? 10 : 6);
        cylinder(c.mesh, [pt[0], pt[1], 1.9], [pt[0], pt[1], 2.28], 0.036, ruIron, ruIron, 5);
        break;
      }
      case "nordic": {
        // Standing rune-stone monolith slab.
        sp.slab(u - 0.24, u + 0.24, vOut - 0.1, vOut + 0.1, 1.04, 2.38, shade(pal.stone, 0.76), pal.accent, PATTERN.masonry);
        if (near) sp.slab(u - 0.12, u + 0.12, vOut + 0.09, vOut + 0.13, 1.32, 2.02, pal.accent);
        break;
      }
      case "timberframe": {
        // Classical pedestal with sculpted limestone urn/bust.
        revolve(c.mesh, pt[0], pt[1], 1.04, [[0.18, 0], [0.14, 0.25], [0.26, 0.56], [0.18, 0.84], [0.22, 0.98], [0, 1.02]], rgb("#e6dfd0"), near ? 12 : 6);
        break;
      }
      case "pagoda": {
        // Traditional stone garden lantern (toro) with curved cap roof.
        prism(c.mesh, square(pt[0], pt[1], 0.28), 1.04, 1.56, pal.stone, pal.stone, PATTERN.masonry);
        prism(c.mesh, square(pt[0], pt[1], 0.34), 1.56, 1.92, rgb("#f0d38c"), pal.accent);
        curvedHipRoof(c.mesh, pt[0], pt[1], 0.28, 0.28, 1.88, 0.32, 0.22, 0.18, pal.roof, pal.accent, false, true);
        break;
      }
      case "stilt": {
        // Carved ceremonial totem pole relic with bronze collar and closed-soffit cap.
        cylinder(c.mesh, [pt[0], pt[1], 1.02], [pt[0], pt[1], 2.52], 0.16, pal.wood, pal.accent, 6);
        revolve(c.mesh, pt[0], pt[1], 1.82, [[0.22, 0], [0.22, 0.18]], pal.bronze, 6);
        const sq = square(pt[0], pt[1], 0.52);
        pyramid(c.mesh, sq, 2.5, 0.34, pal.roof);
        quadMesh(c.mesh, [sq[0][0], sq[0][1], 2.5], [sq[3][0], sq[3][1], 2.5], [sq[2][0], sq[2][1], 2.5], [sq[1][0], sq[1][1], 2.5], shade(pal.roof, 0.48), undefined, [0, 0, -1]);
        break;
      }
      case "courtyard": {
        // Tall sandstone obelisk stele flanked by turquoise collar with edge-aligned pyramidion cap.
        sp.slab(u - 0.2, u + 0.2, vOut - 0.2, vOut + 0.2, 1.04, 2.38, pal.wall, pal.accent);
        const p0 = sp.at(u - 0.2, vOut - 0.2, 2.38), p1 = sp.at(u + 0.2, vOut - 0.2, 2.38);
        const p2 = sp.at(u + 0.2, vOut + 0.2, 2.38), p3 = sp.at(u - 0.2, vOut + 0.2, 2.38);
        const apex = sp.at(u, vOut, 2.83);
        c.mesh.flat(p0, p1, apex, pal.accent);
        c.mesh.flat(p1, p2, apex, pal.accent);
        c.mesh.flat(p2, p3, apex, pal.accent);
        c.mesh.flat(p3, p0, apex, pal.accent);
        if (near) sp.slab(u - 0.22, u + 0.22, vOut - 0.22, vOut + 0.22, 1.55, 1.72, pal.accent);
        break;
      }
      case "sahel": {
        // Tapered adobe monument stele with protruding wood collar bars.
        sp.slab(u - 0.26, u + 0.26, vOut - 0.26, vOut + 0.26, 1.04, 1.98, pal.wall, pal.roof);
        revolve(c.mesh, pt[0], pt[1], 1.96, [[0.22, 0], [0.11, 0.48], [0, 0.85]], shade(pal.roof, 1.15), 6);
        if (near) sp.beam(u - 0.38, vOut, 1.52, u + 0.38, vOut, 1.52, 0.045, pal.accent, 4);
        break;
      }
      case "rondavel": {
        // Banded stone drum relic with ceremonial urn.
        revolve(c.mesh, pt[0], pt[1], 1.02, [[0.28, 0], [0.28, 0.55], [0.22, 0.58], [0.26, 0.96], [0, 1.02]], pal.accent, near ? 12 : 6);
        revolve(c.mesh, pt[0], pt[1], 1.96, [[0.2, 0], [0.12, 0.28], [0, 0.42]], pal.bronze, near ? 10 : 6);
        break;
      }
      case "terrace": {
        // Stepped megalithic solar-disc stele.
        sp.slab(u - 0.28, u + 0.28, vOut - 0.14, vOut + 0.14, 1.04, 2.02, pal.stone, pal.accent, PATTERN.masonry);
        sp.slab(u - 0.18, u + 0.18, vOut - 0.16, vOut + 0.16, 2.02, 2.48, pal.bronze, shade(pal.bronze, 1.15));
        break;
      }
    }
  }
}
