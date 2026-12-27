#include "hizCull"

// GPU tree & macro-cluster scatter (scene/forest.ts):
// 1. `cullJobs` performs hierarchical tile + 4x4 sub-tile frustum and Hi-Z culling
//    and compacts surviving workgroups into `workgroups`.
// 2. `prepareDispatch` writes the 2D indirect dispatch args for `scatter`.
// 3. `scatter` evaluates candidates with O(1) job lookup, Earth curvature correction,
//    LOD0/LOD1/LOD2/Cluster selection, and workgroup shared-memory compaction for
//    impostor/cluster/detail bands (up to 64x fewer global atomics on iGPUs).
// 4. `finalize` converts atomic counts into indirect draw instance counts.

struct Job {
  corner: vec3f, // the tile's north-west corner at height 0, relative to the eye (ECEF m)
  start: u32,    // first candidate index (kept for CPU diagnostics)
  east: vec3f,   // across the tile, u 0 -> 1
  cols: u32,     // candidates per row at this stride
  south: vec3f,  // down the tile, v 0 -> 1
  grid: u32,     // candidates per side at full density
  stride: u32,
  group: u32,    // 0 trees, 1 bush, 2 reed, 3 boulder, 4 z13 cluster, 5 z12 cluster
  seed: u32,
  hLayer: u32,   // height page layer (NO_PAGE: none)
  cLayer: u32,   // cover page layer
  biome: u32,    // a uniform tile, or 0 to mix its corners
  halfRelief: f32, // half of (hi - lo) terrain height for conservative sub-tile bounds
  p2: u32,
  hPage: vec4f,  // tile uv -> height page uv: xy offset, z scale
  cPage: vec4f,  // tile uv -> cover page uv
  mask: vec4f,   // tile uv -> game mask uv: xy offset, zw scale (0: the mask does not reach the tile)
  misc: vec4f,   // x maximum keep, y talus reach (0 for ordinary scatter), z permanent snow altitude, w tile mid height
  biomes: vec4u, // four packed raster IDs per tile corner
  weights: vec4u,// each corner's bilinear fractions as unorm16 pairs
  bounds: vec4f, // xyz tile bounding sphere center (eye-relative), w radius
};

struct DispatchArgs {
  x: u32,
  y: u32,
  z: u32,
};

struct Scatter {
  planes: array<vec4f, 5>, // view frustum (sides and near), eye-relative
  up: vec4f,               // xyz shadow reach vector per m of height (0: off), w candidates in all
  dims: vec4u,             // x jobs, y reserved, z solid slot offset, w cluster slot index
  far: vec4f,              // x individual treeFar, y bushFar, z reedFar, w boulderFar
  reach: vec4f,            // x full-density reach of trees, y of details, z grow 0..1, w terrain exaggeration
  near: vec4f,             // x full-density tree radius, y detail radius, z sink below ground (m), w focal length in CSS px
  lod: vec4f,              // x lod0Far, y meshFar (LOD1), z clusterStart (z13), w clusterMidFar (z13->z12)
  clusterCfg: vec4f,       // x clusterFar (z12), y z13 scale, z z12 scale, w clusterKeep
  solidMap: array<vec4u, ${SOLID_MAP_VEC4}>, // 4 kinds per vec4u: solid slot index or 0xffffffff
  slots: array<vec4u, ${SLOTS}>,             // per draw: x first instance, y capacity
  cover: array<vec4f, ${COVER_IDS}>,         // per cover id: tree (0/1/2), bush, reed, boulder shares
  profiles: array<vec4f, ${PROFILES}>,       // choice start, count, wooded density, open density
  ruin: vec4f,                               // shares the ruins add: y bush, z reed, w boulder
  sizes: array<vec4f, 3>,                    // details: x lo, y hi, z max share
  viewProj: mat4x4f,                         // the frame's, eye-relative
  occl: vec4f,                               // x near plane (m), y tan half fov x, z tan half fov y, w Hi-Z levels (0: off)
  hizSize: vec4f,                            // xy Hi-Z level 0 size (texels)
  jobShift: vec4f,                           // original job eye minus current eye, in metres
};

