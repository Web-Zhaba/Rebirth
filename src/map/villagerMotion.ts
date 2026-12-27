import type { Action, Affine, Mat, Rig, Vec3 } from "./villagerModel";
import { ANKLE_Y, ARM_LEN, ELBOW_Y, HIP_X, HIP_Y, KNEE_Y, SHIN_TOP, SHOULDER_X, SHOULDER_Y, WAIST } from "./villagerSculpt";

const I3: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const ZERO: Vec3 = [0, 0, 0];
export const HEAD_PIVOT: Vec3 = [0, 1.45, 0];
const HIP_PIVOT: [Vec3, Vec3] = [
  [-HIP_X, HIP_Y, 0],
  [HIP_X, HIP_Y, 0],
];
export const ARM_PIVOT: [Vec3, Vec3] = [
  [-SHOULDER_X, SHOULDER_Y, 0],
  [SHOULDER_X, SHOULDER_Y, 0],
];

export const rotX = (a: number): Mat => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)];
export const rotY = (a: number): Mat => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)];
export const rotZ = (a: number): Mat => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
export function mul(a: Mat, b: Mat): Mat {
  const o = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
}
export const apply = (m: Mat, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

// A part turned by r about its pivot (rest position), then moved by t.
export const turned = (r: Mat, pivot: Vec3, t: Vec3): Affine => {
  const rp = apply(r, pivot);
  return { m: r, t: [pivot[0] + t[0] - rp[0], pivot[1] + t[1] - rp[1], pivot[2] + t[2] - rp[2]] };
};

export const compose = (outer: Affine, inner: Affine): Affine => {
  const t = apply(outer.m, inner.t);
  const result: Affine = { m: mul(outer.m, inner.m), t: [t[0] + outer.t[0], t[1] + outer.t[1], t[2] + outer.t[2]] };
  const j = inner.joint;
  if (j) result.joint = { height: j.height, middle: compose(outer, j.middle), lower: compose(outer, j.lower) };
  return result;
};

export interface FirstPersonBodyInput {
  time: number;
  walkPhase: number;
  moving: boolean;
  sprinting: boolean;
  forwardDir: number; // -1..1
  strafeDir: number; // -1..1
  working: boolean;
  workPhase: number;
}

// The pose turned into the town's east/north/up frame: the figure stands up along z and faces the horizontal direction
// (dx, dy), a unit vector. Poses, and so their vertices, are in the figure's own frame (y up, facing +z) otherwise.
export function orient(pose: Affine[], dx: number, dy: number): Affine[] {
  const basis: Affine = { m: [-dy, 0, dx, dx, 0, dy, 0, 1, 0], t: ZERO };
  return pose.map((p) => compose(basis, p));
}


const TAU = Math.PI * 2;
const WALK_HZ = .9; // full cycles per second in the preview
const REACH = .25; // ankle travel from centre to heel strike
const LEG = HIP_Y - ANKLE_Y;
const WAIST_PIVOT: Vec3 = [0, WAIST, 0];
const planted: Affine = { m: I3, t: ZERO };

// One foot remains planted for half the cycle. Its local displacement must
// cancel the distance covered by the resident during that entire half.
export function walkTime(rig: Rig, walkedMetres: number): number {
  return walkedMetres / (4 * REACH * rig.look.scale * WALK_HZ);
}

// Rotate the cross section at the joint through half the bend. All three
// transforms meet on the same axis, including after orientation into town space.
function hinge(upper: Affine, pivot: Vec3, bend: number): Affine {
  if (Math.abs(bend) < 1e-5) return upper;
  const at = (angle: number) => compose(upper, turned(rotX(angle), pivot, ZERO));
  upper.joint = { height: pivot[1], middle: at(bend / 2), lower: at(bend) };
  return upper;
}

function arm(body: Affine, side: 0 | 1, pitch: number, curl: number, inward = 0): Affine {
  const pivot = ARM_PIVOT[side];
  const swing = mul(rotX(pitch), rotZ(side ? -inward : inward));
  return hinge(compose(body, turned(swing, pivot, ZERO)), [pivot[0], ELBOW_Y, 0], -curl);
}

function leg(rig: Rig, side: 0 | 1, hips: Vec3, ankle: Vec3): Affine {
  // Equal thigh and shin: the knee lies on the forward side of the
  // hip-to-ankle bisector. Clamp the reach at full extension.
  const dx = ankle[0] - hips[0], dy = LEG + hips[1] - ankle[1], dz = ankle[2] - hips[2];
  if (rig.look.skirt) {
    // Only the shin is visible. Aim it from the ankle into the skirt rather
    // than drawing a folded knee through the fabric on a high step.
    const rise = dy - (HIP_Y - SHIN_TOP);
    const shin = mul(rotZ(Math.atan2(dx, rise)), rotX(-Math.atan2(dz, Math.hypot(dx, rise))));
    return turned(shin, [HIP_PIVOT[side][0], ANKLE_Y, 0], ankle);
  }
  const vertical = Math.hypot(dx, dy);
  const half = Math.acos(Math.min(1, Math.hypot(vertical, dz) / LEG));
  const pitch = -Math.atan2(dz, vertical) - half;
  const thigh = turned(mul(rotZ(Math.atan2(dx, dy)), rotX(pitch)), HIP_PIVOT[side], hips);
  return hinge(thigh, [HIP_PIVOT[side][0], KNEE_Y, 0], half * 2);
}

function step(rig: Rig, side: 0 | 1, phase: number, hips: Vec3, reach: number, lateral: number, lift: number) {
  const cycle = phase / TAU + .25 + side * .5;
  const u = (cycle - Math.floor(cycle)) * 2;
  // Cubic swing meets the straight stance track with matching velocity.
  const travel = u < 1 ? -1 - 2 * u + 4 * u * u * (3 - 2 * u) : 3 - 2 * u;
  const air = u < 1 ? Math.sin(Math.PI * u) ** 2 : 0;
  const ankle: Vec3 = [lateral * travel, lift * air, reach * travel];
  const pitch = Math.sign(reach) * air * (.16 - .28 * travel);
  const shoe = turned(rotX(pitch), [0, ANKLE_Y, 0], ankle);
  return { shoe, leg: leg(rig, side, hips, ankle) };
}

export function lowerBody(rig: Rig, hips: Vec3, phase?: number, reach = REACH, lateral = 0, lift = .078): Affine[] {
  if (phase === undefined) return [planted, planted, leg(rig, 0, hips, ZERO), leg(rig, 1, hips, ZERO)];
  const left = step(rig, 0, phase, hips, reach, lateral, lift);
  const right = step(rig, 1, phase, hips, reach, lateral, lift);
  return [left.shoe, right.shoe, left.leg, right.leg];
}

// The belt follows the pelvis. Keep trousers and skirt off the rotating chest.
export function torso(rotation: Mat, hips: Vec3): Affine {
  const chest = turned(rotation, WAIST_PIVOT, hips);
  const base = { m: I3, t: hips };
  chest.joint = { height: WAIST + .038, middle: base, lower: base };
  return chest;
}

function head(body: Affine, pitch: number, yaw = 0, roll = 0): Affine {
  return compose(body, turned(mul(rotY(yaw), mul(rotX(pitch), rotZ(roll))), HEAD_PIVOT, ZERO));
}

function pelvis(phase: number, load = 0): Vec3 {
  const swing = Math.sin(phase);
  return [.025 * Math.cos(phase), -.012 - .047 * swing * swing - load, 0];
}

// Timed anticipation, fast stroke, settling and recovery. Each beat comes
// to rest at its end, so the shoulders never reverse velocity in one frame.
export function ease(a: number, b: number, t: number): number {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

function work(rig: Rig, time: number): Affine[] {
  const p = time * .6 - Math.floor(time * .6);
  const wind = ease(.02, .54, p) - ease(.58, .77, p);
  const hit = ease(.57, .765, p) - ease(.8, 1, p);
  const brace = ease(.52, .72, p) - ease(.76, .96, p);
  const hips: Vec3 = [.015 * wind, -.021 + .014 * wind - .072 * brace, -.035 - .065 * hit];
  const lean = .16 - .25 * wind + .32 * hit;
  const body = torso(mul(rotY(.095 * wind - .045 * hit), rotX(lean)), hips);
  const pitch = -.56 - 1.51 * wind - .31 * hit;
  const curl = .44 + .04 * wind - .33 * hit;
  return [head(body, .27 - .58 * lean), body,
    arm(body, 0, pitch, curl, .54), arm(body, 1, pitch, curl, .54), ...lowerBody(rig, hips)];
}

// Shared by the skiff mesh and the hands. The shaft runs along X, so roll
// about Z dips the blade, and yaw sweeps the submerged blade astern.
export const OAR_LOCKS: [Vec3, Vec3] = [[-.46, .4, .1], [.46, .4, .1]];
export const DECK_Y = .1;
export function oarRotation(side: 0 | 1, time: number, rowing: boolean | number): Mat {
  const sign = side ? -1 : 1;
  const amount = Number(rowing);
  const sweep = -.22 + amount * (.22 - .45 * Math.sin(2.6 * time));
  const dip = .22 + amount * (.17 + .23 * Math.cos(2.6 * time));
  return mul(rotY(sign * sweep), rotZ(sign * dip));
}

export function rowingPose(rig: Rig, time: number, seated = 1): Affine[] {
  const scale = rig.look.scale;
  // Seat the pelvis on the aft thwart and brace both shoes on the floorboards.
  const hips: Vec3 = [0, -.024 + seated * (.2075 / scale + .108 - HIP_Y), -.32 * seated / scale];
  const lean = seated * (.87 + .096 * Math.sin(2.6 * time) - .095 * Math.cos(2.6 * time));
  const body = torso(rotX(lean), hips);
  if (rig.look.skirt) body.joint!.lower = turned(rotX(-1.45 * seated), WAIST_PIVOT, hips);
  const reach = (side: 0 | 1) => {
    const lock = OAR_LOCKS[side];
    const grip = apply(oarRotation(side, time, seated), [side ? -.31 : .31, 0, 0]);
    const pivot = ARM_PIVOT[side];
    const shoulder = apply(body.m, pivot);
    const dx = (lock[0] + grip[0]) / scale - shoulder[0] - body.t[0];
    const dy = shoulder[1] + body.t[1] - (lock[1] + grip[1] - DECK_Y) / scale;
    const dz = (lock[2] + grip[2]) / scale - shoulder[2] - body.t[2];
    // Two-link inverse kinematics in the plane of the shoulder and grip.
    const upper = SHOULDER_Y - ELBOW_Y, lower = ARM_LEN * (1 - .1 * rig.look.childness) - upper;
    const curl = Math.acos(Math.max(-1, Math.min(1, (dx * dx + dy * dy + dz * dz - upper * upper - lower * lower) / (2 * upper * lower))));
    const pitch = Math.atan2(lower * Math.sin(curl), upper + lower * Math.cos(curl)) - Math.atan2(dz, Math.hypot(dx, dy));
    const rotation = mul(rotZ(Math.atan2(dx, dy)), rotX(pitch));
    const offset: Vec3 = [0, shoulder[1] + body.t[1] - pivot[1], shoulder[2] + body.t[2]];
    return hinge(turned(rotation, pivot, offset), [pivot[0], ELBOW_Y, 0], -curl);
  };
  const ankle: Vec3 = [0, 0, .12 * seated / scale];
  const shoe = turned(I3, ZERO, ankle);
  return [head(body, .08 - lean), body, reach(0), reach(1), shoe, shoe, leg(rig, 0, hips, ankle), leg(rig, 1, hips, ankle)];
}

export function poseOf(rig: Rig, action: Action, time: number, walking = true): Affine[] {
  const breath = Math.sin(TAU * time / 3);
  if (action === "sleep") {
    const down: Affine = { m: rotX(-Math.PI / 2), t: [0, -rig.minZ, rig.top / 2] };
    const curl = .56 + .045 * breath;
    return [planted, planted, arm(planted, 0, -.16, curl, .1), arm(planted, 1, -.16, curl, .1), planted, planted, planted, planted].map(p => compose(down, p));
  }
  if (action === "work") return work(rig, time);
  if (action === "idle" || (action === "walk" && !walking)) {
    const shift = Math.sin(.94 * time);
    const hips: Vec3 = [.028 * shift, -.005 * (1 - Math.cos(TAU * time / 3)), 0];
    const body = torso(mul(rotZ(.031 * shift), rotX(.014 * breath)), hips);
    const glance = .29 * Math.sin(.67 * time) + .1 * Math.sin(1.43 * time);
    const sway = .046 * Math.sin(1.3 * time);
    return [head(body, .04 * Math.sin(.81 * time), glance, -.022 * shift), body,
      arm(body, 0, .13 + sway, .29, -.045), arm(body, 1, .13 - sway, .29, -.045), ...lowerBody(rig, hips)];
  }
  if (action === "row") return rowingPose(rig, time);

  const phase = TAU * WALK_HZ * time;
  const swing = walking ? Math.sin(phase) : 0;
  const sway = walking ? Math.cos(phase) : 0;
  const hips: Vec3 = walking ? pelvis(phase, action === "carry" ? .011 : 0) : [0, -.016 + .004 * breath, 0];
  const legs = lowerBody(rig, hips, walking ? phase : undefined);
  if (action === "carry") {
    // Props use the chest transform too. Brace both forearms in that frame.
    const body = torso(mul(rotZ(.019 * sway), rotX(-.052)), hips);
    return [head(body, .16 + .018 * swing), body,
      arm(body, 0, -.92, .54, .23), arm(body, 1, -.92, .54, .23), ...legs];
  }
  if (action === "pull") {
    const body = torso(mul(rotZ(.022 * sway), rotX(.19)), hips);
    return [head(body, -.09), body,
      arm(body, 0, .89, .14), arm(body, 1, .89, .14), ...legs];
  }
  const twist = -.115 * swing;
  const body = torso(mul(rotY(twist), mul(rotZ(.045 * sway), rotX(.058))), hips);
  const reach = .41 * Math.sin(phase - .16);
  return [head(body, -.041 + .018 * swing * swing, -.82 * twist, -.036 * sway), body,
    arm(body, 0, .13 + reach, .42 - .19 * swing, -.049),
    arm(body, 1, .13 - reach, .42 + .19 * swing, -.049), ...legs];
}

export function firstPersonPose(rig: Rig, input: FirstPersonBodyInput): Affine[] {
  const { moving, sprinting, walkPhase: phase, forwardDir, strafeDir } = input;
  const hips: Vec3 = moving ? pelvis(phase) : [0, -.009 + .005 * Math.sin(TAU * input.time / 3), 0];
  const stride = sprinting ? .265 : .225;
  const dir = forwardDir < -.1 ? -1 : 1;
  const forward = Math.abs(forwardDir) < .1 && strafeDir ? 0 : dir * stride;
  const legs = lowerBody(rig, hips, moving ? phase : undefined, forward, .064 * strafeDir, sprinting ? .145 : .105);
  const sw = moving ? dir * Math.sin(phase) : 0;
  const body = torso(mul(rotY(-.075 * sw), rotX(sprinting ? .105 : .026)), hips);
  const swing = input.working ? 0 : sw * (sprinting ? .66 : .49);
  const pitch = input.working ? -1.12 + .51 * Math.sin(input.workPhase) : sprinting ? -.29 : -.14;
  const curl = input.working ? .56 : sprinting ? 1.08 : .48;
  const inward = input.working ? .24 : .06;
  return [planted, body, arm(body, 0, pitch + swing, curl, inward),
    arm(body, 1, pitch - swing, curl, inward), ...legs];
}
