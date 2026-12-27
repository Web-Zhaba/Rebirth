import { conicalThatchRoof, localBox, quadMesh, saddleThatchRoof } from "../../map/culturalRoofs";
import {
  DOOR,
  PATTERN,
  clamp,
  cylinder,
  prism,
  pyramid,
  revolve,
  rgb,
  shade,
  square,
  type Mesh,
  type RGB,
  type XY,
} from "../../map/modelGeometry";
import type { StyleIdentity } from "../../sim/cultureCatalog";
import { beam, body, inYard, mix, part, pick, splitLot, type Ctx } from "../../map/townKit";
import { TOWN_COLORS } from "../../ui/palette";

interface Pal {
  wall: RGB;
  roof: RGB;
  accent: RGB;
  dark: RGB;
  wood: RGB;
  stone: RGB;
  straw: RGB;
  bamboo: RGB;
  clay: RGB;
}

function makePal(c: Ctx, s: StyleIdentity): Pal {
  const { climate, materialProfileId: m, token: t } = s;
  const matWall = rgb(m === "brick" ? "#b36f54" : m === "stone" ? "#aba394" : m === "earth" ? "#cca982" : "#9c7c57");
  const baseWall = mix(matWall, rgb(t.wall), 0.78);
  const climWall = climate === "dry-hot" ? mix(baseWall, rgb("#efe3c8"), 0.14) : climate === "cold" ? shade(baseWall, 0.94) : baseWall;
  const wall = c.tint ?? climWall;
  const roof = c.tint ? mix(rgb(t.roof), c.tint, 0.4) : rgb(t.roof);
  const accent = c.tint ? mix(rgb(t.accent), c.tint, 0.35) : rgb(t.accent);
  return {
    wall,
    roof,
    accent,
    dark: shade(accent, 0.56),
    wood: shade(mix(rgb("#765336"), accent, 0.2), 0.9),
    stone: c.tint ? mix(rgb(TOWN_COLORS.stone[1]), c.tint, 0.22) : rgb("#9f988a"),
    straw: rgb("#c9a959"),
    bamboo: rgb("#b8a164"),
    clay: rgb("#c27a4e"),
  };
}

function withRot90(mesh: Mesh, cx: number, cy: number, rot: boolean, fn: () => void): void {
  const v0 = mesh.m.positions.length / 3;
  fn();
  if (!rot) return;
  const w = mesh.world(cx, cy);
  const pos = mesh.m.positions, nrm = mesh.m.normals;
  const v1 = pos.length / 3;
  for (let i = v0; i < v1; i++) {
    const j = i * 3;
    const dx = pos[j] - w[0], dy = pos[j + 1] - w[1];
    pos[j] = w[0] - dy;
    pos[j + 1] = w[1] + dx;
    const nx = nrm[j], ny = nrm[j + 1];
    nrm[j] = -ny;
    nrm[j + 1] = nx;
  }
}

function saddleRoofSeat(hw: number, zTop: number, rise: number, oh: number): number {
  const t = hw / (hw + oh);
  return zTop + 0.04 + Math.max(0, (rise + 0.42) * Math.pow(t, 0.72) - rise);
}

function cappedBox(mesh: Mesh, u0: number, v0: number, u1: number, v1: number, z0: number, z1: number, side: RGB, top: RGB): void {
  localBox(mesh, u0, v0, u1, v1, z0, z1, side, top);
  quadMesh(mesh, [u0, v0, z0], [u1, v0, z0], [u1, v1, z0], [u0, v1, z0], shade(side, 0.5), undefined, [0, 0, -1]);
}

