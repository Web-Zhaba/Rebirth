import { BOAT_HULL_DATA, BOAT_OAR_DATA, type BakedModelData } from "./scultaAssets/vehicles";
import { orient, type Affine, type Mat, type Vec3 } from "./villagerModel";
import { DECK_Y, OAR_LOCKS, oarRotation } from "./villagerMotion";

// Low-poly wooden clinker skiff/rowboat for fishermen on open water, matching villagerModel.ts's 9-float vertex layout
// (position, normal, colour). Geometry authored offline in Sculta (assets/sculta/vehicles/boat_*.sculta) and baked to
// Z-up Rebirth coordinates; converted here to figure metres: y up (y = 0 waterline, BOAT_FLOOR_Y floorboard), bow at +z.

export const BOAT_FLOOR_Y = DECK_Y;

export interface BoatRig {
  data: Float32Array;
  vertices: number;
  parts: { start: number; count: number }[]; // 0: hull, 1: left oar, 2: right oar
  pivots: [Vec3, Vec3]; // left and right oarlock pivots
}

const I3: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const OAR_COLLAR_Z = 0.048; // height of oar collar center inside baked boat_oar.sculta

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

// Proper rotation (det = +1) from baked Z-up (+Y forward, +X east) to figure frame (+Z forward, +Y up, -X east).
function pushBaked(
  data: BakedModelData,
  out: number[],
  ox: number,
  oy: number,
  oz: number,
  rotY180 = false,
): void {
  const { positions: p, normals: n, colors: c, indices: idx } = data;
  const s = rotY180 ? -1 : 1;
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i] * 3;
    const nx = -n[k] * s;
    const ny = n[k + 2];
    const nz = n[k + 1] * s;
    const nl = Math.hypot(nx, ny, nz) || 1;
    out.push(
      -p[k] * s + ox,
      p[k + 2] + oy,
      p[k + 1] * s + oz,
      nx / nl,
      ny / nl,
      nz / nl,
      c[k],
      c[k + 1],
      c[k + 2],
    );
  }
}

/** Builds the shared low-poly wooden rowboat rig (hull + left/right oars). */
export function buildBoatRig(): BoatRig {
  const [leftPivot, rightPivot] = OAR_LOCKS;
  const buf: number[] = [];
  const parts: BoatRig["parts"] = [];

  // Part 0: hull (waterline y = 0, duckboards y = BOAT_FLOOR_Y)
  const hullStart = buf.length / 9;
  pushBaked(BOAT_HULL_DATA, buf, 0, 0, 0, false);
  parts.push({ start: hullStart, count: buf.length / 9 - hullStart });

  // Part 1: left oar (-x outboard), collar seated at leftPivot
  const leftStart = buf.length / 9;
  pushBaked(BOAT_OAR_DATA, buf, leftPivot[0], leftPivot[1] - OAR_COLLAR_Z, leftPivot[2], false);
  parts.push({ start: leftStart, count: buf.length / 9 - leftStart });

  // Part 2: right oar (+x outboard, rotated 180 deg around figure Y so winding stays outward)
  const rightStart = buf.length / 9;
  pushBaked(BOAT_OAR_DATA, buf, rightPivot[0], rightPivot[1] - OAR_COLLAR_Z, rightPivot[2], true);
  parts.push({ start: rightStart, count: buf.length / 9 - rightStart });

  const data = new Float32Array(buf);
  return { data, vertices: buf.length / 9, parts, pivots: [leftPivot, rightPivot] };
}

export function boatBob(time: number): number {
  return 0.03 * Math.sin(time * 2.1);
}

/** Writes the boat hull + oars into `out` at `origin` (world metres), facing unit horizontal vector `dir`. */
export function writeBoat(
  rig: BoatRig,
  dir: readonly [number, number],
  origin: readonly [number, number, number],
  rowing: boolean | number,
  time: number,
  out: Float32Array,
  at: number,
): number {
  const bob = boatBob(time);

  const hullLocal: Affine = { m: I3, t: [0, bob, 0] };
  const leftLocal = turned(oarRotation(0, time, rowing), rig.pivots[0], [0, bob, 0]);
  const rightLocal = turned(oarRotation(1, time, rowing), rig.pivots[1], [0, bob, 0]);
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
