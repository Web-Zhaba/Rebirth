#include "frame"

struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) normal: vec3f,
  @location(1) colour: vec3f,
};

@vertex
fn vs(@location(0) offset: vec3f, @location(1) normal: vec3f, @location(2) colour: vec3f, @location(3) origin: vec3f) -> Vertex {
  var out: Vertex;
  out.clip = frame.viewProj * vec4f(origin + offset, 1.0);
  out.normal = normal;
  out.colour = colour;
  return out;
}

@fragment
fn fs(v: Vertex) -> @location(0) vec4f {
  let light = max(0.0, dot(normalize(v.normal), frame.sun.xyz));
  return vec4f(v.colour * (0.52 + 0.48 * light), 1.0);
}
