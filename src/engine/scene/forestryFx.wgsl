#include "frame"

struct Burst {
  root: vec4f,   // xyz eye-relative origin, w progress 0..1
  along: vec4f,  // xyz forward basis, w kind (0 chips, 1 crash leaves/dust, 2 soil)
  across: vec4f, // xyz side basis, w spread (m)
  up: vec4f,     // xyz local up, w seed
};

@group(1) @binding(0) var<uniform> bursts: array<Burst, ${LIMIT}>;
const QUAD = array(vec2f(-1,-1), vec2f(1,-1), vec2f(1,1), vec2f(-1,-1), vec2f(1,1), vec2f(-1,1));

struct Out {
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
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) index: u32) -> Out {
  let b = bursts[index / 28u];
  let slot = f32(index % 28u);
  let q = QUAD[vertex];
  let seed = b.up.w + slot * 2.13;
  let r1 = hash(seed);
  let r2 = hash(seed + 37.0);
  let r3 = hash(seed + 73.0);
  let kind = b.along.w;
  let spread = b.across.w;
  let p = b.root.w;
  let fwd = b.along.xyz;
  let side = b.across.xyz;
  let up = b.up.xyz;

  var pos = b.root.xyz;
  var size = 0.04;
  var alpha = 0.0;
  var col = vec3f(0.84, 0.69, 0.46);
  var stretch = 1.6;

  if (kind < 0.5) {
    // Wood chips flying out from the axe notch under gravity.
    let t = clamp(p * (0.85 + 0.35 * r1), 0.0, 1.0);
    let ang = (r2 - 0.5) * 2.1;
    let spd = (0.75 + 1.45 * r3) * spread;
    let vel = (fwd * cos(ang) + side * sin(ang)) * spd + up * (0.9 + 1.5 * r1);
    let dt = t * 0.52;
    pos += vel * dt - up * (4.905 * dt * dt);
    size = 0.028 + 0.032 * r2;
    alpha = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.55, 1.0, t)) * 0.92;
    col = mix(vec3f(0.88, 0.75, 0.52), vec3f(0.45, 0.31, 0.19), step(0.62, r3));
    stretch = 2.1;
  } else if (kind < 1.5) {
    // Fallen canopy crash: billowing foliage & bark dust along the crown.
    let delay = r1 * 0.22;
    let t = clamp((p - delay) / max(0.01, 1.0 - delay), 0.0, 1.0);
    let ang = r2 * 6.2831853;
    let rad = (0.25 + 0.75 * r3) * spread;
    pos += (fwd * cos(ang) + side * sin(ang)) * (rad * (0.35 + 0.65 * t)) + up * (0.25 + (1.1 + 1.8 * r1) * t - 0.7 * t * t);
    size = 0.14 + 0.32 * r2 * (0.4 + 0.8 * t);
    alpha = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.42, 1.0, t)) * 0.58;
    col = mix(vec3f(0.38, 0.51, 0.25), vec3f(0.64, 0.58, 0.46), step(0.48, r3));
    stretch = 1.0;
  } else {
    // Planting soil crumbs hopping gently from the spade.
    let t = clamp(p * (0.9 + 0.3 * r1), 0.0, 1.0);
    let ang = r2 * 6.2831853;
    let spd = (0.35 + 0.75 * r3) * spread;
    let dt = t * 0.45;
    pos += (fwd * cos(ang) + side * sin(ang)) * (spd * dt) + up * ((0.55 + 0.85 * r1) * dt - 4.905 * dt * dt);
    size = 0.025 + 0.026 * r2;
    alpha = smoothstep(0.0, 0.10, t) * (1.0 - smoothstep(0.55, 1.0, t)) * 0.85;
    col = mix(vec3f(0.32, 0.23, 0.15), vec3f(0.46, 0.34, 0.22), r3);
    stretch = 1.25;
  }

  let right = normalize(frame.camR.xyz);
  let top = normalize(frame.camU.xyz);
  let radius = min(size, length(pos) * 0.06);
  let spin = r1 * 6.2831853 + p * 7.0 * (r2 - 0.5);
  let cs = cos(spin);
  let sn = sin(spin);
  let rq = vec2f(q.x * cs - q.y * sn, q.x * sn + q.y * cs) * vec2f(1.0, stretch) * radius;
  let sun = smoothstep(-0.15, 0.25, dot(frame.sun.xyz, up));

  var o: Out;
  o.clip = frame.viewProj * vec4f(pos + right * rq.x + top * rq.y, 1.0);
  o.uv = q;
  o.tint = vec4f(col * (0.48 + 0.52 * sun), alpha);
  return o;
}

@fragment
fn fs(v: Out) -> @location(0) vec4f {
  let r = dot(v.uv, v.uv);
  let alpha = (1.0 - smoothstep(0.18, 1.0, r)) * v.tint.a;
  return vec4f(v.tint.rgb * alpha, alpha);
}
