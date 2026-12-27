import { geodeticToEcef, WGS84_A, WGS84_B, WGS84_E2, type Vec3 } from "../geo/ellipsoid";
import { lngToMx, latToMy, mxToLng, myToLat, tileKey, tileWidthMeters } from "../geo/mercator";
import { GRID, nodeOrigin } from "./nodeMesh";

// Globe quadtree over web-mercator tiles, selected by screen-space error. A node's geometric error is its grid cell
// size, so "refine while a cell covers more than `tau` pixels" keeps triangles about the same size on screen from
// orbit to street level. Pure logic: the height ranges come in through `HeightRanges`, so this runs in vitest.
//
// Level changes do not pop: vertices geomorph towards the parent grid (morph.ts, whose band depends on MERGE), and
// skirts stay as a safety net for what the morph bounds do not cover.
//
// Per frame the walk does no trig and no allocation for nodes it has seen before: edges' sin/cos and
// bounds are cached on the node, bounds are recomputed only when the height page behind them changes.

export const MAX_ZOOM = 17; // beyond the z11 DEM the grid only refines the bilinear surface; z17 cells are ~5-10 m
export const DEFAULT_TAU = 8; // px per grid cell
export const MERGE = 0.9; // hysteresis: a split node merges only when its error falls below tau * MERGE
const SAMPLES = 5; // per edge, for bounds
const UNKNOWN_RANGE: [number, number] = [-500, 9000];
const POLAR_SCALE = WGS84_A / WGS84_B;
const RAD = Math.PI / 180;
const HULL = [0, 2, 4, 10, 12, 14, 20, 22, 24]; // the corner, edge-middle and centre samples: a 3 x 3 grid over the tile
const HULL_FROM = 4; // zoom from which the hull test is used: wider tiles bulge too far over their samples
const HULL_GUARD = 1.1; // the view is taken this much wider, so a node is selected a little before it shows
const HULL_PAD = 10; // m added to both ends of the height range
const SKIRT = 20; // m a node's skirt hangs below its lowest point, on top of one grid cell (terrain.ts)

export interface HeightRange {
  min: number; // m, as drawn (exaggerated)
  max: number;
  z: number; // zoom of the page the range came from
}

export interface HeightRanges {
  range(z: number, x: number, y: number): HeightRange | null;
  // Identity of the page `range` would read (-1: none). When given, bounds are refreshed only when it changes.
  source?(z: number, x: number, y: number): number;
  // Bumped whenever any range may have changed (a page arrived or left). When given and unchanged, nothing is re-read.
  version?(): number;
}

export interface NodeInfo {
  key: number;
  z: number;
  x: number;
  y: number;
  origin: Vec3; // f64 ECEF, tile centre on the ellipsoid
  cell: number; // geometric error: widest grid cell (m)
  samples: Float64Array; // SAMPLES^2 surface points (ECEF)
  ups: Float64Array; // their geodetic up vectors
  edges: Float64Array; // sin/cos of the north and south latitudes, west and east longitudes
  rangeZ: number; // zoom of the height range the bounds use, -1 = unknown
  rangeSource: number; // `HeightRanges.source` the bounds came from, NaN = not yet
  rangeVersion: number; // `HeightRanges.version` at the last refresh
  hmin: number;
  hmax: number;
  sse: number; // screen-space error at the last selection that reached it (px per cell)
  dist: number; // eye to the node's nearest point at that selection (m)
  kids: (NodeInfo | null)[] | null; // NodeCache.child links
  slot: number; // renderer's vertex slot hint (terrain.ts checks it is still this node's), -1 = none
  parent: NodeInfo | null;
  center: Vec3; // bounding sphere
  radius: number;
  lastUsed: number;
}

export interface SelectView {
  eye: Vec3;
  eyeLat: number;
  eyeLng: number;
  eyeAlt: number;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  near: number;
  tanHalfY: number;
  aspect: number;
  viewportH: number; // px
}

