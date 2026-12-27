#include "frame"
#include "light"
#include "atmosphere"
#include "meadowPattern"
#include "weather"
#include "shadow"
#include "hizCull"

// One workgroup per ground patch. Only its surviving roots become card instances.
struct Job {
  corner: vec3f, // northwest corner at ellipsoid height, relative to the eye
  heightLayer: u32,
  east: vec3f,
  coverLayer: u32,
  south: vec3f,
  grid: u32,
  heightUv: vec4f, // offset xy, scale z, forest zoom fade w
  coverUv: vec4f, // offset xy, scale z, coarse cards when w is 1
  maskUv: vec4f, // offset xy, scale zw; zero scale if the mask is out of reach
  seed: u32,
  habitat: f32, // meadow density where the land cover is unmapped
  far: f32,
  stride: u32, // nested subset of the full density grid
  bounds: vec4f, // xyz patch bounding sphere center (eye-relative), w radius
};

struct HiZParams {
  occl: vec4f, // x near, y tanHalfX, z tanHalfY, w levels (0: off)
  hizSize: vec4f, // xy level 0 size
};

struct DrawArgs {
  vertexCount: u32,
  instanceCount: atomic<u32>,
  firstVertex: u32,
  firstInstance: u32,
};

@group(1) @binding(0) var<storage, read> jobs: array<Job>;
@group(1) @binding(1) var<storage, read_write> instances: array<vec4f>;
@group(1) @binding(2) var<storage, read_write> drawArgs: DrawArgs;
@group(1) @binding(3) var heights: texture_2d_array<f32>;
@group(1) @binding(4) var cover: texture_2d_array<u32>;
@group(1) @binding(5) var drape: texture_2d_array<f32>;
@group(1) @binding(6) var gameMask: texture_2d<f32>;
@group(1) @binding(7) var tuft: texture_2d_array<f32>;
@group(1) @binding(8) var tuftSampler: sampler;
@group(1) @binding(9) var hiz: texture_2d<f32>;
@group(1) @binding(10) var<uniform> hizParams: HiZParams;

var<workgroup> wgKeep: u32;

const DEM = 256.0;
const SINK = 0.12;
const TAU = 6.2831853;
const SNOW_HEIGHTS = array<f32, 10>(5000.0, 5200.0, 5600.0, 5800.0, 4400.0, 2800.0, 2000.0, 1300.0, 400.0, 0.0);
const NEAR_RANK_END = array<f32, 3>(45.0, 85.0, 145.0);
const COARSE_RANK_END = array<f32, 5>(${COARSE_BANDS});

fn hash(x: u32) -> u32 {
  var h = x;
  h ^= h >> 16u;
  h *= 0x7feb352du;
  h ^= h >> 15u;
  h *= 0x846ca68bu;
  return h ^ (h >> 16u);
}

fn random(seed: u32) -> f32 {
  return f32(hash(seed) >> 8u) / 16777216.0;
}

// Height and slope use the same four bordered DEM texels as the terrain's bilinear sample.
fn groundAt(layer: i32, uv: vec2f, texelsPerMetre: vec2f) -> vec2f {
  let regional = u32(layer) < ${REGIONAL_LAYERS}u;
  let p = uv * DEM + select(0.5, 1.0, regional);
  let i = clamp(vec2i(floor(p)), vec2i(0), vec2i(256));
  let f = clamp(p - vec2f(i), vec2f(0.0), vec2f(1.0));
  let a = textureLoad(heights, i, layer, 0).r;
  let b = textureLoad(heights, i + vec2i(1, 0), layer, 0).r;
  let c = textureLoad(heights, i + vec2i(0, 1), layer, 0).r;
  let d = textureLoad(heights, i + vec2i(1, 1), layer, 0).r;
  if(regional){let grad=select(vec2f(d-c,d-b),vec2f(b-a,c-a),f.x+f.y<=1.0)*texelsPerMetre;return vec2f(select(d+(c-d)*(1.0-f.x)+(b-d)*(1.0-f.y),a+(b-a)*f.x+(c-a)*f.y,f.x+f.y<=1.0),length(grad));}
  let gradient = vec2f(mix(b - a, d - c, f.y), mix(c - a, d - b, f.x)) * texelsPerMetre;
  return vec2f(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), length(gradient));
}

fn groundSnowline(up: vec3f) -> f32 {
  // Match the permanent snow belt in terrain.wgsl.
  let t = min(8.999, abs(degrees(asin(clamp(up.z, -1.0, 1.0)))) / 10.0);
  let i = u32(t);
  return mix(SNOW_HEIGHTS[i], SNOW_HEIGHTS[i + 1u], fract(t));
}

