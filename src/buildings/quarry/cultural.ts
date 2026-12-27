import {
  PATTERN,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type Mesh,
  type P3,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import {
  archBay,
  conicalThatchRoof,
  curvedHipRoof,
  localBox,
  quadMesh,
  saddleThatchRoof,
  steppedMerlons,
} from "../../map/culturalRoofs";
import { groundGrid, inside, pick, range, rect, type Ctx } from "../../map/townKit";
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
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.2) : mixRgb(rgb(TOWN_COLORS.stone[1]), rgb(t.wall), 0.28),
    iron: rgb(TOWN_COLORS.iron[0]),
  };
}

function saddleRoofSeat(hw: number, zTop: number, rise: number, oh: number): number {
  const t = hw / (hw + oh);
  return zTop + 0.04 + Math.max(0, (rise + 0.42) * Math.pow(t, 0.72) - rise);
}

function pagodaRoofSeat(hl: number, hw: number, zTop: number, rise: number, oh: number, lift: number, twoAxis = false): { zEave: number; cornerTop: number } {
  const extU = hl + oh, extV = hw + oh;
  const longU = extU >= extV;
  const major = longU ? extU : extV, minor = longU ? extV : extU;
  const wallMajor = longU ? hl : hw, wallMinor = longU ? hw : hl;
  const ridgeHalf = twoAxis ? 0 : Math.max(0, major - minor * 0.92);
  const tW = wallMinor / minor;
  const sag = rise * Math.pow(oh / minor, 1.55);
  const lMid = lift * 0.14 * Math.pow(tW, 2.8);
  const sCor = Math.min(1, wallMajor / Math.max(1e-4, (1 - tW) * ridgeHalf + tW * major));
  const lCor = lift * Math.pow(tW, 2.4) * Math.pow(sCor, 2.2) + lMid;
  const zEave = zTop - sag - lMid + 0.04;
  return { zEave, cornerTop: zEave + sag + lCor - 0.07 };
}

function closeSoffit(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, z: number, col: RGB): void {
  quadMesh(mesh, [x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], col, undefined, [0, 0, -1]);
}

function gableCap(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, zEave: number, rise: number, roofCol: RGB, trimCol: RGB): void {
  const ym = (y0 + y1) / 2;
  const soffit = shade(roofCol, 0.48);
  quadMesh(mesh, [x0, y0, zEave], [x1, y0, zEave], [x1, ym, zEave + rise], [x0, ym, zEave + rise], roofCol);
  quadMesh(mesh, [x0, ym, zEave + rise], [x1, ym, zEave + rise], [x1, y1, zEave], [x0, y1, zEave], shade(roofCol, 0.92));
  quadMesh(mesh, [x0, y0, zEave - 0.08], [x1, y0, zEave - 0.08], [x1, ym, zEave + rise - 0.08], [x0, ym, zEave + rise - 0.08], soffit, undefined, [0, 0, -1]);
  quadMesh(mesh, [x0, ym, zEave + rise - 0.08], [x1, ym, zEave + rise - 0.08], [x1, y1, zEave - 0.08], [x0, y1, zEave - 0.08], soffit, undefined, [0, 0, -1]);
  mesh.flat([x0, y0, zEave], [x0, y1, zEave], [x0, ym, zEave + rise], trimCol, undefined, [-1, 0, 0]);
  mesh.flat([x1, y0, zEave], [x1, y1, zEave], [x1, ym, zEave + rise], trimCol, undefined, [1, 0, 0]);
  cylinder(mesh, [x0 - 0.12, ym, zEave + rise + 0.05], [x1 + 0.12, ym, zEave + rise + 0.05], 0.06, trimCol, trimCol, 5);
}

/** Exact original quarry worker stations so workSpots stay identical across all 9 styles. */
function emitQuarryWorkSpots(c: Ctx, px: number): void {
  for (const side of [-1, 1]) c.workSpot(px + 0.8, side * 1.2, Math.PI + side * Math.PI / 3, 0.12);
  for (const u of [-c.hl * 0.54, -c.hl * 0.17, c.hl * 0.2])
    for (const side of [-1, 1]) c.workSpot(u, side * c.hw * 0.88, -side * Math.PI / 2, 0.12);
}