@group(0) @binding(0) var<uniform> sc: Scatter;
@group(0) @binding(1) var<storage, read> jobs: array<Job>;
@group(0) @binding(2) var<storage, read_write> instances: array<vec4f>; // 2 per instance
@group(0) @binding(3) var<storage, read_write> counts: array<atomic<u32>, ${COUNTERS}>;
@group(0) @binding(4) var<storage, read_write> args: array<u32>; // 5 per slot (drawIndexedIndirect / drawIndirect)
@group(0) @binding(5) var heights: texture_2d_array<f32>;
@group(0) @binding(6) var cover: texture_2d_array<u32>;
@group(0) @binding(7) var gameMask: texture_2d<f32>;
@group(0) @binding(8) var hiz: texture_2d<f32>;
struct TreeChoice {
  upto: f32,
  kind: f32,
  height: f32,
};
@group(0) @binding(9) var<storage, read> choices: array<TreeChoice>;
@group(0) @binding(10) var<storage, read_write> workgroups: array<vec2u>; // x jobIdx, y (subIdx << 16) | localWg
@group(0) @binding(11) var<storage, read_write> workgroupCount: atomic<u32>;
@group(0) @binding(12) var<storage, read_write> dispatchArgs: DispatchArgs;

const NO_PAGE = 0xffffffffu;
const DEM = 256.0;
const TAU = 6.2831853;
const INV_TWO_EARTH_R = 0.5 / 6378137.0;
const MIN_KEEP = 1.0 / 16.0;
const REJECTED = 0u;
const FRUSTUM = 1u;
const OCCLUDED = 2u;
const DRAWN = 3u;
const BAND_CLUSTER = 0u;
const BAND_NEAR = 1u;
const BAND_MID = 2u;
const BAND_DETAIL = 3u;
const BAND_SLOTS = array<u32, 4>(${CLUSTER_SLOT}u, ${BAND0_SLOT}u, ${BAND1_SLOT}u, ${DETAIL_SLOT}u);

var<workgroup> wgTileKeep: u32;
var<workgroup> wgFrustum: atomic<u32>;
var<workgroup> wgOccluded: atomic<u32>;
var<workgroup> wgBandCount: array<atomic<u32>, 4>;
var<workgroup> wgBandBase: array<u32, 4>;

fn mixu(x: u32) -> u32 {
  var h = x;
  h ^= h >> 16u;
  h *= 0x7feb352du;
  h ^= h >> 15u;
  h *= 0x846ca68bu;
  h ^= h >> 16u;
  return h;
}

// 0..1 from the tile seed, the cell and a salt.
fn rnd(seed: u32, i: u32, j: u32, salt: u32) -> f32 {
  return f32(mixu(seed ^ mixu(i ^ mixu(j ^ mixu(salt)))) >> 8u) / 16777216.0;
}

// Mirror the small spill across the tile edge rather than drawing a row against it.
fn treeUv(cell: vec2u, random: vec2f, grid: f32) -> vec2f {
  let bits = cell.x | cell.y;
  let width = select(select(1.125, 1.5, (bits & 1u) == 0u), 1.875, (bits & 3u) == 0u);
  let p = vec2f(cell) + 0.5 + (2.0 * random - 1.0) * width;
  return (grid - abs(grid - abs(p))) / grid;
}

// Rank the full grid once, independent of the stride used to dispatch it.
fn cellRank(i: u32, j: u32, r: f32) -> f32 {
  let bits = i | j;
  if ((bits & 3u) == 0u) {
    return r * MIN_KEEP;
  }
  return (1.0 + 3.0 * r) * select(0.25, MIN_KEEP, (bits & 1u) == 0u);
}

