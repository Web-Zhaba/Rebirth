#include "frame"

struct Jet {
  root: vec4f, // phase progress
  along: vec4f, // horizontal range, zero for filling
  across: vec4f, // change in height
  up: vec4f, // seed
};
@group(1) @binding(0) var<uniform> jets: array<Jet, ${LIMIT}>;
const QUAD = array(vec2f(-1,-1), vec2f(1,-1), vec2f(1,1), vec2f(-1,-1), vec2f(1,1), vec2f(-1,1));

struct Drop {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) tint: vec4f,
};

fn hash(v: f32) -> f32 {
  let x = fract(v * 0.1031);
  let y = x * (x + 33.33);
  return fract((y + y) * y);
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Drop {
  let jet = jets[index / 48u];
  let slot = f32(index % 48u);
  let q = QUAD[vertex];
  let seed = jet.up.w + slot * 1.77;
  let a = hash(seed);
  let b = hash(seed + 47.0);
  let c = hash(seed + 91.0);
  let fill = jet.along.w == 0.0;
  let launch = select(0.36 + 0.19 * slot / 48.0, 0.21 + 0.31 * a, fill);
  let age = (jet.root.w - launch) * select(1.65, 1.25, fill);
  let flight = 0.52 + 0.10 * a;
  let t = select(clamp(age / flight, 0.0, 1.0), 0.0, fill);
  let fan = select(0.26, 0.7, b > 0.72);
  let reach = jet.along.w;
  let rise = jet.across.w + fan * (b - 0.5);
  let forward = jet.along.xyz;
  let side = jet.across.xyz;
  let up = jet.up.xyz;
  let mist = !fill && age > flight && b < 0.32;
  var pos = jet.root.xyz + forward * reach * t + side * ((c - 0.5) * fan * t)
    + up * (rise * t + 4.905 * flight * flight * t * (1.0 - t));
  var vel = forward * reach + up * (rise + 4.905 * flight * flight * (1.0 - 2.0 * t));
  var size = 0.034 + 0.063 * (1.0 - b);
  var opacity = smoothstep(0.0, 0.025, age);
  if fill || age > flight {
    let dt = max(0.0, select(age - flight, age, fill));
    let speed = select(1.0, 0.84, fill);
    vel = speed * (up * (0.25 + 2.8 * b) + side * (c - 0.5) * 4.2 - forward * (0.5 + 2.1 * a));
    pos += vel * dt - up * (4.905 * dt * dt);
    vel -= up * 9.81 * dt;
    size *= select(0.57, 0.42, fill);
    opacity *= 1.0 - smoothstep(0.04, select(0.29, 0.23, fill), dt);
    if mist {
      pos += up * dt * 1.8;
      size = 0.12 + 1.6 * dt;
      opacity *= 0.42;
    }
  }
  let right = normalize(frame.camR.xyz);
  let top = normalize(frame.camU.xyz);
  let axis = normalize(vec2f(dot(vel, right), dot(vel, top)) + vec2f(0.0001, 0.0));
  let radius = min(size, length(pos) * 0.065);
  let span = select(2.3, 1.0, mist);
  let uv = (axis * q.y * span + vec2f(-axis.y, axis.x) * q.x) * radius;
  let sun = smoothstep(-0.15, 0.25, dot(frame.sun.xyz, up));
  var o: Drop;
  o.clip = frame.viewProj * vec4f(pos + right * uv.x + top * uv.y, 1.0);
  o.uv = q;
  let colour = select(mix(vec3f(0.19,0.42,0.57), vec3f(0.77,0.96,1.0), a), vec3f(0.91,0.89,0.84), mist);
  o.tint = vec4f(colour * (0.58 + 0.42 * sun), opacity * 0.78);
  return o;
}

@fragment
fn fs(v: Drop) -> @location(0) vec4f {
  let r = dot(v.uv, v.uv);
  let alpha = (1.0 - smoothstep(0.06, 1.0, r)) * v.tint.a;
  let p = v.uv - vec2f(-0.21, 0.36);
  let glint = 0.39 * exp2(-12.0 * dot(p,p));
  return vec4f((v.tint.rgb + vec3f(glint)) * alpha, alpha);
}
