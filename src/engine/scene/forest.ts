import { REGION_PAGES } from "../../world/relief/regional";
import { MAX_EMITTERS } from "./incidentBatch";
import { cameraAxes, type CameraState, type CameraView } from "../camera/camera";
import { frustumPlanes } from "../camera/frustum";
import type { Drawable, Engine } from "../engine";
import { dot, ecefToGeodetic, enuAt, sub, type Vec3 } from "../geo/ellipsoid";
import { lngLatToTile, mxToLng, myToLat } from "../geo/mercator";
import type { RenderTarget } from "../gpu/device";
import type { HiZ } from "../frame/hiz";
import { GpuTimer } from "../gpu/timer";
import { createShader } from "../gpu/wgsl";
import { SHADOW_DEPTH, type ShadowMap } from "../shadow/shadowMap";
import { COVER_BLOCKS, COVER_CHANNELS, DRAPE_SIZE } from "../bake/drape";
import { samplePage } from "../bake/terrarium";
import type { Page } from "../terrain/heightPages";
import { habitatReach, TREE_FAR_CAP, type HabitatResident as Resident } from "../terrain/habitatPages";
import { EXAGGERATION, NO_PAGE, type Terrain } from "../terrain/terrain";
import { COVER_TABLE, DETAIL_KINDS, DETAIL_SIZE, DETAIL_SPACING, RUIN_ADD, TREE_SPACING } from "../../world/forestMix";
import { SPECIES, TREE_KINDS } from "../../world/trees";
import type { BiomeMap } from "../../world/biomeMap";
import { biomeId } from "../../world/biomeCatalog";
import {
  CANDIDATE_BUDGET, CLUSTER_MIN_SPACING_Z12, CLUSTER_MIN_SPACING_Z13, DETAIL_BUDGET, MEADOW_FAR_CAP, TREE_DENSITY, TREE_BUDGET,
  candidateStride, detailGrid, fitCandidates, treeGrid,
} from "./forestBudget";
import { TREE_SCATTER_PAD, treeScatterUv } from "./forestScatterPosition";
import { budgetWeight, CLUSTER_FAR_ZOOM, CLUSTER_MID_ZOOM, keepAt, SCATTER_ZOOM, thinReach, tileFrame, tileMargin, vegetationReach, type TileFrame } from "./forestTiles";
import { CLUSTER_CAP, forestChoices, forestSlotCaps, gpuProfiles, tileForest } from "./forestProfiles";
import "../frame/frameUniforms";
import { CASTER_MARGIN, ForestVisibility } from "./forestVisibility";
import { rayTreeSurface } from "./forestPicking";
import forestWgsl from "./forest.wgsl?raw";
import scatterWgsl from "./forestScatter.wgsl?raw";
import { bakeTreeAtlas, impostorRadius, IMPOSTOR_STEP, IMPOSTOR_VIEWS, TREE_VERTEX_LAYOUT, uploadTreeMeshes, type TreeAtlas, type TreeMeshes, type TreeModelData } from "./treeAtlas";

// The forest on the GPU: trees, bushes, reeds and boulders grown on demand by a compute
// pass (forestScatter.wgsl) from the cover pages (bake/drape.ts rasterCover), the height pages and the game's mask,
// over the tiles around the eye that lie in view (scene/forestTiles.ts), culled per candidate against the frustum and
// the reach of their kind, then drawn with indirect draws: models near, impostors far. The CPU picks tiles, sets
// the thinning, and can pin trees to precise locations independently of the scatter.

export interface PinnedTree {
  origin: Vec3; // absolute ECEF
  kind: number;
  height: number;
  shade: number;
  variation: number;
  tilt?: number;    // radians from vertical (0 upright, ~PI/2 fallen)
  tiltDir?: number; // azimuth radians in ENU (0 east, PI/2 north)
  pivotZ?: number;  // metres above base to pivot around (cut stump height)
}

interface NearbyTree {
  lat: number;
  lng: number;
  radius: number;
  mesh?: { origin: Vec3; kind: number; height: number; rotation: number; hash: number; woodland: boolean };
}

// One slot per LOD0 mesh, then LOD1 solid meshes, macro cluster band, near/mid tree quads, and small details.
export const FOREST_KINDS = TREE_KINDS.length;
const DISTANT_TREES = 2400;
const INSTANCE_BYTES = 32;
const MAX_WORKGROUPS = 196_608;
const SOLID_MAP_VEC4 = Math.ceil(FOREST_KINDS / 4);
const TREE_NEAR = 700; // full-density radius, independent of the mesh transition
const DETAIL_NEAR = 120;
const MESH_SHADOW_TEXEL = 0.5; // m: a shadow cascade this fine takes the models' own shapes, a coarser one the impostors'
const CASTER_SLACK = 250; // m a model's shadow can reach beyond the models' range
const MAX_SHADOW_REACH = 6; // a shadow's length per metre of height the scatter keeps an out-of-view caster for
const BUDGET_SHARE = 0.9;
// Tiles whose height range the scatter has read. A flight over the world would keep every one of them; the cache drops
// its oldest quarter instead of throwing everything away and rebuilding it, which cost a frame.
const MAX_TILES = 20_000;
const KEEP_TILES = Math.floor((MAX_TILES * 3) / 4);
const DETAIL_FAR_CAP = 2_000;
// Natural talus uses the existing boulder slots (meshes and impostors), at real human scale.
const CLIFF_ROCK_SPACING = 14;
export const CLIFF_ROCK_CAP = 1_200;
export const CLIFF_ROCK_MIN_SIZE = 0.3;
export const CLIFF_ROCK_MAX_SIZE = 2.2;
const CLIFF_ROCK_MIN_HEIGHT = 320; // real metres above sea level
const CLIFF_ROCK_MIN_RELIEF = 90; // real metres across a scatter tile
export const CLIFF_COVER_MASK = COVER_TABLE.reduce((mask, c, i) =>
  c.key === "unmapped" || c.key === "grass" || c.key === "grass/fell" || c.key === "grass/tundra" || c.key === "grass/heath" || c.key === "grass/scrub" || c.key === "rock" || c.key.startsWith("rock/")
    ? (mask | (1 << (i + 1))) >>> 0 : mask, 0);

export const CLIFF_STONE_MASK = COVER_TABLE.reduce((mask, c, i) =>
  c.key === "rock" || c.key.startsWith("rock/") ? (mask | (1 << (i + 1))) >>> 0 : mask, 0);
const CLIFF_ALPINE_BIOMES = ((1 << biomeId("mountainMeadow")) | (1 << biomeId("tundra"))) >>> 0;

// Same snowline curve as the terrain material, using absolute latitude in degrees.
export function talusSnowline(lat: number): number {
  const levels = [5000, 5200, 5600, 5800, 4400, 2800, 2000, 1300, 400, 0];
  const band = Math.max(0, Math.min(9, Math.abs(lat) / 10));
  const i = Math.min(8, Math.floor(band));
  return levels[i] + (levels[i + 1] - levels[i]) * (band - i);
}

export function cliffRockTile(lo: number, hi: number, exaggeration: number): boolean {
  return hi >= CLIFF_ROCK_MIN_HEIGHT * exaggeration && hi - lo >= CLIFF_ROCK_MIN_RELIEF * exaggeration;
}
const SINK = 0.3; // m below the ground, so a slope does not show a floating root
const TILE_SLACK = 150; // m added to a tile's bounding sphere for its trees
const JOB_WORDS = 48; // includes bounding sphere vec4f
const COVER_IDS = COVER_TABLE.length + 1;
const STATS_MS = 250;
const LOOK_FLOATS = 8 * 4 + FOREST_KINDS * 4 * 4 + 4;

export interface ForestDistanceConfig {
  treeFar: number;
  individualTreeFar: number;
  treeBudget: number;
  clusterBudget: number;
  detailBudget?: number;
  lod0Far: number;
  meshFar: number;
}

export interface ForestKind {
  tall: number; // typical height (m): how far it is drawn
  season: 0 | 1 | 2; // what turns its crown: nothing, the leaves' year, the reeds' year
  sway: number;
  leaf: [number, number, number]; // the colour its crown is built with
}

export interface ForestLook {
  light: Vec3; // in the target's east/north/up frame
  sunStrength: number;
  daylight: number; // 1 day .. 0 night
  time: number; // s, for the sway
  wind: number; // 0..1
  windDir: [number, number]; // east/north
  bare: [number, number, number];
  snowColour: [number, number, number];
  kinds: { colA: [number, number, number]; colB: [number, number, number]; snow: number; bare: number }[];
}

// The game's mask over a square of web mercator (0..1 units): red how much of the growth is blocked (1 lots, roads,
// zones, fields; a clearing's progress), green the ruins (where bushes and stones add).
export interface ForestMask {
  rgba: Uint8Array<ArrayBuffer>;
  width: number;
  height: number;
  box: [number, number, number, number]; // mercator x0, y0, x1, y1
}

export interface ForestStats {
  jobs: number;
  candidates: number;
  reach: number;
  expected: number; // trees the budget expects at that reach
  clusterJobs: number;
}

// What the GPU did with the candidates (read back a few times a second): drawn per slot, clusters, and how many in reach the frustum and the occluders took.
export interface ForestCulling {
  slots: number[];
  drawn: number;
  clusters: number;
  over: number; // appended past a slot's capacity, so dropped (should stay 0)
  frustum: number;
  occluded: number;
}

interface TileInfo extends TileFrame {
  forest?: ReturnType<typeof tileForest>;
  coverKey?: number;
  shares?: number[];
  seed: number;
  lo: number; // drawn height range over the tile (0..0 until a page covers it)
  hi: number;
  source: number; // the height page the range came from (terrain.ranges.source), NaN = not yet read
  rangeVersion: number; // avoid ancestor walks for an unchanged resident set
  elevatedX: number; elevatedY: number; elevatedZ: number; boundRadius: number;
}

interface GrassScatterTile {
  x: number;
  y: number;
  frame: TileFrame;
  dMin: number;
}

