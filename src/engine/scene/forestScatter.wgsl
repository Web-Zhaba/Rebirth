// GPU tree scatter (scene/forest.ts): one thread per candidate of the tiles chosen this frame
// (scene/forestTiles.ts). A candidate is a jittered cell of a web-mercator tile's grid; it grows when the cover page's
// class under it carries its kind (world/forestMix.ts), the game mask does not block it (clearings, lots, roads, zones,
// fields; ruins add bushes and stones), the distance keeps it, it lies inside the view and inside its kind's reach. The
// survivors are appended, camera-relative, to their (kind, level of detail) slot; `finalize` turns the counts into the
// instance counts of the indirect draws. A candidate in view is also tested against the Hi-Z of this frame's occluders
// (frame/hiz.ts: terrain and buildings, drawn before this pass): behind a ridge or a house, it is not drawn. How many
// the frustum and the occlusion took is counted per workgroup, after the draw slots, for the stats.

struct Job {
  corner: vec3f, // the tile's north-west corner at height 0, relative to the eye (ECEF m)
  start: u32,    // first candidate index of the job
  east: vec3f,   // across the tile, u 0 -> 1
  cols: u32,     // candidates per row at this stride
  south: vec3f,  // down the tile, v 0 -> 1
  grid: u32,     // candidates per side at full density
  stride: u32,
  group: u32,    // 0 trees, 1 bush, 2 reed, 3 boulder
  seed: u32,
  hLayer: u32,   // height page layer (NO_PAGE: none)
  cLayer: u32,   // cover page layer
  biome: u32, // a uniform tile, or 0 to mix its corners
  p1: u32,
  p2: u32,
  hPage: vec4f,  // tile uv -> height page uv: xy offset, z scale
  cPage: vec4f,  // tile uv -> cover page uv
  mask: vec4f,   // tile uv -> game mask uv: xy offset, zw scale (0: the mask does not reach the tile)
  misc: vec4f,   // x maximum keep, y talus reach (0 for ordinary scatter), z permanent snow altitude
  biomes: vec4u, // four packed raster IDs per tile corner
  weights: vec4u, // each corner's bilinear fractions as unorm16 pairs
};

