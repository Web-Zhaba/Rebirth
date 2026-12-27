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
  type XY,
} from "../../map/modelGeometry";
import {
  conicalThatchRoof,
  curvedHipRoof,
  localBox,
  quadMesh,
  saddleThatchRoof,
} from "../../map/culturalRoofs";
import { beam, groundGrid, pick, rect, type Ctx } from "../../map/townKit";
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
    soil: pick(c, TOWN_COLORS.soil),
    pit: rgb(TOWN_COLORS.pit[0]),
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

function closedBox(c: Ctx, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, col: RGB, topCol: RGB = shade(col, 1.08), pat: number = PATTERN.plain): void {
  localBox(c.mesh, x0, y0, x1, y1, z0, z1, col, topCol, pat);
  if (z0 > 0.02) {
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1), vo = Math.min(y0, y1), vi = Math.max(y0, y1);
    quadMesh(c.mesh, [lo, vo, z0], [lo, vi, z0], [hi, vi, z0], [hi, vo, z0], shade(col, 0.52), undefined, [0, 0, -1]);
  }
}

/** Exact original dig workSpots so crew placement never moves across any style. */
function emitDigWorkSpots(c: Ctx, cu: number, tu: number, tv: number, su: number, sv: number): void {
  c.workSpot(su - 0.8, sv, 0, 0.03);
  for (const u of [cu + tu * 0.6, cu - tu * 0.12])
    for (const side of [-1, 1]) c.workSpot(u, side * tv * 0.57, -side * Math.PI / 2, 0.05);
  c.workSpot(su + 1.75, sv, Math.PI, 0.03);
}

