import { ADULT_MIN } from "../sim/people";
import { rgb, rng, type RGB } from "./modelGeometry";
import { ARM_LEN, SHOULDER_Y } from "./villagerSculpt";
import { apply, ARM_PIVOT, compose, ease, HEAD_PIVOT, mul, poseOf, rotX, rotY, rotZ, torso, turned, ZERO } from "./villagerMotion";
import { lowerBody } from "./villagerMotion";
export { firstPersonPose, mul, orient, poseOf, rotX, rotY, rotZ, walkTime, type FirstPersonBodyInput } from "./villagerMotion";
export { buildRig, HEAD_Y } from "./villagerSculpt";

// Figure metres, feet on y = 0, facing +z.
export type Vec3 = [number, number, number];
export type Action = "idle" | "walk" | "work" | "carry" | "sleep" | "row" | "pull";
export const ACTIONS: readonly Action[] = ["idle", "walk", "work", "carry", "sleep", "row", "pull"];
export type Sex = "m" | "f";
export type HairStyle = "bald" | "cap" | "long" | "bun";
export type Hat = "none" | "brim" | "cloth" | "scarf" | "helmet"; // a brimmed straw hat, a cloth cap, a headscarf

export interface Look {
  sex: Sex;
  age: number; // years
  stature: number; // m
  scale: number; // figure metres -> the villager's stature
  childness: number; // 0 for a grown-up .. 1 for a newborn: a big head and short limbs
  skin: RGB;
  hair: RGB;
  hairStyle: HairStyle;
  beard: boolean;
  shirt: RGB;
  trousers: RGB;
  skirt: RGB | null;
  shoes: RGB;
  hat: Hat;
  hatColour: RGB;
  belt: RGB;
}

export const PART = { head: 0, torso: 1, armL: 2, armR: 3, footL: 4, footR: 5, legL: 6, legR: 7 } as const;

export interface Rig {
  look: Look;
  data: Float32Array; // 9 floats per vertex: position, normal, colour (figure metres, display colour like the town's)
  vertices: number;
  parts: { start: number; count: number }[]; // indexed by PART, in vertices
  top: number; // highest point, figure metres
  minZ: number; // rearmost point: where the figure touches the ground once it lies down
}

export type Mat = number[]; // row-major 3x3 rotation
export interface Affine {
  m: Mat;
  t: Vec3; // v -> m v + t
  joint?: { height: number; middle: Affine; lower: Affine };
}

const REF_STATURE = 1.74; // m, the figure's standing height at scale 1
export const FP_EYE_Y = 1.56;
export const FP_EYE_FORWARD = 0.09;
const SKIN = ["#f1d2b3", "#e0b48c", "#c68e5e", "#9c6a43", "#6e4a2e"].map(rgb);
const HAIR = ["#2b1d14", "#4a3424", "#7a5635", "#b8925a", "#d9c28a"].map(rgb);
const GREY = ["#8d8d8a", "#c9c5bd", "#e5e2da"].map(rgb);
const SHIRT = ["#8c6e4a", "#5f7a5a", "#7b5a6e", "#a7a08f", "#6d7f8f", "#9a5b3e", "#c2b48f", "#4f5d6b"].map(rgb);
const TROUSERS = ["#4e4439", "#3d4a58", "#6a5a3e", "#5b4a3a", "#2f3a33"].map(rgb);
const SKIRT = ["#7a4b35", "#4f5d6b", "#8a6a3d", "#6e5a6e", "#5a6a4a"].map(rgb);
const SHOES = ["#3b2b20", "#2d2a26", "#5a4632"].map(rgb);
const STRAW = ["#d8c27a", "#c9ad63", "#e0cf98"].map(rgb);
const BELT = ["#3a2a1c", "#5b4630", "#2b2622"].map(rgb);
const MALE_HAIR: HairStyle[] = ["cap", "cap", "bald"];
const FEMALE_HAIR: HairStyle[] = ["long", "bun", "cap"];

