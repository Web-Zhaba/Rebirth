import type { CarryCargo } from "./life";
import { rgb, shade, type RGB } from "./modelGeometry";
import { type Affine, type Detail, type Vec3 } from "./villagerModel";
import { MAP_ONLY, TOWN_COLORS } from "../ui/palette";

// Low-poly handheld cargo props matching villagerModel.ts's 9-float vertex layout (position, normal, colour).
// Authored in villager figure-local metres centered between the hands in the "carry" pose (x = 0, y ~ 1.16, z ~ 0.33),
// then transformed by the villager's oriented torso matrix and stature scale.

export const CARRY_CARGOS: readonly CarryCargo[] = ["logs", "planks", "stone", "food", "goods", "water", "game"];

export interface CarryRig {
  data: Float32Array;
  vertices: number;
}

type Tri = [Vec3, Vec3, Vec3];

interface ColouredTris {
  tris: Tri[];
  colour: RGB;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const centroid = (t: Tri): Vec3 => [
  (t[0][0] + t[1][0] + t[2][0]) / 3,
  (t[0][1] + t[1][1] + t[2][1]) / 3,
  (t[0][2] + t[1][2] + t[2][2]) / 3,
];

function outward(tris: Tri[], centre: Vec3): Tri[] {
  const out: Tri[] = [];
  for (const t of tris) {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    if (Math.hypot(n[0], n[1], n[2]) < 1e-12) continue;
    out.push(dot(n, sub(centroid(t), centre)) < 0 ? [t[0], t[2], t[1]] : t);
  }
  return out;
}

function boxTris(ax: number, ay: number, az: number, bx: number, by: number, bz: number): Tri[] {
  const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx);
  const y0 = Math.min(ay, by), y1 = Math.max(ay, by);
  const z0 = Math.min(az, bz), z1 = Math.max(az, bz);
  const p: Vec3[] = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const raw: Tri[] = [
    [p[0], p[2], p[1]],
    [p[0], p[3], p[2]],
    [p[4], p[5], p[6]],
    [p[4], p[6], p[7]],
    [p[0], p[1], p[5]],
    [p[0], p[5], p[4]],
    [p[3], p[7], p[6]],
    [p[3], p[6], p[2]],
    [p[0], p[4], p[7]],
    [p[0], p[7], p[3]],
    [p[1], p[2], p[6]],
    [p[1], p[6], p[5]],
  ];
  return outward(raw, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2]);
}

function cylXTris(x0: number, x1: number, cy: number, cz: number, r: number, seg = 6): { sides: Tri[]; ends: Tri[] } {
  const sides: Tri[] = [];
  const ends: Tri[] = [];
  const c0: Vec3 = [x0, cy, cz];
  const c1: Vec3 = [x1, cy, cz];
  const ring = (x: number, k: number): Vec3 => {
    const a = (2 * Math.PI * k) / seg;
    return [x, cy + r * Math.cos(a), cz + r * Math.sin(a)];
  };
  for (let k = 0; k < seg; k++) {
    const a0 = ring(x0, k), b0 = ring(x0, k + 1);
    const a1 = ring(x1, k), b1 = ring(x1, k + 1);
    sides.push([a0, b0, b1], [a0, b1, a1]);
    ends.push([c0, b0, a0], [c1, a1, b1]);
  }
  return {
    sides: outward(sides, [(x0 + x1) / 2, cy, cz]),
    ends: outward(ends, [(x0 + x1) / 2, cy, cz]),
  };
}

function cylYTris(cx: number, cz: number, profile: readonly [number, number][], seg = 6): Tri[] {
  const raw: Tri[] = [];
  const pt = (r: number, y: number, k: number): Vec3 => {
    const a = (2 * Math.PI * k) / seg;
    return [cx + r * Math.cos(a), y, cz + r * Math.sin(a)];
  };
  for (let i = 0; i + 1 < profile.length; i++) {
    const [r0, y0] = profile[i];
    const [r1, y1] = profile[i + 1];
    for (let k = 0; k < seg; k++) {
      const a0 = pt(r0, y0, k), b0 = pt(r0, y0, k + 1);
      const a1 = pt(r1, y1, k), b1 = pt(r1, y1, k + 1);
      raw.push([a0, a1, b1], [a0, b1, b0]);
    }
  }
  const yMid = (profile[0][1] + profile[profile.length - 1][1]) / 2;
  return outward(raw, [cx, yMid, cz]);
}

