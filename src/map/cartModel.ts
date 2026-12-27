import { type CartCargo } from "./life";
import {
  CART_BODY_DATA,
  CART_CARGO_FOOD_DATA,
  CART_CARGO_GOODS_DATA,
  CART_CARGO_LOGS_DATA,
  CART_CARGO_PLANKS_DATA,
  CART_CARGO_SETTLERS_DATA,
  CART_CARGO_STONE_DATA,
  CART_WHEEL_FRONT_COARSE_DATA,
  CART_WHEEL_FRONT_DATA,
  CART_WHEEL_REAR_COARSE_DATA,
  CART_WHEEL_REAR_DATA,
  type BakedModelData,
} from "./scultaAssets/vehicles";
import { mul, orient, rotX, type Affine, type Detail, type Mat, type Vec3 } from "./villagerModel";

// Low-poly four-wheeled wooden supply/settler cart matching villagerModel.ts's 9-float vertex layout
// (position, normal, colour). Geometry authored offline in Sculta (assets/sculta/vehicles/cart_*.sculta) and baked to
// Z-up Rebirth coordinates; converted here to figure metres: y up (y = 0 ground, wheels tangent to ground),
// +z forward (shafts at front), +x left.

export const CART_CARGOS: readonly CartCargo[] = ["logs", "planks", "stone", "food", "goods", "settlers"];
export const CART_FRONT_WHEEL_R = 0.3;
export const CART_REAR_WHEEL_R = 0.38;
export const CART_FRONT_Z = 0.58;
export const CART_REAR_Z = -0.56;
export const CART_PULLER_Z = 1.68;

const BODY_LIFT_Y = CART_FRONT_WHEEL_R - 0.04; // baked cart_body rests its front axle bottom at z = 0
const CARGO_BED_Y = 0.54;
const WHEEL_TRACK_X = 0.56;

const CARGO_DATA: Record<CartCargo, BakedModelData> = {
  logs: CART_CARGO_LOGS_DATA,
  planks: CART_CARGO_PLANKS_DATA,
  stone: CART_CARGO_STONE_DATA,
  food: CART_CARGO_FOOD_DATA,
  goods: CART_CARGO_GOODS_DATA,
  settlers: CART_CARGO_SETTLERS_DATA,
};

export interface CartRig {
  data: Float32Array;
  vertices: number;
  parts: { start: number; count: number }[]; // 0: body + cargo, 1: front wheels, 2: rear wheels
  frontPivot: Vec3;
  rearPivot: Vec3;
  frontRadius: number;
  rearRadius: number;
}

const I3: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const ZERO: Vec3 = [0, 0, 0];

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

// Proper rotation (det = +1) from baked Z-up (+Y forward, +X east) to figure frame (+Z forward, +Y up, -X east).
function pushBaked(data: BakedModelData, out: number[], ox: number, oy: number, oz: number): void {
  const { positions: p, normals: n, colors: c, indices: idx } = data;
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i] * 3;
    const nx = -n[k];
    const ny = n[k + 2];
    const nz = n[k + 1];
    const nl = Math.hypot(nx, ny, nz) || 1;
    out.push(-p[k] + ox, p[k + 2] + oy, p[k + 1] + oz, nx / nl, ny / nl, nz / nl, c[k], c[k + 1], c[k + 2]);
  }
}

/** Builds a low-poly wooden cart rig (body + cargo, front wheels, rear wheels). */
export function buildCartRig(cargo: CartCargo = "goods", detail: Detail = 1): CartRig {
  const frontPivot: Vec3 = [0, CART_FRONT_WHEEL_R, CART_FRONT_Z];
  const rearPivot: Vec3 = [0, CART_REAR_WHEEL_R, CART_REAR_Z];
  const buf: number[] = [];
  const parts: CartRig["parts"] = [];

  // Part 0: chassis/bed/shafts + dynamic cargo module
  const bodyStart = buf.length / 9;
  pushBaked(CART_BODY_DATA, buf, 0, BODY_LIFT_Y, 0);
  pushBaked(CARGO_DATA[cargo], buf, 0, CARGO_BED_Y, 0);
  parts.push({ start: bodyStart, count: buf.length / 9 - bodyStart });

  // Part 1: left + right front wheels (spoked for detail=1, banded disc for detail=0)
  const frontWheelData = detail === 1 ? CART_WHEEL_FRONT_DATA : CART_WHEEL_FRONT_COARSE_DATA;
  const frontStart = buf.length / 9;
  pushBaked(frontWheelData, buf, -WHEEL_TRACK_X, 0, CART_FRONT_Z);
  pushBaked(frontWheelData, buf, WHEEL_TRACK_X, 0, CART_FRONT_Z);
  parts.push({ start: frontStart, count: buf.length / 9 - frontStart });

  // Part 2: left + right rear wheels
  const rearWheelData = detail === 1 ? CART_WHEEL_REAR_DATA : CART_WHEEL_REAR_COARSE_DATA;
  const rearStart = buf.length / 9;
  pushBaked(rearWheelData, buf, -WHEEL_TRACK_X, 0, CART_REAR_Z);
  pushBaked(rearWheelData, buf, WHEEL_TRACK_X, 0, CART_REAR_Z);
  parts.push({ start: rearStart, count: buf.length / 9 - rearStart });

  return {
    data: new Float32Array(buf),
    vertices: buf.length / 9,
    parts,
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