// The look of the resident with this seed at this age (and sex, when it is known: the preview draws one at random).
// Every draw happens in the same order whatever the age, so a growing child keeps their colours and hair.
export function villagerLook(seed: number, age: number, known?: Sex, firefighter = false): Look {
  const rand = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
  const drawn: Sex = rand() < 0.5 ? "m" : "f";
  const sex = known ?? drawn;
  const build = 0.94 + 0.12 * rand();
  const skin = pick(SKIN);
  const brown = pick(HAIR);
  const silver = pick(GREY);
  const greying = rand() < 0.6;
  const hairStyle = pick(sex === "f" ? FEMALE_HAIR : MALE_HAIR);
  const beardRoll = rand();
  const shirt = pick(SHIRT);
  const trousers = pick(TROUSERS);
  const skirtRoll = rand();
  const skirt = pick(SKIRT);
  const shoes = pick(SHOES);
  // Later draws go last, so the looks drawn before them stay as they were.
  const hatRoll = rand();
  const straw = pick(STRAW);
  const cloth = pick(SKIRT);
  const belt = pick(BELT);
  const hat: Hat = age < 8 ? "none" : sex === "m" ? (hatRoll < 0.25 ? "brim" : hatRoll < 0.42 ? "cloth" : "none") : hatRoll < 0.32 ? "scarf" : hatRoll < 0.44 ? "brim" : "none";

  const grown = Math.min(1, age / ADULT_MIN);
  const elder = age > 60 ? Math.max(0.9, 1 - 0.005 * (age - 60)) : 1;
  const stature = (sex === "m" ? 1.74 : 1.62) * build * (0.35 + 0.65 * grown) * elder;
  return {
    sex,
    age,
    stature,
    scale: stature / REF_STATURE,
    childness: 1 - grown,
    skin,
    hair: age > 55 && greying ? silver : brown,
    hairStyle,
    beard: sex === "m" && age >= ADULT_MIN && beardRoll < 0.55,
    shirt,
    trousers,
    skirt: sex === "f" && age >= 6 && skirtRoll < 0.7 ? skirt : null,
    shoes,
    hat,
    hatColour: hat === "brim" ? straw : cloth,
    belt,
    ...(firefighter ? {
      shirt: rgb("#9d3e2e"), trousers: rgb("#3b3834"), skirt: null, shoes: rgb("#322820"),
      hat: "helmet" as const, hatColour: rgb("#b69354"), belt: rgb("#d1a96b"),
    } : {}),
  };
}

// Props use two levels. Residents add a third for close views and first person.
export type Detail = 0 | 1;
export type VillagerDetail = Detail | 2;

export type BucketStage = "fill" | "carry" | "throw" | "return";

// A bucket swings around the midpoint of the two hands. The shoulder rig
// bends with the upper body, keeping both hands on the rim through the cast.
function bucketGesture(stage: BucketStage, p: number, hips: Vec3) {
  const dip = stage === "fill" ? ease(0, 0.33, p) - ease(0.47, 0.84, p) : 0;
  const windup = stage === "throw" ? ease(0, 0.18, p) - ease(0.18, 0.37, p) : 0;
  const cast = stage === "throw" ? ease(0.19, 0.42, p) - ease(0.53, 0.84, p) : 0;
  const tilt = stage === "throw" ? ease(0.31, 0.49, p) - ease(0.62, 0.82, p) : 0;
  const empty = stage === "return" ? 1 : stage === "fill" ? 1 - ease(0, 0.3, p)
    : stage === "throw" ? ease(0.65, 0.86, p) : 0;
  const lean = 0.72 * dip + 0.26 * cast - 0.14 * windup;
  const body = torso(rotX(lean), hips);
  const arm = -1.2 + 0.18 * empty + 0.38 * windup - 1.29 * cast;
  const tiltAngle = -0.56 * dip - 0.15 * windup + 1.32 * tilt + 0.12 * empty;
  const reach = ARM_LEN * Math.cos(0.26);
  const hands: Vec3 = [0, SHOULDER_Y - reach * Math.cos(arm), -reach * Math.sin(arm)];
  const centre: Vec3 = [0, 1.15, 0.33];
  const bucket = compose(body, turned(rotX(tiltAngle - lean), centre, [0, hands[1] - centre[1], hands[2] - centre[2]]));
  return { body, arm, bucket, lean };
}

