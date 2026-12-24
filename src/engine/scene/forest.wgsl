#include "frame"
#include "weather"
#include "shadow"
#include "light"
#include "needleSpray"

// The forest's trees and small details (scene/forest.ts), drawn from the scatter's instances (forestScatter.wgsl):
// near ones as their models, far ones as impostors facing the camera (scene/treeAtlas.ts), both lit, recoloured with the
// season and snowed like the old tree layer. Instance: camera-relative base (m, ECEF), size (m, the model is 1 high),
// turn, hash, shade, kind. Models are built in east/north/up metres; the axes are the target's (the up of a tree 12 km
// away leans a tenth of a degree from it).

struct Forest {
  e: vec4f,
  n: vec4f,
  u: vec4f,
  light: vec4f,  // xyz light direction (east/north/up), w sun strength 0..1
  params: vec4f, // x how lit the place is (day 1 .. night 0), y time (s), z wind 0..1
  wind: vec4f,   // xy wind direction (east/north)
  bare: vec4f,   // bare-branch colour
  snow: vec4f,   // snow colour
  kinds: array<vec4f, ${FOREST_KINDS}>, // x season (0 none, 1 leaves, 2 reeds), y sway, z snow 0..1, w bare 0..1
  colA: array<vec4f, ${FOREST_KINDS}>,  // rgb the season's first crown colour, w impostor half side (tree heights)
  colB: array<vec4f, ${FOREST_KINDS}>,  // rgb the second (mixed per tree)
  base: array<vec4f, ${FOREST_KINDS}>,  // rgb the colour the crown was built with
  shift: vec4f, // xyz the eye the instances were scattered for minus this frame's (the shadow pass draws last frame's)
};

@group(1) @binding(0) var<uniform> forest: Forest;
@group(1) @binding(1) var atlasColor: texture_2d_array<f32>;
@group(1) @binding(2) var atlasData: texture_2d_array<f32>;
@group(1) @binding(3) var atlasSampler: sampler;

const VIEWS = ${IMPOSTOR_VIEWS}.0;
const STEP = ${IMPOSTOR_STEP}.0;

fn cell(p: vec3f) -> f32 {
  return fract(sin(dot(floor(p), vec3f(12.9898, 78.233, 37.719))) * 43758.5453);
}

fn gust(hash: f32) -> f32 {
  return 0.35 + 0.65 * sin(forest.params.y * (1.1 + 0.5 * hash) + hash * 40.0);
}

fn toLocal(v: vec3f) -> vec3f {
  return vec3f(dot(v, forest.e.xyz), dot(v, forest.n.xyz), dot(v, forest.u.xyz));
}

fn toEcef(v: vec3f) -> vec3f {
  return forest.e.xyz * v.x + forest.n.xyz * v.y + forest.u.xyz * v.z;
}

