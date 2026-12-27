import { AnimalSculpt } from "./animalSculpt";
import { Mesh, rgb, type RGB } from "./modelGeometry";
import type { Look, Rig, VillagerDetail } from "./villagerModel";

// Rest pose in metres, facing +z. The animated pivots use these same landmarks.
export const HEAD_Y = 1.6;
export const SHOULDER_Y = 1.3;
export const SHOULDER_X = 0.25;
export const HIP_Y = 0.72;
export const HIP_X = 0.1;
export const ANKLE_Y = 0.07;
export const ARM_LEN = 0.36;
export const ELBOW_Y = 1.125;
export const KNEE_Y = (HIP_Y + ANKLE_Y) / 2;
export const SHIN_TOP = .51;
export const WAIST = 0.8;
const EYE = rgb("#302521");
const BRASS = rgb("#c49651");
const LEATHER = rgb("#58412b");

type Profile = readonly (readonly [height: number, width: number, depth: number, forward?: number, lateral?: number])[];

// Use the same elliptical sections, blended normals and flat end caps as wildlife.
// Sculpt coordinates are forward, right, up. Convert to the rig's axes once on packing.
class Figure {
  private readonly mesh = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 1, wid: 1 });
  private readonly sculpt = new AnimalSculpt(this.mesh, 0);
  private readonly parts: Rig["parts"] = [];
  readonly sides: number;
  readonly small: number;

  constructor(readonly detail: VillagerDetail) {
    this.sides = [4, 6, 12][detail];
    this.small = [4, 5, 8][detail];
  }

  part(draw: () => void) {
    const start = this.mesh.m.indices.length;
    draw();
    this.parts.push({ start, count: this.mesh.m.indices.length - start });
  }

  shape(rows: Profile, colour: RGB, sides = this.sides, x = 0) {
    this.sculpt.leg(rows.map(([y, w, d, z = 0, dx = 0]) => [z, x + dx, y, d, w]), colour, sides);
  }

  ball(x: number, y: number, z: number, w: number, h: number, d: number, colour: RGB, sides = this.small) {
    const sections = this.detail === 2 && sides > 6 ? [[-1, 0], [-.67, .74], [0, 1], [.67, .74], [1, 0]]
      : this.detail ? [[-1, 0], [-.5, .87], [.5, .87], [1, 0]] : [[-1, 0], [0, 1], [1, 0]];
    this.shape(sections.map(([a, r]) => [y + h * a, w * r, d * r, z]), colour, sides, x);
  }

  pack(look: Look): Rig {
    const { indices, positions: p, normals: n, colors: c } = this.mesh.m;
    const data = new Float32Array(indices.length * 9);
    let top = -Infinity, minZ = Infinity, at = 0;
    for (const index of indices) {
      const i = index * 3;
      data[at++] = p[i + 1];
      data[at++] = p[i + 2];
      data[at++] = p[i];
      data[at++] = n[i + 1];
      data[at++] = n[i + 2];
      data[at++] = n[i];
      data[at++] = c[i];
      data[at++] = c[i + 1];
      data[at++] = c[i + 2];
      top = Math.max(top, p[i + 2]);
      minZ = Math.min(minZ, p[i]);
    }
    return { look, data, vertices: indices.length, parts: this.parts, top, minZ };
  }
}

function head(f: Figure, look: Look, scale: number) {
  const { hair, hairStyle, skin, hat, hatColour } = look;
  const close = f.detail === 2;
  const shape = (rows: Profile, colour: RGB, sides = f.sides) =>
    f.shape(rows.map(([y, w, d, z = 0]) => [HEAD_Y + y * scale, w * scale, d * scale, z * scale]), colour, sides);
  const ball = (x: number, y: number, z: number, w: number, h: number, d: number, colour: RGB, sides = f.small) =>
    f.ball(x * scale, HEAD_Y + y * scale, z * scale, w * scale, h * scale, d * scale, colour, sides);

  if (close) {
    // A small chin, full cheeks and a forehead that retreats into the hairline.
    shape([[-.139, .042, .057, .025], [-.108, .085, .094, .018], [-.052, .114, .119, .006],
      [.015, .118, .124], [.081, .101, .108, -.004], [.12, .062, .069], [.135, 0, 0]], skin);
    for (const side of [-1, 1]) {
      ball(side * .115, -.033, -.003, .021, .034, .024, skin, 6);
      ball(side * .047, -.018, .113, .013, .017, .009, EYE, 6);
    }
    ball(0, -.048, .123, .019, .025, .02, skin, 6);
  } else {
    ball(0, 0, 0, .123, .135, .125, skin, f.sides);
  }

  const scarf = hat === "scarf";
  const covered = hat === "cloth" || scarf;
  const crown = covered ? hatColour : hair;
  if (hairStyle !== "bald" || covered) {
    if (close) {
      shape([[.024, .128, .137, -.005], [.062, .13, .135, -.009],
        [.118, .102, .109, -.016], [.149, .055, .061, -.018], [.157, 0, 0, -.017]], crown);
      // The nape wraps round behind the ears, leaving the cheeks clear.
      shape([[-.105, .078, .042, -.067], [-.028, .122, .089, -.051],
        [.045, .129, .103, -.04], [.09, .106, .09, -.035]], crown);
      if (!covered) {
        for (const side of [-1, 1]) ball(side * .107, .016, .044, .017, .043, .033, hair, 6);
      }
    } else shape([[.015, .133, .14, -.006], [.106, .109, .112, -.01], [.157, 0, 0]], crown);
  }
  if (hairStyle === "long" || scarf) {
    shape([[-.253, .095, .041, -.114], [-.115, .127, .06, -.105], [.048, .12, .064, -.078]], scarf ? crown : hair);
  }
  if (hairStyle === "bun" && hat === "none") ball(0, .115, -.112, .072, .077, .073, hair);
  if (look.beard) {
    shape([[-.184, .039, .035, .071], [-.142, .078, .071, .06],
      [-.083, .105, .089, .051], [-.064, .101, .08, .045]], hair, f.small);
  }

  if (hat === "brim" || hat === "helmet") {
    const fire = hat === "helmet";
    const brim = fire ? .184 : .24;
    shape([[.055, brim, brim], [.074, brim * .97, brim * .97]], hatColour);
    shape([[.071, .147, .155], [.144, .126, .129], [fire ? .198 : .18, .066, .068]], hatColour);
    if (fire) ball(0, .177, 0, .034, .051, .133, LEATHER);
    else if (close) shape([[.075, .15, .158], [.098, .144, .152]], look.belt);
  }
}

