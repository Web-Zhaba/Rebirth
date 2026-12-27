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
  NOFAC,
  offsetRing,
  PATTERN,
  planeRoof,
  prism,
  pyramid,
  revolve,
  rgb,
  ROOF_FAC,
  roofOf,
  roofSurface,
  shade,
  square,
  triangulate,
  type Mesh,
  type P3,
  type RGB,
  type Roof,
  type XY,
} from "../../map/modelGeometry";
import { beam, pick, type Ctx } from "../../map/townKit";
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

function closedLocalBox(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, col: RGB, topCol: RGB = shade(col, 1.08)): void {
  localBox(mesh, x0, y0, x1, y1, z0, z1, col, topCol);
  if (z0 > 0.02) {
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1), vo = Math.min(y0, y1), vi = Math.max(y0, y1);
    quadMesh(mesh, [lo, vo, z0], [lo, vi, z0], [hi, vi, z0], [hi, vo, z0], shade(col, 0.52), undefined, [0, 0, -1]);
  }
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

function drawPitchedCanopy(
  mesh: Mesh,
  hl: number,
  hw: number,
  eaves: number,
  rise: number,
  oh: number,
  shape: "gable" | "gambrel" | "hip",
  roofCol: RGB,
  gableCol: RGB,
  trimCol: RGB,
  arch: ArchStyle,
  near: boolean,
): number {
  const roof: Roof = roofOf(shape, hl, hw, rise);
  const thick = 0.14;
  const rx = hl + oh, ry = hw + oh;
  const outer: XY[] = [[-rx, -ry], [rx, -ry], [rx, ry], [-rx, ry]];
  const tris = triangulate(outer)!;
  roofSurface(mesh, tris, eaves, roof, roofCol, ROOF_FAC);
  // Close underside soffit of the canopy matching the exact slope creases.
  const down: P3 = [0, 0, -1];
  const offRise = (x: number, y: number) => eaves + roof.rise(x, y) - thick;
  if (shape === "gable") {
    quadMesh(mesh, [-rx, -ry, offRise(-rx, -ry)], [-rx, 0, offRise(-rx, 0)], [rx, 0, offRise(rx, 0)], [rx, -ry, offRise(rx, -ry)], shade(roofCol, 0.48), undefined, down);
    quadMesh(mesh, [-rx, 0, offRise(-rx, 0)], [-rx, ry, offRise(-rx, ry)], [rx, ry, offRise(rx, ry)], [rx, 0, offRise(rx, 0)], shade(roofCol, 0.48), undefined, down);
    // Gable end triangles + rim fascia.
    const eaveOutZ = eaves + roof.rise(0, ry);
    for (const sd of [-1, 1]) {
      const gx = sd * hl;
      mesh.flat([gx, -hw, eaves], [gx, hw, eaves], [gx, 0, eaves + rise], gableCol, undefined, [sd, 0, 0]);
      if (near) {
        const bx = sd * rx;
        cylinder(mesh, [bx, -ry, eaveOutZ - 0.02], [bx, 0, eaves + rise + 0.06], 0.08, trimCol, trimCol, 4);
        cylinder(mesh, [bx, ry, eaveOutZ - 0.02], [bx, 0, eaves + rise + 0.06], 0.08, trimCol, trimCol, 4);
      }
    }
  } else if (shape === "gambrel") {
    const breakY = hw * 0.55;
    for (const sd of [-1, 1] as const) {
      const yOut = sd * ry, yMid = sd * breakY;
      quadMesh(mesh, [-rx, yOut, offRise(-rx, yOut)], [-rx, yMid, offRise(-rx, yMid)], [rx, yMid, offRise(rx, yMid)], [rx, yOut, offRise(rx, yOut)], shade(roofCol, 0.48), undefined, down);
      quadMesh(mesh, [-rx, yMid, offRise(-rx, yMid)], [-rx, 0, offRise(-rx, 0)], [rx, 0, offRise(rx, 0)], [rx, yMid, offRise(rx, yMid)], shade(roofCol, 0.48), undefined, down);
    }
  } else {
    // hip: close horizontal outer soffit band at eaves height.
    quadMesh(mesh, [-rx, -ry, eaves - thick], [-rx, ry, eaves - thick], [rx, ry, eaves - thick], [rx, -ry, eaves - thick], shade(roofCol, 0.48), undefined, down);
  }
  // Thick fascia edges around the perimeter.
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const a = outer[i], b = outer[j];
    quadMesh(mesh, [a[0], a[1], eaves + roof.rise(a[0], a[1])], [b[0], b[1], eaves + roof.rise(b[0], b[1])], [b[0], b[1], eaves + roof.rise(b[0], b[1]) - thick], [a[0], a[1], eaves + roof.rise(a[0], a[1]) - thick], trimCol);
  }
  if (shape === "gable") {
    cylinder(mesh, [-rx - 0.1, 0, eaves + rise + 0.06], [rx + 0.1, 0, eaves + rise + 0.06], 0.1, arch === "russian" ? trimCol : shade(trimCol, 0.9), trimCol, 5);
  }
  return eaves + rise;
}

