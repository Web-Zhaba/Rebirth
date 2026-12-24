import { type CartCargo } from "./life";
import { rgb, shade, type RGB } from "./modelGeometry";
import { mul, orient, rotX, type Affine, type Detail, type Mat, type Vec3 } from "./villagerModel";
import { MAP_ONLY, TOWN_COLORS } from "../ui/palette";

// Low-poly four-wheeled wooden supply/settler cart matching villagerModel.ts's 9-float vertex layout
// (position, normal, colour). Built in figure metres: y up (y = 0 ground, wheels tangent to ground),
// +z forward (shafts at front), +x left.

export const CART_CARGOS: readonly CartCargo[] = ["logs", "planks", "stone", "food", "goods", "settlers"];
export const CART_FRONT_WHEEL_R = 0.3;
export const CART_REAR_WHEEL_R = 0.38;
export const CART_FRONT_Z = 0.58;
export const CART_REAR_Z = -0.56;
export const CART_PULLER_Z = 1.68;

type Tri = [Vec3, Vec3, Vec3];

export interface CartRig {
  data: Float32Array;
  vertices: number;
  parts: { start: number; count: number }[]; // 0: body + cargo, 1: front wheels, 2: rear wheels
  frontPivot: Vec3;
  rearPivot: Vec3;
  frontRadius: number;
  rearRadius: number;
}

interface ColouredTris {
  tris: Tri[];
  colour: RGB;
}

const I3: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const ZERO: Vec3 = [0, 0, 0];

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