// Seasonal crowns recoloured (keeping their light and shade), darker low in the crown, snow
// on what faces up, then the sun (`lit`: the sun's shadow, shadow.wgsl) and the night.
fn shade(colIn: vec3f, n: vec3f, crown: f32, h: f32, spot: f32, kind: u32, hash: f32, tone: f32, lit: f32, view: vec3f) -> vec3f {
  var col = colIn;
  var scatter = 0.0;
  let kp = forest.kinds[kind];
  if (crown > 0.5) {
    if (kp.x > 0.5) {
      let c = mix(mix(forest.colA[kind].rgb, forest.colB[kind].rgb, fract(hash * 7.31)), forest.bare.rgb, kp.w);
      col = c * (dot(col, vec3f(1.0)) / dot(forest.base[kind].rgb, vec3f(1.0)));
    }
    // More sky reaches the top of a crown than its underside. Both LODs carry model height.
    let skyAccess = smoothstep(0.12, 0.98, h);
    col *= tone * mix(0.62, 1.09, skyAccess);
    if (kp.x == 1.0) {
      // Only sunlit leaf edges transmit warm light towards the eye.
      let back = smoothstep(0.18, 0.95, -dot(view, forest.light.xyz));
      let rim = 1.0 - clamp(dot(view, n), 0.0, 1.0);
      scatter = back * rim * skyAccess * lit * forest.light.w * (1.0 - kp.w) * (1.0 - kp.z);
    }
    // A continuous cap on exposed branches, not white speckles in the shaded underside.
    let cap = smoothstep(0.15, 0.60, n.z) * mix(0.60, 0.98, mix(spot, skyAccess, 0.70));
    col = mix(col, forest.snow.rgb, kp.z * cap);
    // Apply sky occlusion after the snow mix. Otherwise the pale snow covers up all
    // the depth shading and each crown turns into a solid blue cap at night.
    // Both the mesh and atlas supply surface inclination and original branch height.
    let solar = dot(forest.u.xyz, frame.sun.xyz);
    if (solar < -0.13) {
      let tier = smoothstep(-0.38, 0.78, n.z);
      let gaps = mix(0.62, 1.16, skyAccess);
      let exposure = mix(0.48, 1.23, tier) * gaps;
      col *= mix(1.0, exposure, deepNight(solar) * mix(0.83, 1.0, kp.z));
    }
  }
  let light = modelLight(toEcef(n), forest.u.xyz, lit, forest.params.x);
  return col * (light + vec3f(0.36, 0.24, 0.08) * scatter * nightFloor(forest.params.x));
}

struct Inst {
  @location(4) a: vec4f, // base xyz, size
  @location(5) b: vec4f, // turn, hash, shade, kind
};

struct MeshOut {
  @builtin(position) pos: vec4f,
  @location(0) c: vec3f,
  @location(1) n: vec3f,
  @location(2) p: vec3f, // model position scaled, for the noise of bare twigs and snow
  @location(3) @interpolate(flat) info: vec4f, // x kind, y hash, z shade, w crown
  @location(4) h: f32,
  @location(5) cloud: f32, // cloud shadow at the tree (sky/weather.wgsl cloudShade)
  @location(6) world: vec3f, // camera-relative
  @location(7) spray: vec2f,
};

// A model vertex placed: crown thinned when bare, turned, scaled, swayed, camera-relative.
fn meshWorld(pos: vec3f, crown: f32, inst: Inst) -> vec3f {
  let kind = u32(inst.b.w + 0.5);
  let kp = forest.kinds[kind];
  let s = inst.a.w;
  var p = pos;
  if (crown > 0.5) {
    p = vec3f(p.xy * (1.0 - 0.45 * kp.w), p.z);
  }
  let c = cos(inst.b.x);
  let sn = sin(inst.b.x);
  p = vec3f(c * p.x - sn * p.y, sn * p.x + c * p.y, p.z) * s;
  p = vec3f(p.xy + localWind(forest.wind.xy) * forest.params.z * kp.y * gust(inst.b.y) * pos.z * pos.z * s * 0.03, p.z);
  return inst.a.xyz + forest.e.xyz * p.x + forest.n.xyz * p.y + forest.u.xyz * p.z;
}

@vertex
fn meshVs(@location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) col: vec3f, @location(3) crown: f32, @location(6) spray: vec2f, inst: Inst) -> MeshOut {
  let world = meshWorld(pos, crown, inst);
  let s = inst.a.w;
  let c = cos(inst.b.x);
  let sn = sin(inst.b.x);
  var o: MeshOut;
  o.pos = frame.viewProj * vec4f(world, 1.0);
  o.world = world;
  o.c = col;
  o.n = vec3f(c * nrm.x - sn * nrm.y, sn * nrm.x + c * nrm.y, nrm.z);
  o.p = pos * s + inst.b.y * 17.0;
  o.info = vec4f(inst.b.w, inst.b.y, inst.b.z, crown);
  o.h = pos.z;
  o.spray = spray;
  o.cloud = cloudShade(inst.a.xyz, forest.u.xyz, 0.0);
  return o;
}