function buildCarryPieces(cargo: CarryCargo, detail: Detail, filled: boolean): ColouredTris[] {
  const hy = 1.15;
  const hz = 0.33;
  const seg = detail === 1 ? 6 : 4;

  switch (cargo) {
    case "logs": {
      const bark = rgb(TOWN_COLORS.logs[1]);
      const cut = shade(rgb(TOWN_COLORS.logs[2]), 1.32);
      const r = 0.068;
      const placements: [number, number][] = [
        [hy - 0.02, hz - 0.055],
        [hy - 0.02, hz + 0.065],
        [hy + 0.09, hz + 0.005],
      ];
      const out: ColouredTris[] = [];
      for (let i = 0; i < placements.length; i++) {
        const [ly, lz] = placements[i];
        const cyl = cylXTris(-0.27, 0.27, ly, lz, r, seg);
        out.push({ tris: cyl.sides, colour: shade(bark, 0.94 + i * 0.05) });
        out.push({ tris: cyl.ends, colour: cut });
      }
      return out;
    }
    case "planks": {
      const plankBase = shade(rgb(TOWN_COLORS.logs[2]), 1.24);
      const out: ColouredTris[] = [];
      for (let k = 0; k < 3; k++) {
        const y0 = hy - 0.04 + k * 0.065;
        out.push({
          tris: boxTris(-0.29, y0, hz - 0.1, 0.29, y0 + 0.05, hz + 0.11),
          colour: shade(plankBase, k % 2 === 0 ? 1.04 : 0.92),
        });
      }
      return out;
    }
    case "stone": {
      const stoneBase = rgb(TOWN_COLORS.stone[0]);
      return [
        { tris: boxTris(-0.17, hy - 0.06, hz - 0.11, 0.14, hy + 0.14, hz + 0.12), colour: shade(stoneBase, 0.98) },
        { tris: boxTris(-0.08, hy + 0.1, hz - 0.07, 0.18, hy + 0.21, hz + 0.09), colour: shade(stoneBase, 1.1) },
      ];
    }
    case "game": return [
      { tris: boxTris(-.32, 1.07, .27, .32, 1.32, .47), colour: rgb("#99633c") },
      { tris: boxTris(-.21, 1.055, .255, -.16, 1.335, .485), colour: rgb("#d5bd85") },
      { tris: boxTris(.16, 1.055, .255, .21, 1.335, .485), colour: rgb("#d5bd85") },
    ];
    case "food": {
      const sackCol = rgb(TOWN_COLORS.canvas[0]);
      const tieCol = rgb(MAP_ONLY.cart);
      return [
        {
          tris: cylYTris(
            0,
            hz,
            [
              [0, hy - 0.09],
              [0.14, hy - 0.09],
              [0.16, hy + 0.05],
              [0.12, hy + 0.2],
              [0.05, hy + 0.25],
              [0, hy + 0.27],
            ],
            seg,
          ),
          colour: sackCol,
        },
        {
          tris: cylYTris(
            0,
            hz,
            [
              [0.06, hy + 0.21],
              [0.06, hy + 0.24],
            ],
            seg,
          ),
          colour: tieCol,
        },
      ];
    }
    case "goods": {
      const crateCol = rgb(TOWN_COLORS.planks[2]);
      const clothCol = rgb(TOWN_COLORS.goods[0]);
      return [
        { tris: boxTris(-0.18, hy - 0.06, hz - 0.11, 0.18, hy + 0.12, hz + 0.11), colour: crateCol },
        { tris: boxTris(-0.13, hy + 0.12, hz - 0.08, 0.13, hy + 0.21, hz + 0.08), colour: clothCol },
      ];
    }
    case "water": {
      const n = detail ? 10 : 6;
      const wood = rgb(TOWN_COLORS.logs[1]);
      const iron = rgb("#434044");
      const brim = hy + 0.14;
      // Open staves and a recessed surface keep the contents visible from above.
      const inside = cylYTris(0, hz, [[0.119, hy - 0.09], [0.147, brim]], n);
      const pieces: ColouredTris[] = [
        { tris: cylYTris(0, hz, [[0, hy - 0.114], [0.132, hy - 0.114], [0.162, brim]], n), colour: wood },
        { tris: inside.map(([a, b, c]) => [a, c, b]), colour: shade(wood, 0.58) },
        { tris: cylYTris(0, hz, [[0.16, brim - 0.035], [0.164, brim], [0.147, brim]], n), colour: iron },
        { tris: cylYTris(0, hz, [[0.136, hy - 0.094], [0.14, hy - 0.065]], n), colour: iron },
      ];
      const y = filled ? brim - 0.022 : hy - 0.085;
      pieces.push({
        tris: cylYTris(0, hz, [[filled ? 0.146 : 0.119, y], [0, y + 0.005]], n),
        colour: filled ? rgb("#5bbbd7") : shade(wood, 0.47),
      });
      return pieces;
    }
  }
}

export function buildCarryRig(cargo: CarryCargo, detail: Detail = 1, filled = true): CarryRig {
  const pieces = buildCarryPieces(cargo, detail, filled);
  let vertices = 0;
  for (const p of pieces) vertices += p.tris.length * 3;
  const data = new Float32Array(vertices * 9);
  let v = 0;
  for (const p of pieces) {
    const [r, g, b] = p.colour;
    for (const t of p.tris) {
      const n = unit(cross(sub(t[1], t[0]), sub(t[2], t[0])));
      for (const q of t) {
        data.set([q[0], q[1], q[2], n[0], n[1], n[2], r, g, b], v * 9);
        v++;
      }
    }
  }
  return { data, vertices };
}

export function writeCarryCargo(
  rig: CarryRig,
  torso: Affine,
  scale: number,
  origin: Vec3,
  out: Float32Array,
  at: number,
): number {
  const { m, t } = torso;
  const d = rig.data;
  let o = at;
  for (let i = 0; i < d.length; i += 9) {
    const x = d[i], y = d[i + 1], z = d[i + 2];
    out[o] = scale * (m[0] * x + m[1] * y + m[2] * z + t[0]) + origin[0];
    out[o + 1] = scale * (m[3] * x + m[4] * y + m[5] * z + t[1]) + origin[1];
    out[o + 2] = scale * (m[6] * x + m[7] * y + m[8] * z + t[2]) + origin[2];
    const nx = d[i + 3], ny = d[i + 4], nz = d[i + 5];
    out[o + 3] = m[0] * nx + m[1] * ny + m[2] * nz;
    out[o + 4] = m[3] * nx + m[4] * ny + m[5] * nz;
    out[o + 5] = m[6] * nx + m[7] * ny + m[8] * nz;
    out[o + 6] = d[i + 6];
    out[o + 7] = d[i + 7];
    out[o + 8] = d[i + 8];
    o += 9;
  }
  return o;
}