fn scatterRoot(job: Job, cell: vec2u, up: vec3f, texelsPerMetre: vec2f, snowline: f32) {
  let seed = hash(job.seed ^ (cell.x + cell.y * job.grid));
  // A cell index controls the seed and LOD rank. Roots can land anywhere in the patch.
  let uv = vec2f(random(seed ^ 1u), random(seed ^ 2u));
  let coverUv = job.coverUv.xy + uv * job.coverUv.z;
  let dims = vec2f(textureDimensions(cover));
  let texel = vec2i(clamp(floor(coverUv * dims), vec2f(0.0), dims - 1.0));
  let id = textureLoad(cover, texel, i32(job.coverLayer), 0).r;
  let meadow = id < 32u && ((${GRASS_IDS}u >> id) & 1u) != 0u;
  // Sparse, short woodland grass only on the near grid, never the oversized distant cards.
  let coarse = job.coverUv.w > 0.5;
  let woodland = id == ${WOOD_ID}u && !coarse;
  let openDensity = select(select(0.0, job.habitat, id == ${UNMAPPED_ID}u), 0.9, meadow);
  let density = select(openDensity, 0.46, woodland);
  let chance = random(seed ^ 3u);
  if (chance >= density) {
    return;
  }
  let maskUv = job.maskUv.xy + uv * job.maskUv.zw;
  if (job.maskUv.z > 0.0 && all(maskUv >= vec2f(0.0)) && all(maskUv < vec2f(1.0))) {
    let mask = textureLoad(gameMask, vec2i(maskUv * vec2f(textureDimensions(gameMask))), 0);
    if (random(seed ^ 4u) < max(mask.r, mask.g)) {
      return;
    }
  }
  let land = textureLoad(drape, texel, i32(job.coverLayer), 0);
  if (land.a > 0.2) {
    return;
  }
  let surface = groundAt(i32(job.heightLayer), job.heightUv.xy + uv * job.heightUv.z, texelsPerMetre);
  let slope = 1.0 - smoothstep(0.62, 0.9, surface.y);
  let snow = 1.0 - smoothstep(snowline - 160.0, snowline + 30.0, surface.x);
  let eligible = density * slope * snow;
  if (chance >= eligible) {
    return;
  }
  let ground = job.corner + job.east * uv.x + job.south * uv.y + up * (max(surface.x, 0.0) * frame.params.x);
  let distance = length(ground);
  // Fade each rank before the CPU can omit it in favour of a coarser stride.
  let rank = firstTrailingBit(cell.x | cell.y);
  var reach = job.far;
  if (coarse && rank < 5u) {
    reach = min(reach, COARSE_RANK_END[rank]);
  } else if (!coarse && rank < 3u) {
    reach = min(reach, NEAR_RANK_END[rank]);
  }
  if (distance >= reach || (coarse && distance <= 150.0)) {
    return;
  }
  let lush = smoothstep(0.16, 0.82, meadowPatch(ground));
  if (chance >= eligible * mix(select(0.30, 0.70, coarse), 1.0, lush)) {
    return;
  }
  let fadeStart = select(mix(0.73, 0.85, random(seed ^ 5u)), 0.85, coarse);
  let fadeOut = 1.0 - smoothstep(reach * fadeStart, reach, distance);
  let fadeIn = select(1.0, smoothstep(150.0, 255.0, distance), coarse);
  let nearScale = mix(1.0, 1.65, smoothstep(45.0, 175.0, distance));
  // Wide clumps group blades into a silhouette that still reads in the town overview.
  let scale = select(nearScale * select(1.0, 0.68, woodland), clamp(distance * 0.0032 + 0.42, 1.0, 13.0), coarse);
  let height = mix(0.42, 0.94, random(seed ^ 6u)) * mix(0.76, 1.28, lush) * scale * fadeIn * fadeOut * job.heightUv.w;
  if (height < SINK + 0.06) {
    return;
  }
  let root = ground - up * SINK;
  let clip = frame.viewProj * vec4f(root + up * (height * 0.5), 1.0);
  // Leave a card's radius beside the sides of the view, including its bend.
  let radius = select(1.2, 1.8, coarse) * height;
  let edge = clip.w + radius * (1.0 + 1.0 / vec2f(length(frame.camR.xyz), length(frame.camU.xyz)));
  if (clip.w + radius < frame.camF.w || any(abs(clip.xy) > edge)) {
    return;
  }
  if (coarse && hizOccluded(hiz, frame.viewProj, hizParams.occl, hizParams.hizSize.xy, root + up * (height * 0.5), radius)) {
    return;
  }
  let index = atomicAdd(&drawArgs.instanceCount, 1u);
  // The sum of all job grids is bounded by the CPU to this capacity.
  if (index < ${MAX_CANDIDATES}u) {
    instances[index * 2u] = vec4f(root, height);
    let tint = meadowTint(land.rgb, id == ${WET_MEADOW_ID}u, surface.x);
    let slopeDrawn = surface.y * frame.params.x;
    let upness = smoothstep(0.5, 0.8, inverseSqrt(1.0 + slopeDrawn * slopeDrawn));
    // Two 12-bit values fit exactly in an f32, keeping each instance at 32 bytes.
    let packed = floor(random(seed ^ 7u) * 4096.0) * 4096.0 + round(upness * 4095.0);
    // Dry grass/bracken in openings between trees. Recolour the grass that was already here, never add roots.
    let bracken = select(0.0, smoothstep(0.29, 0.79, lush) * (0.44 + 0.20 * random(seed ^ 7u)), woodland);
    let base = mix(land.rgb * tint, vec3f(0.33, 0.20, 0.088), bracken);
    instances[index * 2u + 1u] = vec4f(base, packed);
  }
}