// Bilinear height from a bordered page (terrain.wgsl pageHeight).
fn pageHeight(layer: u32, uv: vec2f) -> f32 {
  let regional = u32(layer) < ${REGIONAL_LAYERS}u;
  let p = uv * DEM + select(0.5, 1.0, regional);
  let i0 = clamp(vec2i(floor(p)), vec2i(0), vec2i(256));
  let f = clamp(p - vec2f(i0), vec2f(0.0), vec2f(1.0));
  let l = i32(layer);
  let a = textureLoad(heights, i0, l, 0).r;
  let b = textureLoad(heights, i0 + vec2i(1, 0), l, 0).r;
  let c = textureLoad(heights, i0 + vec2i(0, 1), l, 0).r;
  let d = textureLoad(heights, i0 + vec2i(1, 1), l, 0).r;
  if (regional) {
    return select(d + (c - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y), a + (b - a) * f.x + (c - a) * f.y, f.x + f.y <= 1.0);
  }
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

fn visible(c: vec3f, r: f32) -> bool {
  return hizFrustumVisible(sc.planes, c, r);
}

fn castsIntoView(p: vec3f, up: vec3f, size: f32) -> bool {
  let reach = sc.up.xyz * size;
  let len = length(reach);
  if (len == 0.0) {
    return false;
  }
  return visible(p + up * (0.25 * size) + reach * 0.5, 0.5 * len + (0.75 + ${CASTER_MARGIN}) * size);
}

fn occluded(c: vec3f, r: f32) -> bool {
  return hizOccluded(hiz, sc.viewProj, sc.occl, sc.hizSize.xy, c, r);
}

fn solidSlotOf(kind: u32) -> u32 {
  let v = sc.solidMap[kind >> 2u];
  let idx = kind & 3u;
  if (idx == 0u) { return v.x; }
  if (idx == 1u) { return v.y; }
  if (idx == 2u) { return v.z; }
  return v.w;
}

fn tileShadowEligible(center: vec3f, radius: f32, isTree: bool) -> bool {
  if (!isTree) {
    return false;
  }
  let reach = sc.up.xyz * 30.0;
  let len = length(reach);
  if (len == 0.0) {
    return false;
  }
  return visible(center + reach * 0.5, radius + 0.5 * len + 30.0);
}

// Pass 1: hierarchical tile + 4x4 sub-tile frustum and Hi-Z culling.
@compute @workgroup_size(16)
fn cullJobs(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) lid: u32) {
  let jobIdx = wg.x;
  if (jobIdx >= sc.dims.x) {
    return;
  }
  let job = jobs[jobIdx];
  let isTree = job.group == 0u;
  if (lid == 0u) {
    let tc = job.bounds.xyz + sc.jobShift.xyz;
    let tr = job.bounds.w;
    var keep = 1u;
    if (!visible(tc, tr)) {
      if (!tileShadowEligible(tc, tr, isTree)) {
        keep = 0u;
      }
    } else if (occluded(tc, tr)) {
      keep = 0u;
    }
    wgTileKeep = keep;
  }
  workgroupBarrier();
  if (wgTileKeep == 0u) {
    return;
  }

  let cols = job.cols;
  if (cols == 0u) {
    return;
  }
  // Small tiles (far/sparse) emit dense 64-thread workgroups as a single tile.
  if (cols <= 16u) {
    if (lid == 0u) {
      let nWg = (cols * cols + 63u) / 64u;
      let base = atomicAdd(&workgroupCount, nWg);
      for (var w = 0u; w < nWg; w++) {
        if (base + w < ${MAX_WORKGROUPS}u) {
          workgroups[base + w] = vec2u(jobIdx, (16u << 16u) | w);
        }
      }
    }
    return;
  }

  // Large tiles: each lane tests one of 4 x 4 sub-tiles against frustum + Hi-Z.
  let sx = lid & 3u;
  let sy = lid >> 2u;
  let i0 = (sx * cols) / 4u;
  let i1 = ((sx + 1u) * cols) / 4u;
  let j0 = (sy * cols) / 4u;
  let j1 = ((sy + 1u) * cols) / 4u;
  let sw = i1 - i0;
  let sh = j1 - j0;
  let count = sw * sh;
  if (count == 0u) {
    return;
  }
  let uMid = (f32(i0) + f32(i1)) * (0.5 / f32(cols));
  let vMid = (f32(j0) + f32(j1)) * (0.5 / f32(cols));
  let up = normalize(cross(job.south, job.east));
  let horiz = job.east * (uMid - 0.5) + job.south * (vMid - 0.5);
  let sag = dot(horiz, horiz) * INV_TWO_EARTH_R;
  let subCenter = job.corner + sc.jobShift.xyz + job.east * uMid + job.south * vMid + up * (job.misc.w - sag);
  let subHoriz = 0.125 * sqrt(dot(job.east, job.east) + dot(job.south, job.south));
  let subRadius = sqrt(subHoriz * subHoriz + job.halfRelief * job.halfRelief) + 160.0;
  var keepSub = true;
  if (!visible(subCenter, subRadius)) {
    keepSub = tileShadowEligible(subCenter, subRadius, isTree);
  } else if (occluded(subCenter, subRadius)) {
    keepSub = false;
  }
  if (!keepSub) {
    return;
  }
  let nWg = (count + 63u) / 64u;
  let base = atomicAdd(&workgroupCount, nWg);
  for (var w = 0u; w < nWg; w++) {
    if (base + w < ${MAX_WORKGROUPS}u) {
      workgroups[base + w] = vec2u(jobIdx, (lid << 16u) | w);
    }
  }
}