struct Scatter {
  planes: array<vec4f, 5>, // view frustum (sides and near), eye-relative: inside when dot(n, p) + w >= -radius
  up: vec4f,               // xyz a tree's shadow on the ground per metre of its height (0: no shadows), w candidates in all
  dims: vec4u,             // x jobs, y threads per dispatch row
  far: vec4f,              // reach per group (m)
  reach: vec4f,            // x full-density reach of trees, y of details, z grow 0..1, w terrain exaggeration
  near: vec4f,             // x trees drawn as models within, y details within, z sink below the ground (m), w focal length in CSS px
  slots: array<vec4u, ${SLOTS}>, // per (kind, lod): x first instance, y capacity
  cover: array<vec4f, ${COVER_IDS}>, // per cover id: tree (0/1), bush, reed, boulder shares
  profiles: array<vec4f, ${PROFILES}>, // choice start, count, wooded density, open density
  ruin: vec4f,             // shares the ruins add: y bush, z reed, w boulder
  sizes: array<vec4f, 3>,  // details: x lo, y hi, z max share
  viewProj: mat4x4f,       // the frame's, eye-relative
  occl: vec4f,             // x near plane (m), y tan half fov x, z tan half fov y, w Hi-Z levels (0: no occlusion test)
  hizSize: vec4f,          // xy Hi-Z level 0 size (texels)
  jobShift: vec4f,         // original job eye minus current eye, in metres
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

const NO_PAGE = 0xffffffffu;
const DEM = 256.0;
const TAU = 6.2831853;
const MIN_KEEP = 1.0 / 16.0;
const REJECTED = 0u;
const FRUSTUM = 1u;
const OCCLUDED = 2u;
const DRAWN = 3u;

var<workgroup> wgFrustum: atomic<u32>;
var<workgroup> wgOccluded: atomic<u32>;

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
// The position depends on the cell, never on the stride chosen for this frame.
fn treeUv(cell: vec2u, random: vec2f, grid: f32) -> vec2f {
  let bits = cell.x | cell.y;
  let width = select(select(1.125, 1.5, (bits & 1u) == 0u), 1.875, (bits & 3u) == 0u);
  let p = vec2f(cell) + 0.5 + (2.0 * random - 1.0) * width;
  return (grid - abs(grid - abs(p))) / grid;
}

// Rank the full grid once, independent of the stride used to dispatch it. The first
// sixteenth lives on stride 4, the first quarter on stride 2. A stride change can
// then only skip cells that would have failed the very same test at stride 1.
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
  if(regional){return select(d+(c-d)*(1.0-f.x)+(b-d)*(1.0-f.y),a+(b-a)*f.x+(c-a)*f.y,f.x+f.y<=1.0);}
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Screen bounds (ndc) of a sphere along one axis: `a` its centre's view-space offset on that axis, `w` its depth, `t`
// the tangent of the half field of view there. Exact: the planes through the eye and that axis' perpendicular that
// touch the sphere (the plain r / w under-reaches on the outer side off-axis).
fn sphereSpan(a: f32, w: f32, r: f32, t: f32) -> vec2f {
  let s = r * sqrt(max(a * a + w * w - r * r, 0.0));
  let d = (w * w - r * r) * t;
  return vec2f((a * w - s) / d, (a * w + s) / d);
}

fn visible(c: vec3f, r: f32) -> bool {
  for (var k = 0; k < 5; k++) {
    if (dot(sc.planes[k].xyz, c) + sc.planes[k].w < -r) {
      return false;
    }
  }
  return true;
}

// A tree out of view whose shadow still falls into it (a low sun behind the camera, a tree just below the screen): kept,
// so its shadow does not go missing along the view's edge. The sphere around the tree and its shadow on the ground.
fn castsIntoView(p: vec3f, up: vec3f, size: f32) -> bool {
  let reach = sc.up.xyz * size;
  let len = length(reach);
  if (len == 0.0) {
    return false;
  }
  // Bound both the centre and radius change until the next scatter (forestVisibility.ts).
  return visible(p + up * (0.25 * size) + reach * 0.5, 0.5 * len + (0.75 + ${CASTER_MARGIN}) * size);
}

// Hidden behind this frame's occluders: the sphere's nearest depth is farther than the farthest depth the Hi-Z holds
// over the square it covers on screen (reversed Z, so farther is smaller).
fn occluded(c: vec3f, r: f32) -> bool {
  let levels = u32(sc.occl.w);
  if (levels == 0u) {
    return false;
  }
  let clip = sc.viewProj * vec4f(c, 1.0);
  let w = clip.w;
  if (w - r <= sc.occl.x) {
    return false; // reaches the near plane
  }
  // clip.xy is the view-space offset over the tangent of the half fov (projection.ts)
  let sx = sphereSpan(clip.x * sc.occl.y, w, r, sc.occl.y);
  let sy = sphereSpan(clip.y * sc.occl.z, w, r, sc.occl.z);
  let size0 = sc.hizSize.xy;
  let lo = vec2f(sx.x, -sy.y) * 0.5 + 0.5; // uv, y down
  let hi = vec2f(sx.y, -sy.x) * 0.5 + 0.5;
  let p0 = vec2u(clamp(floor(lo * size0), vec2f(0.0), size0 - 1.0));
  let p1 = vec2u(clamp(floor(hi * size0), vec2f(0.0), size0 - 1.0));
  let span = max(p1.x - p0.x, p1.y - p0.y);
  let level = min(select(firstLeadingBit(span - 1u) + 1u, 0u, span <= 1u), levels - 1u); // ceil(log2(span)): 2 x 2 texels there
  let last = textureDimensions(hiz, level) - 1u;
  let a = min(p0 >> vec2u(level), last);
  let b = min(p1 >> vec2u(level), last);
  let far = min(min(textureLoad(hiz, a, level).r, textureLoad(hiz, vec2u(b.x, a.y), level).r), min(textureLoad(hiz, vec2u(a.x, b.y), level).r, textureLoad(hiz, b, level).r));
  return sc.occl.x / (w - r) < far;
}

@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) lid: u32) {
  let status = candidate(gid.y * sc.dims.y + gid.x);
  if (status == FRUSTUM) {
    atomicAdd(&wgFrustum, 1u);
  } else if (status == OCCLUDED) {
    atomicAdd(&wgOccluded, 1u);
  }
  workgroupBarrier();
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
}

