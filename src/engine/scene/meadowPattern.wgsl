#include "frame"

fn meadowHash(cell: vec3i, mask: i32) -> u32 {
  let i = vec3u(cell & vec3i(mask));
  var h = (i.x * 0x9e3779b9u) ^ (i.y * 0x85ebca6bu) ^ (i.z * 0xc2b2ae35u);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  return h ^ (h >> 15u);
}

fn meadowNoise(cell: vec3i) -> f32 {
  return f32(meadowHash(cell, 31) >> 8u) / 16777216.0;
}

// 64 m cells and 32 cells per axis: adding any 2048 m component leaves the field unchanged.
fn meadowPatch(rel: vec3f) -> f32 {
  let p = (rel + frame.night.yzw) / 64.0 + vec3f(9.7, 19.3, 5.1);
  let cell = vec3i(floor(p));
  let t = fract(p);
  let f = t * t * (3.0 - 2.0 * t);
  let a = mix(meadowNoise(cell), meadowNoise(cell + vec3i(1, 0, 0)), f.x);
  let b = mix(meadowNoise(cell + vec3i(0, 1, 0)), meadowNoise(cell + vec3i(1, 1, 0)), f.x);
  let c = mix(meadowNoise(cell + vec3i(0, 0, 1)), meadowNoise(cell + vec3i(1, 0, 1)), f.x);
  let d = mix(meadowNoise(cell + vec3i(0, 1, 1)), meadowNoise(cell + vec3i(1, 1, 1)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}

fn meadowTint(colour: vec3f, wet: bool, elevation: f32) -> vec3f {
  let green = (colour.g - colour.r) / max(colour.r + colour.g, 0.01);
  let dry = 1.0 - smoothstep(0.015, 0.19, green);
  let temperate = mix(vec3f(0.87, 1.22, 0.78), vec3f(1.22, 1.12, 0.68), dry);
  let habitat = select(temperate, vec3f(0.81, 1.28, 0.87), wet);
  return habitat * mix(vec3f(1.0), vec3f(0.87, 0.97, 1.22), smoothstep(650.0, 2400.0, elevation));
}

fn meadowGust(rel: vec3f) -> f32 {
  let p = (rel + frame.night.yzw) * (6.2831853 / 2048.0);
  let t = frame.params.z;
  let wave = 0.63 + 0.26 * sin(dot(p, vec3f(27.0, -36.0, 19.0)) - 1.6 * t)
    + 0.11 * sin(dot(p, vec3f(9.0, 12.0, -7.0)) - 1.1 * t);
  return wave * mix(0.14, 1.0, clamp(frame.camU.w, 0.0, 1.0));
}
