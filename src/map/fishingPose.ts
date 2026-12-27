import type { Affine, Rig, Vec3 } from "./villagerModel";
import { ARM_PIVOT, HEAD_PIVOT, ZERO, compose, ease, lowerBody, mul, rotX, rotZ, torso, turned } from "./villagerMotion";
import { ARM_LEN, SHOULDER_X, SHOULDER_Y } from "./villagerSculpt";

export type FishingGesture = "cast" | "wait" | "reel" | "land" | "unload";
export const CAST_DISTANCE = 3.8;

const bite = (p: number) => ease(.77, .81, p) - ease(.81, .86, p) + ease(.9, .97, p);
const wave = (p: number) => Math.sin(4 * Math.PI * p);

// Figure coordinates, y up. The ninth transform is the midpoint between the
// palms, with +z along the rod. Flex is applied beyond this rigid grip.
export function fishingPose(rig: Rig, gesture: FishingGesture, progress: number, stride?: Affine[]): Affine[] {
  const p = Math.min(1, Math.max(0, progress));
  const wind = gesture === "cast" ? ease(0, .35, p) - ease(.36, .62, p) : 0;
  const snap = gesture === "cast" ? ease(.36, .61, p) - ease(.62, .94, p) : 0;
  const tug = gesture === "wait" ? bite(p) : gesture === "reel" ? 1 - ease(0, .16, p) : 0;
  const breathe = gesture === "wait" ? wave(p) : 0;
  const lift = gesture === "reel" ? ease(0, .22, p) - .14 * wave(p) : gesture === "land" ? 1 - ease(.2, 1, p) : 0;
  const stoop = gesture === "land" ? ease(.35, 1, p) : 0;
  const unload = gesture === "unload" ? ease(0, .55, p) - ease(.62, 1, p) : 0;
  const hips: Vec3 = [0, -.024 - .05 * snap - .13 * stoop - .23 * unload, -.035 - .08 * unload];
  const lean = gesture === "unload" ? -.052 + .99 * unload
    : .09 - .23 * wind + .19 * snap + .05 * tug - .2 * lift + .37 * stoop + .012 * breathe;
  const body = stride?.[1] ?? torso(rotX(lean), hips);
  const head = compose(body, turned(rotX(.25 - .7 * lean - .15 * wind + .14 * stoop), HEAD_PIVOT, ZERO));
  const pitch = gesture === "unload" ? -1.2 : -1.28 - .99 * wind - .4 * snap + .08 * tug - .49 * lift + .63 * stoop;
  const length = ARM_LEN * (1 - .1 * rig.look.childness);
  const inward = gesture === "unload" ? .23 : Math.asin((SHOULDER_X - .035) / length);
  const arm = (i: 0 | 1) => compose(body, turned(mul(rotX(pitch), rotZ(i ? -inward : inward)), ARM_PIVOT[i], ZERO));
  const reach = length * Math.cos(inward);
  const elevation = stride ? .94 : .27 + 1.60 * wind - .27 * snap - .08 * tug + .87 * lift + .02 * breathe + .9 * stoop;
  const grip = compose(body, {
    m: rotX(-elevation - lean),
    t: [0, SHOULDER_Y - reach * Math.cos(pitch), -reach * Math.sin(pitch)],
  });
  return [stride?.[0] ?? head, body, arm(0), arm(1), ...(stride?.slice(4) ?? lowerBody(rig, hips)), grip];
}

const SIDES = 6;
const ROD = 6;
const LINE = 4;
export const TACKLE_VERTICES = (1 + ROD + LINE + 2 + 4) * SIDES * 6;

// Sweep tapered sections in the vertical casting plane. Coordinates here are
// distance ahead of the feet, absolute height, radius and optional lateral radius.
type Section = [number, number, number, number?];
const ring = Array.from({ length: SIDES }, (_, i) => {
  const a = i * Math.PI * 2 / SIDES;
  return [Math.cos(a), Math.sin(a)];
});

