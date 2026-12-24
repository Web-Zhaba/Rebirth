#include "frame"

struct Swarm {
  look: vec4f,
  flies: array<vec4f, ${COUNT}>,
};
@group(1) @binding(0) var<uniform> swarm: Swarm;

struct Fly {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) glow: f32,
};
const QUAD = array(vec2f(-1,-1), vec2f(1,-1), vec2f(1,1), vec2f(-1,-1), vec2f(1,1), vec2f(-1,1));

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Fly {
  let p = swarm.flies[index];
  let up = normalize(frame.eye.xyz);
  let east = normalize(cross(vec3f(0.0, 0.0, 1.0), up));
  let north = cross(up, east);
  let phase = frame.params.z * (0.66 + p.w) + p.w * 79.0;
  let hover = 0.65 * sin(phase * 0.61) * east + 0.49 * cos(phase * 0.43) * north + 0.24 * sin(phase * 0.92) * up;
  let centre = p.xyz + hover;
  let d = length(centre);
  let q = QUAD[vertex];
  let size = clamp(d * 0.0039, 0.035, 0.19);
  let offset = size * (normalize(frame.camR.xyz) * q.x + normalize(frame.camU.xyz) * q.y);
  let pulse = pow(0.5 + 0.5 * sin(phase * 1.47 + sin(phase * 0.37)), 7.0);
  var o: Fly;
  o.clip = frame.viewProj * vec4f(centre + offset, 1.0);
  o.uv = q;
  o.glow = swarm.look.x * pulse * smoothstep(1.0, 4.0, d) * (1.0 - smoothstep(23.0, 62.0, d));
  return o;
}

@fragment
fn fs(v: Fly) -> @location(0) vec4f {
  let r2 = dot(v.uv, v.uv);
  let a = (0.25 * exp(-4.3 * r2) + 0.95 * exp(-27.0 * r2)) * (1.0 - smoothstep(0.63, 1.0, r2)) * v.glow;
  return vec4f(a * vec3f(0.77, 1.0, 0.29), 0.0);
}