// The last transform is the pail. orient() rotates it together with the rig;
// writeVillager() visits only the original eight body parts.
export function bucketPose(rig: Rig, stage: BucketStage, progress: number, time: number): Affine[] {
  const walking = stage === "carry" || stage === "return";
  const parts = poseOf(rig, walking ? "carry" : "idle", walking ? time : 0);
  const { body, arm, bucket, lean } = bucketGesture(stage, progress, parts[PART.torso].joint?.lower.t ?? ZERO);
  parts[PART.torso] = body;
  parts[PART.head] = compose(body, turned(rotX(-0.45 * lean), HEAD_PIVOT, ZERO));
  parts[PART.armL] = compose(body, turned(mul(rotX(arm), rotZ(0.26)), ARM_PIVOT[0], ZERO));
  parts[PART.armR] = compose(body, turned(mul(rotX(arm), rotZ(-0.26)), ARM_PIVOT[1], ZERO));
  parts.push(bucket);
  return parts;
}

function lip(transform: Affine): Vec3 {
  const p = apply(transform.m, [0, 1.29, 0.48]);
  return [p[0] + transform.t[0], p[1] + transform.t[1], p[2] + transform.t[2]];
}
const castLip = lip(bucketGesture("throw", 0.46, ZERO).bucket);

export function bucketLip(transform: Affine, at: Vec3, scale: number): Vec3 {
  const p = lip(transform);
  return [at[0] + scale * p[0], at[1] + scale * p[1], at[2] + scale * p[2]];
}

export function bucketRelease(at: Vec3, dir: [number, number], scale: number): Vec3 {
  return [at[0] + scale * dir[0] * castLip[2], at[1] + scale * dir[1] * castLip[2], at[2] + scale * castLip[1]];
}

// Two-handed felling axe chop: torso twists into a backswing, snaps forward on impact,
// and holds briefly before recovering. The last transform drives the axe prop.
export function chopPose(rig: Rig, phase: number): Affine[] {
  const p = phase - Math.floor(phase);
  const wind = ease(0.04, 0.50, p) - ease(0.52, 0.69, p);
  const strike = ease(0.50, 0.71, p) - ease(0.77, 0.98, p);
  const brace = ease(0.46, 0.72, p) - ease(0.78, 0.98, p);
  const hips: Vec3 = [0.025 * wind - 0.012 * strike, -0.022 + 0.012 * wind - 0.088 * brace, -0.025 - 0.045 * strike];
  const lean = 0.12 - 0.16 * wind + 0.34 * strike;
  const twist = 0.32 * wind - 0.18 * strike;
  const body = torso(mul(rotY(twist), rotX(lean)), hips);
  const armPitch = -1.02 - 1.48 * wind - 0.18 * strike;
  const inward = 0.42 + 0.10 * strike;
  const reach = ARM_LEN * Math.cos(inward);
  const hands: Vec3 = [0, SHOULDER_Y - reach * Math.cos(armPitch), -reach * Math.sin(armPitch)];
  const centre: Vec3 = [0, 1.15, 0.33];
  const axeRot = mul(rotZ(-0.20 * wind + 0.06 * strike), rotX(-0.92 * wind + 1.02 * strike));
  const axe = compose(body, turned(axeRot, centre, [0, hands[1] - centre[1], hands[2] - centre[2]]));
  const head = compose(body, turned(mul(rotY(-0.5 * twist), rotX(0.22 - 0.48 * lean)), HEAD_PIVOT, ZERO));
  const armL = compose(body, turned(mul(rotX(armPitch), rotZ(inward)), ARM_PIVOT[0], ZERO));
  const armR = compose(body, turned(mul(rotX(armPitch), rotZ(-inward)), ARM_PIVOT[1], ZERO));
  return [head, body, armL, armR, ...lowerBody(rig, hips), axe];
}

// Walking or standing ready with the felling axe carried at the right side.
export function carryAxePose(rig: Rig, time: number, walking = true): Affine[] {
  const parts = poseOf(rig, walking ? "walk" : "idle", time, walking);
  const armR = parts[PART.armR];
  const forearm = armR.joint ? armR.joint.lower : armR;
  // Rest the axe haft near the right hand, blade tilted forward and slightly down.
  const grip: Vec3 = [0, 1.15, 0.33];
  const hand: Vec3 = [0.25, 0.94, 0.08];
  const axe = compose(forearm, turned(rotX(1.18), grip, [hand[0] - grip[0], hand[1] - grip[1], hand[2] - grip[2]]));
  parts.push(axe);
  return parts;
}

