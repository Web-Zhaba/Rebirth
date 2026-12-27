#include "frame"
#include "light"
#include "atmosphere"
#include "weather"
#include "shadow"

struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
  @location(1) colour: vec3f,
  @location(2) rel: vec3f,
  @location(3) up: vec3f,
  @location(4) shade: f32,
};

@vertex
fn vs(
  @location(0) offset: vec3f,
  @location(1) normal: vec3f,
  @location(2) colour: vec3f,
  @location(3) origin: vec3f,
  @location(4) up: vec3f,
) -> Vertex {
  let rel = origin + offset;
  var out: Vertex;
  out.clip = frame.viewProj * vec4f(rel, 1.0);
  out.normal = normal;
  out.colour = colour;
  out.rel = rel;
  out.up = up;
  out.shade = cloudShade(rel, up, 0.0);
  return out;
}

@vertex
fn shadowVs(@location(0) offset: vec3f, @location(3) origin: vec3f) -> @builtin(position) vec4f {
  return frame.shadowCast * vec4f(origin + offset, 1.0);
}

@fragment
fn fs(v: Vertex) -> @location(0) vec4f {
  let n = normalize(v.normal);
  let up = normalize(v.up);
  let day = sunLightAt(up);
  let dist2 = dot(v.rel, v.rel);
  var s = 1.0;
  if (dist2 < frame.shadowData.w * frame.shadowData.w) {
    s = sunShadow(v.rel, n);
  }
  let k = modelLight(n, up, s, day);
  let colour = v.colour * k * cloudDim(v.shade);
  return vec4f(groundHaze(colour, v.rel, up, day), 1.0);
}
