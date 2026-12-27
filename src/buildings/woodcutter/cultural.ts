import type { ArchStyle, StyleIdentity } from "../../sim/cultureCatalog";
import {
  conicalThatchRoof,
  curvedHipRoof,
  localBox,
  quadMesh,
  saddleThatchRoof,
} from "../../map/culturalRoofs";
import {
  clamp,
  cylinder,
  PATTERN,
  prism,
  revolve,
  rgb,
  ROOF_FAC,
  roofOf,
  roofSurface,
  shade,
  shiftRoof,
  square,
  triangulate,
  type Mesh,
  type P3,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import { logStack, pick, rect, type Ctx } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

const mixRgb = (a: RGB, b: RGB, f: number): RGB => [
  a[0] * (1 - f) + b[0] * f,
  a[1] * (1 - f) + b[1] * f,
  a[2] * (1 - f) + b[2] * f,
];

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
}

function isRussianStone(s: StyleIdentity): boolean {
  return s.materialProfileId === "stone" || s.materialProfileId === "brick" || s.eraBand >= 3;
}

function paletteFor(c: Ctx, s: StyleIdentity): Pal {
  const { token: t } = s;
  if (t.arch === "russian") {
    const ruStone = isRussianStone(s);
    const blend = (hex: string, f = 0.22): RGB => (c.tint ? mixRgb(rgb(hex), c.tint, f) : rgb(hex));
    return {
      wall: ruStone ? blend("#d6cfc0", 0.18) : blend("#8c6d4d", 0.24),
      roof: ruStone ? blend("#484e52", 0.2) : blend("#5c5a52", 0.22),
      accent: ruStone ? blend("#c8b99e", 0.18) : blend("#6c5740", 0.22),
      dark: ruStone ? blend("#404447", 0.2) : blend("#4e4032", 0.2),
      wood: blend("#6c5740", 0.22),
      stone: blend(ruStone ? "#7d7a72" : "#7f7b72", 0.18),
    };
  }
  const roof = c.tint ? mixRgb(rgb(t.roof), c.tint, 0.4) : rgb(t.roof);
  const accent = c.tint ? mixRgb(rgb(t.accent), c.tint, 0.35) : rgb(t.accent);
  return {
    wall: c.tint ?? rgb(t.wall),
    roof,
    accent,
    dark: shade(accent, 0.56),
    wood: shade(mixRgb(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mixRgb(rgb(TOWN_COLORS.stone[1]), c.tint, 0.22) : rgb("#9f988a"),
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

function closedLocalBox(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, col: RGB, topCol: RGB = shade(col, 1.08)): void {
  localBox(mesh, x0, y0, x1, y1, z0, z1, col, topCol);
  if (z0 > 0.02) {
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1), vo = Math.min(y0, y1), vi = Math.max(y0, y1);
    quadMesh(mesh, [lo, vo, z0], [lo, vi, z0], [hi, vi, z0], [hi, vo, z0], shade(col, 0.52), undefined, [0, 0, -1]);
  }
}

function choppingBlock(c: Ctx, p: XY, pal: Pal, arch: ArchStyle, near: boolean): void {
  const wood = pick(c, TOWN_COLORS.logs);
  if (arch === "terrace" || arch === "courtyard") {
    prism(c.mesh, square(p[0], p[1], 0.72), 0, 0.08, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
    revolve(c.mesh, p[0], p[1], 0.08, [[0.28, 0], [0.28, 0.44], [0, 0.44]], wood, near ? 9 : 6);
  } else {
    revolve(c.mesh, p[0], p[1], 0, [[0.28, 0], [0.28, 0.5], [0, 0.5]], wood, near ? 9 : 6);
  }
  cylinder(c.mesh, [p[0], p[1], 0.5], [p[0] + 0.25, p[1] + 0.1, 1.1], 0.032, shade(wood, 1.3), wood, 5);
  prism(c.mesh, rect(p[0] - 0.12, p[1] - 0.02, p[0] + 0.05, p[1] + 0.02), 0.45, 0.62, rgb(TOWN_COLORS.iron[0]), rgb(TOWN_COLORS.iron[0]));
  // Split firewood billets resting firmly beside the block.
  if (near) {
    cylinder(c.mesh, [p[0] + 0.42, p[1] - 0.16, 0.09], [p[0] + 0.42, p[1] + 0.22, 0.09], 0.09, shade(wood, 1.25), shade(wood, 1.35), 5);
    cylinder(c.mesh, [p[0] + 0.58, p[1] - 0.12, 0.08], [p[0] + 0.58, p[1] + 0.24, 0.08], 0.08, wood, shade(wood, 1.35), 5);
  }
}

export function buildCulturalWoodcutter(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const pal = paletteFor(c, s);
  const L = c.hl, W = c.hw;
  const longV = -W * 0.45, shortV = W * 0.25;

  // Raise logs slightly on a slatted bamboo rack in stilt style!
  if (arch === "stilt") {
    localBox(c.mesh, -L * 0.9, longV - 0.65, L * 0.9, longV + 0.65, 0, 0.14, shade(pal.wood, 0.78), shade(pal.wood, 1.08));
  }
  logStack(c, [-L * 0.85, longV], [L * 0.85, longV], near ? 3 : 2);
  logStack(c, [-L * 0.85, shortV], [L * 0.2, shortV], 2);

  // Firewood rack end-stakes cradling the short stack cleanly.
  const stakeCol = arch === "terrace" ? pal.stone : arch === "pagoda" ? pal.accent : pal.wood;
  if (near) {
    for (const u of [-L * 0.87, L * 0.22]) {
      for (const sd of [-1, 1]) {
        prism(c.mesh, square(u, shortV + sd * 0.42, 0.09), 0, 0.86, stakeCol, stakeCol);
      }
    }
  }

  // Shelter over the back long log stack — posts sit cleanly outside logs AND workers!
  const x0 = -L * 0.88, x1 = L * 0.88;
  const y0 = -W * 0.88, y1 = -W * 0.14;
  const eaves = 2.02;
  const cx = 0, cy = (y0 + y1) / 2;
  const shHl = (x1 - x0) / 2, shHw = (y1 - y0) / 2;

  const postPositions: XY[] = [
    [x0, y0], [0, y0], [x1, y0],
    [x0, y1], [x1, y1],
  ];
  for (const [px, py] of postPositions) {
    if (arch === "russian") {
      const ruStone = isRussianStone(s);
      prism(c.mesh, square(px, py, ruStone ? 0.3 : 0.26), 0, 0.22, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
      prism(c.mesh, square(px, py, ruStone ? 0.22 : 0.17), 0.22, eaves + 0.06, ruStone ? pal.wall : pal.wood, ruStone ? pal.wall : pal.dark);
    } else if (arch === "pagoda") {
      revolve(c.mesh, px, py, 0, [[0.17, 0], [0.17, 0.16], [0, 0.16]], pal.stone, 6);
      cylinder(c.mesh, [px, py, 0.14], [px, py, eaves + 0.08], 0.09, pal.accent, pal.accent, 6);
    } else if (arch === "sahel") {
      prism(c.mesh, square(px, py, 0.34), 0, eaves + 0.08, pal.wall, shade(pal.wall, 1.1));
      revolve(c.mesh, px, py, eaves + 0.08, [[0.18, 0], [0.1, 0.4], [0, 0.65]], shade(pal.roof, 1.12), 5);
    } else if (arch === "courtyard") {
      prism(c.mesh, square(px, py, 0.3), 0, eaves + 0.06, pal.wall, shade(pal.wall, 1.1));
    } else if (arch === "terrace") {
      prism(c.mesh, square(px, py, 0.32), 0, 0.65, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
      prism(c.mesh, square(px, py, 0.22), 0.65, eaves + 0.06, shade(pal.stone, 1.08), pal.stone, PATTERN.masonry);
    } else if (arch === "stilt") {
      cylinder(c.mesh, [px, py, 0], [px, py, eaves + 0.06], 0.085, shade(pal.wood, 0.76), pal.wood, 5);
    } else {
      prism(c.mesh, square(px, py, 0.17), 0, eaves + 0.06, arch === "timberframe" ? pal.accent : pal.wood, pal.wood);
    }
  }
  // Low windbreak / retaining back-wall on nordic / terrace styles.
  if (arch === "terrace") {
    localBox(c.mesh, x0, y0 - 0.06, x1, y0 + 0.14, 0, 0.92, pal.stone, shade(pal.stone, 1.12));
  } else if (near && arch === "nordic") {
    closedLocalBox(c.mesh, x0, y0 - 0.05, x1, y0 + 0.06, 0.15, eaves - 0.1, pal.wall, pal.wall);
  }

  // Tie beams along front & back eaves closing the frame.
  const beamCol = arch === "russian" ? pal.dark : arch === "courtyard" ? pal.accent : pal.wood;
  closedLocalBox(c.mesh, x0 - 0.08, y0 - 0.08, x1 + 0.08, y0 + 0.08, eaves - 0.14, eaves + 0.02, beamCol);
  closedLocalBox(c.mesh, x0 - 0.08, y1 - 0.08, x1 + 0.08, y1 + 0.08, eaves - 0.14, eaves + 0.02, beamCol);
  closedLocalBox(c.mesh, x0 - 0.08, y0, x0 + 0.08, y1, eaves - 0.14, eaves + 0.02, beamCol);
  closedLocalBox(c.mesh, x1 - 0.08, y0, x1 + 0.08, y1, eaves - 0.14, eaves + 0.02, beamCol);

  if (arch === "russian" || arch === "nordic" || arch === "timberframe" || arch === "terrace") {
    const rise = arch === "nordic" ? 1.18 : arch === "russian" ? 1.08 : arch === "timberframe" ? 1.02 : 0.78;
    const oh = 0.24;
    const rx = shHl + oh, ry = shHw + oh;
    const shape = arch === "timberframe" ? "gambrel" : "gable";
    const roof = shiftRoof(roofOf(shape, shHl, shHw, rise), cx, cy);
    const outer: XY[] = [[cx - rx, cy - ry], [cx + rx, cy - ry], [cx + rx, cy + ry], [cx - rx, cy + ry]];
    roofSurface(c.mesh, triangulate(outer)!, eaves, roof, arch === "nordic" ? shade(pal.roof, 0.85) : pal.roof, ROOF_FAC);
    // Close underside soffit following the exact roof planes/creases.
    const down: P3 = [0, 0, -1];
    const soffitCol = shade(pal.roof, 0.48);
    const offRise = (x: number, y: number) => eaves + roof.rise(x, y) - 0.1;
    if (shape === "gambrel") {
      const breakY = shHw * 0.55;
      for (const sd of [-1, 1] as const) {
        const yOut = cy + sd * ry, yMid = cy + sd * breakY;
        quadMesh(c.mesh, [cx - rx, yOut, offRise(cx - rx, yOut)], [cx - rx, yMid, offRise(cx - rx, yMid)], [cx + rx, yMid, offRise(cx + rx, yMid)], [cx + rx, yOut, offRise(cx + rx, yOut)], soffitCol, undefined, down);
        quadMesh(c.mesh, [cx - rx, yMid, offRise(cx - rx, yMid)], [cx - rx, cy, offRise(cx - rx, cy)], [cx + rx, cy, offRise(cx + rx, cy)], [cx + rx, yMid, offRise(cx + rx, yMid)], soffitCol, undefined, down);
      }
    } else {
      quadMesh(c.mesh, [cx - rx, cy - ry, offRise(cx - rx, cy - ry)], [cx - rx, cy, offRise(cx - rx, cy)], [cx + rx, cy, offRise(cx + rx, cy)], [cx + rx, cy - ry, offRise(cx + rx, cy - ry)], soffitCol, undefined, down);
      quadMesh(c.mesh, [cx - rx, cy, offRise(cx - rx, cy)], [cx - rx, cy + ry, offRise(cx - rx, cy + ry)], [cx + rx, cy + ry, offRise(cx + rx, cy + ry)], [cx + rx, cy, offRise(cx + rx, cy)], soffitCol, undefined, down);
    }
    if (shape === "gable") {
      const eaveOutZ = eaves + roof.rise(cx, cy + ry);
      for (const sd of [-1, 1]) {
        const gx = cx + sd * shHl;
        c.mesh.flat([gx, cy - shHw, eaves], [gx, cy + shHw, eaves], [gx, cy, eaves + rise], pal.wall, undefined, [sd, 0, 0]);
        if (arch === "terrace" && near) {
          const bx = cx + sd * rx;
          cylinder(c.mesh, [bx, cy - ry, eaveOutZ - 0.02], [bx, cy, eaves + rise + 0.05], 0.068, pal.accent, pal.accent, 4);
          cylinder(c.mesh, [bx, cy + ry, eaveOutZ - 0.02], [bx, cy, eaves + rise + 0.05], 0.068, pal.accent, pal.accent, 4);
        }
      }
      cylinder(c.mesh, [cx - rx - 0.08, cy, eaves + rise + 0.05], [cx + rx + 0.08, cy, eaves + rise + 0.05], 0.08, arch === "russian" ? pal.dark : pal.accent, arch === "russian" ? pal.dark : pal.accent, 5);
    }
    if (near && (arch === "russian" || arch === "nordic" || arch === "timberframe")) {
      for (const px of [x0, x1]) {
        cylinder(c.mesh, [px, y1, eaves - 0.48], [px, y1 - 0.42, eaves - 0.06], 0.045, arch === "russian" ? pal.dark : pal.accent, arch === "russian" ? pal.dark : pal.accent, 4);
      }
    }
  } else if (arch === "pagoda") {
    const seat = pagodaRoofSeat(shHl, shHw, eaves + 0.04, 0.96, 0.36, 0.32);
    for (const [cxp, cyp] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as const) {
      cylinder(c.mesh, [cxp, cyp, eaves], [cxp, cyp, seat.cornerTop], 0.09, pal.accent, pal.accent, 6);
    }
    curvedHipRoof(c.mesh, cx, cy, shHl, shHw, seat.zEave, 0.96, 0.36, 0.32, pal.roof, pal.accent, near);
  } else if (arch === "stilt") {
    const zEave = saddleRoofSeat(shHw, eaves + 0.06, 0.98, 0.32);
    saddleThatchRoof(c.mesh, cx, cy, shHl, shHw, zEave, 0.98, 0.32, 0.32, pal.roof, pal.accent, near);
  } else if (arch === "courtyard") {
    closedLocalBox(c.mesh, x0 - 0.2, y0 - 0.2, x1 + 0.2, y1 + 0.2, eaves, eaves + 0.16, shade(pal.roof, 0.96), shade(pal.roof, 1.08));
    closedLocalBox(c.mesh, x0 - 0.24, y0 - 0.24, x1 + 0.24, y1 + 0.24, eaves - 0.16, eaves, pal.accent, pal.accent);
    for (const py of [y0 - 0.14, y1 + 0.14]) {
      closedLocalBox(c.mesh, x0 - 0.2, py - 0.06, x1 + 0.2, py + 0.06, eaves + 0.16, eaves + 0.24, pal.wall, shade(pal.roof, 1.08));
    }
    if (near) {
      for (let k = -2; k <= 2; k++) {
        closedLocalBox(c.mesh, k * 1.05 - 0.06, y0 - 0.22, k * 1.05 + 0.06, y1 + 0.22, eaves + 0.14, eaves + 0.23, pal.wood, pal.wood);
      }
    }
  } else if (arch === "sahel") {
    closedLocalBox(c.mesh, x0 - 0.16, y0 - 0.16, x1 + 0.16, y1 + 0.16, eaves - 0.08, eaves + 0.16, shade(pal.roof, 0.9), shade(pal.roof, 1.04));
    if (near) {
      for (let k = -2; k <= 2; k++) {
        cylinder(c.mesh, [k * 1.05, y0 - 0.36, eaves], [k * 1.05, y1 + 0.36, eaves], 0.05, pal.accent, pal.accent, 4);
      }
    }
  } else {
    // rondavel: twin conical thatch roofs seated firmly across the beam frame!
    for (const sd of [-1, 1]) {
      conicalThatchRoof(c.mesh, sd * shHl * 0.5, cy, clamp(shHl * 0.56, 1.25, 1.65), eaves - 0.04, 1.15, pal.roof, pal.accent, near ? 12 : 8);
    }
  }

  const block: XY = [L * 0.55, W * 0.45];
  choppingBlock(c, block, pal, arch, near);

  // Preserve exact 5 workSpots!
  c.workSpot(block[0], block[1] - 0.75, Math.PI / 2);
  for (const u of [-L * 0.6, L * 0.12]) c.workSpot(u, longV + 0.92, -Math.PI / 2);
  for (const u of [-L * 0.6, -L * 0.18]) c.workSpot(u, shortV + 0.8, -Math.PI / 2);
}