// Pass 2: convert surviving workgroup count into balanced 2D indirect dispatch dimensions.
@compute @workgroup_size(1)
fn prepareDispatch() {
  let n = min(atomicLoad(&workgroupCount), ${MAX_WORKGROUPS}u);
  if (n == 0u) {
    dispatchArgs.x = 0u;
    dispatchArgs.y = 0u;
    dispatchArgs.z = 1u;
    return;
  }
  let rows = max(1u, (n + 65534u) / 65535u);
  let x = (n + rows - 1u) / rows;
  dispatchArgs.x = x;
  dispatchArgs.y = (n + x - 1u) / x;
  dispatchArgs.z = 1u;
}

struct Pending {
  band: u32,
  localIdx: u32,
  a: vec4f,
  b: vec4f,
};

// Pass 3: evaluate candidates for surviving workgroups with shared-memory compaction.
@compute @workgroup_size(64)
fn scatter(
  @builtin(workgroup_id) wg: vec3u,
  @builtin(num_workgroups) numWg: vec3u,
  @builtin(local_invocation_index) lid: u32,
) {
  if (lid < 4u) {
    atomicStore(&wgBandCount[lid], 0u);
    wgBandBase[lid] = 0u;
  }
  if (lid == 0u) {
    atomicStore(&wgFrustum, 0u);
    atomicStore(&wgOccluded, 0u);
  }
  workgroupBarrier();

  let flatWg = wg.y * numWg.x + wg.x;
  let totalWg = min(atomicLoad(&workgroupCount), ${MAX_WORKGROUPS}u);
  var pending = Pending(0xffffffffu, 0u, vec4f(0.0), vec4f(0.0));
  var status = REJECTED;

  if (flatWg < totalWg) {
    let entry = workgroups[flatWg];
    let job = jobs[entry.x];
    let subIdx = entry.y >> 16u;
    let localWg = entry.y & 0xffffu;
    let cols = job.cols;
    let kLocal = localWg * 64u + lid;
    var ci = cols;
    var cj = cols;
    if (subIdx >= 16u) {
      if (kLocal < cols * cols) {
        ci = (kLocal % cols) * job.stride;
        cj = (kLocal / cols) * job.stride;
      }
    } else {
      let sx = subIdx & 3u;
      let sy = subIdx >> 2u;
      let i0 = (sx * cols) / 4u;
      let i1 = ((sx + 1u) * cols) / 4u;
      let j0 = (sy * cols) / 4u;
      let j1 = ((sy + 1u) * cols) / 4u;
      let sw = i1 - i0;
      let sh = j1 - j0;
      if (kLocal < sw * sh) {
        ci = (i0 + (kLocal % sw)) * job.stride;
        cj = (j0 + (kLocal / sw)) * job.stride;
      }
    }
    if (ci < job.grid && cj < job.grid) {
      status = candidate(job, ci, cj, &pending);
    }
  }

  if (status == FRUSTUM) {
    atomicAdd(&wgFrustum, 1u);
  } else if (status == OCCLUDED) {
    atomicAdd(&wgOccluded, 1u);
  }
  workgroupBarrier();

  if (lid < 4u) {
    let c = atomicLoad(&wgBandCount[lid]);
    if (c > 0u) {
      wgBandBase[lid] = atomicAdd(&counts[BAND_SLOTS[lid]], c);
    }
  }
  if (lid == 0u) {
    let f = atomicLoad(&wgFrustum);
    let o = atomicLoad(&wgOccluded);
    if (f > 0u) {
      atomicAdd(&counts[${SLOTS}], f);
    }
    if (o > 0u) {
      atomicAdd(&counts[${SLOTS} + 1], o);
    }
  }
  workgroupBarrier();

  if (pending.band < 4u) {
    let slot = BAND_SLOTS[pending.band];
    let n = wgBandBase[pending.band] + pending.localIdx;
    if (n < sc.slots[slot].y) {
      let at = (sc.slots[slot].x + n) * 2u;
      instances[at] = pending.a;
      instances[at + 1u] = pending.b;
    }
  }
}