export interface SelectOptions {
  regionalFloor?: (z:number,x:number,y:number)=>boolean;
  tau: number;
  maxZoom: number;
  maxNodes: number;
  // Nodes within `radius` metres of this point stay selected even out of view: they may cast into the sun's shadow map.
  casters?: { at: GroundPoint; radius: number };
}

// A point the distance to a node is measured from: the eye, or the camera target for the shadow casters.
export type GroundPoint = Pick<SelectView, "eye" | "eyeLat" | "eyeLng" | "eyeAlt">;

export interface Selection {
  nodes: NodeInfo[];
  split: Set<number>; // nodes refined this frame, feeds next frame's hysteresis
  visited: number;
}

export class NodeCache {
  private map = new Map<number, NodeInfo>();
  frame = 0;

  get(z: number, x: number, y: number): NodeInfo {
    const key = tileKey(z, x, y);
    let n = this.map.get(key);
    if (!n) {
      n = makeNode(key, z, x, y);
      this.map.set(key, n);
    }
    n.lastUsed = this.frame;
    return n;
  }

  // Child i (0..3: NW, NE, SW, SE) through the node's own links: no hashing in the per-frame walk.
  child(node: NodeInfo, i: number): NodeInfo {
    const kids = (node.kids ??= [null, null, null, null]);
    let c = kids[i];
    if (!c) {
      c = this.get(node.z + 1, node.x * 2 + (i & 1), node.y * 2 + (i >> 1));
      c.parent = node;
      kids[i] = c;
    }
    c.lastUsed = this.frame;
    return c;
  }

  // Drop nodes not visited for a while so a long flight does not grow the cache without bound. A child is never
  // visited without its parent, so whole subtrees go together; a kept parent just forgets the link.
  sweep(maxAge = 600): void {
    for (const [k, n] of this.map)
      if (this.frame - n.lastUsed > maxAge) {
        this.map.delete(k);
        const p = n.parent;
        if (p?.kids) p.kids[(n.x & 1) + (n.y & 1) * 2] = null;
        n.parent = null;
      }
  }

  get size(): number {
    return this.map.size;
  }
}

function makeNode(key: number, z: number, x: number, y: number): NodeInfo {
  const n = 2 ** z;
  const samples = new Float64Array(SAMPLES * SAMPLES * 3);
  const ups = new Float64Array(SAMPLES * SAMPLES * 3);
  const p: Vec3 = [0, 0, 0];
  for (let j = 0; j < SAMPLES; j++) {
    const lat = myToLat((y + j / (SAMPLES - 1)) / n);
    for (let i = 0; i < SAMPLES; i++) {
      const lng = mxToLng((x + i / (SAMPLES - 1)) / n);
      geodeticToEcef(lat, lng, 0, p);
      const k = j * SAMPLES + i;
      samples.set(p, k * 3);
      const phi = lat * RAD;
      const lam = lng * RAD;
      ups[k * 3] = Math.cos(phi) * Math.cos(lam);
      ups[k * 3 + 1] = Math.cos(phi) * Math.sin(lam);
      ups[k * 3 + 2] = Math.sin(phi);
    }
  }
  const latN = myToLat(y / n);
  const latS = myToLat((y + 1) / n);
  const lngW = mxToLng(x / n);
  const lngE = mxToLng((x + 1) / n);
  const edges = new Float64Array([
    Math.sin(latN * RAD),
    Math.cos(latN * RAD),
    Math.sin(latS * RAD),
    Math.cos(latS * RAD),
    Math.sin(lngW * RAD),
    Math.cos(lngW * RAD),
    Math.sin(lngE * RAD),
    Math.cos(lngE * RAD),
  ]);
  // Widest cell: the edge nearest the equator.
  const nearEq = latN > 0 && latS < 0 ? 0 : Math.min(Math.abs(latN), Math.abs(latS));
  const cell = tileWidthMeters(z, nearEq) / (GRID - 1);
  const node: NodeInfo = {
    key,
    z,
    x,
    y,
    origin: nodeOrigin(z, x, y),
    cell,
    samples,
    ups,
    edges,
    rangeZ: -2,
    rangeSource: NaN,
    rangeVersion: NaN,
    hmin: 0,
    hmax: 0,
    sse: 0,
    dist: 0,
    kids: null,
    slot: -1,
    parent: null,
    center: [0, 0, 0],
    radius: 0,
    lastUsed: 0,
  };
  setBounds(node, UNKNOWN_RANGE[0], UNKNOWN_RANGE[1], -1);
  return node;
}

