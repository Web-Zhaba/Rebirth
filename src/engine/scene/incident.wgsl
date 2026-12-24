#include "frame"

struct Incident {
  root: vec4f, // camera-relative ECEF, height of the tree
  east: vec4f, // w = time in seconds
  north: vec4f, // w = flash
  up: vec4f, // w = heat
  drift: vec4f, // wind (east, north) in m/s, vertical px scale, relative crown radius
  fire: vec4f, // burning, visible, column age in seconds, relative crown centre
};
struct IncidentBatch {
  counts: vec4u, // instances per tree, smoke count, flame count, struck tree index
  trees: array<Incident, ${MAX_EMITTERS}>,
};
@group(1) @binding(0) var<uniform> batch: IncidentBatch;
const CORNERS = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1));

fn local(fx: Incident, p: vec3f) -> vec3f {
  return fx.root.xyz + fx.east.xyz * p.x + fx.north.xyz * p.y + fx.up.xyz * p.z;
}

struct Channel {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(linear) uv: vec2f,
  @location(1) strength: f32,
  @location(2) halfLength: f32,
};

// Camera-facing capsules with a sub-metre core and a minimum width at map scale.
// Clip against the near plane before expanding, especially when looking down the channel.
@vertex
fn boltVs(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> Channel {
  let q = CORNERS[vi];
  let fx = batch.trees[batch.counts.w];
  let crown = vec3f(0, 0, fx.root.w * 0.96);
  var start = local(fx, crown + a.xyz);
  var end = local(fx, crown + b.xyz);
  let forward = frame.camF.xyz;
  let near = max(frame.camF.w, 1.0);
  let z0 = dot(start, forward);
  let z1 = dot(end, forward);
  var o: Channel;
  if (max(z0, z1) <= near) {
    o.clip = vec4f(2, 2, 0, 1);
    return o;
  }
  if (z0 < near) { start = mix(start, end, (near - z0) / (z1 - z0)); }
  if (z1 < near) { end = mix(end, start, (near - z1) / (z0 - z1)); }
  let u = start / max(near, z0);
  let v = end / max(near, z1);
  let span = max(length(v - u), 1e-7);
  let axis = (v - u) / span;
  let side = cross(axis, forward);
  let width = min(0.055, max(fx.drift.z * 13.0, 1.15 / max(near, 0.5 * (z0 + z1))));
  let base = select(start, end, q.y > 0.0);
  let pad = (axis * q.y + side * q.x) * width * dot(base, forward);
  o.clip = frame.viewProj * vec4f(base + pad, 1.0);
  o.halfLength = 0.5 * span / width;
  o.uv = vec2f(q.x, q.y * (o.halfLength + 1.0));
  o.strength = select(a.w, b.w, q.y > 0.0);
  return o;
}

@fragment
fn boltFs(v: Channel) -> @location(0) vec4f {
  let r = length(vec2f(v.uv.x, max(0.0, abs(v.uv.y) - v.halfLength)));
  let flash = batch.trees[batch.counts.w].north.w;
  let main = smoothstep(0.65, 0.78, v.strength);
  // Fine branches fade before the main channel on the return stroke.
  let power = v.strength * mix(flash, sqrt(flash), main);
  let core = (1.0 - smoothstep(0.012, 0.055 + 0.08 * power, r)) * power;
  // Limit accumulated bloom where many short projected spans overlap.
  let energy = min(1.0, v.halfLength * 2.4);
  let halo = exp2(-5.8 * r) * (1.0 - smoothstep(0.62, 1.0, r)) * power * energy;
  let c = vec3f(1.0, 0.99, 1.0) * core + vec3f(0.31, 0.40, 0.92) * halo;
  return vec4f(c, 0.78 * core + 0.18 * halo);
}

struct Particle {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) data: vec4f, // age, seed, strength, type
  @location(2) @interpolate(flat) light: vec4f, // daylight, flame stage, heat, strike
};