function torso(f: Figure, look: Look, scale: number) {
  const close = f.detail === 2;
  const woman = look.sex === "f" && look.childness < .4;
  const body = .215 * (1 - .12 * look.childness);
  const hip = .195;
  const waist = body * (woman ? .76 : .84);
  const neck = .066 * scale;
  if (look.skirt) {
    f.shape([[.30, body * 1.32, .254], [.59, body * 1.1, .201], [WAIST, waist, .139]], look.skirt);
    if (close) f.shape([[.303, body * 1.33, .256], [.329, body * 1.31, .251]], look.belt);
  } else {
    f.shape([[HIP_Y - .084, hip * .67, .105], [.703, hip, .148], [WAIST, waist, .139]], look.trousers);
  }
  f.shape(close ? [
    [WAIST, waist, .139], [.879, waist * 1.03, .14], [1.01, waist, .134],
    [1.18, body, .167, .008], [1.295, .234, .158],
    [1.365, .205, .127], [1.409, body * .54, .092], [1.42, neck, neck],
  ] : [[WAIST, waist, .139], [1.32, .244, .16], [1.42, neck, neck]], look.shirt);
  f.shape([[1.414, neck, neck], [1.516, neck * .92, neck * .92]], look.skin, f.small);
  if (f.detail || look.hat === "helmet") {
    f.shape([[WAIST - .028, waist + .014, .151], [WAIST + .031, waist + .009, .148]], look.belt);
  }
  if (close) {
    f.shape([[1.405, neck + .027, neck + .024], [1.44, neck + .012, neck + .011]], look.shirt);
    f.shape([[.782, .036, .01, .147], [.823, .036, .01, .147]], BRASS, 6);
    const button = look.hat === "helmet" ? BRASS : look.belt;
    for (const [y, z] of [[1.207, .171], [1.286, .159], [1.36, .129]]) {
      f.ball(0, y, z, .011, .012, .008, button, 5);
    }
  }
}

function arm(f: Figure, look: Look, x: number, limb: number) {
  const hand = SHOULDER_Y - ARM_LEN * limb;
  const cuff = hand + .036;
  const inward = -Math.sign(x);
  f.shape(f.detail === 2 ? [
    [cuff, .051, .053], [cuff + .043, .052, .054], [cuff + .057, .065, .067], [ELBOW_Y, .068, .069, -.009],
    [1.245, .079, .091, 0, inward * .01], [SHOULDER_Y, .086, .094, 0, inward * .024],
    [1.348, .071, .077, 0, inward * .043], [1.375, .029, .042, 0, inward * .072],
  ] : [[cuff, .052, .052], [ELBOW_Y, .067, .07], [1.29, .094, .087, 0, inward * .025], [1.37, 0, 0, 0, inward * .071]], look.shirt, f.small, x);
  f.ball(x, hand, 0, .051 * limb, .073 * limb, .059 * limb, look.skin, f.detail === 2 ? 6 : f.small);
}

function leg(f: Figure, look: Look, x: number, limb: number) {
  const hem = .062 * limb;
  // Stop inside the skirt so a swinging thigh never pokes through the waist.
  const top = look.skirt ? SHIN_TOP : HIP_Y + .024;
  const width = look.skirt ? .074 : .089;
  f.shape(f.detail === 2 ? [
    [ANKLE_Y, hem, hem], [.215, .069, .074, -.006], [KNEE_Y, .074, .078, .008],
    [top - (look.skirt ? .04 : .079), width, width * 1.08], [top, width * .74, width * .77],
  ] : [[ANKLE_Y, hem, hem], [KNEE_Y, .074, .076], [top, width, width * 1.08]], look.trousers, f.small, x);
}

function shoe(f: Figure, look: Look, x: number, limb: number) {
  const w = .069 * limb;
  f.shape(f.detail === 2 ? [
    [0, w * .89, .115, .039], [.026, w, .127, .043],
    [.066, w, .118, .038], [.101, w * .96, .081, .006], [.142, w * .94, .071],
  ] : [[0, w, .114, .039], [.064, w, .117, .041], [.122, w * .91, .073]], look.shoes, f.small, x);
}

export function buildRig(look: Look, detail: VillagerDetail = 2): Rig {
  const f = new Figure(detail);
  const scale = 1 + .25 * look.childness;
  const limb = 1 - .1 * look.childness;
  // PART order. Keep the shoes independent so they can plant as the leg swings.
  f.part(() => head(f, look, scale));
  f.part(() => torso(f, look, scale));
  for (const x of [-SHOULDER_X, SHOULDER_X]) f.part(() => arm(f, look, x, limb));
  for (const x of [-HIP_X, HIP_X]) f.part(() => shoe(f, look, x, limb));
  for (const x of [-HIP_X, HIP_X]) f.part(() => leg(f, look, x, limb));
  return f.pack(look);
}
