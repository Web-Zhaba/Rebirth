#include "frame"
#include "weather"

// The distant pass projects the same optical sheets as the full-resolution sky
// and terrain shadows. There is no separate globe-density field or nested light march.
// The sky already covers rays missing the ellipsoid; this pass covers the ground view.
struct Clouds {
  shell: vec4f,
  march: vec4f,
  texel: vec4f,
  flash: array<vec4f, ${FLASH_MAX}>,
};
@group(1) @binding(0) var<uniform> clouds: Clouds;
@group(1) @binding(1) var detailNoise: texture_3d<f32>;
@group(1) @binding(2) var marched: texture_2d<f32>;
@group(1) @binding(3) var marchSampler: sampler;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) ndc: vec2f,
};
@vertex
fn vs(@builtin(vertex_index) i: u32) -> VsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  var o: VsOut;
  o.pos = vec4f(p, 0.0, 1.0);
  o.ndc = p;
  return o;
}

@fragment
fn march(v: VsOut) -> @location(0) vec4f {
  let ray = normalize(frame.camF.xyz + frame.camR.xyz * v.ndc.x + frame.camU.xyz * v.ndc.y);
  let pixel = max(length(dpdx(ray)), length(dpdy(ray)));
  let t = cloudHit(frame.eye.xyz, ray, 0.0);
  if (t <= 0.0) { return vec4f(0.0); }
  var c = cloudRay(frame.eye.xyz, ray, pixel, t);
  // Preserve the existing globe-scale lightning cues but illuminate only the
  // shared cloud silhouettes, rather than a second independent density volume.
  if (c.a > 0.001 && clouds.march.w > 0.0) {
    let n = normalize(frame.eye.xyz + ray * t).yzx;
    var glow = 0.0;
    for (var i = 0; i < ${FLASH_MAX}; i++) {
      if (f32(i) >= clouds.march.w) { break; }
      let d = n - clouds.flash[i].xyz;
      glow += clouds.flash[i].w * exp(-dot(d, d) / (2.0 * 0.016 * 0.016));
    }
    c = vec4f(c.rgb + c.a * vec3f(0.56, 0.70, 1.0) * glow, c.a);
  }
  return c;
}

@fragment
fn composite(v: VsOut) -> @location(0) vec4f {
  let uv = vec2f(v.ndc.x * 0.5 + 0.5, 0.5 - v.ndc.y * 0.5);
  return textureSampleLevel(marched, marchSampler, uv, 0.0) * clouds.shell.z;
}