fn hash(v: f32) -> f32 {
  let a = fract(v * 0.1031);
  let b = a * (a + 33.33);
  return fract((b + b) * b);
}

// Remap the reduced LOD budgets into the same procedural particle sequence.
// 0..15 smoke curls, 16 corona, 17..32 flame tongues, 33+ flying sparks.
@vertex
fn particleVs(@builtin(vertex_index) vi: u32, @builtin(instance_index) instance: u32) -> Particle {
  let fx = batch.trees[instance / batch.counts.x];
  let slot = instance % batch.counts.x;
  let curls = batch.counts.y;
  let flames = batch.counts.z;
  var i = slot;
  if (slot >= curls) {
    i = select(16u + slot - curls, 32u + slot - curls - flames, slot > curls + flames);
  }
  let q = CORNERS[vi];
  let k = f32(i);
  let seed = hash(k + 3.0);
  let theta = k * 2.39996;
  let spray = vec2f(cos(theta), sin(theta));
  let heat = fx.up.w;
  let time = fx.east.w;
  let h = fx.root.w;
  let roof = fx.fire.w < 0.0;
  let front = flames < 8u;
  let size = select(clamp(h * 0.1, 0.45, 1.65), 1.4, roof);
  let wind = fx.drift.xy;
  let burning = fx.fire.x;
  let px = fx.drift.z * length(fx.root.xyz);
  let fade = fx.fire.y;
  let crown = abs(fx.fire.w) * h;
  let radius = h * fx.drift.w;
  var t = fract(time * (0.72 + seed * 0.58) + k * 0.618);
  var offset: vec3f;
  var rad: vec2f;
  var alpha: f32;
  var kind: f32;

  if (i < 16u) {
    // Smoke leaves the top of the canopy, expands and cools, then dissipates downwind.
    t = fract(time * 0.16 + k * 0.618);
    let ribbon = sin(time * 2.1 - t * 13.0) * t;
    let bend = wind * (0.04 + 2.7 * t * t);
    offset = vec3f(bend + spray * size * (0.4 + t * 2.0) + vec2f(ribbon, -ribbon), select(h * 0.85, h, roof) + (17.0 + 14.0 * heat) * t);
    rad = vec2f(max(0.95 * size + select(8.5, 11.5, front) * t, px * 2.0));
    alpha = fade * select(0.0, 0.26 + heat * 0.28, heat > 0.0) * smoothstep(0.0, 0.09, t)
      * (1.0 - smoothstep(0.3, 1.0, t)) * smoothstep(0.0, 0.5, fx.fire.z - t * 6.25);
    alpha *= select(1.0, 1.25, front);
    kind = 0.0;
  } else if (i == 16u) {
    offset = vec3f(0, 0, mix(mix(crown, h, 0.34), h * 0.96, fx.north.w));
    rad = vec2f(max(radius + (1.7 + 1.8 * heat) * size, px * 6.0) + fx.north.w * max(3.0, px * 16.0));
    alpha = fade * heat * (0.43 + 0.06 * sin(time * 11.3)) + fx.north.w * 0.56;
    kind = 1.0;
  } else if (i <= 32u) {
    let flame = (0.42 + 0.89 * heat) * size * select(1.0, 1.25, front);
    let side = select(0.33, 1.0, i % 3u != 0u);
    let z = select(mix(0.84 * h, crown - 0.12 * h, burning * side), h - 0.5, roof) + t * flame * (4.1 + 1.5 * seed);
    let swirl = spray * radius * (0.92 + 0.12 * seed - 0.36 * t * t) * side;
    offset = vec3f(swirl + wind * (t * t * 0.12), z);
    rad = max(vec2f(1.02, 2.12) * flame * (1.35 - t), vec2f(px * 0.81));
    alpha = fade * heat * smoothstep(0.0, 0.10, t) * (1.0 - smoothstep(0.45, 1.0, t));
    kind = 2.0;
  } else {
    t = fract(time * (0.38 + seed * 0.3) + k * 0.618);
    let travel = spray * (1.0 + 2.0 * t) * size + wind * (0.56 * t * t);
    offset = vec3f(travel, select(h * (0.6 + seed * 0.38), h, roof) + t * (5.0 + seed * 9.0));
    rad = max(vec2f(0.045, 0.13) * size, vec2f(px * 0.77));
    alpha = fade * heat * (1.0 - t) * smoothstep(0.0, 0.08, t);
    kind = 3.0;
  }
  // Place the bloom on the visible surface of the crown so it also lights opaque summer leaves.
  let p = local(fx, offset);
  let centre = p - normalize(p) * select(0.0, min(0.36 * length(p), radius + 0.3), i == 16u);
  let d = length(centre);
  let basis = normalize(frame.camR.xyz) * q.x * rad.x + normalize(frame.camU.xyz) * q.y * rad.y;
  // Bound fill rate even if a resident walks through the smoke.
  let cap = min(1.0, 0.12 * d / max(rad.x, rad.y));
  var o: Particle;
  o.clip = frame.viewProj * vec4f(centre + basis * cap, 1.0);
  o.uv = q;
  o.data = vec4f(t, seed, alpha * smoothstep(0.5, 2.5, d), kind);
  o.light = vec4f(smoothstep(-0.15, 0.23, dot(frame.sun.xyz, fx.up.xyz)), burning, heat, fx.north.w);
  return o;
}