// Crouching planting cycle: digs a shallow hole (0..0.48), sets a sapling and tamps soil (0.48..0.85),
// then stands back up (0.85..1). The last transform drives the spade (first half) or sapling (second half).
export function plantPose(rig: Rig, phase: number): Affine[] {
  const p = Math.max(0, Math.min(1, phase));
  const crouch = ease(0.03, 0.19, p) - ease(0.83, 0.99, p);
  const dig = ease(0.18, 0.34, p) - ease(0.37, 0.49, p);
  const tamp = ease(0.50, 0.64, p) - ease(0.73, 0.85, p);
  const hips: Vec3 = [0, -0.25 * crouch - 0.04 * dig - 0.02 * tamp, -0.03 * crouch];
  const lean = 0.66 * crouch + 0.14 * dig + 0.10 * tamp;
  const body = torso(rotX(lean), hips);
  const armPitch = -0.58 * crouch - 0.42 * dig - 0.24 * tamp;
  const inward = 0.34 * crouch;
  const reach = ARM_LEN * Math.cos(inward);
  const hands: Vec3 = [0, SHOULDER_Y - reach * Math.cos(armPitch), -reach * Math.sin(armPitch)];
  const centre: Vec3 = [0, 1.15, 0.33];
  const propTilt = p < 0.48 ? -0.35 * crouch + 0.28 * dig : -lean * 0.85;
  const prop = compose(body, turned(rotX(propTilt), centre, [0, hands[1] - centre[1], hands[2] - centre[2]]));
  const head = compose(body, turned(rotX(0.32 * crouch - 0.28 * lean), HEAD_PIVOT, ZERO));
  const armL = compose(body, turned(mul(rotX(armPitch), rotZ(inward)), ARM_PIVOT[0], ZERO));
  const armR = compose(body, turned(mul(rotX(armPitch), rotZ(-inward)), ARM_PIVOT[1], ZERO));
  return [head, body, armL, armR, ...lowerBody(rig, hips), prop];
}

/** World-space position of the felling axe's cutting edge from its oriented prop transform. */
export function axeBladeWorld(transform: Affine, at: Vec3, scale: number): Vec3 {
  const p = apply(transform.m, [0, 1.53, 0.69]);
  return [at[0] + scale * (p[0] + transform.t[0]), at[1] + scale * (p[1] + transform.t[1]), at[2] + scale * (p[2] + transform.t[2])];
}

export function firstPersonEyeOffset(scale: number, elevationDeg: number): { forward: number; height: number } {
  const downRad = (Math.max(0, -elevationDeg) * Math.PI) / 180;
  return {
    forward: (FP_EYE_FORWARD + 0.05 * Math.sin(downRad)) * scale,
    height: (FP_EYE_Y - 0.035 * (1 - Math.cos(downRad))) * scale,
  };
}

// Writes the figure's vertices at `origin` (metres) into `out` from float index `at`. Returns the next index.
export function writeVillager(rig: Rig, pose: Affine[], origin: Vec3, out: Float32Array, at: number, skipParts = 0): number {
  const s = rig.look.scale;
  const d = rig.data;
  let o = at;
  for (let k = 0; k < rig.parts.length; k++) {
    if ((skipParts & (1 << k)) !== 0) continue;
    const upper = pose[k];
    const joint = upper.joint;
    const { start, count } = rig.parts[k];
    for (let i = start * 9, end = (start + count) * 9; i < end; i += 9) {
      const x = d[i], y = d[i + 1], z = d[i + 2];
      // Each cross section uses one rigid rotation, keeping normals unit and seams closed.
      const { m, t } = !joint || y > joint.height + .01 ? upper : y < joint.height - .01 ? joint.lower : joint.middle;
      out[o] = s * (m[0] * x + m[1] * y + m[2] * z + t[0]) + origin[0];
      out[o + 1] = s * (m[3] * x + m[4] * y + m[5] * z + t[1]) + origin[1];
      out[o + 2] = s * (m[6] * x + m[7] * y + m[8] * z + t[2]) + origin[2];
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