export function buildCulturalSawpit(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const near = c.opts.lod !== "far";
  const pal = paletteFor(c, s);
  const L = c.hl, W = c.hw, H = 1.6;
  const wood = arch === "russian" ? pal.wood : pick(c, TOWN_COLORS.planks);
  const logCol = pick(c, TOWN_COLORS.logs);
  const plank = shade(logCol, 1.3);

  // Recessed sawpit timber/stone curb border on the ground.
  const pitCol = arch === "terrace" || arch === "courtyard" || arch === "nordic" || arch === "timberframe" ? pal.stone : shade(pal.wood, 0.65);
  localBox(c.mesh, -L * 0.62, -W * 0.28, L * 0.62, W * 0.28, 0, 0.06, pitCol, rgb(TOWN_COLORS.pit[0]));

  // Heavy A-frame saw trestles grounded solidly at z=0!
  for (const u of [-L * 0.55, L * 0.55]) {
    cylinder(c.mesh, [u, -W * 0.45, 0], [u, 0, H], 0.075, wood, wood, near ? 6 : 4);
    cylinder(c.mesh, [u, W * 0.45, 0], [u, 0, H], 0.075, wood, wood, near ? 6 : 4);
    cylinder(c.mesh, [u, -W * 0.25, H * 0.45], [u, W * 0.25, H * 0.45], 0.055, wood, wood, 4);
  }
  cylinder(c.mesh, [-L * 0.88, 0, H + 0.2], [L * 0.88, 0, H + 0.2], 0.22, logCol, shade(logCol, 1.35), near ? 8 : 5);

  // Sawn plank stack with timber rack cradles & sawdust heap.
  beam(c, [-L * 0.7, W * 0.75], [L * 0.7, W * 0.75], 0, 0.42, 0.5, plank);
  if (near) {
    for (const u of [-L * 0.58, L * 0.58]) {
      for (const sd of [-1, 1]) {
        prism(c.mesh, square(u, W * 0.75 + sd * 0.3, 0.08), 0, 0.62, wood, wood);
      }
    }
  }
  pyramid(c.mesh, square(-L * 0.1, -W * 0.7, 0.9), 0, 0.3, shade(plank, 1.1));

  // Corner roof posts strictly clear of all 4 workSpots!
  const px = L * 0.86, py = W * 0.86;
  const eaves = 2.68;
  const corners: XY[] = [[-px, -py], [px, -py], [px, py], [-px, py]];

  if (arch === "rondavel") {
    // Low circular earthen apron + 6-post timber ring carrying a conical thatch roof.
    const r = Math.min(L, W) * 0.92;
    const nPosts = 6;
    for (let k = 0; k < nPosts; k++) {
      const a = (k / nPosts) * Math.PI * 2 + Math.PI / 6;
      const x = Math.cos(a) * (r - 0.14), y = Math.sin(a) * (r - 0.14);
      cylinder(c.mesh, [x, y, 0], [x, y, eaves + 0.06], 0.09, pal.wood, pal.wood, 5);
    }
    conicalThatchRoof(c.mesh, 0, 0, r + 0.48, eaves - 0.04, 1.65, pal.roof, pal.accent, near ? 14 : 10);
  } else {
    for (const [cx, cy] of corners) {
      if (arch === "russian") {
        const ruStone = isRussianStone(s);
        prism(c.mesh, square(cx, cy, ruStone ? 0.36 : 0.32), 0, 0.26, pal.stone, shade(pal.stone, 1.1), PATTERN.masonry);
        prism(c.mesh, square(cx, cy, ruStone ? 0.26 : 0.2), 0.26, eaves + 0.06, ruStone ? pal.wall : pal.wood, ruStone ? pal.wall : pal.dark);
      } else if (arch === "pagoda") {
        revolve(c.mesh, cx, cy, 0, [[0.2, 0], [0.2, 0.2], [0, 0.2]], pal.stone, 6);
        cylinder(c.mesh, [cx, cy, 0.18], [cx, cy, eaves + 0.08], 0.1, pal.accent, pal.accent, 6);
      } else if (arch === "sahel") {
        prism(c.mesh, square(cx, cy, 0.44), 0, eaves + 0.08, pal.wall, shade(pal.wall, 1.12));
        revolve(c.mesh, cx, cy, eaves + 0.08, [[0.22, 0], [0.12, 0.48], [0, 0.78]], shade(pal.roof, 1.12), 6);
      } else if (arch === "courtyard") {
        prism(c.mesh, square(cx, cy, 0.36), 0, eaves + 0.06, pal.wall, shade(pal.wall, 1.12));
      } else if (arch === "terrace") {
        prism(c.mesh, square(cx, cy, 0.38), 0, 0.76, pal.stone, shade(pal.stone, 1.12), PATTERN.masonry);
        prism(c.mesh, square(cx, cy, 0.28), 0.76, eaves + 0.06, shade(pal.stone, 1.08), pal.stone, PATTERN.masonry);
      } else if (arch === "stilt") {
        cylinder(c.mesh, [cx, cy, 0], [cx, cy, eaves + 0.08], 0.095, shade(pal.wood, 0.76), pal.wood, 5);
      } else {
        prism(c.mesh, square(cx, cy, 0.2), 0, eaves + 0.06, arch === "timberframe" ? pal.accent : pal.wood, pal.wood);
      }
      if (near && (arch === "russian" || arch === "nordic" || arch === "timberframe" || arch === "stilt")) {
        const sy = Math.sign(cy), sx = Math.sign(cx);
        const braceCol = arch === "russian" ? pal.dark : arch === "timberframe" ? pal.accent : pal.wood;
        cylinder(c.mesh, [cx, cy, eaves - 0.56], [cx - sx * 0.6, cy, eaves - 0.08], 0.055, braceCol, braceCol, 4);
        cylinder(c.mesh, [cx, cy, eaves - 0.56], [cx, cy - sy * 0.6, eaves - 0.08], 0.055, braceCol, braceCol, 4);
      }
    }
    // Perimeter eave tie beams framing the roof cleanly.
    const tieCol = arch === "russian" ? pal.dark : arch === "courtyard" ? pal.accent : pal.wood;
    for (const sd of [-1, 1]) {
      closedLocalBox(c.mesh, -px, sd * py - 0.09, px, sd * py + 0.09, eaves - 0.16, eaves + 0.02, tieCol);
      closedLocalBox(c.mesh, sd * px - 0.09, -py, sd * px + 0.09, py, eaves - 0.16, eaves + 0.02, tieCol);
    }

    if (arch === "russian") {
      drawPitchedCanopy(c.mesh, px, py, eaves, 1.38, 0.36, "gable", pal.roof, pal.wall, pal.dark, arch, near);
    } else if (arch === "nordic") {
      drawPitchedCanopy(c.mesh, px, py, eaves, 1.56, 0.36, "gable", shade(pal.roof, 0.85), pal.wall, pal.accent, arch, near);
    } else if (arch === "timberframe") {
      drawPitchedCanopy(c.mesh, px, py, eaves, 1.48, 0.32, "gambrel", pal.roof, pal.wall, pal.accent, arch, near);
    } else if (arch === "pagoda") {
      const seat = pagodaRoofSeat(px, py, eaves + 0.02, 1.28, 0.56, 0.44);
      for (const [cx, cy] of corners) {
        cylinder(c.mesh, [cx, cy, eaves], [cx, cy, seat.cornerTop], 0.1, pal.accent, pal.accent, 6);
      }
      curvedHipRoof(c.mesh, 0, 0, px, py, seat.zEave, 1.28, 0.56, 0.44, pal.roof, pal.accent, near);
    } else if (arch === "stilt") {
      const zEave = saddleRoofSeat(py, eaves + 0.08, 1.35, 0.48);
      saddleThatchRoof(c.mesh, 0, 0, px, py, zEave, 1.35, 0.48, 0.42, pal.roof, pal.accent, near);
    } else if (arch === "courtyard") {
      // Flat mudbrick pergola roof with turquoise trim frieze & parapet curb.
      closedLocalBox(c.mesh, -px - 0.22, -py - 0.22, px + 0.22, py + 0.22, eaves, eaves + 0.18, shade(pal.roof, 0.96), shade(pal.roof, 1.08));
      closedLocalBox(c.mesh, -px - 0.26, -py - 0.26, px + 0.26, py + 0.26, eaves - 0.18, eaves, pal.accent, pal.accent);
      for (const sd of [-1, 1]) {
        closedLocalBox(c.mesh, -px - 0.22, sd * (py + 0.16) - 0.06, px + 0.22, sd * (py + 0.16) + 0.06, eaves + 0.18, eaves + 0.26, pal.wall, shade(pal.roof, 1.08));
      }
      if (near) {
        for (let k = -2; k <= 2; k++) {
          closedLocalBox(c.mesh, k * 1.1 - 0.06, -py - 0.26, k * 1.1 + 0.06, py + 0.26, eaves + 0.14, eaves + 0.25, pal.wood, pal.wood);
        }
      }
    } else if (arch === "sahel") {
      // Thick flat adobe roof with projecting timber pole ends (torons).
      closedLocalBox(c.mesh, -px - 0.18, -py - 0.18, px + 0.18, py + 0.18, eaves - 0.08, eaves + 0.18, shade(pal.roof, 0.9), shade(pal.roof, 1.04));
      if (near) {
        for (let k = -2; k <= 2; k++) {
          cylinder(c.mesh, [k * 1.1, -py - 0.42, eaves], [k * 1.1, py + 0.42, eaves], 0.055, pal.accent, pal.accent, 4);
        }
      }
    } else {
      // terrace: pitched clay-tile roof with clean ridge beam & flush bargeboards.
      const tRise = 1.05, tOh = 0.34;
      const top = drawPitchedCanopy(c.mesh, px, py, eaves, tRise, tOh, "gable", pal.roof, pal.wall, pal.accent, arch, near);
      if (near) {
        const eaveOutZ = eaves - (tRise / py) * tOh;
        for (const sd of [-1, 1]) {
          const gx = sd * (px + tOh);
          cylinder(c.mesh, [gx, -py - tOh, eaveOutZ - 0.02], [gx, 0, top + 0.04], 0.075, pal.accent, pal.accent, 4);
          cylinder(c.mesh, [gx, py + tOh, eaveOutZ - 0.02], [gx, 0, top + 0.04], 0.075, pal.accent, pal.accent, 4);
        }
      }
    }
  }
  void offsetRing;
  void planeRoof;
  void NOFAC;
  void roofSurface;

  // Preserve exact 4 workSpots!
  c.workSpot(-L * 0.24, 0.75, -Math.PI / 2);
  c.workSpot(L * 0.24, -0.75, Math.PI / 2);
  c.workSpot(L * 0.24, W * 0.75 - 0.7, Math.PI / 2);
  c.workSpot(-L * 0.1 - 0.9, -W * 0.7, 0);
}
