import type { Plane } from "../camera/frustum";
import type { CameraView } from "../camera/camera";
import { enuAt, geodeticToEcef, type Vec3 } from "../geo/ellipsoid";
import { tileToLngLat } from "../geo/mercator";

// Which tiles the GPU tree scatter (scene/forest.ts) runs over this frame and how thinly.
// Candidates sit on a jittered grid in web-mercator tiles of SCATTER_ZOOM, so a tree keeps its place wherever the camera
// goes; far tiles run only every 2nd or 4th row and column (nested subsets: thinning drops trees, never moves them) and
// the shader compares a fixed cell rank with the density at its distance. The cover pages provide the expected
// number of trees per tile for the density budget.

export const SCATTER_ZOOM = 15; // ~1.2 km tiles at the equator, ~770 m at 50 deg
export const CLUSTER_MID_ZOOM = 13; // ~4.9 km tiles at the equator, ~3.1 km at 50 deg
export const CLUSTER_FAR_ZOOM = 12; // ~9.8 km tiles at the equator, ~6.2 km at 50 deg
const MIN_VEGETATION_PX = 1.5;

// The furthest a plant of this typical height still reads as a silhouette.
export function vegetationReach(view: Pick<CameraView, "viewportH" | "tanHalfY">, height: number, cap: number): number {
  return Math.min(cap, height * 0.5 * view.viewportH / view.tanHalfY / MIN_VEGETATION_PX);
}

// Smooth altitude-based forest visibility so tilted horizon & regional views never abruptly drop all trees.
export function forestAltitudeGrow(eyeAboveGround: number, farCap: number): number {
  const fullUntil = Math.max(8_000, farCap * 0.45);
  const fadeEnd = Math.max(fullUntil + 6_000, farCap * 0.85);
  if (eyeAboveGround <= fullUntil) return 1;
  if (eyeAboveGround >= fadeEnd) return 0;
  const t = (eyeAboveGround - fullUntil) / (fadeEnd - fullUntil);
  return 1 - t * t * (3 - 2 * t);
}

export const MIN_KEEP = 1 / 16;

// A grazing tile contributes gradually to the density budget. Using the full tile as soon as its
// bounding sphere touches the frustum makes a small turn change the density of the entire forest.
export function tileMargin(planes: readonly Plane[], c: Vec3, radius: number): number {
  let margin = radius;
  for (const p of planes) {
    const m = p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] + radius;
    if (m <= 0) return 0;
    margin = Math.min(margin, m);
  }
  return margin;
}

export function budgetWeight(margin: number, radius: number, far: number, d: number): number {
  const x = Math.max(0, Math.min(margin, far - d + radius) / radius);
  return x * x * (3 - 2 * x);
}

// The near field stays intact even under pressure. Ease out its protection beyond the mesh
// radius instead of jumping from full density to reach / d. Also used in forestScatter.wgsl.
export function keepAt(d: number, reach: number, whole = 0): number {
  if (d <= whole || d <= reach) return 1;
  const near = whole / d;
  return Math.max(MIN_KEEP, reach / d, near * near);
}

// Solve directly for this view. The weighted input changes continuously at tile boundaries,
// so there is no need to quantize the answer or retain the previous camera's density.
export function thinReach(tiles: readonly { n: number; d: number }[], max: number, whole: number): number {
  let full = 0;
  let hi = whole;
  for (const t of tiles) {
    full += t.n;
    hi = Math.max(hi, t.d);
  }
  if (full <= max) return Infinity;
  let lo = 0;
  // Below 0.2 m precision at the 12 km draw distance.
  for (let k = 0; k < 16; k++) {
    const mid = (lo + hi) / 2;
    let total = 0;
    for (const t of tiles) total += t.n * keepAt(t.d, mid, whole);
    if (total > max) hi = mid;
    else lo = mid;
  }
  return lo;
}

export interface TileFrame {
  centre: Vec3; // ECEF at height 0
  east: Vec3; // across the tile, u 0 -> 1 (m, ECEF)
  south: Vec3; // down the tile, v 0 -> 1
  up: Vec3;
  width: number; // m
  radius: number; // half diagonal, m
  lat: number;
}

// The tile as a flat parallelogram in ECEF through the middles of its edges: over a tile of under 1.3 km the mercator
// square's sides stay within centimetres of straight (the earth's curvature sags its middle by about a centimetre). Its
// sides differ by the ellipsoid's two radii (spherical mercator on WGS84), so they are measured, not assumed.
export function tileFrame(x: number, y: number, z = SCATTER_ZOOM): TileFrame {
  const at = (u: number, v: number) => {
    const p = tileToLngLat(z, x, y, u, v);
    return geodeticToEcef(p.lat, p.lng, 0);
  };
  const c = tileToLngLat(z, x, y, 0.5, 0.5);
  const [w, e, n, s] = [at(0, 0.5), at(1, 0.5), at(0.5, 0), at(0.5, 1)];
  const east: Vec3 = [e[0] - w[0], e[1] - w[1], e[2] - w[2]];
  const south: Vec3 = [s[0] - n[0], s[1] - n[1], s[2] - n[2]];
  const width = Math.hypot(...east);
  return {
    centre: at(0.5, 0.5),
    east,
    south,
    up: enuAt(c.lat, c.lng).up,
    width,
    radius: 0.5 * Math.hypot(width, Math.hypot(...south)),
    lat: c.lat,
  };
}
