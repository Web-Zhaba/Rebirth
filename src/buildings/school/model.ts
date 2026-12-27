import { clamp, cylinder, DOOR, PATTERN, pointInRing, prism, pyramid, revolve, rgb, shade, square, type P3, type RGB } from "../../map/modelGeometry";
import { curvedHipRoof, deepestPoint, localBox, quadMesh } from "../../map/culturalRoofs";
import { type Ctx, pick, body, porch, type TownModel } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";
import type { StyleIdentity } from "../../sim/cultureCatalog";

// The school's 3D model (map/townKit.ts has the shared parts).

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f, a[2] * (1 - f) + b[2] * f];

/** Closed square pyramid cap with dark underside soffit so belfry overhangs never stay open-bottomed. */
function belfryPyramid(c: Ctx, cx: number, cy: number, side: number, z: number, h: number, col: RGB): void {
  const sq = square(cx, cy, side);
  pyramid(c.mesh, sq, z, h, col);
  quadMesh(c.mesh, [sq[0][0], sq[0][1], z], [sq[3][0], sq[3][1], z], [sq[2][0], sq[2][1], z], [sq[1][0], sq[1][1], z], shade(col, 0.48), undefined, [0, 0, -1]);
}

/** Style-matched school rooftop bell/lantern turret seated solidly into the roof ridge/crown. */
function culturalBelfry(c: Ctx, s: StyleIdentity, eaves: number, rise: number, roofTop: number): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const accent = c.tint ? mixRgb(rgb(s.token.accent), c.tint, 0.35) : rgb(s.token.accent);
  const roof = c.tint ? mixRgb(rgb(s.token.roof), c.tint, 0.4) : rgb(s.token.roof);
  const wall = c.tint ?? rgb(s.token.wall);
  const brass = rgb(TOWN_COLORS.bell[0]);
  const wood = shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9);
  const dark = shade(accent, 0.52);

  // Anchor slightly off-center on styles that already crown deepestPoint with a central turret/windcatcher/tower.
  const dp = deepestPoint(c.uv, [c.cu, c.cv]);
  const offCenter = arch === "russian" || arch === "courtyard" || arch === "sahel" || arch === "pagoda" || arch === "terrace";
  const candX = offCenter ? c.cu - c.hl * 0.44 : dp.x;
  const candY = offCenter ? c.cv : dp.y;
  const bx = pointInRing(candX, candY, c.uv) ? candX : dp.x;
  const by = pointInRing(candX, candY, c.uv) ? candY : dp.y;
  const wid = Math.min(c.hl, c.hw) * 2;
  const cold = s.climate === "cold";
  const mc = s.climate === "mountain-coast";
  const actualRidge =
    arch === "nordic"
      ? clamp(eaves, 2.5, 6.2) + clamp(wid * (cold ? 0.6 : mc ? 0.54 : 0.56), 1.9, 4.6)
      : arch === "timberframe"
        ? clamp(Math.max(eaves, 4.1), 3.8, 6.4) + clamp(wid * 0.5, 1.9, 4.4)
        : arch === "stilt"
          ? 1.48 + clamp(Math.max(eaves - 0.65, 2.55), 2.5, 4.4) + clamp(wid * (cold ? 0.62 : 0.54), 2.1, 4.4)
          : arch === "courtyard" && s.cultureId === "culture.straits"
            ? clamp(Math.max(eaves, 3.3), 3.1, 6.2) + clamp(wid * 0.28, 1.1, 2.6)
            : eaves + rise;
  const zBase =
    arch === "courtyard" || arch === "sahel"
      ? s.cultureId === "culture.straits"
        ? actualRidge - 0.15
        : eaves - 0.1
      : arch === "stilt"
        ? Math.max(eaves + 1.45, actualRidge - 0.8)
        : arch === "rondavel"
          ? roofTop - 0.6
          : arch === "russian"
            ? Math.max(eaves + rise * 0.72, roofTop - 0.35)
            : arch === "nordic" || arch === "timberframe"
              ? Math.max(eaves + rise * 0.92, actualRidge - 0.15)
              : arch === "pagoda" || arch === "terrace"
                ? Math.min(eaves + rise + 0.35, roofTop - 1.1)
                : eaves + rise * 0.92;

  const hangBell = (cx: number, cy: number, zYoke: number, bellH = 0.58, axis: "x" | "y" = "x") => {
    // Span yoke crossbar and anchor hanger stem upward into the lintel/roof cap above so bell never floats.
    if (axis === "x") {
      cylinder(c.mesh, [cx - 0.62, cy, zYoke], [cx + 0.62, cy, zYoke], 0.055, dark, dark, 5);
    } else {
      cylinder(c.mesh, [cx, cy - 0.62, zYoke], [cx, cy + 0.62, zYoke], 0.055, dark, dark, 5);
    }
    cylinder(c.mesh, [cx, cy, zYoke + 0.28], [cx, cy, zYoke - 0.3], 0.045, dark, dark, 4);
    revolve(c.mesh, cx, cy, zYoke - 0.22 - bellH, [[0.3, 0], [0.22, bellH * 0.42], [0.13, bellH * 0.85], [0, bellH]], brass, near ? 10 : 6);
  };

  switch (arch) {
    case "russian": {
      // Authentic Russian звонница: whitewashed stone w/ iron/verdigris cap (era>=3/stone) or weathered timber log gable.
      const isStone = s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3;
      const blend = (hex: string, f = 0.22): RGB => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
      const baseTop = zBase + 0.45;
      const baseCol = isStone ? blend("#d6cfc0", 0.18) : blend("#8c6d4d", 0.24);
      const postCol = isStone ? blend("#d6cfc0", 0.18) : blend("#6c5740", 0.22);
      const lintelCol = isStone ? blend("#c8b99e", 0.18) : blend("#4e4032", 0.2);
      const capCol = isStone ? blend("#4f6d63", 0.22) : blend("#5c5a52", 0.22);
      const finialCol = isStone ? blend("#404447", 0.2) : blend("#4e4032", 0.2);
      // Anchor deep into the wall/roof cavity so belfry stays solid regardless of roof pitch.
      localBox(c.mesh, bx - 0.72, by - 0.62, bx + 0.72, by + 0.62, Math.min(zBase - 1.35, eaves - 0.2), baseTop, baseCol, lintelCol, isStone ? PATTERN.masonry : PATTERN.cabin);
      for (const sx of [-0.52, 0.52]) {
        prism(c.mesh, square(bx + sx, by, isStone ? 0.24 : 0.18), baseTop, baseTop + 1.35, postCol, postCol, isStone ? PATTERN.plain : PATTERN.boards);
        if (near && !isStone) {
          cylinder(c.mesh, [bx + sx, by, baseTop + 0.92], [bx + sx * 0.62, by, baseTop + 1.28], 0.045, lintelCol, lintelCol, 4);
        }
      }
      localBox(c.mesh, bx - 0.76, by - 0.2, bx + 0.76, by + 0.2, baseTop + 1.25, baseTop + 1.44, lintelCol, lintelCol, PATTERN.plain);
      hangBell(bx, by, baseTop + 1.22, 0.54);
      belfryPyramid(c, bx, by, 1.72, baseTop + 1.42, isStone ? 0.88 : 1.02, capCol);
      cylinder(c.mesh, [bx, by, baseTop + (isStone ? 2.24 : 2.38)], [bx, by, baseTop + 2.86], 0.042, finialCol, finialCol, 4);
      break;
    }
    case "nordic": {
      // Steep slate ridge belfry with dark corner staves & tall finial needle.
      const baseTop = zBase + 0.55;
      prism(c.mesh, square(bx, by, 1.35), Math.min(zBase - 0.95, eaves - 0.2), baseTop, accent, accent, PATTERN.boards);
      for (const [dx, dy] of [[-0.55, -0.55], [0.55, -0.55], [0.55, 0.55], [-0.55, 0.55]]) {
        prism(c.mesh, square(bx + dx, by + dy, 0.14), baseTop, baseTop + 1.25, wood, wood);
      }
      localBox(c.mesh, bx - 0.66, by - 0.66, bx + 0.66, by + 0.66, baseTop + 1.15, baseTop + 1.3, wood, dark);
      hangBell(bx, by, baseTop + 1.12, 0.58);
      belfryPyramid(c, bx, by, 1.72, baseTop + 1.3, 1.55, shade(roof, 0.78));
      cylinder(c.mesh, [bx, by, baseTop + 2.8], [bx, by, baseTop + 3.45], 0.04, accent, accent, 4);
      break;
    }
    case "timberframe": {
      // Half-timbered lantern turret with X-braces, dark slate spire & clock plaque.
      const baseTop = zBase + 0.62;
      prism(c.mesh, square(bx, by, 1.4), Math.min(zBase - 0.9, eaves - 0.2), baseTop, wall, accent, PATTERN.house);
      for (const [dx, dy] of [[-0.56, -0.56], [0.56, -0.56], [0.56, 0.56], [-0.56, 0.56]]) {
        prism(c.mesh, square(bx + dx, by + dy, 0.16), baseTop, baseTop + 1.28, accent, accent);
      }
      if (near) {
        for (const sy of [-0.56, 0.56]) {
          cylinder(c.mesh, [bx - 0.56, by + sy, baseTop], [bx + 0.56, by + sy, baseTop + 0.48], 0.04, accent, accent, 4);
          cylinder(c.mesh, [bx + 0.56, by + sy, baseTop], [bx - 0.56, by + sy, baseTop + 0.48], 0.04, accent, accent, 4);
        }
      }
      localBox(c.mesh, bx - 0.7, by - 0.7, bx + 0.7, by + 0.7, baseTop + 1.22, baseTop + 1.36, accent, accent);
      hangBell(bx, by, baseTop + 1.18, 0.56);
      revolve(c.mesh, bx, by, baseTop + 1.36, [[0.92, 0], [0, 0]], shade(roof, 0.48), 8);
      revolve(c.mesh, bx, by, baseTop + 1.36, [[0.92, 0], [0.06, 1.85]], shade(roof, 0.8), 8);
      break;
    }
    case "pagoda": {
      // Vermilion drum bell-pavilion with curved upturned-eave roof!
      const baseTop = zBase + 0.75;
      prism(c.mesh, square(bx, by, 1.32), zBase - 1.5, baseTop, rgb("#9e3d2b"), rgb("#9e3d2b"));
      for (const [dx, dy] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        cylinder(c.mesh, [bx + dx, by + dy, baseTop], [bx + dx, by + dy, baseTop + 1.48], 0.075, rgb("#9e3d2b"), rgb("#9e3d2b"), 6);
      }
      localBox(c.mesh, bx - 0.58, by - 0.58, bx + 0.58, by + 0.58, baseTop + 1.05, baseTop + 1.42, rgb("#9e3d2b"), rgb("#9e3d2b"));
      hangBell(bx, by, baseTop + 1.04, 0.55);
      curvedHipRoof(c.mesh, bx, by, 0.62, 0.62, baseTop + 1.02, 0.92, 0.48, 0.36, roof, rgb("#9e3d2b"), near, false);
      break;
    }
    case "stilt": {
      // Elevated open bamboo bell-stand rooted at z=0 clearing the curved saddle-thatch ridge.
      const fx = pointInRing(bx + c.hl * 0.42, by, c.uv) ? bx + c.hl * 0.42 : bx;
      const baseZ = Math.max(eaves + 0.1, actualRidge - 0.35);
      for (const sy of [-0.52, 0.52]) {
        cylinder(c.mesh, [fx, by + sy, 0], [fx, by + sy, baseZ + 2.55], 0.095, wood, wood, 5);
      }
      cylinder(c.mesh, [fx, by - 0.62, baseZ + 2.48], [fx, by + 0.62, baseZ + 2.48], 0.08, accent, accent, 5);
      hangBell(fx, by, baseZ + 2.44, 0.56, "y");
      const poly = [
        [fx - 0.72, by - 0.85], [fx + 0.72, by - 0.85], [fx + 0.72, by + 0.85], [fx - 0.72, by + 0.85],
      ] as const;
      pyramid(c.mesh, poly.map((q) => [q[0], q[1]]), baseZ + 2.52, 0.88, roof);
      quadMesh(c.mesh, [poly[0][0], poly[0][1], baseZ + 2.52], [poly[3][0], poly[3][1], baseZ + 2.52], [poly[2][0], poly[2][1], baseZ + 2.52], [poly[1][0], poly[1][1], baseZ + 2.52], shade(roof, 0.48), undefined, [0, 0, -1]);
      break;
    }
    case "courtyard": {
      // Plastered arched desert bell-arcade pavilion seated cleanly on flat terrace or Mediterranean hip ridge!
      const baseTop = s.cultureId === "culture.straits" ? actualRidge + 0.25 : eaves + 0.25;
      localBox(c.mesh, bx - 0.82, by - 0.82, bx + 0.82, by + 0.82, Math.min(baseTop - 0.4, eaves - 0.2), baseTop, wall, accent);
      for (const [dx, dy] of [[-0.6, -0.6], [0.6, -0.6], [0.6, 0.6], [-0.6, 0.6]]) {
        localBox(c.mesh, bx + dx - 0.14, by + dy - 0.14, bx + dx + 0.14, by + dy + 0.14, baseTop, baseTop + 1.48, wall, accent);
      }
      localBox(c.mesh, bx - 0.8, by - 0.8, bx + 0.8, by + 0.8, baseTop + 1.42, baseTop + 1.72, wall, accent, PATTERN.plain, );
      localBox(c.mesh, bx - 0.84, by - 0.84, bx + 0.84, by + 0.84, baseTop + 1.54, baseTop + 1.66, accent, accent);
      hangBell(bx, by, baseTop + 1.4, 0.56);
      revolve(c.mesh, bx, by, baseTop + 1.68, [[0.66, 0], [0.7, 0.28], [0.46, 0.65], [0, 0.96]], accent, near ? 10 : 6);
      break;
    }
    case "sahel": {
      // Adobe bell-arch tower with projecting timber torons & rounded clay pinnacle!
      const baseTop = eaves + 0.25;
      localBox(c.mesh, bx - 0.8, by - 0.8, bx + 0.8, by + 0.8, baseTop - 0.4, baseTop, shade(wall, 0.95), shade(wall, 1.12));
      for (const [dx, dy] of [[-0.56, -0.56], [0.56, -0.56], [0.56, 0.56], [-0.56, 0.56]]) {
        localBox(c.mesh, bx + dx - 0.18, by + dy - 0.18, bx + dx + 0.18, by + dy + 0.18, baseTop, baseTop + 1.55, wall, shade(wall, 1.12));
      }
      localBox(c.mesh, bx - 0.78, by - 0.78, bx + 0.78, by + 0.78, baseTop + 1.48, baseTop + 1.88, wall, shade(wall, 1.14));
      quadMesh(c.mesh, [bx - 0.78, by - 0.78, baseTop + 1.48], [bx - 0.78, by + 0.78, baseTop + 1.48], [bx + 0.78, by + 0.78, baseTop + 1.48], [bx + 0.78, by - 0.78, baseTop + 1.48], shade(wall, 0.5), undefined, [0, 0, -1]);
      hangBell(bx, by, baseTop + 1.44, 0.54);
      cylinder(c.mesh, [bx, by, baseTop + 1.44], [bx, by, baseTop + 1.9], 0.045, dark, dark, 4);
      revolve(c.mesh, bx, by, baseTop + 1.84, [[0.52, 0], [0.28, 0.68], [0, 1.15]], shade(roof, 1.12), 6);
      if (near) {
        for (const o of [-0.45, 0.45]) cylinder(c.mesh, [bx - 1.05, by + o, baseTop + 1.68], [bx + 1.05, by + o, baseTop + 1.68], 0.05, accent, accent, 4);
      }
      break;
    }
    case "rondavel": {
      // Side timber bell-post pavilion cleared outside the conical thatch skirt (or raised above it on large lots).
      const rRoof = Math.min(c.hl, c.hw) * 0.93 + 0.34;
      const sx = c.cu + Math.min(c.hl - 0.9, Math.max(3.6, rRoof * 0.78));
      const sy = c.cv - Math.min(c.hw - 0.9, Math.max(3.6, rRoof * 0.78));
      const outside = Math.hypot(sx - c.cu, sy - c.cv) >= rRoof + 0.7;
      const bellTop = outside ? 3.25 : Math.max(3.25, roofTop + 0.4);
      for (const du of [-0.48, 0.48]) {
        cylinder(c.mesh, [sx + du, sy, 0], [sx + du, sy, bellTop], 0.09, wood, wood, 6);
      }
      cylinder(c.mesh, [sx - 0.58, sy, bellTop - 0.05], [sx + 0.58, sy, bellTop - 0.05], 0.08, accent, accent, 5);
      hangBell(sx, sy, bellTop - 0.09, 0.52);
      revolve(c.mesh, sx, sy, bellTop - 0.01, [[0.92, 0], [0, 0]], shade(roof, 0.48), 8);
      revolve(c.mesh, sx, sy, bellTop - 0.01, [[0.92, 0], [0, 0.78]], roof, 8);
      break;
    }
    case "terrace": {
      // Cut-stone stepped bell-pediment & timber yoke beside the clerestory lantern!
      const baseTop = zBase + 0.62;
      localBox(c.mesh, bx - 0.85, by - 0.65, bx + 0.85, by + 0.65, zBase - 1.2, baseTop, shade(rgb("#9f988a"), 1.02), accent, PATTERN.masonry);
      for (const sx of [-0.58, 0.58]) {
        localBox(c.mesh, bx + sx - 0.16, by - 0.22, bx + sx + 0.16, by + 0.22, baseTop, baseTop + 1.56, rgb("#9f988a"), accent, PATTERN.masonry);
      }
      localBox(c.mesh, bx - 0.86, by - 0.34, bx + 0.86, by + 0.34, baseTop + 1.42, baseTop + 1.72, accent, shade(accent, 1.12));
      quadMesh(c.mesh, [bx - 0.86, by - 0.34, baseTop + 1.42], [bx - 0.86, by + 0.34, baseTop + 1.42], [bx + 0.86, by + 0.34, baseTop + 1.42], [bx + 0.86, by - 0.34, baseTop + 1.42], shade(accent, 0.5), undefined, [0, 0, -1]);
      localBox(c.mesh, bx - 0.46, by - 0.24, bx + 0.46, by + 0.24, baseTop + 1.72, baseTop + 2.08, rgb("#9f988a"), accent, PATTERN.masonry);
      hangBell(bx, by, baseTop + 1.4, 0.55);
      break;
    }
  }
}