// Everything the job table and its counts are built from: the camera and the viewport, the mask, and the pages
// streaming under the tiles. Two frames with equal keys walk the same tiles, thin them the same and write the same
// table, so the walk, the thinning and the caster hash are skipped — a camera standing still, the common
// case, otherwise pays 0.25-0.3 ms a frame for the same answer (perf/reports/gfx.md 1.1).
export interface JobsKey {
  eye: number[]; // 3, ECEF
  viewProj: number[]; // 16
  tanHalfY: number;
  aspect: number;
  near: number;
  viewportH: number;
  eyeAboveGround: number;
  growOn: boolean; // 0 hides the forest: no jobs at all
  hasLook: boolean;
  occlusion: boolean;
  maskEpoch: number;
  maskBox: number[] | null; // 4, the game mask's box
  heights: number; // terrain.ranges.version(): which height pages the tiles read
  habitatVersion: number; // changes when a stable habitat page arrives or replaces another
}

export function emptyJobsKey(): JobsKey {
  return {
    eye: [0, 0, 0],
    viewProj: new Array(16).fill(0) as number[],
    tanHalfY: 0,
    aspect: 0,
    near: 0,
    viewportH: 0,
    eyeAboveGround: 0,
    growOn: false,
    hasLook: false,
    occlusion: false,
    maskEpoch: -1,
    maskBox: null,
    heights: -1,
    habitatVersion: -1,
  };
}

// Whether a frame would build the same job table as the one in the buffer. Compared bit for bit: a camera that eased
// by one ulp re-walks the tiles, which is what the frames before this gate did every frame anyway.
export function sameJobsKey(a: JobsKey, b: JobsKey): boolean {
  if (
    a.tanHalfY !== b.tanHalfY ||
    a.aspect !== b.aspect ||
    a.near !== b.near ||
    a.viewportH !== b.viewportH ||
    a.eyeAboveGround !== b.eyeAboveGround ||
    a.growOn !== b.growOn ||
    a.hasLook !== b.hasLook ||
    a.occlusion !== b.occlusion ||
    a.maskEpoch !== b.maskEpoch ||
    a.heights !== b.heights ||
    a.habitatVersion !== b.habitatVersion
  )
    return false;
  for (let i = 0; i < 3; i++) if (a.eye[i] !== b.eye[i]) return false;
  for (let i = 0; i < 16; i++) if (a.viewProj[i] !== b.viewProj[i]) return false;
  const m = a.maskBox;
  const n = b.maskBox;
  if (!m !== !n) return false;
  if (m && n) for (let i = 0; i < 4; i++) if (m[i] !== n[i]) return false;
  return true;
}

// Keep jobs in world space for tiny camera moves. Culling still runs with current
// view uniforms; a guard in prepare covers the small accumulated translation/rotation.
export function reusableJobsKey(a: JobsKey, b: JobsKey): boolean {
  if (a.tanHalfY!==b.tanHalfY || a.aspect!==b.aspect || a.viewportH!==b.viewportH ||
      a.growOn!==b.growOn || a.hasLook!==b.hasLook || a.occlusion!==b.occlusion ||
      a.maskEpoch!==b.maskEpoch || a.heights!==b.heights || a.habitatVersion!==b.habitatVersion) return false;
  if (!a.maskBox!==!b.maskBox || (a.maskBox && b.maskBox && a.maskBox.some((v,i)=>v!==b.maskBox![i]))) return false;
  if (Math.abs(a.eyeAboveGround-b.eyeAboveGround)>4 || Math.abs(a.near-b.near)>1 ||
      Math.hypot(a.eye[0]-b.eye[0],a.eye[1]-b.eye[1],a.eye[2]-b.eye[2])>4) return false;
  // Rotation-only view-projection. Compare its basis vectors in unit lengths, not
  // the near/depth coefficients, which move continuously in a zoom.
  for (const row of [0,1,3]) {
    const n=Math.hypot(b.viewProj[row],b.viewProj[row+4],b.viewProj[row+8]) || 1;
    const d=Math.hypot(a.viewProj[row]-b.viewProj[row],a.viewProj[row+4]-b.viewProj[row+4],a.viewProj[row+8]-b.viewProj[row+8])/n;
    if(d>0.009) return false; // about half a degree; 162 m at 18 km
  }
  return true;
}

export function sameForestMask(a: ForestMask|null,b: ForestMask|null): boolean {
  return a===b || (!!a && !!b && a.width===b.width && a.height===b.height &&
    a.box.every((v,i)=>v===b.box[i]) && a.rgba.length===b.rgba.length &&
    a.rgba.every((v,i)=>v===b.rgba[i]));
}

// Snapshot a probe into the key the buffer was built from (both are preallocated: a frame allocates nothing).
export function copyJobsKey(into: JobsKey, from: JobsKey): void {
  for (let i = 0; i < 3; i++) into.eye[i] = from.eye[i];
  for (let i = 0; i < 16; i++) into.viewProj[i] = from.viewProj[i];
  into.tanHalfY = from.tanHalfY;
  into.aspect = from.aspect;
  into.near = from.near;
  into.viewportH = from.viewportH;
  into.eyeAboveGround = from.eyeAboveGround;
  into.growOn = from.growOn;
  into.hasLook = from.hasLook;
  into.occlusion = from.occlusion;
  into.maskEpoch = from.maskEpoch;
  into.maskBox = from.maskBox ? [...from.maskBox] : null;
  into.heights = from.heights;
  into.habitatVersion = from.habitatVersion;
}

// FNV-1 over the job table's words, for the caster version: only run when the table was rebuilt.
export function hashWords(words: Uint32Array): number {
  let h = 0;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 16777619);
  return h;
}

// Drops the oldest entries of a cache down to `keep` (Map keeps insertion order; a hit re-inserts its entry). Returns
// how many went.
export function dropOldest<T>(map: Map<number, T>, keep: number): number {
  let dropped = 0;
  for (const key of map.keys()) {
    if (map.size <= keep) break;
    map.delete(key);
    dropped++;
  }
  return dropped;
}

export class Forest implements Drawable {
  grow = 0; // 0 hides the forest, 1 full size (the view eases it in with the scale)
  look: ForestLook | null = null;
  pinned: readonly PinnedTree[] = [];
  private pinCapacity = Math.max(256, MAX_EMITTERS);
  private pinBuffer?: GPUBuffer;
  private pinData = new Float32Array(Math.max(256, MAX_EMITTERS) * 16);
  private pinTiltBuffer?: GPUBuffer;
  private pinTiltData = new Float32Array(Math.max(256, MAX_EMITTERS) * 4);
  stats: ForestStats = { jobs: 0, candidates: 0, reach: Infinity, expected: 0, clusterJobs: 0 };
  culling: ForestCulling = { slots: [], drawn: 0, clusters: 0, over: 0, frustum: 0, occluded: 0 };
  occlusion = true; // test against the Hi-Z (off: for comparisons)
  readonly timer: GpuTimer | null; // GPU time of the scatter pass, where timestamps are available
  private cfg: ForestDistanceConfig = {
    treeFar: 60_000,
    individualTreeFar: 8_000,
    treeBudget: 180_000,
    clusterBudget: 48_000,
    lod0Far: 160,
    meshFar: 420,
  };
  private readonly meshes: TreeMeshes;
  private readonly atlas: TreeAtlas;
  private readonly kinds: readonly ForestKind[];
  private readonly solidKinds: number[]; // indices into TREE_KINDS that have LOD1 solid meshes
  private readonly solidSlotOfKind: Uint32Array; // per kind: slot index or 0xffffffff
  private readonly caps: number[];
  private readonly slotCount: number;
  private readonly counters: number;
  private readonly uniformFloats: number;
  private readonly clusterSlot: number;
  private readonly band0Slot: number;
  private readonly band1Slot: number;
  private readonly detailSlot: number;
  private readonly quadArgsOffset: number;
  private readonly cullPipe: GPUComputePipeline;
  private readonly prepPipe: GPUComputePipeline;
  private readonly scatterPipe: GPUComputePipeline;
  private readonly finalizePipe: GPUComputePipeline;
  private readonly meshPipe: GPURenderPipeline;
  private readonly pinMeshPipe: GPURenderPipeline;
  private readonly solidMeshPipe: GPURenderPipeline;
  private readonly shadowPipe: GPURenderPipeline;
  private readonly pinShadowPipe: GPURenderPipeline;
  private readonly solidShadowPipe: GPURenderPipeline;
  private readonly impostorPipe: GPURenderPipeline;
  private readonly clusterPipe: GPURenderPipeline;
  private readonly impostorShadowPipe: GPURenderPipeline;
  private readonly uniform: GPUBuffer;
  private readonly lookBuffer: GPUBuffer;
  private readonly instances: GPUBuffer;
  private readonly counts: GPUBuffer;
  private readonly choices: GPUBuffer;
  private biomeMap: BiomeMap | null = null;
  private readonly args: GPUBuffer;
  private readonly workgroups: GPUBuffer;
  private readonly workgroupCount: GPUBuffer;
  private readonly dispatchArgs: GPUBuffer;
  private jobs: GPUBuffer;
  private jobCapacity = 0;
  private cullGroup: GPUBindGroup | null = null;
  private prepGroup: GPUBindGroup | null = null;
  private scatterGroup: GPUBindGroup | null = null;
  private readonly drawGroup: GPUBindGroup;
  private maskTexture: GPUTexture;
  private maskCpu: ForestMask | null = null;
  private maskBox: ForestMask["box"] | null = null;
  private readonly bases: number[] = [];
  private readonly data: Float32Array<ArrayBuffer>;
  private readonly lookData = new Float32Array(LOOK_FLOATS);
  private jobData = new ArrayBuffer(0);
  private total = 0;
  private jobCount = 0;
  private jobKinds: number[] = [];
  private drawnKinds: number[] = []; // shadows use the last completed scatter until compute replaces it
  private treeReach = Infinity;
  private detailReach = Infinity;
  private tileWindow: TileInfo[] = [];
  private windowX = NaN;
  private windowY = NaN;
  private windowSpan = NaN;
  private windowHeights = NaN;
  private readonly tiles = new Map<number, TileInfo>();
  private hizVersion = -1;
  private readonly visibility = new ForestVisibility();
  private scatterDirty = false;
  private statsDirty = false;
  private statsRead: GPUBuffer;
  private statsBusy = false;
  private statsAt = 0;
  private statsWanted = false;
  private eye: Vec3 = [0, 0, 0];
  private scatterEye: Vec3 | null = null;
  private castHash = 0;
  private castPending = false;
  private jobHash = 0;
  private jobsDirty = true;
  private keyValid = false;
  private readonly key: JobsKey = emptyJobsKey();
  private readonly previousView: JobsKey = emptyJobsKey();
  private readonly probe: JobsKey = emptyJobsKey();
  private treeFar = 0;
  private readonly grassCoverage: GrassScatterTile[] = [];
  private grassCoverageVersion = 0;
  private detailFar: number[] = [];
  private maskEpoch = 0;
  private cfgVersion = 0;
  private lastCfgVersion = -1;
  shadowVersion = 0;

