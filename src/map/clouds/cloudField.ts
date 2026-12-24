import { WGS84_A, WGS84_B, type Vec3 } from "../../engine/geo/ellipsoid";

export const LOW_CLOUD_M = 2100;
export const HIGH_CLOUD_M = 7600;
export const CLOUD_TILE_M = 8192;
export const CLOUD_SHADOW_STRENGTH = 0.62;

// Common phase period for kilometre detail, continental octaves and 2-cell vortex lattice.
export const CLOUD_WRAP_TILES = 256;
const PERIOD = CLOUD_WRAP_TILES * CLOUD_TILE_M;

// Real visual seconds, not the accelerated calendar. Clamp dt across an inactive
// tab, and keep phase while motion is disabled. Wind inputs can change without a reset.
export function advectClouds(previous: Vec3, velocity: Vec3, elapsed: number, moving: boolean): Vec3 {
  const dt = moving ? Math.max(0, Math.min(0.15, elapsed)) : 0;
  const wrap = (v: number) => ((v % PERIOD) + PERIOD) % PERIOD;
  return previous.map((v, i) => wrap(v + velocity[i] * dt)) as Vec3;
}

// The same ellipsoidal ray/sheet intersection used by the visible sky and shadows.
// The returned parameter is metres along a normalized ECEF ray (negative = no hit).
export function cloudHit(origin: Vec3, ray: Vec3, height: number): number {
  const k = WGS84_A / WGS84_B;
  const o = [origin[0], origin[1], origin[2] * k];
  const d = [ray[0], ray[1], ray[2] * k];
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
  const a = dot(d, d), b = dot(o, d), l = Math.hypot(...o), r = WGS84_A + height;
  const c = (l - r) * (l + r), disc = b * b - a * c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  if (c < 0) return -c / Math.max(s + b, 0.001);
  return b >= 0 ? -1 : c / Math.max(s - b, 0.001);
}

export const cloudOptical = (mass: number, rayCos: number): number => 1 - Math.exp(-mass / Math.max(rayCos, 0.33));

// CPU mirrors of the shader's orbital slab integration. A physical density
// profile has finite extent even if one ray step spans both boundaries.
export function smoothLayerShare(base0: number, base1: number, top0: number, top1: number, centre: number, half: number): number {
  const integral = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return (b - a) * t ** 3 * (1 - 0.5 * t) + Math.max(0, x - b);
  };
  if (half <= 0) return 0;
  const lo = centre - half, hi = centre + half;
  return Math.max(0, Math.min(1, (integral(base0, base1, hi) - integral(base0, base1, lo)
    - integral(top0, top1, hi) + integral(top0, top1, lo)) / (2 * half)));
}
