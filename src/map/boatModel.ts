import { rgb, shade, type RGB } from "./modelGeometry";
import { mul, orient, rotX, rotY, type Affine, type Mat, type Vec3 } from "./villagerModel";
import { TOWN_COLORS } from "../ui/palette";

// Low-poly wooden skiff/rowboat for fishermen on open water, matching villagerModel.ts's 9-float vertex layout
// (position, normal, colour). Built in figure metres: y up (y = 0 waterline, BOAT_FLOOR_Y floorboard), bow at +z.

export const BOAT_FLOOR_Y = 0.1;

type Tri = [Vec3, Vec3, Vec3];

export interface BoatRig {
  data: Float32Array;
  vertices: number;
  parts: { start: number; count: number }[]; // 0: hull, 1: left oar, 2: right oar
  pivots: [Vec3, Vec3]; // left and right oarlock pivots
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

function outward(tris: Tri[], centre: Vec3): Tri[] {
  const out: Tri[] = [];
  for (const t of tris) {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    if (Math.hypot(n[0], n[1], n[2]) < 1e-12) continue;
    out.push(dot(n, sub(centroid(t), centre)) < 0 ? [t[0], t[2], t[1]] : t);
  }
  return out;
}

function boxTris(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Tri[] {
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

interface ColouredTris {
  tris: Tri[];
  colour: RGB;
}

function packBoat(parts: ColouredTris[][]): Omit<BoatRig, "pivots"> {
  let vertices = 0;
  for (const list of parts) for (const item of list) vertices += 3 * item.tris.length;
  const data = new Float32Array(vertices * 9);
  const ranges: BoatRig["parts"] = [];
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

/** Builds the shared low-poly wooden rowboat rig (hull + left/right oars). */
export function buildBoatRig(): BoatRig {
  const plank = rgb(TOWN_COLORS.planks[0]);
  const darkHull = shade(plank, 0.58);
  const gunwale = shade(plank, 0.85);
  const thwartCol = shade(plank, 1.12);
  const oarCol = shade(plank, 1.25);

  // Station profiles [z, halfBeamTop, halfBeamKeel, gunwaleY]
  const stations: readonly [number, number, number, number][] = [
    [-1.25, 0.04, 0.02, 0.44],
    [-0.78, 0.41, 0.27, 0.39],
    [0.0, 0.48, 0.33, 0.37],
    [0.78, 0.41, 0.27, 0.40],
    [1.32, 0.03, 0.01, 0.46],
  ];

  const outerTris: Tri[] = [];
  const innerTris: Tri[] = [];
  const rimTris: Tri[] = [];

  for (let i = 0; i + 1 < stations.length; i++) {
    const [z0, wt0, wb0, y0] = stations[i];
    const [z1, wt1, wb1, y1] = stations[i + 1];
    const ky = -0.04;
    const fy = BOAT_FLOOR_Y;

    // Outer port (-x), starboard (+x), and bottom keel
    outerTris.push(
      [[-wt0, y0, z0], [-wb0, ky, z0], [-wb1, ky, z1]],
      [[-wt0, y0, z0], [-wb1, ky, z1], [-wt1, y1, z1]],
      [[wt0, y0, z0], [wb1, ky, z1], [wb0, ky, z0]],
      [[wt0, y0, z0], [wt1, y1, z1], [wb1, ky, z1]],
      [[-wb0, ky, z0], [wb0, ky, z0], [wb1, ky, z1]],
      [[-wb0, ky, z0], [wb1, ky, z1], [-wb1, ky, z1]],
    );

    // Inner bilge floor + inner hull sides
    const it0 = Math.max(0.01, wt0 - 0.04);
    const it1 = Math.max(0.01, wt1 - 0.04);
    const ib0 = Math.max(0.01, wb0 - 0.03);
    const ib1 = Math.max(0.01, wb1 - 0.03);
    innerTris.push(
      [[-ib0, fy, z0], [ib1, fy, z1], [ib0, fy, z0]],
      [[-ib0, fy, z0], [-ib1, fy, z1], [ib1, fy, z1]],
      [[-it0, y0, z0], [-ib1, fy, z1], [-ib0, fy, z0]],
      [[-it0, y0, z0], [-it1, y1, z1], [-ib1, fy, z1]],
      [[it0, y0, z0], [ib0, fy, z0], [ib1, fy, z1]],
      [[it0, y0, z0], [ib1, fy, z1], [it1, y1, z1]],
    );

    // Top gunwale rim strips
    rimTris.push(
      [[-wt0, y0, z0], [-it1, y1, z1], [-it0, y0, z0]],
      [[-wt0, y0, z0], [-wt1, y1, z1], [-it1, y1, z1]],
      [[it0, y0, z0], [wt1, y1, z1], [wt0, y0, z0]],
      [[it0, y0, z0], [it1, y1, z1], [wt1, y1, z1]],
    );
  }

  const hullParts: ColouredTris[] = [
    { tris: outerTris, colour: plank },
    { tris: innerTris, colour: darkHull },
    { tris: rimTris, colour: gunwale },
    { tris: boxTris(-0.34, 0.26, -0.45, 0.34, 0.31, -0.25), colour: thwartCol },
    { tris: boxTris(-0.34, 0.26, 0.24, 0.34, 0.31, 0.44), colour: thwartCol },
  ];

  // Oars pivoting at left (-x) and right (+x) gunwales
  const leftPivot: Vec3 = [-0.46, 0.4, 0.1];
  const rightPivot: Vec3 = [0.46, 0.4, 0.1];
  const leftOar: ColouredTris[] = [
    { tris: boxTris(-1.12, 0.38, 0.08, -0.1, 0.42, 0.12), colour: oarCol },
    { tris: boxTris(-1.42, 0.35, 0.05, -1.1, 0.43, 0.15), colour: gunwale },
  ];
  const rightOar: ColouredTris[] = [
    { tris: boxTris(0.1, 0.38, 0.08, 1.12, 0.42, 0.12), colour: oarCol },
    { tris: boxTris(1.1, 0.35, 0.05, 1.42, 0.43, 0.15), colour: gunwale },
  ];

  return {
    ...packBoat([hullParts, leftOar, rightOar]),
    pivots: [leftPivot, rightPivot],
  };
}

export function boatBob(time: number): number {
  return 0.03 * Math.sin(time * 2.1);
}

/** Writes the boat hull + oars into `out` at `origin` (world metres), facing unit horizontal vector `dir`. */
export function writeBoat(
  rig: BoatRig,
  dir: readonly [number, number],
  origin: readonly [number, number, number],
  rowing: boolean,
  time: number,
  out: Float32Array,
  at: number,
): number {
  const bob = boatBob(time);
  const phase = time * 2.6;
  const sweep = rowing ? 0.42 * Math.sin(phase) : -0.22;
  const dip = rowing ? 0.18 * Math.cos(phase) : 0.16;

  const hullLocal: Affine = { m: I3, t: [0, bob, 0] };
  const leftLocal = turned(mul(rotY(sweep), rotX(dip)), rig.pivots[0], [0, bob, 0]);
  const rightLocal = turned(mul(rotY(-sweep), rotX(dip)), rig.pivots[1], [0, bob, 0]);
  const worldPose = orient([hullLocal, leftLocal, rightLocal], dir[0], dir[1]);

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
