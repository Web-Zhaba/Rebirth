#include "frame"
#include "light"
#include "atmosphere"
#include "weather"
#include "shadow"

// Render pass for GPU-instanced distant town proxy & HLOD buildings (up to 64 towns, 32,768 instances).
// Culling lives in distantTownsCull.wgsl so compute @group(0) bindings never collide with #include "frame".

struct TownHeader {
  rel: vec4f,      // xyz town origin - eye (m), w active (1/0)
  east: vec4f,     // xyz town east axis (ECEF)
  north: vec4f,    // xyz town north axis (ECEF)
  up: vec4f,       // xyz town up axis (ECEF)
  wallCol: vec4f,  // rgb base wall colour, w fade (0..1)
  roofCol: vec4f,  // rgb base roof colour, w maxDist (m)
  accentCol: vec4f,// rgb accent colour, w lampLevel (0..1)
};

@group(1) @binding(0) var<storage, read> renderTowns: array<TownHeader>;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) normal: vec3f,
  @location(1) rel: vec3f,
  @location(2) up: vec3f,
  @location(3) colour: vec3f,
  @location(4) glow: vec3f,
  @location(5) shade: f32,
};

@vertex
fn vs(
  @location(0) lpos: vec3f,
  @location(1) lnorm: vec3f,
  @location(2) part: f32,
  @location(3) instA: vec4f,
  @location(4) instB: vec4f,
) -> VsOut {
  let packed = bitcast<u32>(instB.w);
  let townIdx = packed & 0xffu;
  let hasLamp = (packed >> 16u) & 1u;
  let t = renderTowns[townIdx];
  let c = cos(instB.z);
  let s = sin(instB.z);
  let sx = lpos.x * instB.x;
  let sy = lpos.y * instB.y;
  let sz = lpos.z * instA.w * t.wallCol.w;
  let local = vec3f(instA.x + c * sx - s * sy, instA.y + s * sx + c * sy, instA.z + sz);
  let rel = t.rel.xyz + t.east.xyz * local.x + t.north.xyz * local.y + t.up.xyz * local.z;
  let rnx = c * lnorm.x - s * lnorm.y;
  let rny = s * lnorm.x + c * lnorm.y;
  let nEcef = normalize(t.east.xyz * rnx + t.north.xyz * rny + t.up.xyz * lnorm.z);

  var col = t.wallCol.rgb;
  if (part > 1.5) {
    col = t.accentCol.rgb;
  } else if (part > 0.5) {
    col = t.roofCol.rgb;
  }

  var glow = vec3f(0.0);
  if (part < 0.5 && hasLamp == 1u && t.accentCol.w > 0.01) {
    glow = vec3f(1.0, 0.72, 0.36) * (0.28 * t.accentCol.w);
  }

  var out: VsOut;
  out.pos = frame.viewProj * vec4f(rel, 1.0);
  out.normal = nEcef;
  out.rel = rel;
  out.up = t.up.xyz;
  out.colour = col;
  out.glow = glow;
  out.shade = cloudShade(rel, t.up.xyz, 0.0);
  return out;
}

@fragment
fn fs(v: VsOut) -> @location(0) vec4f {
  let n = normalize(v.normal);
  let up = normalize(v.up);
  let day = sunLightAt(up);
  let snow = smoothstep(0.24, 0.65, dot(n, up)) * smoothstep(0.04, 0.28, weather.ground.x);
  let baseCol = mix(v.colour, weather.snowCol.rgb, snow);
  let k = modelLight(n, up, 1.0, day);
  let colour = baseCol * k * cloudDim(v.shade) + v.glow * (1.0 - smoothstep(0.35, 0.85, day));
  return vec4f(groundHaze(colour, v.rel, up, day), 1.0);
}