function applyMat(m: Mat, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

function turned(r: Mat, pivot: Vec3, t: Vec3): Affine {
  const rp = applyMat(r, pivot);
  return { m: r, t: [pivot[0] + t[0] - rp[0], pivot[1] + t[1] - rp[1], pivot[2] + t[2] - rp[2]] };
}

function compose(outer: Affine, inner: Affine): Affine {
  const t = applyMat(outer.m, inner.t);
  return { m: mul(outer.m, inner.m), t: [t[0] + outer.t[0], t[1] + outer.t[1], t[2] + outer.t[2]] };
}

function outward(tris: Tri[], centre: Vec3): Tri[] {
  const out: Tri[] = [];
  for (const t of tris) {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    if (Math.hypot(n[0], n[1], n[2]) < 1e-12) continue;
    out.push(dot(n, sub(centroid(t), centre)) < 0 ? [t[0], t[2], t[1]] : t);
  }
  return out;
}

function rotateTrisX(tris: Tri[], pivot: Vec3, angle: number): Tri[] {
  const m = rotX(angle);
  const rot = (v: Vec3): Vec3 => {
    const d: Vec3 = [v[0] - pivot[0], v[1] - pivot[1], v[2] - pivot[2]];
    const r = applyMat(m, d);
    return [pivot[0] + r[0], pivot[1] + r[1], pivot[2] + r[2]];
  };
  return tris.map(([a, b, c]) => [rot(a), rot(b), rot(c)]);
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

function beamTris(a: Vec3, b: Vec3, w: number, h: number): Tri[] {
  const d = sub(b, a);
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  const fwd: Vec3 = [d[0] / l, d[1] / l, d[2] / l];
  const refUp: Vec3 = Math.abs(fwd[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
  const side = unit(cross(refUp, fwd));
  const up = unit(cross(fwd, side));
  const hw = w / 2, hh = h / 2;
  const corner = (p: Vec3, sx: number, sy: number): Vec3 => [
    p[0] + side[0] * sx * hw + up[0] * sy * hh,
    p[1] + side[1] * sx * hw + up[1] * sy * hh,
    p[2] + side[2] * sx * hw + up[2] * sy * hh,
  ];
  const v: Vec3[] = [
    corner(a, -1, -1),
    corner(a, 1, -1),
    corner(a, 1, 1),
    corner(a, -1, 1),
    corner(b, -1, -1),
    corner(b, 1, -1),
    corner(b, 1, 1),
    corner(b, -1, 1),
  ];
  const raw: Tri[] = [
    [v[0], v[2], v[1]],
    [v[0], v[3], v[2]],
    [v[4], v[5], v[6]],
    [v[4], v[6], v[7]],
    [v[0], v[1], v[5]],
    [v[0], v[5], v[4]],
    [v[3], v[7], v[6]],
    [v[3], v[6], v[2]],
    [v[0], v[4], v[7]],
    [v[0], v[7], v[3]],
    [v[1], v[2], v[6]],
    [v[1], v[6], v[5]],
  ];
  return outward(raw, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
}

function cylZTris(cx: number, cy: number, z0: number, z1: number, r: number, seg = 6): { sides: Tri[]; ends: Tri[] } {
  const sides: Tri[] = [];
  const ends: Tri[] = [];
  const c0: Vec3 = [cx, cy, z0];
  const c1: Vec3 = [cx, cy, z1];
  const ring = (z: number, k: number): Vec3 => {
    const a = (2 * Math.PI * k) / seg;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
  };
  for (let k = 0; k < seg; k++) {
    const a0 = ring(z0, k), b0 = ring(z0, k + 1);
    const a1 = ring(z1, k), b1 = ring(z1, k + 1);
    sides.push([a0, b0, b1], [a0, b1, a1]);
    ends.push([c0, b0, a0], [c1, a1, b1]);
  }
  return {
    sides: outward(sides, [cx, cy, (z0 + z1) / 2]),
    ends: outward(ends, [cx, cy, (z0 + z1) / 2]),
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

function wheelTris(
  cx: number,
  cy: number,
  cz: number,
  r: number,
  width: number,
  detail: Detail,
  ironCol: RGB,
  rimCol: RGB,
  spokeCol: RGB,
): ColouredTris[] {
  const seg = 8;
  const xL = cx - width / 2;
  const xR = cx + width / 2;
  const pt = (x: number, rad: number, k: number): Vec3 => {
    const a = (2 * Math.PI * k) / seg;
    return [x, cy + rad * Math.cos(a), cz + rad * Math.sin(a)];
  };

  const outerTris: Tri[] = [];
  if (detail === 1) {
    const innerR = r * 0.74;
    const innerTris: Tri[] = [];
    const faceTris: Tri[] = [];
    for (let k = 0; k < seg; k++) {
      const oL0 = pt(xL, r, k), oL1 = pt(xL, r, k + 1);
      const oR0 = pt(xR, r, k), oR1 = pt(xR, r, k + 1);
      const iL0 = pt(xL, innerR, k), iL1 = pt(xL, innerR, k + 1);
      const iR0 = pt(xR, innerR, k), iR1 = pt(xR, innerR, k + 1);
      outerTris.push([oL0, oL1, oR1], [oL0, oR1, oR0]);
      innerTris.push([iL0, iR1, iL1], [iL0, iR0, iR1]);
      faceTris.push([iR0, oR0, oR1], [iR0, oR1, iR1], [iL0, oL1, oL0], [iL0, iL1, oL1]);
    }
    const spokeTris: Tri[] = [];
    const spokeBase = boxTris(cx - width * 0.34, cy - 0.018, cz - innerR * 1.02, cx + width * 0.34, cy + 0.018, cz + innerR * 1.02);
    for (const ang of [0, Math.PI / 3, (2 * Math.PI) / 3]) {
      spokeTris.push(...rotateTrisX(spokeBase, [cx, cy, cz], ang));
    }
    const hubTris = boxTris(cx - width * 0.85, cy - 0.055, cz - 0.055, cx + width * 0.85, cy + 0.055, cz + 0.055);
    return [
      { tris: outerTris, colour: ironCol },
      { tris: innerTris, colour: shade(rimCol, 0.78) },
      { tris: faceTris, colour: rimCol },
      { tris: spokeTris, colour: spokeCol },
      { tris: hubTris, colour: ironCol },
    ];
  }

  const discTris: Tri[] = [];
  const cL: Vec3 = [xL, cy, cz];
  const cR: Vec3 = [xR, cy, cz];
  for (let k = 0; k < seg; k++) {
    const oL0 = pt(xL, r, k), oL1 = pt(xL, r, k + 1);
    const oR0 = pt(xR, r, k), oR1 = pt(xR, r, k + 1);
    outerTris.push([oL0, oL1, oR1], [oL0, oR1, oR0]);
    discTris.push([cR, oR0, oR1], [cL, oL1, oL0]);
  }
  const spokeBase = boxTris(cx - width * 0.58, cy - 0.016, cz - r * 0.72, cx + width * 0.58, cy + 0.016, cz + r * 0.72);
  const spokeTris = [...spokeBase, ...rotateTrisX(spokeBase, [cx, cy, cz], Math.PI / 2)];
  return [
    { tris: outerTris, colour: ironCol },
    { tris: discTris, colour: shade(rimCol, 0.78) },
    { tris: spokeTris, colour: spokeCol },
  ];
}

function buildCargo(cargo: CartCargo, detail: Detail): ColouredTris[] {
  const out: ColouredTris[] = [];
  const bedTop = 0.54;

  switch (cargo) {
    case "logs": {
      const bark = rgb(TOWN_COLORS.logs[1]);
      const cut = shade(rgb(TOWN_COLORS.logs[2]), 1.32);
      const r = 0.12;
      const seg = detail === 1 ? 6 : 5;
      const placements: [number, number][] = [
        [-0.26, bedTop + r],
        [0, bedTop + r],
        [0.26, bedTop + r],
        [-0.13, bedTop + r * 2.72],
        [0.13, bedTop + r * 2.72],
      ];
      for (let i = 0; i < placements.length; i++) {
        const [lx, ly] = placements[i];
        const cyl = cylZTris(lx, ly, -0.78 + (i % 2) * 0.02, 0.76 - (i % 2) * 0.02, r, seg);
        out.push({ tris: cyl.sides, colour: shade(bark, 0.94 + (i % 3) * 0.06) });
        out.push({ tris: cyl.ends, colour: cut });
      }
      break;
    }
    case "planks": {
      const plankBase = shade(rgb(TOWN_COLORS.logs[2]), 1.24);
      const stickCol = shade(rgb(MAP_ONLY.cart), 0.7);
      const courses = 4;
      for (let k = 0; k < courses; k++) {
        const y0 = bedTop + 0.01 + k * 0.11;
        const w = k % 2 === 0 ? 0.38 : 0.34;
        out.push({ tris: boxTris(-w, y0, -0.78, w, y0 + 0.08, 0.76), colour: shade(plankBase, k % 2 === 0 ? 1.04 : 0.94) });
        if (k + 1 < courses) {
          for (const sz of [-0.5, 0.46]) {
            out.push({ tris: boxTris(-0.34, y0 + 0.08, sz - 0.03, 0.34, y0 + 0.11, sz + 0.03), colour: stickCol });
          }
        }
      }
      break;
    }
    case "stone": {
      const stoneBase = rgb(TOWN_COLORS.stone[0]);
      out.push(
        { tris: boxTris(-0.4, bedTop, -0.74, -0.02, bedTop + 0.34, -0.1), colour: shade(stoneBase, 0.92) },
        { tris: boxTris(0.03, bedTop, -0.72, 0.4, bedTop + 0.3, -0.05), colour: shade(stoneBase, 1.08) },
        { tris: boxTris(-0.38, bedTop, 0.02, 0.08, bedTop + 0.36, 0.72), colour: shade(stoneBase, 1.0) },
        { tris: boxTris(0.12, bedTop, 0.08, 0.41, bedTop + 0.28, 0.7), colour: shade(stoneBase, 0.88) },
        { tris: boxTris(-0.24, bedTop + 0.33, -0.35, 0.22, bedTop + 0.62, 0.32), colour: shade(stoneBase, 1.15) },
      );
      break;
    }
    case "food": {
      const sackCol = rgb(TOWN_COLORS.canvas[0]);
      const barrelCol = rgb(TOWN_COLORS.logs[0]);
      const seg = detail === 1 ? 6 : 4;
      const sackProfile: [number, number][] = [
        [0, bedTop],
        [0.17, bedTop],
        [0.21, bedTop + 0.18],
        [0.16, bedTop + 0.42],
        [0.05, bedTop + 0.52],
        [0, bedTop + 0.54],
      ];
      out.push(
        { tris: cylYTris(-0.19, -0.38, sackProfile, seg), colour: sackCol },
        { tris: cylYTris(0.19, -0.32, sackProfile, seg), colour: shade(sackCol, 0.92) },
        { tris: cylYTris(-0.18, 0.26, sackProfile, seg), colour: shade(sackCol, 1.05) },
        {
          tris: cylYTris(
            0.2,
            0.32,
            [
              [0, bedTop],
              [0.17, bedTop],
              [0.2, bedTop + 0.28],
              [0.17, bedTop + 0.56],
              [0, bedTop + 0.56],
            ],
            seg,
          ),
          colour: barrelCol,
        },
      );
      break;
    }
    case "goods": {
      const crateCol = rgb(TOWN_COLORS.planks[2]);
      const barrelCol = rgb(TOWN_COLORS.logs[0]);
      const redCloth = rgb(TOWN_COLORS.goods[0]);
      const goldCloth = rgb(TOWN_COLORS.goods[1]);
      const seg = detail === 1 ? 6 : 4;
      out.push(
        { tris: boxTris(-0.4, bedTop, -0.7, 0.04, bedTop + 0.38, -0.18), colour: crateCol },
        { tris: boxTris(-0.36, bedTop, -0.05, 0.2, bedTop + 0.42, 0.55), colour: shade(crateCol, 0.88) },
        {
          tris: cylYTris(
            0.2,
            -0.36,
            [
              [0, bedTop],
              [0.16, bedTop],
              [0.2, bedTop + 0.26],
              [0.16, bedTop + 0.52],
              [0, bedTop + 0.52],
            ],
            seg,
          ),
          colour: barrelCol,
        },
        { tris: boxTris(-0.28, bedTop + 0.42, 0.05, 0.14, bedTop + 0.64, 0.45), colour: redCloth },
        { tris: boxTris(0.14, bedTop + 0.38, -0.45, 0.38, bedTop + 0.58, 0.12), colour: goldCloth },
      );
      break;
    }
    case "settlers": {
      const canvas = rgb(TOWN_COLORS.canvas[2]);
      const innerCanvas = shade(canvas, 0.7);
      const hoopCol = shade(rgb(MAP_ONLY.cart), 0.72);
      const crateCol = rgb(TOWN_COLORS.planks[2]);
      const bundleCol = rgb(TOWN_COLORS.goods[3]);
      const arch: [number, number][] = [
        [-0.49, 0.9],
        [-0.42, 1.24],
        [-0.22, 1.48],
        [0, 1.56],
        [0.22, 1.48],
        [0.42, 1.24],
        [0.49, 0.9],
      ];
      const zBack = -0.86;
      const zFront = 0.84;
      const outerTris: Tri[] = [];
      const innerTris: Tri[] = [];
      const frontTris: Tri[] = [];
      const centerFront: Vec3 = [0, 0.9, zFront];
      const inset = (x: number, y: number): [number, number] => [x * 0.95, 0.9 + (y - 0.9) * 0.95];

      for (let i = 0; i + 1 < arch.length; i++) {
        const [x0, y0] = arch[i];
        const [x1, y1] = arch[i + 1];
        const p00: Vec3 = [x0, y0, zBack], p10: Vec3 = [x1, y1, zBack];
        const p01: Vec3 = [x0, y0, zFront], p11: Vec3 = [x1, y1, zFront];
        outerTris.push([p00, p01, p11], [p00, p11, p10]);

        const [ix0, iy0] = inset(x0, y0);
        const [ix1, iy1] = inset(x1, y1);
        const q00: Vec3 = [ix0, iy0, zBack], q10: Vec3 = [ix1, iy1, zBack];
        const q01: Vec3 = [ix0, iy0, zFront - 0.02], q11: Vec3 = [ix1, iy1, zFront - 0.02];
        innerTris.push([q00, q11, q01], [q00, q10, q11]);

        frontTris.push([centerFront, p11, p01]);
      }

      const hoopTris: Tri[] = [];
      const hoopZs = detail === 1 ? [-0.83, 0, 0.81] : [-0.82, 0.8];
      for (const hz of hoopZs) {
        for (let i = 0; i + 1 < arch.length; i++) {
          hoopTris.push(...beamTris([arch[i][0], arch[i][1], hz], [arch[i + 1][0], arch[i + 1][1], hz], 0.045, 0.045));
        }
      }

      out.push(
        { tris: outerTris, colour: canvas },
        { tris: innerTris, colour: innerCanvas },
        { tris: outward(frontTris, [0, 0.9, zFront - 0.1]), colour: shade(canvas, 0.92) },
        { tris: hoopTris, colour: hoopCol },
        { tris: boxTris(-0.38, bedTop, -0.78, 0.04, bedTop + 0.34, -0.3), colour: crateCol },
        { tris: boxTris(0.08, bedTop, -0.76, 0.4, bedTop + 0.28, -0.34), colour: shade(crateCol, 0.9) },
        { tris: boxTris(-0.22, bedTop + 0.34, -0.74, 0.16, bedTop + 0.56, -0.42), colour: bundleCol },
      );
      break;
    }
  }
  return out;
}

function packCart(parts: ColouredTris[][]): Omit<CartRig, "frontPivot" | "rearPivot" | "frontRadius" | "rearRadius"> {
  let vertices = 0;
  for (const list of parts) for (const item of list) vertices += 3 * item.tris.length;
  const data = new Float32Array(vertices * 9);
  const ranges: CartRig["parts"] = [];
  let v = 0;
  for (const list of parts) {
    const start = v;
    for (const item of list) {
      for (const t of item.tris) {
        const n = unit(cross(sub(t[1], t[0]), sub(t[2], t[0])));
        for (const q of t) {
          data.set([q[0], q[1], q[2], n[0], n[1], n[2], item.colour[0], item.colour[1], item.colour[2]], v * 9);
          v++;
        }
      }
    }
    ranges.push({ start, count: v - start });
  }
  return { data, vertices, parts: ranges };
}

/** Builds a low-poly wooden cart rig (body + cargo, front wheels, rear wheels). */
export function buildCartRig(cargo: CartCargo = "goods", detail: Detail = 1): CartRig {
  const cartWood = rgb(MAP_ONLY.cart);
  const darkWood = shade(cartWood, 0.72);
  const frameWood = cartWood;
  const railWood = shade(cartWood, 1.12);
  const bedWood = shade(cartWood, 1.18);
  const rimWood = shade(cartWood, 0.92);
  const spokeWood = shade(cartWood, 1.18);
  const ironCol = rgb(TOWN_COLORS.iron[0]);

  const frontPivot: Vec3 = [0, CART_FRONT_WHEEL_R, CART_FRONT_Z];
  const rearPivot: Vec3 = [0, CART_REAR_WHEEL_R, CART_REAR_Z];

  const bodyParts: ColouredTris[] = [
    // Axles & underframe
    { tris: boxTris(-0.6, CART_FRONT_WHEEL_R - 0.03, CART_FRONT_Z - 0.04, 0.6, CART_FRONT_WHEEL_R + 0.03, CART_FRONT_Z + 0.04), colour: darkWood },
    { tris: boxTris(-0.6, CART_REAR_WHEEL_R - 0.03, CART_REAR_Z - 0.04, 0.6, CART_REAR_WHEEL_R + 0.03, CART_REAR_Z + 0.04), colour: darkWood },
    { tris: boxTris(-0.46, 0.33, CART_FRONT_Z - 0.08, 0.46, 0.44, CART_FRONT_Z + 0.08), colour: darkWood },
    { tris: boxTris(-0.36, 0.41, -0.84, -0.28, 0.47, 0.82), colour: darkWood },
    { tris: boxTris(0.28, 0.41, -0.84, 0.36, 0.47, 0.82), colour: darkWood },

    // Plank floor bed
    { tris: boxTris(-0.48, 0.47, -0.88, 0.48, 0.54, 0.86), colour: bedWood },

    // Front wall & rear tailgate
    { tris: boxTris(-0.48, 0.54, 0.8, 0.48, 0.9, 0.86), colour: frameWood },
    { tris: boxTris(-0.48, 0.54, -0.88, 0.48, 0.82, -0.82), colour: frameWood },

    // Front shafts + crossbar handle
    { tris: beamTris([-0.28, 0.5, 0.84], [-0.25, 0.94, 1.48], 0.055, 0.055), colour: railWood },
    { tris: beamTris([0.28, 0.5, 0.84], [0.25, 0.94, 1.48], 0.055, 0.055), colour: railWood },
    { tris: boxTris(-0.3, 0.91, 1.45, 0.3, 0.97, 1.51), colour: darkWood },
  ];

  // Slatted sides & stakes
  for (const side of [-1, 1]) {
    const x0 = side * 0.43;
    const x1 = side * 0.48;
    bodyParts.push(
      { tris: boxTris(x0, 0.54, -0.84, x1, 0.74, 0.82), colour: frameWood },
      { tris: boxTris(x0, 0.83, -0.86, x1, 0.91, 0.84), colour: railWood },
    );
    for (const sz of [-0.8, 0.0, 0.78]) {
      bodyParts.push({ tris: boxTris(x0 - side * 0.01, 0.5, sz - 0.03, x1 + side * 0.02, 0.94, sz + 0.03), colour: darkWood });
    }
  }

  bodyParts.push(...buildCargo(cargo, detail));

  const frontWheels: ColouredTris[] = [
    ...wheelTris(-0.56, CART_FRONT_WHEEL_R, CART_FRONT_Z, CART_FRONT_WHEEL_R, 0.075, detail, ironCol, rimWood, spokeWood),
    ...wheelTris(0.56, CART_FRONT_WHEEL_R, CART_FRONT_Z, CART_FRONT_WHEEL_R, 0.075, detail, ironCol, rimWood, spokeWood),
  ];

  const rearWheels: ColouredTris[] = [
    ...wheelTris(-0.56, CART_REAR_WHEEL_R, CART_REAR_Z, CART_REAR_WHEEL_R, 0.08, detail, ironCol, rimWood, spokeWood),
    ...wheelTris(0.56, CART_REAR_WHEEL_R, CART_REAR_Z, CART_REAR_WHEEL_R, 0.08, detail, ironCol, rimWood, spokeWood),
  ];

  return {
    ...packCart([bodyParts, frontWheels, rearWheels]),
    frontPivot,
    rearPivot,
    frontRadius: CART_FRONT_WHEEL_R,
    rearRadius: CART_REAR_WHEEL_R,
  };
}

/** Writes the cart body + spinning wheels into `out` at `origin` (world metres), facing unit horizontal `dir`. */
export function writeCart(
  rig: CartRig,
  dir: readonly [number, number],
  origin: readonly [number, number, number],
  walked: number,
  pitch: number,
  out: Float32Array,
  at: number,
): number {
  const bounce = 0.012 * Math.abs(Math.sin((walked % 100) * 3.1));
  const frontAngle = (walked / rig.frontRadius) % (Math.PI * 2);
  const rearAngle = (walked / rig.rearRadius) % (Math.PI * 2);

  let parts: Affine[] = [
    { m: I3, t: [0, bounce, 0] },
    turned(rotX(frontAngle), rig.frontPivot, ZERO),
    turned(rotX(rearAngle), rig.rearPivot, ZERO),
  ];
  if (pitch !== 0) {
    const tilt: Affine = { m: rotX(-pitch), t: ZERO };
    parts = parts.map((p) => compose(tilt, p));
  }
  const worldPose = orient(parts, dir[0], dir[1]);

  const d = rig.data;
  let o = at;
  for (let k = 0; k < rig.parts.length; k++) {
    const { m, t } = worldPose[k];
    const { start, count } = rig.parts[k];
    for (let i = start * 9, end = (start + count) * 9; i < end; i += 9) {
      const x = d[i], y = d[i + 1], z = d[i + 2];
      out[o] = m[0] * x + m[1] * y + m[2] * z + t[0] + origin[0];
      out[o + 1] = m[3] * x + m[4] * y + m[5] * z + t[1] + origin[1];
      out[o + 2] = m[6] * x + m[7] * y + m[8] * z + t[2] + origin[2];
      const nx = d[i + 3], ny = d[i + 4], nz = d[i + 5];
      out[o + 3] = m[0] * nx + m[1] * ny + m[2] * nz;
      out[o + 4] = m[3] * nx + m[4] * ny + m[5] * nz;
      out[o + 5] = m[6] * nx + m[7] * ny + m[8] * nz;
      out[o + 6] = d[i + 6];
      out[o + 7] = d[i + 7];
      out[o + 8] = d[i + 8];
      o += 9;
    }
  }
  return o;
}