// School: a tall plastered hall with big windows, a hip roof with a little belfry and a porch.
function school(c: Ctx): void {
  const wid = c.hw * 2;
  const eaves = clamp(c.height * 0.85, 3.6, 4.6);
  const rise = clamp(wid * 0.24, 1.2, 3);
  const r = body(c, { eaves, roof: "hip", rise, overhang: 0.5, wall: pick(c, TOWN_COLORS.plaster), roofC: pick(c, c.r() < 0.5 ? TOWN_COLORS.shingle : TOWN_COLORS.roofPlank), pat: PATTERN.hall, doorPat: PATTERN.hall + DOOR, plinth: true });
  const style = c.opts.culture;
  if (style) {
    // Pass the actual height reached by buildCulturalBody() so side bell-gables always intersect solid masonry/roof.
    culturalBelfry(c, style, eaves, rise, eaves + r.rise(0, 0));
    return;
  }
  const wood = pick(c, TOWN_COLORS.planks), trim = pick(c, TOWN_COLORS.trim);
  porch(c, trim);
  // belfry on the ridge: four posts tied by a collar beam, hung bell, closed tent roof
  const top = eaves + r.rise(0, 0);
  const s = 1.3;
  prism(c.mesh, square(0, 0, s), top - 0.6, top + 0.3, trim, trim);
  for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) prism(c.mesh, square((du * (s - 0.12)) / 2, (dv * (s - 0.12)) / 2, 0.12), top + 0.3, top + 1.5, wood, wood);
  localBox(c.mesh, -s / 2, -s / 2, s / 2, s / 2, top + 1.38, top + 1.5, wood, wood);
  cylinder(c.mesh, [-s / 2, 0, top + 1.34], [s / 2, 0, top + 1.34], 0.055, wood, wood, 5);
  cylinder(c.mesh, [0, 0, top + 1.52], [0, 0, top + 1.12], 0.04, wood, wood, 4);
  belfryPyramid(c, 0, 0, s + 0.3, top + 1.5, 1.1, pick(c, TOWN_COLORS.shingle));
  revolve(c.mesh, 0, 0, top + 0.65, [[0.32, 0], [0.24, 0.25], [0.16, 0.6], [0, 0.65]], rgb(TOWN_COLORS.bell[0]), 10);
}

export const schoolModel: TownModel = { build: school };