function setBounds(node: NodeInfo, hmin: number, hmax: number, rangeZ: number): void {
  node.hmin = hmin;
  node.hmax = hmax;
  node.rangeZ = rangeZ;
  const s = node.samples;
  const u = node.ups;
  const c = node.center;
  c[0] = c[1] = c[2] = 0;
  const count = SAMPLES * SAMPLES;
  const hm = (hmin + hmax) / 2;
  for (let k = 0; k < count; k++) for (let a = 0; a < 3; a++) c[a] += (s[k * 3 + a] + u[k * 3 + a] * hm) / count;
  let r2 = 0;
  for (let k = 0; k < count; k++)
    for (let e = 0; e < 2; e++) {
      const h = e ? hmax : hmin;
      const dx = s[k * 3] + u[k * 3] * h - c[0];
      const dy = s[k * 3 + 1] + u[k * 3 + 1] * h - c[1];
      const dz = s[k * 3 + 2] + u[k * 3 + 2] * h - c[2];
      r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
    }
  // The surface bulges between samples; add the sagitta of one sample spacing.
  const spacing = (node.cell * (GRID - 1)) / (SAMPLES - 1);
  node.radius = Math.sqrt(r2) + (spacing * spacing) / (8 * WGS84_A) + 1;
}

function refreshBounds(node: NodeInfo, heights: HeightRanges, version: number): void {
  if (version === node.rangeVersion) return;
  node.rangeVersion = version;
  if (heights.source) {
    const src = heights.source(node.z, node.x, node.y);
    if (src === node.rangeSource) return;
    node.rangeSource = src;
  }
  const r = heights.range(node.z, node.x, node.y);
  if (!r) {
    if (node.rangeZ !== -1) setBounds(node, UNKNOWN_RANGE[0], UNKNOWN_RANGE[1], -1);
  } else if (r.z !== node.rangeZ || r.min !== node.hmin || r.max !== node.hmax) setBounds(node, r.min, r.max, r.z);
}

// The eye in the forms the per-node tests need, computed once per frame.
export interface EyeCache {
  mx: number; // mercator 0..1
  my: number;
  sinLat: number;
  cosLat: number;
  sinLng: number;
  cosLng: number;
}

export function eyeCache(v: Pick<SelectView, "eyeLat" | "eyeLng">): EyeCache {
  return {
    mx: lngToMx(v.eyeLng),
    my: latToMy(v.eyeLat),
    sinLat: Math.sin(v.eyeLat * RAD),
    cosLat: Math.cos(v.eyeLat * RAD),
    sinLng: Math.sin(v.eyeLng * RAD),
    cosLng: Math.cos(v.eyeLng * RAD),
  };
}