@compute @workgroup_size(64)
fn scatter(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let job = jobs[group.x];
  if (lane == 0u) {
    let occ = hizOccluded(hiz, frame.viewProj, hizParams.occl, hizParams.hizSize.xy, job.bounds.xyz, job.bounds.w);
    wgKeep = select(1u, 0u, occ);
  }
  workgroupBarrier();
  if (wgKeep == 0u) {
    return;
  }
  let up = normalize(cross(job.south, job.east));
  let texelsPerMetre = DEM * job.heightUv.z / vec2f(length(job.east), length(job.south));
  let snowline = groundSnowline(up);
  let cols = (job.grid + job.stride - 1u) / job.stride;
  for (var cell = lane; cell < cols * cols; cell += 64u) {
    scatterRoot(job, vec2u(cell % cols, cell / cols) * job.stride, up, texelsPerMetre, snowline);
  }
}

struct MeadowVertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) base: vec3f,
  @location(2) @interpolate(flat) tip: vec3f,
  @location(3) @interpolate(flat) layer: u32,
};

@vertex
fn meadowVs(@builtin(vertex_index) i: u32, @location(0) root: vec4f, @location(1) style: vec4f) -> MeadowVertex {
  let up = normalize((frame.eye.xyz + root.xyz) * vec3f(1.0, 1.0, 1.00674));
  let packed = style.w / 4096.0;
  let seed = floor(packed) / 4096.0;
  let snowUpness = fract(packed) * (4096.0 / 4095.0);
  let ground = root.xyz + up * SINK;
  let elevation = (frame.eye.w + dot(ground, up)) / frame.params.x;
  // Read the same live snow cover as the terrain without invalidating the spatial scatter.
  let amount = groundWeather(ground, elevation).x;
  let snow = snowShare(townXY(ground), snowUpness, amount, 0.0);
  let height = root.w * (1.0 - smoothstep(0.12, 0.64, snow));
  var out: MeadowVertex;
  if (height <= SINK) {
    out.position = vec4f(2.0, 2.0, 1.0, 1.0);
    return out;
  }
  let distance = length(root.xyz);
  let towardEye = -root.xyz / max(distance, 0.01);
  let cameraRight = frame.camR.xyz - up * dot(up, frame.camR.xyz);
  let side = normalize(cameraRight);
  let away = cross(up, side);
  let top = f32(1u - (i >> 1u));
  let across = f32(i & 1u);
  // The overhead lean keeps the meadow visible when the camera looks straight down.
  let broad = smoothstep(250.0, 1800.0, distance);
  let lean = mix(0.66, 0.95, broad) * smoothstep(0.25, 0.98, dot(towardEye, up));
  let wind = mix(normalize(vec3f(27.0, -36.0, 19.0)), frontAxis(), smoothstep(0.0, 0.45, max(weather.front.x, weather.front.y)));
  let alongGround = wind - up * dot(wind, up);
  let gust = meadowGust(root.xyz);
  let flutter = 0.042 * gust * sin(seed * TAU + frame.params.z * 4.0);
  let sway = 0.38 * gust * alongGround + flutter * cross(up, alongGround);
  let width = height * mix(1.10, 1.56, seed) * mix(1.0, 1.40, broad);
  let rel = root.xyz + side * ((across - 0.5) * width) + (up + away * lean + sway) * (top * height);

  let sunDot = dot(up, frame.sun.xyz);
  let day = sunLightAt(up);
  let sun = frame.sun.w * max(sunDot, 0.0) * sunShadow(ground, up);
  let low = 1.0 - smoothstep(0.10, 0.34, sunDot);
  let leanNormal = normalize(up * 0.72 + away * 0.69);
  let groundLight = sunTintLinear(up) * sun * (day + 0.25 * low * (1.0 - day)) +
    vec3f(0.1925, 0.2275, 0.2975) * day * (1.0 - 0.26 * low) +
    lowGroundLight(leanNormal, up, 0.0) * (1.0 - day);
  let soil = style.rgb * groundLight * 0.6;
  out.position = frame.viewProj * vec4f(rel, 1.0);
  out.uv = vec2f(select(across, 1.0 - across, seed < 0.5), 1.0 - top);
  let dim = cloudDim(cloudShade(ground, up, 0.0));
  let tip = soil * vec3f(1.48, 1.40, 0.98) * mix(0.92, 1.25, seed);
  out.base = groundHaze(toneMap(soil * 0.54) * dim, ground, up, day);
  out.tip = groundHaze(toneMap(tip) * dim, ground, up, day);
  out.layer = u32(seed * 2.0);
  return out;
}

@fragment
fn meadowFs(v: MeadowVertex) -> @location(0) vec4f {
  let paint = textureSample(tuft, tuftSampler, v.uv, v.layer);
  let coverage = smoothstep(0.32, 0.66, paint.a);
  if (coverage < select(0.5, 0.02, ${MSAA})) {
    discard;
  }
  return vec4f(mix(v.base, v.tip, paint.r), coverage);
}