export function buildCulturalDig(c: Ctx, s: StyleIdentity): void {
  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;
  const hl = c.hl, hw = c.hw;

  if (c.uv.length === 4) groundGrid(c.mesh, [-hl, -hw, hl, hw], 0, 0.03, shade(pal.soil, 1.15), shade(pal.soil, 1.15), PATTERN.earth, 2);
  else prism(c.mesh, c.uv, 0, 0.03, shade(pal.soil, 1.15), shade(pal.soil, 1.15), PATTERN.earth);

  const tu = hl * 0.62, tv = hw * 0.55, cu = -hl * 0.12;
  groundGrid(c.mesh, [cu - tu, -tv, cu + tu, tv], 0.03, 0.05, pal.pit, pal.pit, PATTERN.plain, 2);
  const T = rect(cu - tu, -tv, cu + tu, tv);
  const rimCol = arch === "terrace" || arch === "pagoda" || arch === "nordic" ? pal.stone : arch === "sahel" || arch === "courtyard" ? pal.wall : pal.wood;
  for (let i = 0; i < 4; i++) beam(c, T[i], T[(i + 1) % 4], 0.03, arch === "terrace" ? 0.24 : 0.18, arch === "terrace" ? 0.28 : 0.22, rimCol);

  // Survey pegs and cord grid.
  const n = Math.max(2, Math.round((tu * 2) / 1.2)), m = Math.max(2, Math.round((tv * 2) / 1.2));
  const pegCol = arch === "pagoda" ? pal.accent : rimCol;
  const peg = (p: XY) => cylinder(c.mesh, [p[0], p[1], 0.03], [p[0], p[1], 0.55], 0.038, pegCol);
  const str = mixRgb(rgb(TOWN_COLORS.trim[0]), pal.accent, 0.35);
  for (let k = 0; k <= n; k++) {
    const u = cu - tu + (2 * tu * k) / n;
    peg([u, -tv - 0.2]);
    peg([u, tv + 0.2]);
    if (near) cylinder(c.mesh, [u, -tv - 0.2, 0.5], [u, tv + 0.2, 0.5], 0.012, str, str, 4);
  }
  for (let k = 0; k <= m; k++) {
    const v = -tv + (2 * tv * k) / m;
    peg([cu - tu - 0.2, v]);
    peg([cu + tu + 0.2, v]);
    if (near) cylinder(c.mesh, [cu - tu - 0.2, v, 0.5], [cu + tu + 0.2, v, 0.5], 0.012, str, str, 4);
  }

  // Spoil heaps beside the trench.
  const side = cu + tu + (hl - (cu + tu)) / 2;
  for (const [v, k] of [[-hw * 0.5, 1], [hw * 0.45, 0.8]] as const) {
    const r = Math.min(0.9, (hl - (cu + tu)) * 0.55) * k;
    revolve(c.mesh, side, v, 0.03, [[r, 0], [r * 0.85, r * 0.35], [r * 0.5, r * 0.62], [0, r * 0.72]], pal.soil, near ? 10 : 6);
  }

  // Sifting table, vessel/bucket, and ladder into the trench.
  const sv = -hw + 0.55, su = cu - tu * 0.4;
  for (const [du, dv] of [[-0.35, -0.25], [0.35, -0.25], [0.35, 0.25], [-0.35, 0.25]]) cylinder(c.mesh, [su + du, sv + dv, 0], [su + du, sv + dv, 0.7], 0.032, pal.wood);
  prism(c.mesh, rect(su - 0.42, sv - 0.32, su + 0.42, sv + 0.32), 0.7, 0.8, pal.wood, shade(pal.pit, 1.6));
  const jarCol = arch === "courtyard" || arch === "sahel" || arch === "rondavel" ? shade(pal.roof, 1.05) : rgb(TOWN_COLORS.iron[0]);
  revolve(c.mesh, su + 1, sv, 0, [[0.16, 0], [0.22, 0.2], [0.18, 0.34], [0, 0.34]], jarCol, 8);
  for (const sgn of [-0.2, 0.2]) cylinder(c.mesh, [cu - tu * 0.5 + sgn, 0.2, 0.05], [cu - tu * 0.5 + sgn, -0.25, 1.3], 0.032, pal.wood);

  // Cultural excavation shade canopy over the sifting bay / trench corners (posts clear of workers!).
  const px0 = cu - tu - 0.35, px1 = cu + tu * 0.55, py0 = -hw + 0.14, py1 = -tv + 0.14;
  const cx = (px0 + px1) / 2, cy = (py0 + py1) / 2;
  const cHl = Math.max(0.85, (px1 - px0) / 2), cHw = Math.max(0.65, (py1 - py0) / 2);
  const H = 2.42;
  const postCol = arch === "pagoda" ? pal.accent : arch === "sahel" || arch === "courtyard" ? pal.wall : arch === "terrace" ? pal.stone : arch === "russian" ? (c.tint ? mixRgb(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740")) : pal.wood;

  const fourPosts = (topZ = H, r = 0.075) => {
    for (const x of [px0 + 0.1, px1 - 0.1]) for (const y of [py0 + 0.1, py1 - 0.1]) {
      cylinder(c.mesh, [x, y, 0.03], [x, y, topZ], r, postCol, postCol, 6);
    }
  };

  switch (arch) {
    case "russian": {
      const tRu = (hex: string, f = 0.3) => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
      const ruField = tRu("#7f7b72", 0.22);
      const ruLog = tRu("#8c6d4d", 0.35);
      const ruRoof = tRu("#5c5a52", 0.38);
      const ruRoofAlt = tRu("#646159", 0.38);
      const ruRidge = tRu("#4e4032", 0.35);
      const ruTrim = tRu("#c8b99e", 0.28);
      for (const x of [px0 + 0.1, px1 - 0.1]) for (const y of [py0 + 0.1, py1 - 0.1]) {
        prism(c.mesh, square(x, y, 0.22), 0.03, 0.16, ruField, shade(ruField, 1.08), PATTERN.masonry);
      }
      fourPosts();
      if (near) {
        cylinder(c.mesh, [px0 + 0.1, py0 + 0.1, 1.82], [px0 + 0.62, py0 + 0.1, H - 0.1], 0.045, postCol, postCol, 4);
        cylinder(c.mesh, [px1 - 0.1, py0 + 0.1, 1.82], [px1 - 0.62, py0 + 0.1, H - 0.1], 0.045, postCol, postCol, 4);
      }
      closedBox(c, px0 + 0.02, py0 + 0.02, px1 - 0.02, py1 - 0.02, H - 0.12, H, ruRidge, postCol);
      quadMesh(c.mesh, [px0 - 0.12, py0 - 0.12, H], [px1 + 0.12, py0 - 0.12, H], [px1 + 0.12, cy, H + 0.8], [px0 - 0.12, cy, H + 0.8], ruRoof);
      quadMesh(c.mesh, [px0 - 0.12, cy, H + 0.8], [px1 + 0.12, cy, H + 0.8], [px1 + 0.12, py1 + 0.12, H], [px0 - 0.12, py1 + 0.12, H], ruRoofAlt);
      quadMesh(c.mesh, [px0 - 0.12, py0 - 0.12, H - 0.06], [px1 + 0.12, py0 - 0.12, H - 0.06], [px1 + 0.12, cy, H + 0.74], [px0 - 0.12, cy, H + 0.74], ruRidge, undefined, [0, 0, -1]);
      quadMesh(c.mesh, [px0 - 0.12, cy, H + 0.74], [px1 + 0.12, cy, H + 0.74], [px1 + 0.12, py1 + 0.12, H - 0.06], [px0 - 0.12, py1 + 0.12, H - 0.06], ruRidge, undefined, [0, 0, -1]);
      c.mesh.flat([px0 - 0.08, py0 - 0.08, H], [px0 - 0.08, py1 + 0.08, H], [px0 - 0.08, cy, H + 0.76], ruLog, undefined, [-1, 0, 0]);
      c.mesh.flat([px1 + 0.08, py0 - 0.08, H], [px1 + 0.08, py1 + 0.08, H], [px1 + 0.08, cy, H + 0.76], ruLog, undefined, [1, 0, 0]);
      cylinder(c.mesh, [px0 - 0.2, cy, H + 0.84], [px1 + 0.2, cy, H + 0.84], 0.058, ruRidge, ruRidge, 6);
      localBox(c.mesh, px0 - 0.12, py0 - 0.12, px1 + 0.12, py0 - 0.06, H - 0.04, H + 0.04, ruTrim, ruTrim);
      break;
    }
    case "nordic": {
      fourPosts();
      quadMesh(c.mesh, [px0 - 0.1, py0 - 0.1, H + 0.1], [px1 + 0.1, py0 - 0.1, H + 0.1], [px1 + 0.1, py1 + 0.1, H + 0.68], [px0 - 0.1, py1 + 0.1, H + 0.68], pal.roof);
      quadMesh(c.mesh, [px0 - 0.1, py0 - 0.1, H], [px1 + 0.1, py0 - 0.1, H], [px1 + 0.1, py1 + 0.1, H + 0.58], [px0 - 0.1, py1 + 0.1, H + 0.58], shade(pal.roof, 0.5), undefined, [0, 0, -1]);
      localBox(c.mesh, px0 + 0.04, py0 + 0.04, px1 - 0.04, py0 + 0.16, H - 0.1, H + 0.12, pal.accent, pal.accent);
      localBox(c.mesh, px0 + 0.04, py1 - 0.16, px1 - 0.04, py1 - 0.04, H - 0.1, H + 0.68, pal.accent, pal.accent);
      cylinder(c.mesh, [px0 + 0.1, py1 - 0.1, H], [px0 + 0.1, py1 - 0.1, H + 0.68], 0.075, pal.accent, pal.accent, 5);
      cylinder(c.mesh, [px1 - 0.1, py1 - 0.1, H], [px1 - 0.1, py1 - 0.1, H + 0.68], 0.075, pal.accent, pal.accent, 5);
      break;
    }
    case "timberframe": {
      fourPosts(H, 0.085);
      if (near) {
        cylinder(c.mesh, [px0 + 0.1, py0 + 0.1, 1.85], [px0 + 0.65, py0 + 0.1, H - 0.08], 0.045, pal.accent, pal.accent, 4);
        cylinder(c.mesh, [px1 - 0.1, py0 + 0.1, 1.85], [px1 - 0.65, py0 + 0.1, H - 0.08], 0.045, pal.accent, pal.accent, 4);
      }
      closedBox(c, px0 - 0.08, py0 - 0.08, px1 + 0.08, py1 + 0.08, H - 0.08, H + 0.06, shade(pal.roof, 0.56), pal.roof);
      pyramid(c.mesh, [[px0 - 0.12, py0 - 0.12], [px1 + 0.12, py0 - 0.12], [px1 + 0.12, py1 + 0.12], [px0 - 0.12, py1 + 0.12]], H + 0.06, 0.72, pal.roof);
      break;
    }
    case "pagoda": {
      const seat = pagodaRoofSeat(cHl, cHw, H + 0.02, 0.62, 0.42, 0.34);
      fourPosts(seat.cornerTop, 0.08);
      closedBox(c, px0 + 0.04, py0 + 0.04, px1 - 0.04, py1 - 0.04, H - 0.12, H + 0.02, pal.accent, pal.accent);
      curvedHipRoof(c.mesh, cx, cy, cHl, cHw, seat.zEave, 0.62, 0.42, 0.34, pal.roof, pal.accent, near);
      if (near) {
        cylinder(c.mesh, [px1 - 0.1, py0 + 0.1, 1.5], [px1 - 0.1, py0 + 0.1, H], 0.075, pal.accent, pal.accent, 5);
        localBox(c.mesh, px1 - 0.22, py0 - 0.04, px1 + 0.02, py0 + 0.2, 1.65, 1.92, rgb("#eccb7c"), pal.accent);
      }
      break;
    }
    case "stilt": {
      fourPosts(H, 0.07);
      closedBox(c, px0 + 0.04, py0 + 0.04, px1 - 0.04, py0 + 0.16, H - 0.12, H, pal.accent, pal.accent);
      closedBox(c, px0 + 0.04, py1 - 0.16, px1 - 0.04, py1 - 0.04, H - 0.12, H, pal.accent, pal.accent);
      const zEave = saddleRoofSeat(cHw, H, 0.82, 0.42);
      saddleThatchRoof(c.mesh, cx, cy, cHl, cHw, zEave, 0.82, 0.42, 0.28, pal.roof, pal.accent, near);
      break;
    }
    case "courtyard": {
      fourPosts(H, 0.11);
      closedBox(c, px0, py0, px1, py1, H - 0.12, H + 0.14, pal.wall, pal.roof);
      if (near) {
        for (let k = 0; k < 5; k++) {
          const rx = px0 + 0.16 + (k * (px1 - px0 - 0.32)) / 4;
          cylinder(c.mesh, [rx, py0 - 0.18, H + 0.14], [rx, py1 + 0.18, H + 0.14], 0.045, pal.wood, pal.wood, 4);
        }
      }
      localBox(c.mesh, px0 + 0.06, py0 + 0.06, px1 - 0.06, py1 - 0.06, H + 0.14, H + 0.26, pal.accent, pal.accent);
      break;
    }
    case "sahel": {
      for (const x of [px0 + 0.12, px1 - 0.12]) for (const y of [py0 + 0.12, py1 - 0.12]) {
        localBox(c.mesh, x - 0.14, y - 0.14, x + 0.14, y + 0.14, 0.03, H, pal.wall, pal.wall);
        revolve(c.mesh, x, y, H, [[0.14, 0], [0.07, 0.32], [0, 0.56]], shade(pal.roof, 1.15), 6);
      }
      closedBox(c, px0, py0, px1, py1, H - 0.18, H + 0.04, pal.wall, pal.roof);
      if (near) for (let k = 0; k < 4; k++) {
        const rx = px0 + 0.2 + (k * (px1 - px0 - 0.4)) / 3;
        cylinder(c.mesh, [rx, py0 - 0.22, H - 0.08], [rx, py1 + 0.22, H - 0.08], 0.045, pal.accent, pal.accent, 4);
      }
      break;
    }
    case "rondavel": {
      const rC = Math.min(cHl, cHw) * 1.18;
      for (let k = 0; k < 4; k++) {
        const ang = (k / 4) * Math.PI * 2 + Math.PI / 4;
        cylinder(c.mesh, [cx + Math.cos(ang) * (rC - 0.2), cy + Math.sin(ang) * (rC - 0.2), 0.03], [cx + Math.cos(ang) * (rC - 0.2), cy + Math.sin(ang) * (rC - 0.2), H], 0.07, pal.wood, pal.wood, 6);
      }
      conicalThatchRoof(c.mesh, cx, cy, rC + 0.25, H - 0.1, 0.92, pal.roof, pal.accent, near ? 12 : 8);
      break;
    }
    case "terrace": {
      for (const x of [px0 + 0.14, px1 - 0.14]) for (const y of [py0 + 0.14, py1 - 0.14]) {
        localBox(c.mesh, x - 0.14, y - 0.14, x + 0.14, y + 0.14, 0.03, H, pal.stone, pal.accent, PATTERN.masonry);
      }
      closedBox(c, px0 - 0.08, py0 - 0.08, px1 + 0.08, py1 + 0.08, H - 0.08, H + 0.2, pal.stone, pal.accent, PATTERN.masonry);
      localBox(c.mesh, px0 + 0.25, py0 + 0.25, px1 - 0.25, py1 - 0.25, H + 0.2, H + 0.42, pal.accent, pal.roof);
      break;
    }
  }

  emitDigWorkSpots(c, cu, tu, tv, su, sv);
}