fn candidate(job: Job, ci: u32, cj: u32, out: ptr<function, Pending>) -> u32 {
  let g = job.group;
  let isCluster = g >= 4u;
  let isFarCluster = g == 5u;
  let cliff = g == 3u && job.misc.y > 0.0;
  let s = select(g * 16u, select(80u, 96u, isFarCluster), isCluster);
  let seed = job.seed;
  // details: most cells hold nothing, rejected before any texture is read
  let h0 = rnd(seed, ci, cj, s + 2u);
  if (!isCluster && g > 0u && h0 >= sc.sizes[g - 1u].z) {
    return REJECTED;
  }
  let rank = cellRank(ci, cj, rnd(seed, ci, cj, s + 7u));
  if (rank >= job.misc.x) {
    return REJECTED;
  }
  let random = vec2f(rnd(seed, ci, cj, s), rnd(seed, ci, cj, s + 1u));
  var uv = (vec2f(f32(ci), f32(cj)) + random) / f32(job.grid);
  if (g == 0u || isCluster) {
    uv = treeUv(vec2u(ci, cj), random, f32(job.grid));
  }

  let cuv = job.cPage.xy + uv * job.cPage.z;
  let id = min(textureLoad(cover, vec2i(min(floor(cuv * 256.0), vec2f(255.0))), i32(job.cLayer), 0).r, ${COVER_IDS}u - 1u);
  if (id == 0u) {
    return REJECTED;
  }
  var block = 0.0;
  var ruin = 0.0;
  var young = 0.0;
  if (job.mask.z > 0.0) {
    let muv = job.mask.xy + uv * job.mask.zw;
    if (all(muv >= vec2f(0.0)) && all(muv < vec2f(1.0))) {
      let m = textureLoad(gameMask, vec2i(muv * vec2f(textureDimensions(gameMask))), 0);
      block = m.r;
      ruin = m.g;
      young = m.b;
    }
  }
  var biome = job.biome;
  if (biome == 0u) {
    let corner = select(0u, 1u, rnd(seed, ci, cj, 64u) < uv.x) + 2u * select(0u, 1u, rnd(seed, ci, cj, 65u) < uv.y);
    let f = unpack2x16unorm(job.weights[corner]);
    let pixel = select(0u, 1u, rnd(seed, ci, cj, 66u) < f.x) + 2u * select(0u, 1u, rnd(seed, ci, cj, 67u) < f.y);
    biome = (job.biomes[corner] >> (8u * pixel)) & 255u;
  }
  let profile = sc.profiles[biome];
  if (g != 3u && profile.z == 0.0) {
    return REJECTED;
  }
  var h = 0.0;
  if (g == 0u || isCluster) {
    let habitat = sc.cover[id].x;
    if (habitat == 0.0 || h0 >= select(profile.z, profile.w, habitat == 2.0)) {
      return REJECTED;
    }
    h = rnd(seed, ci, cj, s + 3u);
    if (h < block) {
      return REJECTED;
    }
  } else {
    let share = select(sc.cover[id][g] + ruin * sc.ruin[g], 0.72, cliff);
    if (h0 >= share || h0 < block) {
      return REJECTED;
    }
    h = rnd(seed, ci, cj, s + 5u);
  }

  var ground = 0.0;
  if (job.hLayer != NO_PAGE) {
    ground = max(pageHeight(job.hLayer, job.hPage.xy + uv * job.hPage.z), 0.0) * sc.reach.w;
  }
  var rockSlope = 0.0;
  var rockTurn = 0.0;
  if (cliff) {
    if (job.hLayer == NO_PAGE || (${CLIFF_COVER_MASK}u & (1u << id)) == 0u || block > 0.0) {
      return REJECTED;
    }
    let altitude = ground / sc.reach.w;
    let absLat = abs(degrees(asin(clamp(normalize(cross(job.south, job.east)).z, -1.0, 1.0))));
    let snowHeight = job.misc.z;
    let treeHeight = 3900.0 * clamp((72.0 - absLat) / 52.0, 0.0, 1.0);
    if (biome == ${CLIFF_ICE_BIOME}u || altitude < ${CLIFF_ROCK_MIN_HEIGHT}.0 || altitude >= snowHeight) {
      return REJECTED;
    }
    let step = vec2f(24.0 / length(job.east), 24.0 / length(job.south));
    let a = max(vec2f(0.0), uv - step);
    let b = min(vec2f(1.0), uv + step);
    let west = pageHeight(job.hLayer, job.hPage.xy + vec2f(a.x, uv.y) * job.hPage.z);
    let east = pageHeight(job.hLayer, job.hPage.xy + vec2f(b.x, uv.y) * job.hPage.z);
    let north = pageHeight(job.hLayer, job.hPage.xy + vec2f(uv.x, a.y) * job.hPage.z);
    let south = pageHeight(job.hLayer, job.hPage.xy + vec2f(uv.x, b.y) * job.hPage.z);
    let du = (east - west) / ((b.x - a.x) * length(job.east));
    let dv = (south - north) / ((b.y - a.y) * length(job.south));
    rockSlope = length(vec2f(du, dv));
    rockTurn = atan2(dv, -du);
    let mappedRock = (${CLIFF_STONE_MASK}u & (1u << id)) != 0u;
    let alpineBiome = (${CLIFF_ALPINE_BIOMES}u & (1u << biome)) != 0u;
    let exposed = select(select(0.13, 0.46, alpineBiome || altitude > treeHeight - 200.0), 0.9, mappedRock);
    let fold = smoothstep(0.4, 3.0, (east + west + north + south) * 0.25 - altitude);
    let talus = smoothstep(0.16, 0.36, rockSlope) * (1.0 - smoothstep(0.53, 0.82, rockSlope));
    let patchUv = vec2f(f32(ci), f32(cj)) / 5.0;
    let cell = vec2u(floor(patchUv));
    let f = smoothstep(vec2f(0.0), vec2f(1.0), fract(patchUv));
    let n0 = mix(rnd(seed, cell.x, cell.y, 81u), rnd(seed, cell.x + 1u, cell.y, 81u), f.x);
    let n1 = mix(rnd(seed, cell.x, cell.y + 1u, 81u), rnd(seed, cell.x + 1u, cell.y + 1u, 81u), f.x);
    let cluster = smoothstep(0.40, 0.70, mix(n0, n1, f.y));
    let alpine = smoothstep(${CLIFF_ROCK_MIN_HEIGHT}.0, 600.0, altitude) * (1.0 - smoothstep(snowHeight - 450.0, snowHeight, altitude));
    let chance = 0.52 * exposed * alpine * cluster * talus * mix(select(0.08, 0.32, mappedRock), 1.0, fold);
    if (h0 >= chance) {
      return REJECTED;
    }
  }

  let up = normalize(cross(job.south, job.east));
  let horiz = job.east * (uv.x - 0.5) + job.south * (uv.y - 0.5);
  let sag = dot(horiz, horiz) * INV_TWO_EARTH_R;
  var p = job.corner + sc.jobShift.xyz + job.east * uv.x + job.south * uv.y + up * (ground - sag - select(sc.near.z, 0.0, cliff));
  let d = length(p);

  if (isCluster) {
    let minD = select(sc.lod.z, sc.lod.w * 0.82, isFarCluster);
    let maxD = select(sc.lod.w, sc.clusterCfg.x, isFarCluster);
    if (d < minD || d > maxD) {
      return REJECTED;
    }
    let fadeIn = smoothstep(minD, minD * 1.18 + 200.0, d);
    let fadeOut = 1.0 - smoothstep(maxD * 0.82, maxD, d);
    let keep = min(job.misc.x, max(MIN_KEEP, sc.clusterCfg.w));
    if (rank >= keep) {
      return REJECTED;
    }
    let r = rnd(seed, ci, cj, s + 4u);
    var i = u32(profile.x);
    let last = i + u32(profile.y) - 1u;
    while (i < last && r >= choices[i].upto) {
      i++;
    }
    let kind = u32(choices[i].kind);
    let cScale = select(sc.clusterCfg.y, sc.clusterCfg.z, isFarCluster);
    let size = choices[i].height * (0.78 + 0.44 * rnd(seed, ci, cj, s + 5u)) * cScale * mix(1.0, 0.25, young) * sc.reach.z * fadeIn * fadeOut;
    if (size < 0.5) {
      return REJECTED;
    }
    let centre = p + up * (0.45 * size);
    let cullR = 1.15 * size;
    if (!visible(centre, cullR)) {
      return FRUSTUM;
    }
    if (occluded(centre, cullR)) {
      return OCCLUDED;
    }
    let localIdx = atomicAdd(&wgBandCount[BAND_CLUSTER], 1u);
    (*out) = Pending(
      BAND_CLUSTER,
      localIdx,
      vec4f(p, size),
      vec4f(rnd(seed, ci, cj, s + 6u) * TAU, h, 0.85 + 0.3 * fract(h * 13.7), f32(kind)),
    );
    return DRAWN;
  }

  let far = select(sc.far[g], job.misc.y, cliff);
  if (d > far) {
    return REJECTED;
  }
  let reach = select(sc.reach.y, sc.reach.x, g == 0u);
  let nearRatio = select(sc.near.y, sc.near.x, g == 0u) / max(d, 1.0);
  let keep = min(job.misc.x, max(MIN_KEEP, max(reach / max(d, 1.0), nearRatio * nearRatio)));
  if (rank >= keep) {
    return REJECTED;
  }
  let band = max(0.000001, min(0.12 * keep, 1.0 - keep));
  let thinning = select(1.0, smoothstep(0.0, band, keep - rank), g == 0u && keep < 1.0);
  let fadeStart = select(far * 0.85, far * 0.72, g == 0u);
  let fade = thinning * (1.0 - smoothstep(fadeStart, far, d));
  var kind = ${SPECIES}u + g - 1u;
  var size = 0.0;
  if (g == 0u) {
    let r = rnd(seed, ci, cj, 4u);
    var i = u32(profile.x);
    let last = i + u32(profile.y) - 1u;
    while (i < last && r >= choices[i].upto) {
      i++;
    }
    kind = u32(choices[i].kind);
    let growth = pow(min(1.0, keep * ${TREE_DENSITY}), -0.3);
    size = choices[i].height * (0.6 + 0.6 * rnd(seed, ci, cj, 5u)) * growth * mix(1.0, 0.08, young);
  } else {
    let t = rnd(seed, ci, cj, s + 3u);
    size = select(mix(sc.sizes[g - 1u].x, sc.sizes[g - 1u].y, t * t), mix(${CLIFF_ROCK_MIN_SIZE}, ${CLIFF_ROCK_MAX_SIZE}, t * t), cliff);
  }
  size *= sc.reach.z * fade;
  if (size < 0.05) {
    return REJECTED;
  }
  if (cliff) {
    p -= up * ((0.18 + min(0.20, 0.28 * rockSlope)) * size);
  }
  let centre = p + up * (0.5 * size);
  if (!visible(centre, 0.75 * size)) {
    if (g != 0u || !castsIntoView(p, up, size)) {
      return FRUSTUM;
    }
  } else if (occluded(centre, 0.75 * size)) {
    return OCCLUDED;
  }

  let turn = select(rnd(seed, ci, cj, s + 6u) * TAU, rockTurn + (rnd(seed, ci, cj, s + 6u) - 0.5) * 0.9, cliff);
  let instA = vec4f(p, size);
  let instB = vec4f(turn, h, 0.85 + 0.3 * fract(h * 13.7), f32(kind));

  // LOD0 (decorated mesh) -> LOD1 (solid zero-discard mesh) -> LOD2 (impostor quad).
  var useLod0 = false;
  var useLod1 = false;
  if (g == 0u) {
    let depth = max(1.0, (sc.viewProj * vec4f(centre, 1.0)).w);
    let projPx = size * sc.near.w / depth;
    if (d < sc.lod.x || (d < sc.lod.y && projPx >= mix(60.0, 76.0, rnd(seed, ci, cj, 9u)))) {
      useLod0 = true;
    } else if (d < sc.lod.y && projPx >= mix(28.0, 38.0, rnd(seed, ci, cj, 9u))) {
      let sSlot = solidSlotOf(kind);
      if (sSlot != NO_PAGE) {
        useLod1 = true;
      } else {
        useLod0 = true;
      }
    }
  } else if (cliff) {
    let depth = max(1.0, (sc.viewProj * vec4f(centre, 1.0)).w);
    useLod0 = size * sc.near.w >= 16.0 * depth;
  } else {
    useLod0 = d < 70.0;
  }

  if (useLod0 || useLod1) {
    let slot = select(kind, solidSlotOf(kind), useLod1);
    let n = atomicAdd(&counts[slot], 1u);
    if (n < sc.slots[slot].y) {
      let at = (sc.slots[slot].x + n) * 2u;
      instances[at] = instA;
      instances[at + 1u] = instB;
    }
    return DRAWN;
  }

  // High-volume impostor & detail bands use workgroup shared-memory compaction.
  let bandId = select(select(BAND_NEAR, BAND_MID, d - 2.0 * size > ${DISTANT_TREES}.0), BAND_DETAIL, g != 0u);
  let localIdx = atomicAdd(&wgBandCount[bandId], 1u);
  (*out) = Pending(bandId, localIdx, instA, instB);
  return DRAWN;
}

// The appended counts, clamped to each slot's capacity, as the instance counts of the indirect draws.
@compute @workgroup_size(64)
fn finalize(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i < ${SLOTS}u) {
    let n = min(atomicLoad(&counts[i]), sc.slots[i].y);
    args[i * 5u + 1u] = n;
    if (i < ${CLUSTER_SLOT}u) {
      args[${SLOTS}u * 5u + i * 4u + 1u] = n; // LOD0 & LOD1 meshes as impostor quads (scene/forest.ts QUAD_ARGS)
    }
  }
}