  private readonly resourceRadii: number[];
  constructor(
    private readonly device: GPUDevice,
    target: RenderTarget,
    frameLayout: GPUBindGroupLayout,
    private readonly terrain: Terrain,
    private readonly hiz: HiZ,
    private readonly models: readonly TreeModelData[],
    kinds: readonly ForestKind[],
    solidModels?: readonly TreeModelData[],
  ) {
    this.kinds = kinds;
    this.resourceRadii = models.map((m) => impostorRadius(m.resourceShape ?? m));
    this.timer = device.features.has("timestamp-query") ? new GpuTimer(device) : null;
    this.meshes = uploadTreeMeshes(device, models, solidModels);
    this.atlas = bakeTreeAtlas(device, this.meshes, models, kinds.map((k) => k.leaf));

    this.solidKinds = [];
    this.solidSlotOfKind = new Uint32Array(FOREST_KINDS).fill(NO_PAGE);
    for (let k = 0; k < FOREST_KINDS; k++) {
      if (this.meshes.solidRanges[k]) {
        this.solidSlotOfKind[k] = FOREST_KINDS + this.solidKinds.length;
        this.solidKinds.push(k);
      }
    }
    this.caps = forestSlotCaps(TREE_BUDGET, DETAIL_BUDGET, this.solidKinds.length, CLUSTER_CAP);
    this.slotCount = this.caps.length;
    this.counters = this.slotCount + 2;
    this.clusterSlot = FOREST_KINDS + this.solidKinds.length;
    this.band0Slot = this.clusterSlot + 1;
    this.band1Slot = this.clusterSlot + 2;
    this.detailSlot = this.clusterSlot + 3;
    this.quadArgsOffset = this.slotCount * 5 * 4;
    // Uniform layout: planes(20) + up(4) + dims(4) + far(4) + reach(4) + near(4) + lod(4) + clusterCfg(4) + solidMap(SOLID_MAP_VEC4*4) + slots(slotCount*4) + cover(COVER_IDS*4) + profiles(PROFILES*4) + ruin(4) + sizes(12) + viewProj(16) + occl(4) + hizSize(4) + jobShift(4)
    this.uniformFloats = 5 * 4 + 4 * 7 + SOLID_MAP_VEC4 * 4 + this.slotCount * 4 + COVER_IDS * 4 + gpuProfiles.length * 4 + 4 + 3 * 4 + 16 + 4 + 4 + 4;
    this.data = new Float32Array(this.uniformFloats);

    let at = 0;
    for (const c of this.caps) (this.bases.push(at), (at += c));
    this.instances = device.createBuffer({ label: "forest instances", size: at * INSTANCE_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX });
    this.statsRead = device.createBuffer({ label: "forest stats", size: this.counters * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    this.choices = device.createBuffer({ label: "forest species mixes", size: forestChoices.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.choices, 0, forestChoices);
    this.counts = device.createBuffer({ label: "forest counts", size: this.counters * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.args = device.createBuffer({ label: "forest draws", size: this.quadArgsOffset + this.clusterSlot * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST });
    this.workgroups = device.createBuffer({ label: "forest workgroups", size: MAX_WORKGROUPS * 8, usage: GPUBufferUsage.STORAGE });
    // Scatter reads the counter as storage while the dispatch dimensions are indirect input.
    this.workgroupCount = device.createBuffer({ label: "forest workgroup count", size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.dispatchArgs = device.createBuffer({ label: "forest dispatch args", size: 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT });

    const args = new Uint32Array(this.quadArgsOffset / 4 + this.clusterSlot * 4);
    for (let k = 0; k < FOREST_KINDS; k++) {
      const r = this.meshes.ranges[k];
      args.set([r.count, 0, r.firstIndex, r.baseVertex, 0], k * 5); // drawIndexedIndirect (LOD0)
      args.set([4, 0, 0, 0], this.quadArgsOffset / 4 + k * 4); // LOD0 as impostor quads for coarse shadow cascades
    }
    for (let i = 0; i < this.solidKinds.length; i++) {
      const slot = FOREST_KINDS + i;
      const r = this.meshes.solidRanges[this.solidKinds[i]]!;
      args.set([r.count, 0, r.firstIndex, r.baseVertex, 0], slot * 5); // drawIndexedIndirect (LOD1 solid)
      args.set([4, 0, 0, 0], this.quadArgsOffset / 4 + slot * 4); // LOD1 as impostor quads for coarse shadow cascades
    }
    for (let k = this.clusterSlot; k < this.slotCount; k++) args[k * 5] = 4; // quad strip
    device.queue.writeBuffer(this.args, 0, args);
    this.uniform = device.createBuffer({ label: "forest scatter", size: this.data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.lookBuffer = device.createBuffer({
      label: "forest look",
      size: this.lookData.byteLength + this.atlas.bounds.byteLength + this.atlas.clusterBounds.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    // Static crop rectangles follow dynamic lighting uniforms.
    device.queue.writeBuffer(this.lookBuffer, this.lookData.byteLength, this.atlas.bounds);
    device.queue.writeBuffer(this.lookBuffer, this.lookData.byteLength + this.atlas.bounds.byteLength, this.atlas.clusterBounds);
    this.jobs = this.jobBuffer(256);
    this.maskTexture = this.createMask(null);

    const scatterModule = createShader(device, "forest scatter", scatterWgsl, {
      REGIONAL_LAYERS: REGION_PAGES, CASTER_MARGIN, FOREST_KINDS, SLOTS: this.slotCount, COUNTERS: this.counters, COVER_IDS,
      TREE_DENSITY, DISTANT_TREES, PROFILES: gpuProfiles.length, SPECIES: SPECIES.length,
      SOLID_MAP_VEC4, MAX_WORKGROUPS,
      CLUSTER_SLOT: this.clusterSlot, BAND0_SLOT: this.band0Slot, BAND1_SLOT: this.band1Slot, DETAIL_SLOT: this.detailSlot,
      CLIFF_COVER_MASK, CLIFF_ROCK_MIN_HEIGHT, CLIFF_ROCK_MIN_SIZE, CLIFF_ROCK_MAX_SIZE,
      CLIFF_STONE_MASK, CLIFF_ALPINE_BIOMES, CLIFF_ICE_BIOME: biomeId("ice"),
    });
    const compute = (entryPoint: string) => device.createComputePipeline({ label: `forest ${entryPoint}`, layout: "auto", compute: { module: scatterModule, entryPoint } });
    this.cullPipe = compute("cullJobs");
    this.prepPipe = compute("prepareDispatch");
    this.scatterPipe = compute("scatter");
    this.finalizePipe = compute("finalize");

    const module = createShader(device, "forest", forestWgsl, { IMPOSTOR_VIEWS, IMPOSTOR_STEP, FOREST_KINDS, SPECIES: SPECIES.length });
    const drawLayout = device.createBindGroupLayout({
      label: "forest",
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "2d-array" } },
      ],
    });
    this.drawGroup = device.createBindGroup({
      layout: drawLayout,
      entries: [
        { binding: 0, resource: { buffer: this.lookBuffer } },
        { binding: 1, resource: this.atlas.color.createView({ dimension: "2d-array" }) },
        { binding: 2, resource: this.atlas.data.createView({ dimension: "2d-array" }) },
        { binding: 3, resource: device.createSampler({ minFilter: "linear", magFilter: "linear", mipmapFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" }) },
        { binding: 4, resource: this.atlas.clusterColor.createView({ dimension: "2d-array" }) },
        { binding: 5, resource: this.atlas.clusterData.createView({ dimension: "2d-array" }) },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, drawLayout] });
    const instanceLayout: GPUVertexBufferLayout = {
      arrayStride: INSTANCE_BYTES,
      stepMode: "instance",
      attributes: [
        { shaderLocation: 4, offset: 0, format: "float32x4" },
        { shaderLocation: 5, offset: 16, format: "float32x4" },
      ],
    };
    const pinTiltLayout: GPUVertexBufferLayout = {
      arrayStride: 16,
      stepMode: "instance",
      attributes: [{ shaderLocation: 7, offset: 0, format: "float32x4" }],
    };
    const depthStencil: GPUDepthStencilState = { format: target.depthFormat, depthWriteEnabled: true, depthCompare: "greater" };
    this.meshPipe = device.createRenderPipeline({
      label: "forest models lod0",
      layout,
      vertex: { module, entryPoint: "meshVs", buffers: [TREE_VERTEX_LAYOUT, instanceLayout] },
      fragment: { module, entryPoint: "meshFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil,
      multisample: { count: target.sampleCount },
    });
    this.pinMeshPipe = device.createRenderPipeline({
      label: "forest pinned models lod0",
      layout,
      vertex: { module, entryPoint: "pinMeshVs", buffers: [TREE_VERTEX_LAYOUT, instanceLayout, pinTiltLayout] },
      fragment: { module, entryPoint: "meshFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil,
      multisample: { count: target.sampleCount },
    });
    this.solidMeshPipe = device.createRenderPipeline({
      label: "forest models lod1",
      layout,
      vertex: { module, entryPoint: "meshVs", buffers: [TREE_VERTEX_LAYOUT, instanceLayout] },
      fragment: { module, entryPoint: "solidMeshFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil,
      multisample: { count: target.sampleCount },
    });
    this.shadowPipe = device.createRenderPipeline({
      label: "forest shadow lod0",
      layout,
      vertex: { module, entryPoint: "meshShadowVs", buffers: [TREE_VERTEX_LAYOUT, instanceLayout] },
      fragment: { module, entryPoint: "meshShadowFs", targets: [] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: SHADOW_DEPTH,
    });
    this.pinShadowPipe = device.createRenderPipeline({
      label: "forest pinned shadow lod0",
      layout,
      vertex: { module, entryPoint: "pinShadowVs", buffers: [TREE_VERTEX_LAYOUT, instanceLayout, pinTiltLayout] },
      fragment: { module, entryPoint: "meshShadowFs", targets: [] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: SHADOW_DEPTH,
    });
    this.solidShadowPipe = device.createRenderPipeline({
      label: "forest shadow lod1",
      layout,
      vertex: { module, entryPoint: "solidShadowVs", buffers: [TREE_VERTEX_LAYOUT, instanceLayout] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: SHADOW_DEPTH,
    });
    this.impostorPipe = device.createRenderPipeline({
      label: "forest impostors",
      layout,
      vertex: { module, entryPoint: "impostorVs", buffers: [instanceLayout] },
      fragment: { module, entryPoint: "impostorFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-strip" },
      depthStencil,
      multisample: { count: target.sampleCount, alphaToCoverageEnabled: target.sampleCount > 1 },
    });
    this.clusterPipe = device.createRenderPipeline({
      label: "forest clusters",
      layout,
      vertex: { module, entryPoint: "clusterVs", buffers: [instanceLayout] },
      fragment: { module, entryPoint: "clusterFs", targets: [{ format: target.format }] },
      primitive: { topology: "triangle-strip" },
      depthStencil,
      multisample: { count: target.sampleCount, alphaToCoverageEnabled: target.sampleCount > 1 },
    });
    this.impostorShadowPipe = device.createRenderPipeline({
      label: "forest impostor shadows",
      layout,
      vertex: { module, entryPoint: "impostorShadowVs", buffers: [instanceLayout] },
      fragment: { module, entryPoint: "impostorShadowFs", targets: [] },
      primitive: { topology: "triangle-strip" },
      depthStencil: SHADOW_DEPTH,
    });
  }

  setConfig(next: ForestDistanceConfig): void {
    const c = this.cfg;
    if (
      c.treeFar === next.treeFar &&
      c.individualTreeFar === next.individualTreeFar &&
      c.treeBudget === next.treeBudget &&
      c.clusterBudget === next.clusterBudget &&
      c.detailBudget === next.detailBudget &&
      c.lod0Far === next.lod0Far &&
      c.meshFar === next.meshFar
    ) return;
    this.cfg = { ...next };
    this.cfgVersion++;
    this.keyValid = false;
  }

  setBiomes(map: BiomeMap): void {
    this.biomeMap = map;
    this.tiles.clear();
    this.tileWindow.length = 0;
    this.keyValid = false;
  }

  // The game's mask, or null where there is no town.
  setMask(mask: ForestMask | null): GPUTexture {
    if (sameForestMask(this.maskCpu,mask)) return this.maskTexture;
    const width=mask?.width??1, height=mask?.height??1;
    if (this.maskTexture.width === width && this.maskTexture.height === height) {
      this.device.queue.writeTexture({ texture: this.maskTexture }, mask?.rgba ?? new Uint8Array(4), { bytesPerRow: width * 4 }, [width, height]);
    } else {
      this.maskTexture.destroy();
      this.maskTexture = this.createMask(mask);
      this.cullGroup = this.scatterGroup = null;
    }
    this.maskCpu = mask;
    this.maskBox = mask?.box ?? null;
    this.maskEpoch++;
    return this.maskTexture;
  }

  get maskVersion(): number { return this.maskEpoch; }

  // Evaluate the same near-field scatter as the GPU. Collision only needs tree centres;
  // for picking, also reconstruct the instance transform of the actual rendered mesh.
  nearbyTrees(lat: number, lng: number, radiusM = 4, withMesh = false): NearbyTree[] {
    if (this.grow <= 0) return [];
    const out: NearbyTree[] = [];
    const z = SCATTER_ZOOM;
    const n = 2 ** z;
    const f = lngLatToTile(lng, lat, z);
    const baseTx = Math.floor(f.x);
    const baseTy = Math.floor(f.y);
    const u0 = f.x - baseTx;
    const v0 = f.y - baseTy;
    const baseWrappedTx = ((baseTx % n) + n) % n;
    const baseClampedTy = Math.max(0, Math.min(n - 1, baseTy));
    const baseTile = this.tile(baseWrappedTx, baseClampedTy);
    const edgeMargin = radiusM + TREE_SPACING;

    for (let dy = -1; dy <= 1; dy++) {
      if (dy === -1 && v0 * baseTile.width >= edgeMargin) continue;
      if (dy === 1 && (1 - v0) * baseTile.width >= edgeMargin) continue;
      const ty = baseTy + dy;
      if (ty < 0 || ty >= n) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === -1 && u0 * baseTile.width >= edgeMargin) continue;
        if (dx === 1 && (1 - u0) * baseTile.width >= edgeMargin) continue;
        const tx = (((baseTx + dx) % n) + n) % n;
        const t = dx === 0 && dy === 0 ? baseTile : this.tile(tx, ty);
        const coverPage = this.terrain.habitat.best(z, tx, ty);
        if (!coverPage) continue;
        const grid = treeGrid(t.width);
        const pad = Math.ceil(radiusM * grid / t.width) + TREE_SCATTER_PAD;
        const localU = f.x - (baseTx + dx);
        const localV = f.y - (baseTy + dy);
        const ci0 = Math.max(0, Math.floor(localU * grid) - pad);
        const ci1 = Math.min(grid - 1, Math.floor(localU * grid) + pad);
        const cj0 = Math.max(0, Math.floor(localV * grid) - pad);
        const cj1 = Math.min(grid - 1, Math.floor(localV * grid) + pad);
        if (ci0 > ci1 || cj0 > cj1) continue;
        const forest = (t.forest ??= tileForest(this.biomeMap, tx, ty));
        const kScale = 2 ** (z - coverPage.z);
        const cOffX = (tx - coverPage.x * kScale) / kScale;
        const cOffY = (ty - coverPage.y * kScale) / kScale;
        const cScale = 1 / kScale;
        const heightPage = this.terrain.pages.best(z, tx, ty);
        if (!heightPage || heightPage.z < 8) continue;

        for (let cj = cj0; cj <= cj1; cj++) {
          for (let ci = ci0; ci <= ci1; ci++) {
            const h0 = scatterRnd(t.seed, ci, cj, 2);
            const [uvx, uvy] = treeScatterUv(ci, cj, grid, scatterRnd(t.seed, ci, cj, 0), scatterRnd(t.seed, ci, cj, 1));
            const cuvX = cOffX + uvx * cScale;
            const cuvY = cOffY + uvy * cScale;
            const texX = Math.min(DRAPE_SIZE - 1, Math.max(0, Math.floor(cuvX * DRAPE_SIZE)));
            const texY = Math.min(DRAPE_SIZE - 1, Math.max(0, Math.floor(cuvY * DRAPE_SIZE)));
            const id = Math.min(coverPage.cover[texY * DRAPE_SIZE + texX], COVER_TABLE.length);
            if (id === 0) continue;
            const coverClass = COVER_TABLE[id - 1];
            const habitat = coverClass.tree ? 1 : coverClass.open ? 2 : 0;
            if (habitat === 0) continue;

            let biome = forest.id;
            if (biome === 0 && forest.corners) {
              const corner = (scatterRnd(t.seed, ci, cj, 64) < uvx ? 1 : 0) + 2 * (scatterRnd(t.seed, ci, cj, 65) < uvy ? 1 : 0);
              const wPacked = forest.corners[corner + 4];
              const fx = (wPacked & 0xffff) / 65535;
              const fy = (wPacked >>> 16) / 65535;
              const pixel = (scatterRnd(t.seed, ci, cj, 66) < fx ? 1 : 0) + 2 * (scatterRnd(t.seed, ci, cj, 67) < fy ? 1 : 0);
              biome = (forest.corners[corner] >>> (8 * pixel)) & 255;
            }
            const profile = gpuProfiles[biome];
            if (!profile || profile.density === 0) continue;
            if (h0 >= (habitat === 2 ? profile.openDensity : profile.density)) continue;

            let block = 0;
            let young = 0;
            if (this.maskCpu) {
              const mx = (tx + uvx) / n;
              const my = (ty + uvy) / n;
              const [bx0, by0, bx1, by1] = this.maskCpu.box;
              const muvx = (mx - bx0) / (bx1 - bx0);
              const muvy = (my - by0) / (by1 - by0);
              if (muvx >= 0 && muvx < 1 && muvy >= 0 && muvy < 1) {
                const ix = Math.floor(muvx * this.maskCpu.width);
                const iy = Math.floor(muvy * this.maskCpu.height);
                const idx = (iy * this.maskCpu.width + ix) * 4;
                block = this.maskCpu.rgba[idx] / 255;
                young = this.maskCpu.rgba[idx + 2] / 255;
              }
            }
            const h = scatterRnd(t.seed, ci, cj, 3);
            if (h < block) continue;
            const sizeScale = 1 - 0.92 * young;
            if (!withMesh && sizeScale < 0.25) continue;

            const tree: NearbyTree = {
              lng: mxToLng((tx + uvx) / n),
              lat: myToLat((ty + uvy) / n),
              radius: 0.35 * Math.min(1, sizeScale),
            };
            if (withMesh) {
              const r = scatterRnd(t.seed, ci, cj, 4);
              let i = profile.start;
              const last = i + profile.count - 1;
              while (i < last && r >= forestChoices[i * 3]) i++;
              const height = forestChoices[i * 3 + 2] * (0.6 + 0.6 * scatterRnd(t.seed, ci, cj, 5))
                * sizeScale * this.grow;
              if (height < .05) continue;
              const scale = heightPage ? 2 ** (z - heightPage.z) : 1;
              const ground = heightPage?.cpu
                ? heightPage.layer < REGION_PAGES ? this.terrain.groundAt(tree.lat, tree.lng) ?? 0 : Math.max(0, samplePage(heightPage.cpu, (tx + uvx) / scale - heightPage.x, (ty + uvy) / scale - heightPage.y)) * EXAGGERATION
                : this.terrain.groundAt(tree.lat, tree.lng) ?? 0;
              const origin = t.centre.map((c, i) => c + t.east[i] * (uvx - .5) + t.south[i] * (uvy - .5)
                + t.up[i] * (ground - SINK)) as Vec3;
              tree.mesh = {
                origin, kind: forestChoices[i * 3 + 1], height,
                rotation: scatterRnd(t.seed, ci, cj, 6) * Math.PI * 2, hash: h, woodland: habitat === 1,
              };
            }
            out.push(tree);
          }
        }
      }
    }

    for (const pin of this.pinned) {
      if (Math.abs(pin.tilt ?? 0) > 0.3) continue;
      const geo = ecefToGeodetic(pin.origin);
      out.push({
        lat: geo.lat, lng: geo.lng, radius: 0.35,
        mesh: withMesh && pin.kind < SPECIES.length ? {
          origin: pin.origin, kind: pin.kind, height: pin.height * this.grow,
          rotation: pin.variation * Math.PI * 2, hash: pin.variation, woodland: false,
        } : undefined,
      });
    }
    return out;
  }

  pickNearbyTree(s: CameraState, reach: number): { lat: number; lng: number; dist: number } | undefined {
    const look = this.look;
    if (!look || this.grow <= 0) return;
    const { eye, forward } = cameraAxes(s);
    const { east, north, up } = enuAt(s.lat, s.lng);
    const ray: Vec3 = [dot(forward, east), dot(forward, north), dot(forward, up)];
    let best: (NearbyTree & { dist: number }) | undefined;
    for (const tree of this.nearbyTrees(s.lat, s.lng, reach + 1, true)) {
      const m = tree.mesh;
      if (!m) continue;
      const delta = sub(eye, m.origin);
      const ox = dot(delta, east), oy = dot(delta, north);
      if (Math.hypot(ox, oy) > reach + 1) continue;
      const gust = .35 + .65 * Math.sin(look.time * (1.1 + .5 * m.hash) + m.hash * 40);
      const bend = look.wind * this.kinds[m.kind].sway * gust * .03;
      const dist = rayTreeSurface([ox, oy, dot(delta, up)], ray, {
        height: m.height, turn: m.rotation, bare: look.kinds[m.kind].bare,
        sway: [look.windDir[0] * bend, look.windDir[1] * bend],
        radius: this.resourceRadii[m.kind],
      }, this.models[m.kind].resourceShape ?? this.models[m.kind], best?.dist ?? reach);
      if (dist !== undefined) best = { ...tree, dist };
    }
    return best?.mesh?.woodland ? best : undefined;
  }

  update(view: CameraView, engine: Engine): void {
    this.eye = view.eye;
    const geo = ecefToGeodetic(view.eye);
    const active = this.grow > 0 && !!this.look && view.eyeAboveGround < this.cfg.treeFar;
    this.terrain.habitat.update(geo.lat, geo.lng, view.eyeAboveGround, active, this.cfg.treeFar);
    this.noteKey(view);
    const viewChanged = !sameJobsKey(this.probe, this.previousView);
    if (viewChanged) copyJobsKey(this.previousView, this.probe);
    const cfgChanged = this.cfgVersion !== this.lastCfgVersion;
    const jobsChanged = cfgChanged || !this.keyValid || !reusableJobsKey(this.probe, this.key);
    if (jobsChanged) {
      this.keyValid = true;
      this.lastCfgVersion = this.cfgVersion;
      copyJobsKey(this.key, this.probe);
      this.prepare(view);
    }
    this.noteCasters();
    if (!this.jobCount || !this.look) {
      this.scatterDirty = this.statsDirty = false;
      if (this.pinned.length && this.look && this.grow > 0) this.writeLook(enuAt(engine.state.lat, engine.state.lng));
      return;
    }
    const axes = enuAt(engine.state.lat, engine.state.lng);
    const reach = shadowReach(engine, axes.up);
    const dirty = this.visibility.changed(jobsChanged || viewChanged, this.grow, reach, this.hiz.version,
      this.occlusion ? this.terrain.depthVersion : 0, this.occlusion ? engine.drawables : []);
    if (dirty) {
      this.scatterDirty = true;
      this.castPending = true;
      this.writeUniform(view, reach);
    }
    // The sway, sunlight and season are independent of visibility.
    this.writeLook(axes);
  }

  // What this frame builds its jobs from (JobsKey): the camera and the viewport, the mask, and the pages streaming under
  // the tiles.
  private noteKey(view: CameraView): void {
    const k = this.probe;
    for (let i = 0; i < 3; i++) k.eye[i] = view.eye[i];
    for (let i = 0; i < 16; i++) k.viewProj[i] = view.viewProj[i];
    k.tanHalfY = view.tanHalfY;
    k.aspect = view.aspect;
    k.near = view.near;
    k.viewportH = view.viewportH;
    k.eyeAboveGround = view.eyeAboveGround;
    k.growOn = this.grow > 0;
    k.hasLook = this.look !== null;
    k.occlusion = this.occlusion;
    k.maskEpoch = this.maskEpoch;
    const m = this.maskBox;
    if (!m) k.maskBox = null;
    else if (k.maskBox) for (let i = 0; i < 4; i++) k.maskBox[i] = m[i];
    else k.maskBox = [m[0], m[1], m[2], m[3]];
    k.heights = this.terrain.ranges.version?.() ?? 0;
    k.habitatVersion = this.terrain.habitat.version;
  }

  // The shadow pass draws the instances last frame's scatter made, so a change of them reaches it one frame later: the
  // version is bumped on the frame after the job table, the growth or the crowns changed.
  private noteCasters(): void {
    // Hash only when prepare rebuilt the job table.
    if (this.jobsDirty) {
      this.jobHash = hashWords(new Uint32Array(this.jobData, 0, this.jobCount * JOB_WORDS));
      this.jobsDirty = false;
    }
    let h = Math.imul(this.jobCount + 1, 31) + Math.round(this.grow * 1000);
    h = Math.imul(h ^ this.jobHash, 16777619);
    h = Math.imul(h ^ Math.round(this.treeReach * 10), 16777619);
    h = Math.imul(h ^ Math.round(this.detailReach * 10), 16777619);
    for (const k of this.look?.kinds ?? []) h = Math.imul(h ^ Math.round(k.bare * 1000), 16777619);
    if (this.castPending) this.shadowVersion++;
    this.castPending = h !== this.castHash;
    this.castHash = h;
  }

  // The job table: Ring 1 (z15 individual trees + details), Ring 2 (z13 macro clusters), Ring 3 (z12 far clusters).
  private prepare(view: CameraView): void {
    this.total = 0;
    this.jobCount = 0;
    this.jobsDirty = true;
    this.grassCoverage.length = 0;
    this.grassCoverageVersion++;
    if (this.grow <= 0 || !this.look) return;
    const eyeGeo = ecefToGeodetic(view.eye);
    const maxCap = habitatReach(eyeGeo.lat, Math.min(this.cfg.treeFar, TREE_FAR_CAP));
    const maxSpeciesTall = Math.max(...SPECIES.map((_, i) => this.kinds[i].tall));
    const treeFar = vegetationReach(view, maxSpeciesTall, Math.min(this.cfg.individualTreeFar, maxCap));
    const clusterFar = maxCap;
    const clusterStart = Math.min(treeFar * 0.62, Math.max(2_600, this.cfg.individualTreeFar * 0.56));
    const clusterMidFar = Math.min(clusterFar, Math.max(treeFar + 4_000, 24_000));
    const detailBudget = this.cfg.detailBudget ?? DETAIL_BUDGET;
    const detailNear = detailBudget > 0 ? DETAIL_NEAR * Math.min(1, detailBudget / DETAIL_BUDGET) : 0;
    const detailFar = DETAIL_KINDS.map((_, i) => detailBudget > 0 ? vegetationReach(view, this.kinds[SPECIES.length + i].tall, DETAIL_FAR_CAP) : 0);
    const cliffFar = detailBudget > 0 ? vegetationReach(view, 1.5, CLIFF_ROCK_CAP) : 0;
    const smallFar = Math.max(cliffFar, ...detailFar);
    const maxFar = Math.max(treeFar, clusterFar, smallFar);
    const grassFar = Math.min(clusterFar, MEADOW_FAR_CAP);
    this.treeFar = clusterFar;
    this.detailFar = detailFar;
    if (view.eyeAboveGround > maxFar) return;

    const planes = frustumPlanes(view);
    const z = SCATTER_ZOOM;
    const n = 2 ** z;
    const at = lngLatToTile(eyeGeo.lng, eyeGeo.lat, z);
    const width = (2 * Math.PI * 6378137 * Math.cos((eyeGeo.lat * Math.PI) / 180)) / n;
    const span = Math.ceil(Math.max(treeFar, smallFar) / width) + 1;
    type Want = { tile: TileInfo; cover: Resident; height: Page; keep: number; z: number; x: number; y: number; group: number; grid: number; d: number; dMin: number; n: number; cliffFar?: number; cx: number; cy: number; cz: number; radius: number };
    const trees: Want[] = [];
    const details: Want[] = [];
    const clusters: Want[] = [];
    const mask = this.maskBox;
    const x = Math.floor(at.x), y = Math.floor(at.y);
    const heights = this.terrain.ranges.version?.() ?? NaN;
    const reuse = this.windowX === x && this.windowY === y && this.windowSpan === span &&
      heights === this.windowHeights && this.tileWindow.length > 0;
    const retain = (2 * span + 1) ** 2 <= KEEP_TILES;
    if (!reuse) {
      this.tileWindow.length = 0;
      this.windowX = x;
      this.windowY = y;
      this.windowSpan = span;
      this.windowHeights = heights;
    }
    let index = 0;
    const c: Vec3 = [0, 0, 0];
    for (let ty = Math.max(0, Math.floor(at.y) - span); ty <= Math.min(n - 1, Math.floor(at.y) + span); ty++)
      for (let tx0 = Math.floor(at.x) - span; tx0 <= Math.floor(at.x) + span; tx0++) {
        const tx = ((tx0 % n) + n) % n;
        const t = reuse ? this.tileWindow[index++] : this.tile(tx, ty, z);
        if (!reuse && retain) this.tileWindow.push(t);
        const radius = t.boundRadius;
        c[0] = t.elevatedX - view.eye[0];
        c[1] = t.elevatedY - view.eye[1];
        c[2] = t.elevatedZ - view.eye[2];
        const d = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]);
        const dMin = Math.max(1, d - radius);
        if (dMin > Math.max(treeFar, smallFar, grassFar) + 5) continue;
        const guard = 10 + d * 0.009;
        const guardedMargin = tileMargin(planes, c, radius + guard);
        if (!guardedMargin) continue;
        const margin = Math.max(0, guardedMargin - guard);
        const cover = this.terrain.habitat.best(z, tx, ty);
        if (!cover) continue;
        const height = this.terrain.pages.best(z, tx, ty);
        if (!height || height.z < 8) continue;
        const forest = (t.forest ??= tileForest(this.biomeMap, tx, ty, z));
        if (t.coverKey !== cover.key) {
          t.shares = blockShares(cover, tx, ty, z);
          t.coverKey = cover.key;
        }
        const coverMix = t.shares!;
        if (coverMix[4] > 0 && dMin < grassFar) {
          this.grassCoverage.push({ x: tx, y: ty, frame: t, dMin });
        }
        const tree = coverMix[0] * forest.density + coverMix[4] * forest.openDensity;
        if (tree > 0 && dMin < treeFar) {
          const grid = treeGrid(t.width);
          const weight = budgetWeight(margin, radius, treeFar, d);
          trees.push({ tile: t, cover, height, z, x: tx0, y: ty, group: 0, grid, d, dMin, n: grid * grid * tree * weight, keep: 1, cx: c[0], cy: c[1], cz: c[2], radius });
        }
        if (detailBudget <= 0 || dMin >= smallFar) continue;
        const ruins = mask !== null && tx0 / n < mask[2] && (tx0 + 1) / n > mask[0] && ty / n < mask[3] && (ty + 1) / n > mask[1];
        DETAIL_KINDS.forEach((kind, i) => {
          const add = ruins ? RUIN_ADD[kind] : 0;
          if ((coverMix[i + 1] <= 0 && add <= 0) || dMin >= detailFar[i]) return;
          const grid = detailGrid(t.width, DETAIL_SPACING[kind]);
          const weight = budgetWeight(margin, radius, detailFar[i], d);
          const share = Math.max(coverMix[i + 1], add * 0.05);
          details.push({ tile: t, cover, height, z, x: tx0, y: ty, group: 1 + i, grid, d, dMin, n: grid * grid * share * weight, keep: 1, cx: c[0], cy: c[1], cz: c[2], radius });
        });
        if (dMin < cliffFar && cliffRockTile(t.lo, t.hi, EXAGGERATION)) {
          const grid = detailGrid(t.width, CLIFF_ROCK_SPACING);
          const weight = budgetWeight(margin, radius, cliffFar, d);
          details.push({ tile: t, cover, height, z, x: tx0, y: ty, group: 3, grid, d, dMin, n: grid * grid * 0.72 * weight, keep: 1, cliffFar, cx: c[0], cy: c[1], cz: c[2], radius });
        }
      }

    // Ring 2 (z13) and Ring 3 (z12): macro 5-tree grove clusters out to 60-85+ km with minimal CPU tiles.
    let clusterExpected = 0;
    const collectClusters = (cz: number, group: number, minD: number, maxD: number, spacing: number) => {
      if (maxD <= minD) return;
      const cn = 2 ** cz;
      const cat = lngLatToTile(eyeGeo.lng, eyeGeo.lat, cz);
      const cw = (2 * Math.PI * 6378137 * Math.cos((eyeGeo.lat * Math.PI) / 180)) / cn;
      const cspan = Math.min(18, Math.ceil(maxD / Math.max(1, cw)) + 1);
      for (let ty = Math.max(0, Math.floor(cat.y) - cspan); ty <= Math.min(cn - 1, Math.floor(cat.y) + cspan); ty++) {
        for (let tx0 = Math.floor(cat.x) - cspan; tx0 <= Math.floor(cat.x) + cspan; tx0++) {
          const tx = ((tx0 % cn) + cn) % cn;
          const t = this.tile(tx, ty, cz);
          const radius = t.boundRadius;
          const cx = t.elevatedX - view.eye[0];
          const cy = t.elevatedY - view.eye[1];
          const czPos = t.elevatedZ - view.eye[2];
          const d = Math.hypot(cx, cy, czPos);
          const dMin = Math.max(1, d - radius);
          if (dMin > maxD + 5 || d + radius < minD) continue;
          const guard = 20 + d * 0.009;
          const guardedMargin = tileMargin(planes, [cx, cy, czPos], radius + guard);
          if (!guardedMargin) continue;
          const cover = this.terrain.habitat.best(cz, tx, ty);
          if (!cover) continue;
          const height = this.terrain.pages.best(cz, tx, ty);
          if (!height || height.z < 6) continue;
          const forest = (t.forest ??= tileForest(this.biomeMap, tx, ty, cz));
          if (t.coverKey !== cover.key) {
            t.shares = blockShares(cover, tx, ty, cz);
            t.coverKey = cover.key;
          }
          const share = t.shares![0] * forest.density + t.shares![4] * forest.openDensity;
          if (share <= 0) continue;
          const grid = Math.max(8, Math.round(t.width / spacing));
          const weight = budgetWeight(Math.max(0, guardedMargin - guard), radius, maxD, d);
          const est = grid * grid * share * weight;
          clusterExpected += est;
          clusters.push({ tile: t, cover, height, z: cz, x: tx0, y: ty, group, grid, d, dMin, n: est, keep: 1, cx, cy, cz: czPos, radius });
        }
      }
    };
    collectClusters(CLUSTER_MID_ZOOM, 4, clusterStart, clusterMidFar, CLUSTER_MIN_SPACING_Z13);
    if (clusterFar > clusterMidFar * 0.85) {
      collectClusters(CLUSTER_FAR_ZOOM, 5, clusterMidFar * 0.82, clusterFar, CLUSTER_MIN_SPACING_Z12);
    }

    const clusterKeep = clusterExpected > this.cfg.clusterBudget * BUDGET_SHARE
      ? Math.max(1 / 16, (this.cfg.clusterBudget * BUDGET_SHARE) / Math.max(1, clusterExpected))
      : 1;
    for (const w of clusters) w.keep = clusterKeep;

    this.treeReach = thinReach(trees, this.cfg.treeBudget * BUDGET_SHARE, TREE_NEAR);
    this.detailReach = detailBudget > 0 ? thinReach(details, detailBudget * BUDGET_SHARE, detailNear) : 0;
    for (const w of trees) w.keep = keepAt(w.dMin, this.treeReach, TREE_NEAR);
    for (const w of details) w.keep = detailBudget > 0 ? keepAt(w.dMin, this.detailReach, detailNear) : 0;
    fitCandidates(trees, details, CANDIDATE_BUDGET);

    const all = [...trees, ...details, ...clusters];
    if (all.length > this.jobCapacity) this.jobs = this.jobBuffer(all.length);
    const words = new Uint32Array(this.jobData);
    const floats = new Float32Array(this.jobData);
    let total = 0;
    let count = 0;
    const activeProfiles = new Set<ReturnType<typeof tileForest>>();
    const activeKinds = new Set<number>();
    let expected = 0;
    for (const w of all) {
      if (!w.keep) continue;
      if (!w.group) expected += w.n * Math.min(w.keep, keepAt(w.d, this.treeReach, TREE_NEAR));
      const stride = candidateStride(w.keep);
      const cols = Math.ceil(w.grid / stride);
      const t = w.tile;
      const forest = t.forest!;
      if (w.group === 0 || w.group >= 4) activeProfiles.add(forest);
      else activeKinds.add(SPECIES.length + w.group - 1);
      const wn = 2 ** w.z;
      const tx = ((w.x % wn) + wn) % wn;
      const o = count * JOB_WORDS;
      for (let i = 0; i < 3; i++) {
        floats[o + i] = t.centre[i] - 0.5 * (t.east[i] + t.south[i]) - view.eye[i];
        floats[o + 4 + i] = t.east[i];
        floats[o + 8 + i] = t.south[i];
      }
      words[o + 3] = total;
      words[o + 7] = cols;
      words[o + 11] = w.grid;
      words[o + 12] = stride;
      words[o + 13] = w.group;
      words[o + 14] = w.cliffFar ? (t.seed ^ 0x9e3779b9) >>> 0 : t.seed;
      const hp = w.height;
      words[o + 15] = hp ? hp.layer : NO_PAGE;
      const cp = w.cover;
      words[o + 16] = cp.layer;
      words[o + 17] = forest.id;
      floats[o + 18] = (t.hi - t.lo) * 0.5;
      if (forest.corners) words.set(forest.corners, o + 36);
      pageUv(floats, o + 20, tx, w.y, hp, w.z);
      pageUv(floats, o + 24, tx, w.y, cp, w.z);
      if (mask) {
        const sx = 1 / wn / (mask[2] - mask[0]);
        const sy = 1 / wn / (mask[3] - mask[1]);
        floats.set([(w.x / wn - mask[0]) / (mask[2] - mask[0]), (w.y / wn - mask[1]) / (mask[3] - mask[1]), sx, sy], o + 28);
      } else floats.set([0, 0, 0, 0], o + 28);
      floats[o + 32] = w.keep;
      floats[o + 33] = w.cliffFar ?? 0;
      floats[o + 34] = w.cliffFar ? talusSnowline(t.lat) : 0;
      floats[o + 35] = (t.lo + t.hi) * 0.5;
      floats[o + 44] = w.cx;
      floats[o + 45] = w.cy;
      floats[o + 46] = w.cz;
      floats[o + 47] = w.radius;
      total += cols * cols;
      count++;
    }
    this.total = total;
    for (const profile of activeProfiles) for (const kind of profile.kinds) activeKinds.add(kind);
    this.jobKinds = [...activeKinds];
    this.jobCount = count;
    this.stats = { jobs: count, candidates: total, reach: this.treeReach, expected: Math.round(expected), clusterJobs: clusters.length };
    this.clusterStart = clusterStart;
    this.clusterMidFar = clusterMidFar;
    this.clusterKeep = clusterKeep;
    this.indivFar = treeFar;
    if (!count) return;
    this.device.queue.writeBuffer(this.jobs, 0, this.jobData, 0, count * JOB_WORDS * 4);
  }

  private clusterStart = 4500;
  private clusterMidFar = 24_000;
  private clusterKeep = 1;
  private indivFar = 8_000;

  get grassTiles(): readonly GrassScatterTile[] {
    return this.grassCoverage;
  }

  get scatterVersion(): number {
    return this.grassCoverageVersion;
  }

  get treeDrawDistance(): number {
    return this.grow > 0 ? this.treeFar : 0;
  }

  private writeUniform(view: CameraView, reach: Vec3): void {
    const planes = frustumPlanes(view);
    const d = this.data;
    const u = new Uint32Array(d.buffer);
    let k = 0;
    const put = (...v: number[]) => (d.set(v, k), (k += v.length));
    for (const p of planes) put(...p);
    const total = this.total;
    const count = this.jobCount;
    put(...reach, total);
    u.set([count, 0, FOREST_KINDS, this.clusterSlot], k);
    k += 4;
    put(this.indivFar, ...this.detailFar);
    put(this.treeReach === Infinity ? 1e9 : this.treeReach, this.detailReach === Infinity ? 1e9 : this.detailReach, this.grow, EXAGGERATION);
    const detailBudget = this.cfg.detailBudget ?? DETAIL_BUDGET;
    const detailNear = detailBudget > 0 ? DETAIL_NEAR * Math.min(1, detailBudget / DETAIL_BUDGET) : 0;
    put(TREE_NEAR, detailNear, SINK, view.viewportH / (2 * view.tanHalfY));
    put(this.cfg.lod0Far, this.cfg.meshFar, this.clusterStart, this.clusterMidFar);
    put(this.treeFar, 1.85, 3.85, this.clusterKeep);
    for (let i = 0; i < SOLID_MAP_VEC4 * 4; i++) {
      u[k++] = i < FOREST_KINDS ? this.solidSlotOfKind[i] : NO_PAGE;
    }
    for (let s = 0; s < this.slotCount; s++) (u.set([this.bases[s], this.caps[s], 0, 0], k), (k += 4));
    put(0, 0, 0, 0); // cover id 0: nothing grows
    for (const c of COVER_TABLE) put(c.tree ? 1 : c.open ? 2 : 0, c.bush, c.reed, c.boulder);
    for (const p of gpuProfiles) put(p.start, p.count, p.density, p.openDensity);
    put(0, RUIN_ADD.bush, RUIN_ADD.reed, RUIN_ADD.boulder);
    DETAIL_KINDS.forEach((kind) => put(...DETAIL_SIZE[kind], Math.max(...COVER_TABLE.map((c) => c[kind])) + RUIN_ADD[kind], 0));
    put(...view.viewProj);
    const hz = this.hiz.texture;
    put(view.near, view.tanHalfY * view.aspect, view.tanHalfY, this.occlusion && hz ? this.hiz.levels : 0);
    put(hz?.width ?? 1, hz?.height ?? 1, 0, 0);
    put(this.key.eye[0] - view.eye[0], this.key.eye[1] - view.eye[1], this.key.eye[2] - view.eye[2], 0);
    if (k !== this.uniformFloats) throw new Error(`forest uniform out of step with forestScatter.wgsl: ${k} !== ${this.uniformFloats}`);
    this.device.queue.writeBuffer(this.uniform, 0, d);
  }

  wantsHiZ(): boolean {
    return this.scatterDirty && this.occlusion;
  }

  compute(encoder: GPUCommandEncoder): void {
    if (!this.jobCount) return;
    if (this.scatterDirty) {
      this.scatterDirty = false;
      this.dispatch(encoder);
      this.statsDirty = true;
    }
    if (this.statsDirty && !this.statsBusy && performance.now() - this.statsAt > STATS_MS) {
      this.statsDirty = false;
      this.statsWanted = true;
      encoder.copyBufferToBuffer(this.counts, 0, this.statsRead, 0, this.counters * 4);
    }
  }

  private dispatch(encoder: GPUCommandEncoder): void {
    this.scatterEye = this.eye;
    this.drawnKinds = this.jobKinds;
    encoder.clearBuffer(this.counts);
    encoder.clearBuffer(this.workgroupCount);
    if (this.hiz.version !== this.hizVersion) {
      this.hizVersion = this.hiz.version;
      this.cullGroup = this.scatterGroup = null;
    }
    const cullGroup = (this.cullGroup ??= this.device.createBindGroup({
      layout: this.cullPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 1, resource: { buffer: this.jobs } },
        { binding: 8, resource: this.hiz.texture!.createView() },
        { binding: 10, resource: { buffer: this.workgroups } },
        { binding: 11, resource: { buffer: this.workgroupCount } },
      ],
    }));
    const prepGroup = (this.prepGroup ??= this.device.createBindGroup({
      layout: this.prepPipe.getBindGroupLayout(0),
      entries: [
        { binding: 11, resource: { buffer: this.workgroupCount } },
        { binding: 12, resource: { buffer: this.dispatchArgs } },
      ],
    }));
    const group = (this.scatterGroup ??= this.device.createBindGroup({
      layout: this.scatterPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 1, resource: { buffer: this.jobs } },
        { binding: 2, resource: { buffer: this.instances } },
        { binding: 3, resource: { buffer: this.counts } },
        { binding: 5, resource: this.terrain.pages.texture.createView({ dimension: "2d-array" }) },
        { binding: 6, resource: this.terrain.habitat.texture.createView({ dimension: "2d-array" }) },
        { binding: 7, resource: this.maskTexture.createView() },
        { binding: 8, resource: this.hiz.texture!.createView() },
        { binding: 9, resource: { buffer: this.choices } },
        { binding: 10, resource: { buffer: this.workgroups } },
        { binding: 11, resource: { buffer: this.workgroupCount } },
      ],
    }));
    const pass = encoder.beginComputePass({ label: "forest scatter", timestampWrites: this.timer?.passWrites() });
    pass.setPipeline(this.cullPipe);
    pass.setBindGroup(0, cullGroup);
    pass.dispatchWorkgroups(this.jobCount);
    pass.setPipeline(this.prepPipe);
    pass.setBindGroup(0, prepGroup);
    pass.dispatchWorkgroups(1);
    pass.setPipeline(this.scatterPipe);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroupsIndirect(this.dispatchArgs, 0);
    pass.setPipeline(this.finalizePipe);
    pass.setBindGroup(0, this.finalizeGroup());
    pass.dispatchWorkgroups(Math.ceil(this.slotCount / 64));
    pass.end();
    this.timer?.resolveInto(encoder);
  }

  afterSubmit(): void {
    this.timer?.afterSubmit();
    if (!this.statsWanted) return;
    this.statsWanted = false;
    this.statsBusy = true;
    this.statsAt = performance.now();
    this.statsRead
      .mapAsync(GPUMapMode.READ)
      .then(() => {
        const c = new Uint32Array(this.statsRead.getMappedRange()).slice();
        this.statsRead.unmap();
        const slots = [...c.subarray(0, this.slotCount)];
        const clusters = Math.min(slots[this.clusterSlot] ?? 0, this.caps[this.clusterSlot] ?? 0);
        this.culling = {
          slots,
          drawn: slots.reduce((a, n, s) => a + Math.min(n, this.caps[s]), 0),
          clusters,
          over: slots.reduce((a, n, s) => a + Math.max(0, n - this.caps[s]), 0),
          frustum: c[this.slotCount],
          occluded: c[this.slotCount + 1],
        };
      })
      .catch(() => {})
      .finally(() => (this.statsBusy = false));
  }

  // Pins arrive sorted by species. Both passes share the same contiguous instance runs.
  private drawPins(pass: GPURenderPassEncoder, shadow: boolean): void {
    const bytes = this.pinned.length * INSTANCE_BYTES;
    const tiltBytes = this.pinned.length * 16;
    pass.setPipeline(shadow ? this.pinShadowPipe : this.pinMeshPipe);
    pass.setVertexBuffer(1, this.pinBuffer!, shadow ? bytes : 0, bytes);
    pass.setVertexBuffer(2, this.pinTiltBuffer!, 0, tiltBytes);
    for (let first = 0; first < this.pinned.length;) {
      const kind = this.pinned[first].kind;
      let end = first + 1;
      while (end < this.pinned.length && this.pinned[end].kind === kind) end++;
      const r = this.meshes.ranges[kind];
      pass.drawIndexed(r.count, end - first, r.firstIndex, r.baseVertex, first);
      first = end;
    }
    pass.setPipeline(shadow ? this.shadowPipe : this.meshPipe);
  }

  draw(pass: GPURenderPassEncoder): void {
    if (!this.jobCount && !(this.pinned.length && this.look && this.grow > 0)) return;
    pass.setBindGroup(1, this.drawGroup);
    pass.setPipeline(this.meshPipe);
    pass.setVertexBuffer(0, this.meshes.vertices);
    pass.setIndexBuffer(this.meshes.indices, "uint32");
    if (this.pinned.length) this.drawPins(pass, false);
    if (!this.jobCount) return;
    for (const k of this.drawnKinds) {
      pass.setVertexBuffer(1, this.instances, this.bases[k] * INSTANCE_BYTES, this.caps[k] * INSTANCE_BYTES);
      pass.drawIndexedIndirect(this.args, k * 20);
    }
    if (this.solidKinds.length) {
      pass.setPipeline(this.solidMeshPipe);
      for (const k of this.drawnKinds) {
        const s = this.solidSlotOfKind[k];
        if (s === NO_PAGE) continue;
        pass.setVertexBuffer(1, this.instances, this.bases[s] * INSTANCE_BYTES, this.caps[s] * INSTANCE_BYTES);
        pass.drawIndexedIndirect(this.args, s * 20);
      }
    }
    pass.setPipeline(this.impostorPipe);
    this.drawImpostors(pass, true, true);
    pass.setPipeline(this.clusterPipe);
    pass.setVertexBuffer(0, this.instances, this.bases[this.clusterSlot] * INSTANCE_BYTES, this.caps[this.clusterSlot] * INSTANCE_BYTES);
    pass.drawIndirect(this.args, this.clusterSlot * 20);
  }

  private drawImpostors(pass: GPURenderPassEncoder, details: boolean, distant = true): void {
    const end = details ? this.slotCount : this.detailSlot;
    for (let k = this.band0Slot; k < end; k++) {
      if (!distant && k === this.band1Slot) continue;
      pass.setVertexBuffer(0, this.instances, this.bases[k] * INSTANCE_BYTES, this.caps[k] * INSTANCE_BYTES);
      pass.drawIndirect(this.args, k * 20);
    }
  }

  drawShadow(pass: GPURenderPassEncoder, shadow: ShadowMap): void {
    if (!this.jobCount || !this.scatterEye) return;
    const near = shadow.castStart < TREE_NEAR + CASTER_SLACK;
    const models = near && shadow.castTexel <= MESH_SHADOW_TEXEL;
    pass.setBindGroup(1, this.drawGroup);
    if (models) {
      pass.setPipeline(this.shadowPipe);
      pass.setVertexBuffer(0, this.meshes.vertices);
      pass.setIndexBuffer(this.meshes.indices, "uint32");
      if (this.pinned.length) this.drawPins(pass, true);
      for (const k of this.drawnKinds) {
        pass.setVertexBuffer(1, this.instances, this.bases[k] * INSTANCE_BYTES, this.caps[k] * INSTANCE_BYTES);
        pass.drawIndexedIndirect(this.args, k * 20);
      }
      if (this.solidKinds.length) {
        pass.setPipeline(this.solidShadowPipe);
        for (const k of this.drawnKinds) {
          const s = this.solidSlotOfKind[k];
          if (s === NO_PAGE) continue;
          pass.setVertexBuffer(1, this.instances, this.bases[s] * INSTANCE_BYTES, this.caps[s] * INSTANCE_BYTES);
          pass.drawIndexedIndirect(this.args, s * 20);
        }
      }
    }
    pass.setPipeline(this.impostorShadowPipe);
    if (near && !models) {
      for (const k of this.drawnKinds) {
        if (k >= SPECIES.length) continue;
        pass.setVertexBuffer(0, this.instances, this.bases[k] * INSTANCE_BYTES, this.caps[k] * INSTANCE_BYTES);
        pass.drawIndirect(this.args, this.quadArgsOffset + k * 16);
        const s = this.solidSlotOfKind[k];
        if (s !== NO_PAGE) {
          pass.setVertexBuffer(0, this.instances, this.bases[s] * INSTANCE_BYTES, this.caps[s] * INSTANCE_BYTES);
          pass.drawIndirect(this.args, this.quadArgsOffset + s * 16);
        }
      }
    }
    this.drawImpostors(pass, models, shadow.castReach(this.scatterEye) >= DISTANT_TREES);
  }

  private finalizeGroupCache: GPUBindGroup | null = null;
  private finalizeGroup(): GPUBindGroup {
    return (this.finalizeGroupCache ??= this.device.createBindGroup({
      layout: this.finalizePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 3, resource: { buffer: this.counts } },
        { binding: 4, resource: { buffer: this.args } },
      ],
    }));
  }

  private writeLook(axes: { east: Vec3; north: Vec3; up: Vec3 }): void {
    const l = this.look!;
    const d = this.lookData;
    d.set([...axes.east, 0, ...axes.north, 0, ...axes.up, 0, ...l.light, l.sunStrength, l.daylight, l.time, l.wind, 0, ...l.windDir, 0, 0, ...l.bare, 0, ...l.snowColour, 0], 0);
    for (let k = 0; k < FOREST_KINDS; k++) {
      const info = this.kinds[k];
      const s = l.kinds[k];
      d.set([info.season, info.sway, s.snow, s.bare], 32 + k * 4);
      d.set([...s.colA, this.atlas.radius[k]], 32 + (FOREST_KINDS + k) * 4);
      d.set([...s.colB, this.atlas.clusterRadius[k]], 32 + (2 * FOREST_KINDS + k) * 4);
      d.set([...info.leaf, 0], 32 + (3 * FOREST_KINDS + k) * 4);
    }
    const se = this.scatterEye ?? this.eye;
    d.set([se[0] - this.eye[0], se[1] - this.eye[1], se[2] - this.eye[2], 0], LOOK_FLOATS - 4);
    this.device.queue.writeBuffer(this.lookBuffer, 0, d);
    if (this.pinned.length) {
      if (this.pinned.length > this.pinCapacity) {
        this.pinCapacity = 2 ** Math.ceil(Math.log2(this.pinned.length));
        this.pinBuffer?.destroy();
        this.pinTiltBuffer?.destroy();
        this.pinBuffer = undefined;
        this.pinTiltBuffer = undefined;
        this.pinData = new Float32Array(this.pinCapacity * 16);
        this.pinTiltData = new Float32Array(this.pinCapacity * 4);
      }
      // Shadow vertices add forest.shift, so their instances are relative to the scatter eye.
      this.pinBuffer ??= this.device.createBuffer({ label: "pinned trees", size: this.pinData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      this.pinTiltBuffer ??= this.device.createBuffer({ label: "pinned tree tilts", size: this.pinTiltData.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      const stride = this.pinned.length * 8;
      const data = this.pinData;
      const tiltData = this.pinTiltData;
      for (let n = 0; n < this.pinned.length; n++) {
        const { origin, height, shade, kind, variation, tilt = 0, tiltDir = 0, pivotZ = 0 } = this.pinned[n];
        const at = n * 8;
        for (let i = 0; i < 3; i++) {
          data[at + i] = origin[i] - this.eye[i];
          data[at + stride + i] = origin[i] - se[i];
        }
        data[at + 3] = height * this.grow;
        data[at + 4] = variation * Math.PI * 2;
        data[at + 5] = variation;
        data[at + 6] = shade;
        data[at + 7] = kind;
        data.copyWithin(at + stride + 3, at + 3, at + 8);
        const ta = n * 4;
        tiltData[ta] = tilt;
        tiltData[ta + 1] = Math.cos(tiltDir);
        tiltData[ta + 2] = Math.sin(tiltDir);
        tiltData[ta + 3] = pivotZ;
      }
      this.device.queue.writeBuffer(this.pinBuffer, 0, data, 0, 2 * stride);
      this.device.queue.writeBuffer(this.pinTiltBuffer, 0, tiltData, 0, this.pinned.length * 4);
    }
  }

  private tile(x: number, y: number, z = SCATTER_ZOOM): TileInfo {
    const key = z * 1_073_741_824 + y * 2 ** z + x;
    let t = this.tiles.get(key);
    if (t) {
      this.tiles.delete(key);
      this.tiles.set(key, t);
    } else {
      if (this.tiles.size >= MAX_TILES) dropOldest(this.tiles, KEEP_TILES);
      const frame = tileFrame(x, y, z);
      t = { ...frame, seed: (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0, lo: 0, hi: 0, source: NaN, rangeVersion: NaN,
        elevatedX: 0, elevatedY: 0, elevatedZ: 0, boundRadius: 0 };
      this.tiles.set(key, t);
    }
    const ranges = this.terrain.ranges;
    const version = ranges.version?.() ?? NaN;
    if (version === t.rangeVersion) return t;
    t.rangeVersion = version;
    const src = ranges.source!(z, x, y);
    if (src !== t.source) {
      t.source = src;
      const r = ranges.range(z, x, y);
      t.lo = r?.min ?? 0;
      t.hi = r?.max ?? 0;
      const h = (t.lo + t.hi) / 2;
      t.elevatedX = t.centre[0] + t.up[0] * h;
      t.elevatedY = t.centre[1] + t.up[1] * h;
      t.elevatedZ = t.centre[2] + t.up[2] * h;
      t.boundRadius = Math.sqrt(t.radius * t.radius + 0.25 * (t.hi - t.lo) ** 2) + TILE_SLACK;
    }
    return t;
  }

  private jobBuffer(jobs: number): GPUBuffer {
    this.jobs?.destroy();
    this.jobCapacity = 2 ** Math.ceil(Math.log2(Math.max(256, jobs)));
    this.jobData = new ArrayBuffer(this.jobCapacity * JOB_WORDS * 4);
    this.cullGroup = this.scatterGroup = null;
    return this.device.createBuffer({ label: "forest jobs", size: this.jobData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  }

  private createMask(mask: ForestMask | null): GPUTexture {
    const w = mask?.width ?? 1;
    const h = mask?.height ?? 1;
    const t = this.device.createTexture({ label: "forest mask", size: [w, h], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: t }, mask?.rgba ?? new Uint8Array(4), { bytesPerRow: w * 4 }, [w, h]);
    return t;
  }
}

// The mean tree, bush, reed and boulder share of the cover blocks under tile (z, x, y).
function blockShares(page: { z: number; x: number; y: number; blocks: Float32Array }, x: number, y: number, z = SCATTER_ZOOM): number[] {
  const k = 2 ** (z - page.z);
  const B = COVER_BLOCKS;
  const u = ((x - page.x * k) / k) * B;
  const v = ((y - page.y * k) / k) * B;
  const i0 = Math.max(0, Math.floor(u));
  const j0 = Math.max(0, Math.floor(v));
  const i1 = Math.min(B - 1, Math.max(i0, Math.ceil(u + B / k) - 1));
  const j1 = Math.min(B - 1, Math.max(j0, Math.ceil(v + B / k) - 1));
  const out = [0, 0, 0, 0, 0];
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (let g = 0; g < COVER_CHANNELS; g++) out[g] += page.blocks[(j * B + i) * COVER_CHANNELS + g];
  const n = (i1 - i0 + 1) * (j1 - j0 + 1);
  return out.map((s) => s / n);
}

// Tile (z, x, y) uv -> a page's uv: offset xy, scale z.
function pageUv(out: Float32Array, o: number, x: number, y: number, page: { z: number; x: number; y: number } | null, z = SCATTER_ZOOM): void {
  if (!page) return void out.set([0, 0, 1, 0], o);
  const k = 2 ** (z - page.z);
  out.set([(x - page.x * k) / k, (y - page.y * k) / k, 1 / k, 0], o);
}

// 32-bit hash matching forestScatter.wgsl mixu / rnd.
function mixu(x: number): number {
  let h = x >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h;
}

function scatterRnd(seed: number, i: number, j: number, salt: number): number {
  const h = mixu((seed ^ mixu((i ^ mixu((j ^ mixu(salt)) >>> 0)) >>> 0)) >>> 0);
  return (h >>> 8) / 16777216;
}

// How far a tree's shadow reaches over the ground per metre of its height (ECEF, along the ground away from the sun),
// for the scatter to keep the trees out of view whose shadows fall into it; zero without shadows. `up` is the target's.
function shadowReach(engine: Engine, up: Vec3): Vec3 {
  if (engine.shadow.fade <= 0) return [0, 0, 0];
  const sun = engine.light(engine.state).sun;
  const sinEl = sun[0] * up[0] + sun[1] * up[1] + sun[2] * up[2];
  const flat: Vec3 = [sun[0] - up[0] * sinEl, sun[1] - up[1] * sinEl, sun[2] - up[2] * sinEl];
  const cosEl = Math.hypot(flat[0], flat[1], flat[2]);
  if (sinEl <= 0.02 || cosEl < 1e-6) return [0, 0, 0];
  const k = -Math.min(MAX_SHADOW_REACH, cosEl / sinEl) / cosEl;
  return [flat[0] * k, flat[1] * k, flat[2] * k];
}