/** Cut quarry blocks scattered clear of the winch crane and tool canopy. */
function drawCutBlocks(c: Ctx, stoneCol: RGB): void {
  const n = 3 + Math.floor(c.r() * 3);
  for (let k = 0; k < n; k++) {
    const cu = range(c, -0.45, 0.15) * c.hl;
    const cv = range(c, -0.45, 0.55) * c.hw;
    const s = range(c, 0.8, 1.55);
    const sq = rect(cu - s / 2, cv - s * 0.35, cu + s / 2, cv + s * 0.35);
    if (!sq.every(([a, b]) => inside(c, a, b))) continue;
    const col = shade(mixRgb(pick(c, TOWN_COLORS.stone), stoneCol, 0.45), range(c, 0.86, 1.1));
    prism(c.mesh, sq, 0.12, 0.12 + range(c, 0.45, 1.25), col, shade(col, 1.12), PATTERN.masonry);
  }
}

export function buildCulturalQuarry(c: Ctx, s: StyleIdentity): void {
  const pal = stylePal(c, s);
  const near = c.opts.lod !== "far";
  const arch = s.token.arch;
  const hl = c.hl, hw = c.hw;
  // Base stone bed keeping exact 0.12 m floor for workers.
  if (c.uv.length === 4) groundGrid(c.mesh, [-hl, -hw, hl, hw], 0, 0.12, shade(pal.stone, 0.86), shade(pal.stone, 0.94), PATTERN.masonry, 4.5);
  else prism(c.mesh, c.uv, 0, 0.12, shade(pal.stone, 0.86), shade(pal.stone, 0.94), PATTERN.masonry);

  drawCutBlocks(c, pal.stone);
  const p: XY = [hl * 0.5, 0];
  const block = shade(pal.stone, 1.08);
  const sx0 = -hl * 0.84, sx1 = -hl * 0.36, sy0 = -hw * 0.62, sy1 = -hw * 0.12;
  const scx = (sx0 + sx1) / 2, scy = (sy0 + sy1) / 2;
  const sHl = (sx1 - sx0) / 2, sHw = (sy1 - sy0) / 2;

  const hangingBlock = (topZ: number, rad = 0.025) => {
    cylinder(c.mesh, [p[0], p[1], topZ + 0.16], [p[0], p[1], 1.5], rad, pal.iron, pal.iron, 4);
    prism(c.mesh, square(p[0], p[1], 0.82), 0.86, 1.52, block, shade(block, 1.12), PATTERN.masonry);
  };

  switch (arch) {
    case "russian": {
      const tRu = (hex: string, f = 0.3) => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
      const ruField = tRu("#7f7b72", 0.22);
      const ruPodklet = tRu("#6c5740", 0.3);
      const ruLog = tRu("#8c6d4d", 0.35);
      const ruLogDark = tRu("#7b6044", 0.35);
      const ruRoof = tRu("#5c5a52", 0.38);
      const ruRidge = tRu("#4e4032", 0.35);
      const ruTrim = tRu("#c8b99e", 0.28);
      const ruIron = rgb("#404447");
      // Fieldstone corner piers & weathered pine retaining curb along the back rim.
      for (const [bx, by] of [[-hl + 0.35, -hw + 0.35], [-hl + 0.35, hw - 0.35], [hl - 0.35, hw - 0.35], [hl - 0.35, -hw + 0.35]]) {
        prism(c.mesh, square(bx, by, 0.44), 0.1, 0.52, ruField, shade(ruField, 1.08), PATTERN.masonry);
        prism(c.mesh, square(bx, by, 0.36), 0.52, 0.88, ruPodklet, ruLogDark, PATTERN.cabin);
      }
      localBox(c.mesh, -hl + 0.35, hw - 0.52, hl - 0.35, hw - 0.22, 0.1, 0.62, ruLogDark, ruLog, PATTERN.cabin);
      // Heavy braced weathered-pine winch tripod with iron collar & modest grey тёс gable hoist hood.
      const H = 4.35, R = 2.6;
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * Math.PI * 2 + 0.3;
        cylinder(c.mesh, [p[0] + Math.cos(ang) * R, p[1] + Math.sin(ang) * R, 0.1], [p[0], p[1], H], 0.11, ruPodklet, ruLogDark, 6);
      }
      localBox(c.mesh, p[0] - 0.5, p[1] - 0.5, p[0] + 0.5, p[1] + 0.5, H - 0.18, H + 0.08, ruIron, ruLogDark);
      gableCap(c.mesh, p[0] - 0.72, p[1] - 0.68, p[0] + 0.72, p[1] + 0.68, H + 0.08, 0.66, ruRoof, ruRidge);
      hangingBlock(H - 0.08);
      // Weathered-pine tool-shed canopy with fieldstone footings, knee-braces & silver-grey aspen тёс roof.
      for (const x of [sx0 + 0.15, sx1 - 0.15]) for (const y of [sy0 + 0.15, sy1 - 0.15]) {
        prism(c.mesh, square(x, y, 0.28), 0.12, 0.32, ruField, shade(ruField, 1.08), PATTERN.masonry);
        prism(c.mesh, square(x, y, 0.18), 0.32, 2.38, ruPodklet, ruLogDark);
      }
      localBox(c.mesh, sx0, sy1 - 0.24, sx1, sy1, 0.12, 2.36, ruLog, ruLogDark, PATTERN.cabin);
      if (near) {
        cylinder(c.mesh, [sx0 + 0.15, sy0 + 0.15, 1.62], [sx0 + 0.78, sy0 + 0.15, 2.32], 0.048, ruPodklet, ruPodklet, 4);
        cylinder(c.mesh, [sx1 - 0.15, sy0 + 0.15, 1.62], [sx1 - 0.78, sy0 + 0.15, 2.32], 0.048, ruPodklet, ruPodklet, 4);
      }
      gableCap(c.mesh, sx0 - 0.2, sy0 - 0.2, sx1 + 0.2, sy1 + 0.2, 2.36, 1.12, ruRoof, ruTrim);
      cylinder(c.mesh, [sx0 - 0.32, scy, 3.55], [sx1 + 0.32, scy, 3.55], 0.068, ruRidge, ruRidge, 6);
      break;
    }
    case "nordic": {
      // Dark stone quarry rim wall.
      localBox(c.mesh, -hl + 0.25, hw - 0.65, hl - 0.25, hw - 0.25, 0.12, 0.72, shade(pal.stone, 0.8), pal.stone, PATTERN.masonry);
      localBox(c.mesh, -hl + 0.25, -hw + 0.25, -hl + 0.65, hw - 0.25, 0.12, 0.72, shade(pal.stone, 0.8), pal.stone, PATTERN.masonry);
      // Tall twin-A-frame timber gantry hoist.
      const H = 4.65;
      for (const sx of [-1, 1]) {
        const px = p[0] + sx * 1.45;
        cylinder(c.mesh, [px, -2.0, 0.12], [px, 0, H], 0.11, pal.wall, pal.accent, 6);
        cylinder(c.mesh, [px, 2.0, 0.12], [px, 0, H], 0.11, pal.wall, pal.accent, 6);
        if (near) cylinder(c.mesh, [px, -1.1, 2.0], [px, 1.1, 2.0], 0.07, pal.accent, pal.accent, 5);
      }
      localBox(c.mesh, p[0] - 1.68, -0.14, p[0] + 1.68, 0.14, H - 0.14, H + 0.12, pal.accent, pal.accent);
      gableCap(c.mesh, p[0] - 1.85, -0.52, p[0] + 1.85, 0.52, H - 0.12, 0.56, pal.roof, pal.accent);
      hangingBlock(H);
      // Steep slate Nordic plank tool shelter.
      for (const x of [sx0 + 0.15, sx1 - 0.15]) for (const y of [sy0 + 0.15, sy1 - 0.15]) prism(c.mesh, square(x, y, 0.16), 0.12, 2.28, pal.wall, pal.accent);
      localBox(c.mesh, sx0, sy1 - 0.24, sx1, sy1, 0.12, 2.28, pal.wall, pal.wall, PATTERN.boards);
      gableCap(c.mesh, sx0 - 0.22, sy0 - 0.22, sx1 + 0.22, sy1 + 0.22, 2.26, 1.28, pal.roof, pal.accent);
      break;
    }
    case "timberframe": {
      // Framed oak pit railing corners + square X-braced jib crane tower + tile tool shelter.
      const H = 4.55;
      for (const [ox, oy] of [[-1.35, -1.35], [1.35, -1.35], [1.35, 1.35], [-1.35, 1.35]]) {
        prism(c.mesh, square(p[0] + ox, p[1] + oy, 0.18), 0.12, H, pal.accent, pal.accent);
      }
      for (const sy of [-1.35, 1.35]) {
        localBox(c.mesh, p[0] - 1.45, p[1] + sy - 0.09, p[0] + 1.45, p[1] + sy + 0.09, H - 0.16, H + 0.08, pal.accent, pal.accent);
        if (near) {
          cylinder(c.mesh, [p[0] - 1.35, p[1] + sy, 2.8], [p[0] - 0.45, p[1] + sy, H - 0.06], 0.055, pal.accent, pal.accent, 4);
          cylinder(c.mesh, [p[0] + 1.35, p[1] + sy, 2.8], [p[0] + 0.45, p[1] + sy, H - 0.06], 0.055, pal.accent, pal.accent, 4);
        }
      }
      localBox(c.mesh, p[0] - 0.12, p[1] - 1.45, p[0] + 0.12, p[1] + 1.45, H - 0.16, H + 0.08, pal.accent, pal.accent);
      localBox(c.mesh, p[0] - 1.45, p[1] - 1.45, p[0] - 1.25, p[1] + 1.45, H - 0.14, H + 0.04, pal.accent, pal.accent);
      localBox(c.mesh, p[0] + 1.25, p[1] - 1.45, p[0] + 1.45, p[1] + 1.45, H - 0.14, H + 0.04, pal.accent, pal.accent);
      hangingBlock(H - 0.08);
      // Half-timbered tile-capped tool shelter.
      for (const x of [sx0 + 0.12, sx1 - 0.12]) for (const y of [sy0 + 0.12, sy1 - 0.12]) prism(c.mesh, square(x, y, 0.16), 0.12, 2.38, pal.accent, pal.accent);
      localBox(c.mesh, sx0, sy1 - 0.2, sx1, sy1, 0.12, 2.38, pal.wall, pal.wall, PATTERN.house);
      if (near) {
        cylinder(c.mesh, [sx0 + 0.12, sy0 + 0.12, 1.55], [sx0 + 0.95, sy0 + 0.12, 2.32], 0.05, pal.accent, pal.accent, 4);
        cylinder(c.mesh, [sx1 - 0.12, sy0 + 0.12, 1.55], [sx1 - 0.95, sy0 + 0.12, 2.32], 0.05, pal.accent, pal.accent, 4);
      }
      localBox(c.mesh, sx0 - 0.18, sy0 - 0.18, sx1 + 0.18, sy1 + 0.18, 2.32, 2.44, shade(pal.roof, 0.56), pal.roof);
      pyramid(c.mesh, [[sx0 - 0.22, sy0 - 0.22], [sx1 + 0.22, sy0 - 0.22], [sx1 + 0.22, sy1 + 0.22], [sx0 - 0.22, sy1 + 0.22]], 2.44, 1.12, pal.roof);
      break;
    }
    case "pagoda": {
      // Dressed stone rim curb + lacquered 4-post hoist pavilion topped by curved hip roof + upturned tool pavilion.
      localBox(c.mesh, -hl + 0.28, hw - 0.72, hl - 0.28, hw - 0.28, 0.12, 0.56, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
      const H = 3.95, o = 1.48;
      const hSeat = pagodaRoofSeat(o, o, H + 0.02, 1.05, 0.65, 0.48, true);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        cylinder(c.mesh, [p[0] + sx * o, p[1] + sy * o, 0.12], [p[0] + sx * o, p[1] + sy * o, hSeat.cornerTop], 0.11, pal.accent, pal.accent, 6);
        if (near) cylinder(c.mesh, [p[0] + sx * o, p[1] + sy * o, H - 0.6], [p[0] + sx * o * 0.45, p[1] + sy * o, H - 0.08], 0.055, pal.accent, pal.accent, 4);
      }
      localBox(c.mesh, p[0] - o - 0.12, p[1] - o - 0.12, p[0] + o + 0.12, p[1] - o + 0.12, H - 0.16, H + 0.04, pal.accent, pal.accent);
      localBox(c.mesh, p[0] - o - 0.12, p[1] + o - 0.12, p[0] + o + 0.12, p[1] + o + 0.12, H - 0.16, H + 0.04, pal.accent, pal.accent);
      localBox(c.mesh, p[0] - o - 0.12, p[1] - o - 0.12, p[0] - o + 0.12, p[1] + o + 0.12, H - 0.16, H + 0.04, pal.accent, pal.accent);
      localBox(c.mesh, p[0] + o - 0.12, p[1] - o - 0.12, p[0] + o + 0.12, p[1] + o + 0.12, H - 0.16, H + 0.04, pal.accent, pal.accent);
      localBox(c.mesh, p[0] - 0.14, p[1] - o, p[0] + 0.14, p[1] + o, H - 0.18, H + 0.02, pal.accent, pal.accent);
      hangingBlock(H - 0.1);
      curvedHipRoof(c.mesh, p[0], p[1], o, o, hSeat.zEave, 1.05, 0.65, 0.48, pal.roof, pal.accent, near, true);
      const sSeat = pagodaRoofSeat(sHl, sHw, 2.28, 0.88, 0.56, 0.42);
      for (const x of [sx0 + 0.16, sx1 - 0.16]) for (const y of [sy0 + 0.16, sy1 - 0.16]) cylinder(c.mesh, [x, y, 0.12], [x, y, sSeat.cornerTop], 0.095, pal.accent, pal.accent, 6);
      localBox(c.mesh, sx0 + 0.08, sy0 + 0.08, sx1 - 0.08, sy0 + 0.24, 2.16, 2.3, pal.accent, pal.accent);
      localBox(c.mesh, sx0 + 0.08, sy1 - 0.24, sx1 - 0.08, sy1 - 0.08, 2.16, 2.3, pal.accent, pal.accent);
      localBox(c.mesh, sx0 + 0.08, sy0 + 0.08, sx0 + 0.24, sy1 - 0.08, 2.16, 2.3, pal.accent, pal.accent);
      localBox(c.mesh, sx1 - 0.24, sy0 + 0.08, sx1 - 0.08, sy1 - 0.08, 2.16, 2.3, pal.accent, pal.accent);
      curvedHipRoof(c.mesh, scx, scy, sHl, sHw, sSeat.zEave, 0.88, 0.56, 0.42, pal.roof, pal.accent, near);
      break;
    }
    case "stilt": {
      // Bamboo derrick tripod with conical thatch sun-cap + open saddle-thatch tool shed.
      const H = 4.35, R = 2.65;
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * Math.PI * 2 + 0.3;
        cylinder(c.mesh, [p[0] + Math.cos(ang) * R, p[1] + Math.sin(ang) * R, 0.1], [p[0], p[1], H], 0.085, pal.wood, pal.accent, 6);
      }
      revolve(c.mesh, p[0], p[1], H - 0.24, [[0, 0], [0.85, 0]], shade(pal.roof, 0.48), near ? 12 : 8);
      conicalThatchRoof(c.mesh, p[0], p[1], 1.55, H - 0.24, 1.15, pal.roof, pal.accent, near ? 12 : 8);
      hangingBlock(H - 0.26);
      for (const x of [sx0 + 0.16, sx1 - 0.16]) for (const y of [sy0 + 0.16, sy1 - 0.16]) cylinder(c.mesh, [x, y, 0.12], [x, y, 2.25], 0.085, pal.wood, pal.wood, 6);
      localBox(c.mesh, sx0 + 0.1, sy0 + 0.1, sx1 - 0.1, sy0 + 0.24, 2.14, 2.28, pal.accent, pal.accent);
      localBox(c.mesh, sx0 + 0.1, sy1 - 0.24, sx1 - 0.1, sy1 - 0.1, 2.14, 2.28, pal.accent, pal.accent);
      const stZ = saddleRoofSeat(sHw, 2.28, 1.18, 0.56);
      saddleThatchRoof(c.mesh, scx, scy, sHl, sHw, stZ, 1.18, 0.56, 0.36, pal.roof, pal.accent, near);
      break;
    }
    case "courtyard": {
      // Plastered low parapet rim with merlons + arched masonry gantry portal + flat reed-pergola tool bay.
      localBox(c.mesh, -hl + 0.25, hw - 0.65, hl - 0.25, hw - 0.25, 0.12, 0.72, pal.wall, shade(pal.roof, 1.08));
      steppedMerlons(c.mesh, [[-hl + 0.25, hw - 0.65], [hl - 0.25, hw - 0.65], [hl - 0.25, hw - 0.25], [-hl + 0.25, hw - 0.25]], 0.72, 0.16, 0.28, pal.wall, pal.accent);
      const H = 4.25;
      const gUv: XY[] = [[p[0] - 1.75, -0.36], [p[0] + 1.75, -0.36], [p[0] + 1.75, 0.36], [p[0] - 1.75, 0.36]];
      for (const sx of [-1, 1]) localBox(c.mesh, p[0] + sx * 1.48 - 0.32, -0.36, p[0] + sx * 1.48 + 0.32, 0.36, 0.12, H, pal.wall, shade(pal.wall, 1.08));
      localBox(c.mesh, p[0] - 1.82, -0.38, p[0] + 1.82, 0.38, H - 0.22, H + 0.24, pal.wall, pal.accent);
      const gsp = {
        e: { m: [p[0], 0] as XY, t: [1, 0] as XY, n: [0, 1] as XY, len: 3.5 },
        point: (u: number, v: number): XY => [p[0] + u, v],
        at: (u: number, v: number, z: number): P3 => [p[0] + u, v, z],
        slab: (u0: number, u1: number, v0: number, v1: number, z0: number, z1: number, col: RGB, top = col) => localBox(c.mesh, p[0] + u0, v0, p[0] + u1, v1, z0, z1, col, top),
        post: (u: number, v: number, r: number, z0: number, z1: number, col: RGB) => prism(c.mesh, square(p[0] + u, v, r * 2), z0, z1, col, col),
        beam: (u0: number, v0: number, z0: number, u1: number, v1: number, z1: number, r: number, col: RGB, seg = 6) => cylinder(c.mesh, [p[0] + u0, v0, z0], [p[0] + u1, v1, z1], r, col, col, seg),
        quad: (a: P3, b: P3, cc: P3, d: P3, col: RGB, _f?: [number, number, number, number], hint?: P3) => quadMesh(c.mesh, a, b, cc, d, col, undefined, hint),
      };
      archBay(gsp, 0, 1.15, 0.36, -0.36, 2.8, H - 0.14, pal.wall, pal.accent, true);
      void gUv;
      hangingBlock(H - 0.12);
      // Flat mudbrick tool bay with reed shade pergola.
      for (const x of [sx0 + 0.16, sx1 - 0.16]) for (const y of [sy0 + 0.16, sy1 - 0.16]) localBox(c.mesh, x - 0.18, y - 0.18, x + 0.18, y + 0.18, 0.12, 2.38, pal.wall, pal.accent);
      localBox(c.mesh, sx0, sy0, sx1, sy1, 2.24, 2.52, pal.wall, pal.roof);
      if (near) {
        for (let k = 0; k < 5; k++) {
          const rx = sx0 + 0.25 + (k * (sx1 - sx0 - 0.5)) / 4;
          cylinder(c.mesh, [rx, sy0 - 0.24, 2.52], [rx, sy1 + 0.24, 2.52], 0.055, pal.wood, pal.wood, 4);
        }
      }
      break;
    }
    case "sahel": {
      // Battered adobe pit parapet with conical pinnacle bollards + twin-pier adobe hoist frame w/ torons.
      const H = 4.45;
      for (const sx of [-1, 1]) {
        const px = p[0] + sx * 1.48;
        localBox(c.mesh, px - 0.36, -0.38, px + 0.36, 0.38, 0.12, H * 0.55, shade(pal.wall, 0.94), pal.wall);
        localBox(c.mesh, px - 0.28, -0.3, px + 0.28, 0.3, H * 0.55, H, pal.wall, shade(pal.roof, 1.08));
        revolve(c.mesh, px, 0, H, [[0.26, 0], [0.14, 0.58], [0, 1.08]], shade(pal.roof, 1.15), 6);
        if (near) {
          for (const zt of [2.1, 3.2]) cylinder(c.mesh, [px - 0.52, 0, zt], [px + 0.52, 0, zt], 0.06, pal.accent, pal.accent, 4);
        }
      }
      localBox(c.mesh, p[0] - 1.56, -0.22, p[0] + 1.56, 0.22, H - 0.42, H - 0.12, pal.wall, pal.roof);
      cylinder(c.mesh, [p[0] - 1.98, 0, H - 0.3], [p[0] + 1.98, 0, H - 0.3], 0.08, pal.accent, pal.accent, 5);
      hangingBlock(H - 0.28);
      for (const x of [sx0 + 0.2, sx1 - 0.2]) for (const y of [sy0 + 0.2, sy1 - 0.2]) {
        localBox(c.mesh, x - 0.22, y - 0.22, x + 0.22, y + 0.22, 0.12, 2.38, pal.wall, pal.wall);
        revolve(c.mesh, x, y, 2.38, [[0.18, 0], [0.09, 0.42], [0, 0.72]], shade(pal.roof, 1.14), 6);
      }
      localBox(c.mesh, sx0, sy0, sx1, sy1, 2.18, 2.4, pal.wall, pal.roof);
      if (near) {
        for (let k = 0; k < 4; k++) {
          const rx = sx0 + 0.35 + (k * (sx1 - sx0 - 0.7)) / 3;
          cylinder(c.mesh, [rx, sy0 - 0.3, 2.26], [rx, sy1 + 0.3, 2.26], 0.055, pal.accent, pal.accent, 4);
        }
      }
      break;
    }
    case "rondavel": {
      // Ringed timber tripod hoist w/ conical thatch hood + circular thatched tool kiosk.
      const H = 4.25, R = 2.55;
      for (let k = 0; k < 3; k++) {
        const ang = (k / 3) * Math.PI * 2 + 0.3;
        cylinder(c.mesh, [p[0] + Math.cos(ang) * R, p[1] + Math.sin(ang) * R, 0.12], [p[0], p[1], H], 0.095, pal.wood, pal.wood, 6);
      }
      revolve(c.mesh, p[0], p[1], H - 0.22, [[0, 0], [0.82, 0]], shade(pal.roof, 0.48), near ? 14 : 8);
      conicalThatchRoof(c.mesh, p[0], p[1], 1.48, H - 0.22, 1.18, pal.roof, pal.accent, near ? 14 : 8);
      hangingBlock(H - 0.24);
      const rK = Math.min(sHl, sHw) * 0.96;
      revolve(c.mesh, scx, scy, 0.12, [[rK, 0], [rK, 0.32]], pal.accent, near ? 12 : 8);
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2;
        cylinder(c.mesh, [scx + Math.cos(ang) * (rK - 0.15), scy + Math.sin(ang) * (rK - 0.15), 0.12], [scx + Math.cos(ang) * (rK - 0.15), scy + Math.sin(ang) * (rK - 0.15), 2.18], 0.075, pal.wood, pal.wood, 6);
      }
      conicalThatchRoof(c.mesh, scx, scy, rK + 0.35, 2.12, 1.25, pal.roof, pal.accent, near ? 14 : 8);
      break;
    }
    case "terrace": {
      // Stepped megalithic stone pier trilithon gantry hoist + stepped ashlar stone tool shelter.
      const H = 4.42;
      for (const sx of [-1, 1]) {
        const px = p[0] + sx * 1.48;
        localBox(c.mesh, px - 0.42, -0.44, px + 0.42, 0.44, 0.12, 1.35, shade(pal.stone, 0.95), pal.stone, PATTERN.masonry);
        localBox(c.mesh, px - 0.34, -0.36, px + 0.34, 0.36, 1.35, H, pal.stone, pal.accent, PATTERN.masonry);
      }
      localBox(c.mesh, p[0] - 2.02, -0.44, p[0] + 2.02, 0.44, H - 0.1, H + 0.36, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
      closeSoffit(c.mesh, p[0] - 2.02, -0.44, p[0] + 2.02, 0.44, H - 0.1, shade(pal.stone, 0.58));
      localBox(c.mesh, p[0] - 1.92, -0.46, p[0] + 1.92, 0.46, H + 0.36, H + 0.56, pal.accent, shade(pal.accent, 1.15));
      hangingBlock(H - 0.08);
      localBox(c.mesh, sx0 - 0.15, sy0 - 0.15, sx1 + 0.15, sy1 + 0.15, 0.12, 0.38, pal.stone, shade(pal.stone, 1.15), PATTERN.masonry);
      for (const x of [sx0 + 0.18, sx1 - 0.18]) for (const y of [sy0 + 0.18, sy1 - 0.18]) localBox(c.mesh, x - 0.2, y - 0.2, x + 0.2, y + 0.2, 0.38, 2.24, pal.stone, pal.accent, PATTERN.masonry);
      localBox(c.mesh, sx0 - 0.18, sy0 - 0.18, sx1 + 0.18, sy1 + 0.18, 2.24, 2.52, pal.stone, pal.accent, PATTERN.masonry);
      closeSoffit(c.mesh, sx0 - 0.18, sy0 - 0.18, sx1 + 0.18, sy1 + 0.18, 2.24, shade(pal.stone, 0.55));
      localBox(c.mesh, sx0 + 0.35, sy0 + 0.35, sx1 - 0.35, sy1 - 0.35, 2.52, 2.86, pal.accent, pal.roof);
      break;
    }
  }

  emitQuarryWorkSpots(c, p[0]);
}