export function buildCulturalHunter(c: Ctx, s: StyleIdentity): void {
  const arch = s.token.arch;
  const pal = makePal(c, s);
  const near = c.opts.lod !== "far";

  const { house, yard } = splitLot(c, 0.6);
  const h = part(c, house);
  const eaves = clamp(c.height * 0.7, 2, 2.4);
  body(h, {
    eaves,
    roof: "shed",
    rise: 0.9,
    overhang: 0.3,
    wall: pick(c, TOWN_COLORS.logs),
    roofC: pick(c, c.r() < 0.5 ? TOWN_COLORS.turf : TOWN_COLORS.roofPlank),
    pat: PATTERN.cabin,
    doorPat: PATTERN.cabin + DOOR,
    plinth: false,
  });

  // --- Styled hide-drying & trophy rack in the front yard ---
  const a = inYard(yard, 0.45, 0.5);
  const b = inYard(yard, 0.95, 0.5);
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const len = Math.hypot(dx, dy) || 1;
  const tx = dx / len, ty = dy / len;
  const hideCol = rgb(TOWN_COLORS.hide[0]);
  const bone = rgb(TOWN_COLORS.trim[0]);
  const postCol = arch === "pagoda" ? pal.accent : arch === "stilt" ? pal.bamboo : arch === "nordic" ? pal.accent : arch === "russian" ? (c.tint ? mix(rgb("#6c5740"), c.tint, 0.3) : rgb("#6c5740")) : pal.wood;

  if (arch === "courtyard" || arch === "sahel" || arch === "terrace") {
    const pCol = arch === "terrace" ? pal.stone : pal.wall;
    const cCol = arch === "sahel" ? pal.clay : arch === "courtyard" ? pal.accent : shade(pal.stone, 1.12);
    for (const p of [a, b]) {
      prism(c.mesh, square(p[0], p[1], 0.28), 0, 1.98, pCol, cCol);
      if (arch === "sahel") {
        pyramid(c.mesh, square(p[0], p[1], 0.28), 1.98, 0.36, cCol);
        if (near) cylinder(c.mesh, [p[0] - 0.24, p[1], 1.56], [p[0] + 0.24, p[1], 1.56], 0.036, pal.dark, pal.dark, 4);
      } else if (arch === "courtyard") {
        prism(c.mesh, square(p[0], p[1], 0.32), 1.78, 1.92, pal.accent, pal.accent);
      }
    }
    cylinder(c.mesh, [a[0], a[1], 1.72], [b[0], b[1], 1.72], 0.055, pal.wood, pal.dark, 5);
    if (arch === "terrace") beam(c, [a[0] - tx * 0.16, a[1] - ty * 0.16], [b[0] + tx * 0.16, b[1] + ty * 0.16], 1.96, 2.12, 0.36, shade(pal.stone, 1.1));
  } else {
    for (const p of [a, b]) {
      if (arch === "timberframe") prism(c.mesh, square(p[0], p[1], 0.2), 0, 0.18, pal.stone, pal.stone);
      cylinder(c.mesh, [p[0], p[1], arch === "timberframe" ? 0.18 : 0], [p[0], p[1], 2.02], 0.07, postCol, pal.dark, 6);
    }
    cylinder(c.mesh, [a[0], a[1], 1.88], [b[0], b[1], 1.88], 0.05, postCol, pal.dark, 5);
    // Distinct mini rack weather cap matching each timber tradition!
    if (arch === "russian") {
      // Authentic weathered-pine hide rack with fieldstone footings, pitched grey тёс cap & dark охлупень ridge.
      const ruField = c.tint ? mix(rgb("#7f7b72"), c.tint, 0.22) : rgb("#7f7b72");
      const ruRoof = c.tint ? mix(rgb("#5c5a52"), c.tint, 0.38) : rgb("#5c5a52");
      const ruRoofAlt = c.tint ? mix(rgb("#646159"), c.tint, 0.38) : rgb("#646159");
      const ruRidge = c.tint ? mix(rgb("#4e4032"), c.tint, 0.35) : rgb("#4e4032");
      const nx = -ty, ny = tx;
      const sx0 = a[0] - tx * 0.24, sy0 = a[1] - ty * 0.24;
      const sx1 = b[0] + tx * 0.24, sy1 = b[1] + ty * 0.24;
      const wCap = 0.28, zE = 1.98, zR = 2.22;
      for (const p of [a, b]) prism(c.mesh, square(p[0], p[1], 0.24), 0, 0.16, ruField, shade(ruField, 1.08));
      if (near) {
        cylinder(c.mesh, [a[0], a[1], 1.48], [a[0] + tx * 0.36, a[1] + ty * 0.36, 1.88], 0.036, postCol, postCol, 4);
        cylinder(c.mesh, [b[0], b[1], 1.48], [b[0] - tx * 0.36, b[1] - ty * 0.36, 1.88], 0.036, postCol, postCol, 4);
      }
      quadMesh(c.mesh, [sx0 - nx * wCap, sy0 - ny * wCap, zE], [sx1 - nx * wCap, sy1 - ny * wCap, zE], [sx1, sy1, zR], [sx0, sy0, zR], ruRoof);
      quadMesh(c.mesh, [sx0, sy0, zR], [sx1, sy1, zR], [sx1 + nx * wCap, sy1 + ny * wCap, zE], [sx0 + nx * wCap, sy0 + ny * wCap, zE], ruRoofAlt);
      quadMesh(c.mesh, [sx0 - nx * wCap, sy0 - ny * wCap, zE - 0.05], [sx1 - nx * wCap, sy1 - ny * wCap, zE - 0.05], [sx1, sy1, zR - 0.05], [sx0, sy0, zR - 0.05], ruRidge, undefined, [0, 0, -1]);
      quadMesh(c.mesh, [sx0, sy0, zR - 0.05], [sx1, sy1, zR - 0.05], [sx1 + nx * wCap, sy1 + ny * wCap, zE - 0.05], [sx0 + nx * wCap, sy0 + ny * wCap, zE - 0.05], ruRidge, undefined, [0, 0, -1]);
      c.mesh.flat([sx0 - nx * wCap, sy0 - ny * wCap, zE], [sx0 + nx * wCap, sy0 + ny * wCap, zE], [sx0, sy0, zR], ruRidge, undefined, [-tx, -ty, 0]);
      c.mesh.flat([sx1 - nx * wCap, sy1 - ny * wCap, zE], [sx1 + nx * wCap, sy1 + ny * wCap, zE], [sx1, sy1, zR], ruRidge, undefined, [tx, ty, 0]);
      cylinder(c.mesh, [sx0 - tx * 0.08, sy0 - ty * 0.08, zR + 0.03], [sx1 + tx * 0.08, sy1 + ty * 0.08, zR + 0.03], 0.042, ruRidge, ruRidge, 5);
    } else if (arch === "pagoda") {
      beam(c, [a[0] - tx * 0.26, a[1] - ty * 0.26], [b[0] + tx * 0.26, b[1] + ty * 0.26], 1.98, 2.12, 0.26, pal.roof);
      if (near) {
        cylinder(c.mesh, [a[0] - tx * 0.24, a[1] - ty * 0.24, 2.05], [a[0] - tx * 0.42, a[1] - ty * 0.42, 2.24], 0.05, pal.roof, pal.roof, 4);
        cylinder(c.mesh, [b[0] + tx * 0.24, b[1] + ty * 0.24, 2.05], [b[0] + tx * 0.42, b[1] + ty * 0.42, 2.24], 0.05, pal.roof, pal.roof, 4);
      }
    } else if (arch === "nordic" || arch === "timberframe") {
      const capCol = arch === "nordic" ? pal.roof : pal.dark;
      beam(c, [a[0] - tx * 0.12, a[1] - ty * 0.12], [b[0] + tx * 0.12, b[1] + ty * 0.12], 1.98, 2.08, 0.34, capCol);
      if (near) {
        cylinder(c.mesh, [a[0], a[1], 1.48], [a[0] + tx * 0.36, a[1] + ty * 0.36, 1.88], 0.036, postCol, postCol, 4);
        cylinder(c.mesh, [b[0], b[1], 1.48], [b[0] - tx * 0.36, b[1] - ty * 0.36, 1.88], 0.036, postCol, postCol, 4);
      }
    } else if (arch === "stilt") {
      const zEaveS = saddleRoofSeat(0.42, 2.02, 0.46, 0.14);
      const halfAlong = Math.max(0.45, len / 2 + 0.1);
      withRot90(c.mesh, mx, my, Math.abs(dy) > Math.abs(dx), () => {
        saddleThatchRoof(c.mesh, mx, my, halfAlong, 0.42, zEaveS, 0.46, 0.14, 0.12, pal.roof, pal.bamboo, near);
      });
    } else if (arch === "rondavel") {
      conicalThatchRoof(c.mesh, mx, my, Math.max(0.6, len * 0.48), 1.92, 0.56, pal.roof, pal.accent, near ? 10 : 6);
    }
  }

  // Stretched hide attached directly to the crossbar (zero floating gap!).
  beam(c, [a[0] + dx * 0.1, a[1] + dy * 0.1], [a[0] + dx * 0.9, a[1] + dy * 0.9], 0.48, 1.88, 0.045, hideCol);
  // Antlers mounted on a short bracket projecting clear of the rack cap/roof edge on every style.
  if (near) {
    const nx = -ty, ny = tx;
    const out = 0.36;
    const px = mx + nx * out, py = my + ny * out;
    cylinder(c.mesh, [mx, my, 1.82], [px, py, 1.82], 0.028, postCol, postCol, 4);
    for (const sSide of [-1, 1]) {
      cylinder(
        c.mesh,
        [px, py, 1.82],
        [px + tx * sSide * 0.24, py + ty * sSide * 0.24, 2.18],
        0.026,
        bone,
        bone,
        4,
      );
    }
  }

  // --- Styled fire pit / hearth ring in front yard ---
  const fire: XY = inYard(yard, 0.18, 0.5);
  const ringCol = arch === "courtyard" || arch === "sahel" ? pal.clay : pal.stone;
  revolve(c.mesh, fire[0], fire[1], 0, [[0.45, 0], [0.45, 0.18], [0.3, 0.18], [0.3, 0.05], [0, 0.05]], ringCol, near ? 9 : 6);
  revolve(c.mesh, fire[0], fire[1], 0.05, [[0.25, 0], [0, 0.02]], rgb(TOWN_COLORS.ember[0]), near ? 7 : 5);
  if (near && (arch === "russian" || arch === "nordic" || arch === "rondavel")) {
    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2;
      cylinder(c.mesh, [fire[0] + Math.cos(ang) * 0.46, fire[1] + Math.sin(ang) * 0.46, 0], [fire[0], fire[1], 0.92], 0.024, pal.wood, pal.dark, 4);
    }
  }
  if (near && arch === "timberframe") {
    // Low chopping/butcher block stump beside fire.
    cylinder(c.mesh, [fire[0] + 0.55, fire[1], 0], [fire[0] + 0.55, fire[1], 0.42], 0.18, pal.wood, shade(pal.wood, 1.3), 6);
  }
  if (near && (arch === "courtyard" || arch === "sahel")) {
    revolve(c.mesh, fire[0] - 0.52, fire[1], 0, [[0.14, 0], [0.22, 0.24], [0.12, 0.42], [0, 0.4]], pal.clay, 6);
  }
  if (near && arch === "terrace") {
    cappedBox(c.mesh, yard[0] + 0.1, yard[1] + 0.1, yard[0] + 0.65, yard[1] + 0.52, 0, 0.44, pal.stone, shade(pal.stone, 1.16));
  }
}