// The sun's shadow map pass (shadow/shadowMap.ts): the near models cast, from last frame's instances moved to this
// frame's eye.
struct BoughShadow { @builtin(position) pos: vec4f, @location(0) spray: vec2f };
@vertex
fn meshShadowVs(@location(0) pos: vec3f, @location(3) crown: f32, @location(6) spray: vec2f, inst: Inst) -> BoughShadow {
  return BoughShadow(frame.shadowCast * vec4f(meshWorld(pos, crown, inst) + forest.shift.xyz, 1.0), spray);
}
@fragment
fn meshShadowFs(s: BoughShadow) {
  if (s.spray.x >= 0.0 && needleCoverage(s.spray) < 0.0) { discard; }
}

@fragment
fn meshFs(v: MeshOut) -> @location(0) vec4f {
  let foot = length(fwidth(v.p));
  let kind = u32(v.info.x + 0.5);
  let bare = forest.kinds[kind].w;
  if (v.spray.x >= 0.0 && needleCoverage(v.spray) < 0.0) { discard; }
  if (v.info.w > 0.5 && bare > 0.01 && cell(v.p * 2.2) < bare * 0.7) {
    discard;
  }
  let spot = smoothstep(0.35, 0.65, cell(v.p * 1.6 + 3.1));
  let n = normalize(v.n);
  let lit = sunShadow(v.world, toEcef(n));
  var colour = shade(v.c, n, v.info.w, v.h, spot, kind, v.info.y, v.info.z, lit, toLocal(normalize(-v.world)));
  if (kind < ${SPECIES}u && foot < 0.4) {
    // Model metres keep the grain attached as the crown sways. Fade it before the impostor takes over.
    let fade = 1.0 - smoothstep(0.08, 0.4, foot);
    if (v.info.w < 0.5) {
      let pale = smoothstep(0.55, 0.85, v.c.r);
      let grain = mix(vec2f(15.0, 2.0), vec2f(6.0, 24.0), pale);
      let bark = vnoise(vec2f(v.p.x + v.p.y * 0.81, v.p.z) * grain);
      let marks = smoothstep(0.65, 0.9, bark) * mix(0.18, 0.53, pale);
      colour *= 1.0 - fade * (0.32 * (1.0 - smoothstep(0.02, 0.13, v.h)) + marks * (1.0 - smoothstep(0.012, 0.05, foot)));
    } else {
      let leaves = vnoise((v.p.xy + vec2f(0.56, -0.81) * v.p.z) * 2.4);
      let fleck = smoothstep(0.3, 0.73, leaves) - 0.5;
      colour *= 1.0 + 0.25 * fleck * fade * (1.0 - bare) * (1.0 - forest.kinds[kind].z);
    }
  }
  return vec4f(groundHaze(colour * cloudDim(v.cloud), v.world, forest.u.xyz, forest.params.x), 1.0);
}

struct ImpOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) f: vec3f, // toward the eye (east/north/up)
  @location(2) r: vec3f, // the quad's right
  @location(3) up: vec3f, // the quad's up
  @location(4) @interpolate(flat) info: vec4f, // x kind, y hash, z shade, w mirrored (-1/1)
  @location(5) cloud: f32,
  @location(6) world: vec3f, // camera-relative
};

@vertex
fn impostorVs(@builtin(vertex_index) vi: u32, inst: Inst) -> ImpOut {
  let q = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let kind = u32(inst.b.w + 0.5);
  let s = inst.a.w;
  let hash = inst.b.y;
  let U = forest.u.xyz;
  let F = normalize(-(inst.a.xyz + U * (0.5 * s)));
  var R = cross(U, F);
  R = select(forest.e.xyz, normalize(R), length(R) > 1e-4);
  let V = cross(F, R);
  let view = clamp(floor(degrees(asin(clamp(dot(F, U), 0.0, 1.0))) / STEP + fract(hash * 5.37)), 0.0, VIEWS - 1.0);
  let flip = select(1.0, -1.0, fract(hash * 3.1) < 0.5);
  let radius = forest.colA[kind].w;
  var p = ((R * q.x + V * q.y) * radius + U * 0.5) * s;
  let h = clamp(0.5 + q.y * radius, 0.0, 1.0);
  let sway = localWind(forest.wind.xy) * forest.params.z * forest.kinds[kind].y * gust(hash) * h * h * s * 0.03;
  p += forest.e.xyz * sway.x + forest.n.xyz * sway.y;
  var o: ImpOut;
  o.pos = frame.viewProj * vec4f(inst.a.xyz + p, 1.0);
  o.world = inst.a.xyz + p;
  o.uv = vec2f((view + 0.5 + 0.5 * q.x * flip) / VIEWS, 0.5 - 0.5 * q.y);
  o.f = toLocal(F);
  o.r = toLocal(R);
  o.up = toLocal(V);
  o.info = vec4f(inst.b.w, hash, inst.b.z, flip);
  o.cloud = cloudShade(inst.a.xyz, U, 0.0);
  return o;
}