// Distance from the eye to the node's nearest point: clamp the eye into the tile in mercator space, lift to the
// eye's altitude within the node's height range. Exact enough for LOD, cheap (the clamped point's latitude and
// longitude are either the eye's or a tile edge's, all with cached sin/cos), and correct across the antimeridian.
export function nodeDistance(node: NodeInfo, v: GroundPoint, e: EyeCache = eyeCache(v)): number {
  const n = 2 ** node.z;
  let ex = e.mx * n;
  const cx = node.x + 0.5;
  if (ex - cx > n / 2) ex -= n;
  if (cx - ex > n / 2) ex += n;
  const ey = e.my * n;
  const g = node.edges;
  let sp: number, cp: number, sl: number, cl: number;
  if (ey <= node.y) (sp = g[0]), (cp = g[1]);
  else if (ey >= node.y + 1) (sp = g[2]), (cp = g[3]);
  else (sp = e.sinLat), (cp = e.cosLat);
  if (ex <= node.x) (sl = g[4]), (cl = g[5]);
  else if (ex >= node.x + 1) (sl = g[6]), (cl = g[7]);
  else (sl = e.sinLng), (cl = e.cosLng);
  const h = Math.max(node.hmin, Math.min(node.hmax, v.eyeAlt));
  const nn = WGS84_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  const dx = (nn + h) * cp * cl - v.eye[0];
  const dy = (nn + h) * cp * sl - v.eye[1];
  const dz = (nn * (1 - WGS84_E2) + h) * sp - v.eye[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Projection scale: px per (metre at one metre's distance).
export function projScale(v: SelectView): number {
  return v.viewportH / (2 * v.tanHalfY);
}

export function screenSpaceError(node: NodeInfo, v: SelectView, e?: EyeCache): number {
  const d = Math.max(nodeDistance(node, v, e), v.near);
  return (node.cell / d) * projScale(v);
}

export function inFrustum(node: NodeInfo, v: SelectView, sx = Math.sqrt(1 + (v.tanHalfY * v.aspect) ** 2), sy = Math.sqrt(1 + v.tanHalfY ** 2)): boolean {
  const cx = node.center[0] - v.eye[0];
  const cy = node.center[1] - v.eye[1];
  const cz = node.center[2] - v.eye[2];
  const r = node.radius;
  const f = v.forward;
  const z = cx * f[0] + cy * f[1] + cz * f[2];
  if (z + r < v.near) return false;
  const tx = v.tanHalfY * v.aspect;
  const ty = v.tanHalfY;
  // Side planes through the eye: n = (1, -tan) / sqrt(1 + tan^2) in (x, z).
  const x = cx * v.right[0] + cy * v.right[1] + cz * v.right[2];
  const y = cx * v.up[0] + cy * v.up[1] + cz * v.up[2];
  if (Math.abs(x) - z * tx > r * sx) return false;
  if (Math.abs(y) - z * ty > r * sy) return false;
  return true;
}

// Out of view for sure: everything the node draws lies beyond one side of the view. Its surface (the morph towards the
// parent's heights and the skirts included) is inside the hull of nine samples at the bottom and at the lifted top of
// its height range: between samples half a tile apart the globe bulges by the sagitta of their diagonal, which the top
// is raised by. The bounding sphere of inFrustum is far wider than a flat tile: under a camera near the ground it let
// through most of the coarse tiles around the view, every one a full grid of vertices for nothing.
export function outOfView(node: NodeInfo, v: SelectView): boolean {
  if (node.z < HULL_FROM || node.y === 0 || node.y === 2 ** node.z - 1) return false; // the polar rows also draw the cap
  const p = node.parent;
  const half = (node.cell * (GRID - 1)) / 2;
  const lo = Math.min(node.hmin, p ? p.hmin : node.hmin) - node.cell - SKIRT - HULL_PAD;
  const hi = Math.max(node.hmax, p ? p.hmax : node.hmax) + (half * half) / (4 * 6.3e6) + HULL_PAD;
  const s = node.samples;
  const u = node.ups;
  const e = v.eye;
  const r = v.right;
  const up = v.up;
  const f = v.forward;
  const tx = v.tanHalfY * v.aspect * HULL_GUARD;
  const ty = v.tanHalfY * HULL_GUARD;
  let left = true;
  let right = true;
  let above = true;
  let below = true;
  let behind = true;
  for (let i = 0; i < HULL.length; i++) {
    const k = HULL[i] * 3;
    for (let j = 0; j < 2; j++) {
      const h = j ? hi : lo;
      const px = s[k] + u[k] * h - e[0];
      const py = s[k + 1] + u[k + 1] * h - e[1];
      const pz = s[k + 2] + u[k + 2] * h - e[2];
      const z = px * f[0] + py * f[1] + pz * f[2];
      const x = px * r[0] + py * r[1] + pz * r[2];
      const y = px * up[0] + py * up[1] + pz * up[2];
      if (x <= z * tx) right = false;
      if (-x <= z * tx) left = false;
      if (y <= z * ty) above = false;
      if (-y <= z * ty) below = false;
      if (z >= v.near) behind = false;
      if (!(left || right || above || below || behind)) return false;
    }
  }
  return true;
}

// Stretch WGS84 into a sphere. The longest unobstructed segment between two heights is tangent to the sphere:
// its length is the sum of the two tangent lengths. The bound covers the whole tile, including between samples.
export function aboveHorizon(node: NodeInfo, v: SelectView, refining = false): boolean {
  if (node.z < 3) return true;
  const cap = node.y === 0 || node.y === 2 ** node.z - 1;
  // Allow for rounding and the sag of a diagonal in a grid twice as coarse, morphed to its parent (4 cells).
  const inset = 8 + (4 * node.cell * node.cell) / 6.3e6;
  const r = WGS84_A - inset;
  const e = v.eye;
  const ez = e[2] * POLAR_SCALE;
  const eyeTangent2 = e[0] * e[0] + e[1] * e[1] + ez * ez - r * r;
  if (eyeTangent2 <= 0) return true;
  // A finer page can reveal a summit missing from its ancestor. For leaves include both ends of the geomorph.
  const h = Math.max(node.hmax, node.parent?.hmax ?? 0, refining || cap ? UNKNOWN_RANGE[1] : 0) * POLAR_SCALE;
  const terrainTangent = Math.sqrt((h + inset) * (2 * WGS84_A + h - inset));
  // Half a tile diagonal at its widest latitude, padded for WGS84 curvature and the polar stretch.
  // A polar row extends from the Mercator limit (85.05 degrees) to the pole.
  const reach = Math.sqrt(eyeTangent2) + terrainTangent + 0.72 * (GRID - 1) * node.cell + h + (cap ? 560_000 : 0);
  const dx = node.origin[0] - e[0];
  const dy = node.origin[1] - e[1];
  const dz = node.origin[2] * POLAR_SCALE - ez;
  return dx * dx + dy * dy + dz * dz <= reach * reach;
}

// `split` is cleared and refilled (pass last frame's other set to avoid allocating); `prevSplit` must be a different set.
export function selectNodes(v: SelectView, cache: NodeCache, heights: HeightRanges, prevSplit: ReadonlySet<number>, opt: SelectOptions, split = new Set<number>(), nodes: NodeInfo[] = []): Selection {
  split.clear();
  nodes.length = 0;
  const e = eyeCache(v);
  const k = projScale(v);
  const near = v.near;
  const version = heights.version ? heights.version() : NaN;
  const sx = Math.sqrt(1 + (v.tanHalfY * v.aspect) ** 2);
  const sy = Math.sqrt(1 + v.tanHalfY ** 2);
  const casters = opt.casters && opt.casters.radius > 0 ? opt.casters : null;
  const castersAt = casters ? eyeCache(casters.at) : e;
  let visited = 0;
  let reserved = 1; // committed leaves plus pending nodes still on the recursion stack
  const softCap = opt.regionalFloor ? Math.max(1, opt.maxNodes - 120) : opt.maxNodes;
  const visit = (node: NodeInfo) => {
    visited++;
    refreshBounds(node, heights, version);
    if (!inFrustum(node, v, sx, sy)) {
      reserved--;
      return;
    }
    if (outOfView(node, v) && !(casters && nodeDistance(node, casters.at, castersAt) <= casters.radius)) {
      reserved--;
      return;
    }
    node.dist = nodeDistance(node, v, e);
    const sse = (node.cell / Math.max(node.dist, near)) * k;
    node.sse = sse;
    const limit = prevSplit.has(node.key) ? opt.tau * MERGE : opt.tau;
    const force = opt.regionalFloor?.(node.z, node.x, node.y) ?? false;
    const refining = node.z < opt.maxZoom && reserved + 3 <= opt.maxNodes && ((sse > limit && reserved + 3 <= softCap) || force);
    if (!aboveHorizon(node, v, refining)) {
      reserved--;
      return;
    }
    if (refining) {
      reserved += 3;
      split.add(node.key);
      for (let i = 0; i < 4; i++) visit(cache.child(node, i));
    } else nodes.push(node);
  };
  visit(cache.get(0, 0, 0));
  return { nodes, split, visited };
}