fn candidate(idx: u32) -> u32 {
  if (f32(idx) >= sc.up.w) {
    return REJECTED;
  }
  // the job holding this candidate: the last one starting at or before it
  var lo = 0u;
  var hi = sc.dims.x;
  while (hi - lo > 1u) {
    let mid = (lo + hi) / 2u;
    if (jobs[mid].start <= idx) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  let job = jobs[lo];
  let k = idx - job.start;
  let ci = (k % job.cols) * job.stride;
  let cj = (k / job.cols) * job.stride;
  if (ci >= job.grid || cj >= job.grid) {
    return REJECTED;
  }
  let g = job.group;
  let cliff = job.misc.y > 0.0;
  let s = g * 16u;
  let seed = job.seed;
  // details: most cells hold nothing, rejected before any texture is read
  let h0 = rnd(seed, ci, cj, s + 2u);
  if (g > 0u && h0 >= sc.sizes[g - 1u].z) {
    return REJECTED;
  }
  // Reject cells outside the entire job's density envelope before reading any textures.
  let rank = cellRank(ci, cj, rnd(seed, ci, cj, s + 7u));
  if (rank >= job.misc.x) {
    return REJECTED;
  }
  let random = vec2f(rnd(seed, ci, cj, s), rnd(seed, ci, cj, s + 1u));
  var uv = (vec2f(f32(ci), f32(cj)) + random) / f32(job.grid);
  if (g == 0u) {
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
  // Draw a profile at this fixed world cell, then use that same profile for both density and species.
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
  if (g == 0u) {
    let habitat = sc.cover[id].x;
    if (habitat == 0.0 || h0 >= select(profile.z, profile.w, habitat == 2.0)) {
      return REJECTED;
    }
    h = rnd(seed, ci, cj, 3u);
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
    // Real slope over 24 metres in each direction; clamp to the tile edge.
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
    // Unmapped or meadow land needs evidence of an alpine zone and a fold; mapped scree can occur lower.
    let exposed = select(select(0.13, 0.46, alpineBiome || altitude > treeHeight - 200.0), 0.9, mappedRock);
    // Concave folds and moderate slopes collect talus. The sheer walls mostly remain bare.
    let fold = smoothstep(0.4, 3.0, (east + west + north + south) * 0.25 - altitude);
    let talus = smoothstep(0.16, 0.36, rockSlope) * (1.0 - smoothstep(0.53, 0.82, rockSlope));
    // Fixed broad patches, smoothly interpolated over the coarse scatter grid. Leave room between clusters.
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
  // the tile's own up (east x south points down): the target's leans by the distance to it, metres at mountain heights
  let up = normalize(cross(job.south, job.east));
  var p = job.corner + sc.jobShift.xyz + job.east * uv.x + job.south * uv.y + up * (ground - select(sc.near.z, 0.0, cliff));
  let d = length(p);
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
  // Fade individual trees at the density boundary as well as at the horizon.
  // At full density every tree reaches its original size.
  let band = max(0.000001, min(0.12 * keep, 1.0 - keep));
  let thinning = select(1.0, smoothstep(0.0, band, keep - rank), g == 0u && keep < 1.0);
  let fade = thinning * (1.0 - smoothstep(far * 0.85, far, d));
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
    // the survivors of a thinned forest grow a little, so it does not look sparse from afar; replanted coupes grow back from saplings
    size = choices[i].height * (0.6 + 0.6 * rnd(seed, ci, cj, 5u)) * min(2.0, pow(keep, -0.3)) * mix(1.0, 0.14, young);
  } else {
    let t = rnd(seed, ci, cj, s + 3u);
    size = select(mix(sc.sizes[g - 1u].x, sc.sizes[g - 1u].y, t * t), mix(${CLIFF_ROCK_MIN_SIZE}, ${CLIFF_ROCK_MAX_SIZE}, t * t), cliff);
  }
  size *= sc.reach.z * fade;
  if (size < 0.05) {
    return REJECTED;
  }
  if (cliff) {
    // Bury a fraction of each stone rather than a fixed depth that hides smaller talus.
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
  // Preserve density and close silhouettes. Stagger the switch to the baked atlas by tree,
  // using forward depth so trees at the edge of a wide view keep their detail too.
  var mesh = d < select(sc.near.y, sc.near.x, g == 0u);
  if (mesh && g == 0u && d > 200.0) {
    let depth = (sc.viewProj * vec4f(centre, 1.0)).w;
    let threshold = mix(28.0, 38.0, rnd(seed, ci, cj, 9u));
    mesh = size * sc.near.w >= threshold * depth;
  }
  if (cliff) {
    let depth = (sc.viewProj * vec4f(centre, 1.0)).w;
    mesh = size * sc.near.w >= 16.0 * max(1.0, depth);
  }
  let lod = select(1u, 0u, mesh);
  let slot = kind * 2u + lod;
  let n = atomicAdd(&counts[slot], 1u);
  if (n >= sc.slots[slot].y) {
    return DRAWN; // over the slot's capacity: counted, not stored
  }
  let at = (sc.slots[slot].x + n) * 2u;
  instances[at] = vec4f(p, size);
  let turn = select(rnd(seed, ci, cj, s + 6u) * TAU, rockTurn + (rnd(seed, ci, cj, s + 6u) - 0.5) * 0.9, cliff);
  instances[at + 1u] = vec4f(turn, h, 0.85 + 0.3 * fract(h * 13.7), f32(kind));
  return DRAWN;
}

// The appended counts, clamped to each slot's capacity, as the instance counts of the indirect draws.
@compute @workgroup_size(64)
fn finalize(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i < ${SLOTS}u) {
    let n = min(atomicLoad(&counts[i]), sc.slots[i].y);
    args[i * 5u + 1u] = n;
    if (i % 2u == 0u) {
      args[${SLOTS}u * 5u + (i / 2u) * 4u + 1u] = n; // the models as impostor quads (scene/forest.ts QUAD_ARGS)
    }
  }
}