export function writeTackle(
  pose: Affine[], scale: number, origin: Vec3, dir: [number, number],
  gesture: FishingGesture, progress: number, waterZ: number, out: Float32Array, at: number,
): number {
  if (gesture === "unload") return at;
  const p = Math.min(1, Math.max(0, progress));
  const [dx, dy] = dir;
  let o = at;
  function segment(a: Section, b: Section, colour: Vec3) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-6) return;
    const forward = (b[0] - a[0]) / length, up = (b[1] - a[1]) / length;
    const vertex = (s: Section, j: number) => {
      const [c, h] = ring[j];
      const f = s[0] - up * h * s[2], side = c * (s[3] ?? s[2]);
      out[o++] = origin[0] + dx * f - dy * side;
      out[o++] = origin[1] + dy * f + dx * side;
      out[o++] = s[1] + forward * h * s[2];
      out[o++] = -dy * c - dx * up * h;
      out[o++] = dx * c - dy * up * h;
      out[o++] = forward * h;
      out[o++] = colour[0];
      out[o++] = colour[1];
      out[o++] = colour[2];
    };
    for (let j = 0; j < SIDES; j++) {
      const k = (j + 1) % SIDES;
      vertex(a, j); vertex(a, k); vertex(b, j);
      vertex(b, j); vertex(a, k); vertex(b, k);
    }
  }

  const { m, t } = pose[pose.length - 1];
  // Follow the chest's slight side sway when carrying the rod on foot.
  const sideShift = scale * (-dy * t[0] + dx * t[1]);
  if (sideShift) origin = [origin[0] - dy * sideShift, origin[1] + dx * sideShift, origin[2]];
  const angle = Math.atan2(m[8], dx * m[2] + dy * m[5]);
  const grip: Section = [scale * (dx * t[0] + dy * t[1]), origin[2] + scale * t[2], .026];
  segment([grip[0] - .2 * Math.cos(angle), grip[1] - .2 * Math.sin(angle), .03], grip, [.26, .15, .08]);
  const tug = gesture === "wait" ? bite(p) : gesture === "reel" ? 1 - ease(0, .16, p) : 0;
  const pull = gesture === "reel" ? ease(0, .16, p) * (1 - ease(.68, 1, p)) : 0;
  const flex = .1 + .26 * tug + .45 * pull + (gesture === "cast" ? .28 * Math.sin(Math.PI * 2 * p) : 0);
  let tip = grip;
  for (let i = 1; i <= ROD; i++) {
    const u = i / ROD, pitch = angle - flex * u * u;
    const next: Section = [tip[0] + .42 * scale * Math.cos(pitch), tip[1] + .42 * scale * Math.sin(pitch), .026 - .017 * u];
    segment(tip, next, [.62, .4, .18]);
    tip = next;
  }

  // At rest the float is fixed to the water even when the hull bobs.
  const flight = gesture === "cast" ? ease(.42, 1, p) : 1;
  const reel = gesture === "reel" ? ease(.12, 1, p) : gesture === "land" ? 1 : 0;
  const land = gesture === "land" ? ease(0, 1, p) : 0;
  const lift = gesture === "reel" ? ease(.59, 1, p) : gesture === "land" ? 1 : 0;
  const bob = gesture === "wait" ? .025 * wave(p) : 0;
  const distance = tip[0] * (1 - flight) + flight * (CAST_DISTANCE - 2.15 * reel - 1.09 * land);
  const surface = waterZ + .06 + bob - .14 * tug;
  const height = (tip[1] - .56) * (1 - flight) + flight * (surface * (1 - lift) + (origin[2] + 1.35 - .52 * land) * lift)
    + 3.6 * flight * (1 - flight);
  let line = tip;
  for (let i = 1; i <= LINE; i++) {
    const u = i / LINE;
    const next: Section = [tip[0] + (distance - tip[0]) * u, tip[1] + (height - tip[1]) * u - .2 * (1 - pull) * u * (1 - u), .005];
    segment(line, next, [.79, .76, .64]);
    line = next;
  }
  const waist: Section = [distance, height, .06];
  segment([distance, height - .08, .01], waist, [.95, .88, .68]);
  segment(waist, [distance, height + .12, .016], [.91, .21, .08]);
  // One expanding ring on splashdown and one at the first nibble. Reuse
  // the catch's vertex allowance while the fish is below the surface.
  if (gesture === "wait" && p > 0 && p < 1 && (p < .2 || p > .8)) {
    const age = p < .2 ? p * 5 : (p - .8) * 5;
    const radius = .07 + age * .43;
    const edge = (i: number, outer: boolean) => {
      const a = i * Math.PI / 12;
      const r = radius + (outer ? .026 * (1 - age) : 0);
      out[o++] = origin[0] + dx * distance + Math.cos(a) * r;
      out[o++] = origin[1] + dy * distance + Math.sin(a) * r;
      out[o++] = waterZ + .025;
      out[o++] = 0; out[o++] = 0; out[o++] = 1;
      out[o++] = .68; out[o++] = .85; out[o++] = .86;
    };
    for (let i = 0; i < 24; i++) {
      edge(i, false); edge(i, true); edge(i + 1, true);
      edge(i, false); edge(i + 1, true); edge(i + 1, false);
    }
  } else if (lift > 0) {
    const flick = .085 * Math.sin(25 * (p + (gesture === "land" ? 1 : 0))) * lift;
    const neck: Section = [distance, height - .07, .018];
    const belly: Section = [distance + flick * .25, height - .18, .088, .053];
    const back: Section = [distance + flick * .48, height - .25, .075, .044];
    const tail: Section = [distance + flick, height - .38, .021, .016];
    segment(neck, belly, [.41, .61, .61]);
    segment(belly, back, [.78, .84, .78]);
    segment(back, tail, [.52, .69, .69]);
    segment(tail, [distance + flick * 1.6, height - .46, .078, .012], [.28, .46, .48]);
  }
  return o;
}