@fragment
fn particleFs(v: Particle) -> @location(0) vec4f {
  let t = v.data.x;
  let a = v.data.z;
  let q = v.uv;
  let r2 = dot(q, q);
  if (r2 > 1.0 || a < 0.002) { discard; }
  let phase = v.data.y * 19.0 + 4.0 * t;
  if (v.data.w < 0.5) {
    let roll = sin(q.x * 7.0 + phase) * sin(q.y * 8.0 - phase) * 0.12;
    let smoke = a * (1.0 - smoothstep(0.06, 1.0, r2 + roll));
    let sun = v.light.x;
    let cold = mix(vec3f(0.54, 0.57, 0.61), vec3f(0.16, 0.14, 0.13), v.light.y);
    let colour = (cold + vec3f(0.13 * q.y + 0.20 * t + roll * 0.4)) * (0.26 + 0.74 * sun)
      + vec3f(0.64, 0.21, 0.02) * v.light.z * (1.0 - smoothstep(0.0, 0.32, t));
    return vec4f(colour * smoke, smoke);
  }
  if (v.data.w < 1.5) {
    let colour = mix(vec3f(1.0, 0.28, 0.03), vec3f(0.71, 0.78, 1.0), select(1.0, v.light.w, v.light.z > 0.0));
    let glow = (1.0 - r2) * (1.0 - r2);
    let focus = mix(1.0, 0.44 + 1.5 * exp2(-22.0 * r2), v.light.w);
    return vec4f(colour * a * glow * focus, 0.0);
  }
  if (v.data.w < 2.5) {
    let wave = q.y * (3.0 + v.data.y * 3.0) - phase;
    let x = q.x + 0.15 * sin(wave) + 0.08 * sin(wave * 2.6);
    let curl = sin(x * 13.0 + wave) * sin(q.y * 9.0 - phase * 3.0);
    let shape = x * x * (1.44 + q.y * 1.05) + q.y * q.y + 0.11 * curl;
    let alpha = a * (1.0 - smoothstep(0.23, 0.93, shape)) * (1.0 - smoothstep(0.76, 1.0, r2));
    let colour = mix(vec3f(1.0, 0.88, 0.32), vec3f(0.99, 0.095, 0.004), smoothstep(0.04, 0.89, shape + t * 0.70 + q.y * 0.14));
    return vec4f(colour * alpha, alpha * 0.69);
  }
  return vec4f(vec3f(1.0, 0.57, 0.10) * a * (1.0 - r2), 0.0);
}