@fragment
fn impostorFs(v: ImpOut) -> @location(0) vec4f {
  let kind = u32(v.info.x + 0.5);
  let a = textureSample(atlasColor, atlasSampler, v.uv, kind);
  let t = textureSample(atlasData, atlasSampler, v.uv, kind);
  let edge = max(fwidth(a.a), 1e-4);
  let crown = step(0.5, t.a);
  let cover = clamp((a.a - 0.5) / edge + 0.5, 0.0, 1.0) * (1.0 - crown * forest.kinds[kind].w * 0.7);
  if (cover < 0.01) {
    discard;
  }
  let nv = (t.xy * 2.0 - 1.0) * vec2f(v.info.w, 1.0);
  let n = normalize(v.r * nv.x + v.up * nv.y + v.f * sqrt(max(0.0, 1.0 - dot(nv, nv))));
  let lit = sunShadow(v.world, toEcef(n));
  let colour = shade(a.rgb, n, crown, t.z, 0.5, kind, v.info.y, v.info.z, lit, v.f);
  return vec4f(groundHaze(colour * cloudDim(v.cloud), v.world, forest.u.xyz, forest.params.x), cover);
}

struct ImpShadowOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) kind: u32,
};

// The sun's shadow pass (shadow/shadowMap.ts) for the far trees, and for every tree in a coarse cascade: the impostor
// turned to face the sun (frame.sun is the cascade's own there), its silhouette from the view nearest the sun's height.
@vertex
fn impostorShadowVs(@builtin(vertex_index) vi: u32, inst: Inst) -> ImpShadowOut {
  let q = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  let kind = u32(inst.b.w + 0.5);
  let s = inst.a.w;
  let hash = inst.b.y;
  let U = forest.u.xyz;
  let F = frame.sun.xyz;
  var R = cross(U, F);
  R = select(forest.e.xyz, normalize(R), length(R) > 1e-4);
  let V = cross(F, R);
  let view = clamp(floor(degrees(asin(clamp(dot(F, U), 0.0, 1.0))) / STEP + fract(hash * 5.37)), 0.0, VIEWS - 1.0);
  let flip = select(1.0, -1.0, fract(hash * 3.1) < 0.5);
  let p = ((R * q.x + V * q.y) * forest.colA[kind].w + U * 0.5) * s;
  var o: ImpShadowOut;
  o.pos = frame.shadowCast * vec4f(inst.a.xyz + p + forest.shift.xyz, 1.0);
  o.uv = vec2f((view + 0.5 + 0.5 * q.x * flip) / VIEWS, 0.5 - 0.5 * q.y);
  o.kind = kind;
  return o;
}

// Depth only. A dither instead of blending: a soft edge or a crown thinned bare lets that share of the light through.
@fragment
fn impostorShadowFs(v: ImpShadowOut) {
  let a = textureSample(atlasColor, atlasSampler, v.uv, v.kind).a;
  let crown = step(0.5, textureSample(atlasData, atlasSampler, v.uv, v.kind).a);
  let cover = a * (1.0 - crown * forest.kinds[v.kind].w * 0.7);
  let dither = fract(52.9829189 * fract(dot(v.pos.xy, vec2f(0.06711056, 0.00583715))));
  if (cover <= dither) {
    discard;
  }
}
