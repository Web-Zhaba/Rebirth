#include "frame"

// Each band repeats a fixed world lattice. Subtract the eye's phase before wrapping, so an existing
// particle moves by exactly the opposite of any camera translation. The wrap only replaces it at a faded edge.
struct Precip {
  e: vec4f,
  n: vec4f,
  u: vec4f,
  box: vec4f,   // span in metres, time, 0 rain / 1 snow / 2 dust / 3 hail, opacity
  wind: vec4f,  // direction, integrated drift in periods per m/s of particle speed
  col: vec4f,
  eye: vec4f,   // eye xyz within a world period, w band number
};

@group(1) @binding(0) var<uniform> precip: Precip;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,
  @location(1) a: f32,
  @location(2) @interpolate(flat) shape: f32, // trail in radii, snow detail or dust softness
  @location(3) @interpolate(flat) sky: vec2f, // projected world up in particle coordinates
};

fn hash3(i: u32) -> vec3f {
  var h = vec3u(i * 1664525u + 1013904223u, i * 22695477u + 1u, i * 1103515245u + 12345u);
  h = (h ^ (h >> vec3u(16u))) * 0x45d9f3bu;
  h = h ^ (h >> vec3u(16u));
  return vec3f(h & vec3u(0xffffu)) / 65535.0;
}

// Terrain's near plane retreats at altitude. Keep foreground particles visible
// with normal reversed-Z occlusion everywhere beyond that plane.
fn particleClip(vertex: vec3f) -> vec4f {
  var clip = frame.viewProj * vec4f(vertex, 1.0);
  clip.z = min(clip.z, clip.w);
  return clip;
}

fn snowFlake(p: vec3f, depth: f32, gust: f32, style: vec3f, q: vec2f, opacity: f32) -> VsOut {
  // A tumbling, oblate clump. Its projected thickness stays finite even edge-on.
  let tilt = precip.e.xyz * sin(gust * 1.17) + precip.n.xyz * cos(gust * 0.83);
  let normal = normalize(precip.u.xyz + tilt * (0.45 + style.y));
  let facing = dot(normal, frame.camF.xyz);
  let major = cross(frame.camF.xyz, normal);
  let x = select(normalize(frame.camR.xyz), major / max(length(major), 0.001), length(major) > 0.001);
  let y = cross(x, frame.camF.xyz);
  let thickness = sqrt(0.23 + 0.77 * facing * facing);
  let size = 0.011 + 0.019 * style.z + 0.005 * style.x;
  let radius = clamp(size, depth * 0.0011, depth * 0.0058);
  let vertex = p + (x * q.x + y * q.y * thickness) * radius;
  let turn = gust * (style.x - 0.5) + style.y * 6.283;
  let spin = mat2x2f(cos(turn), sin(turn), -sin(turn), cos(turn));
  let sky = spin * vec2f(dot(x, precip.u.xyz), dot(y, precip.u.xyz));
  let light = 0.62 + 0.22 * abs(dot(normal, frame.sun.xyz)) + 0.16 * thickness;
  let detail = smoothstep(0.0017, 0.0048, radius / depth);
  return VsOut(particleClip(vertex), spin * q, opacity * light * min(1.0, size / radius), detail, sky);
}

fn fastParticle(p: vec3f, depth: f32, velocity: vec3f, style: vec3f, q: vec2f, opacity: f32, hail: bool) -> VsOut {
  let forward = frame.camF.xyz;
  // Perspective motion includes the change in depth. Looking straight down,
  // drops converge towards the vanishing point and turn into beads there.
  let travel = velocity * select(0.018, 0.008, hail);
  let axial = dot(travel, forward);
  let projected = travel - p * (axial / depth);
  let extent = length(projected);
  let along = select(normalize(frame.camU.xyz), projected / max(extent, 0.00001), extent > 0.00001);
  let side = cross(forward, along);
  let sky = vec2f(dot(side, precip.u.xyz), -dot(along, precip.u.xyz));
  // Larger drops fall faster. Limit magnification at the lens and filter thin,
  // distant drops by reducing contrast as they get narrower than a pixel.
  let size = select(0.005 + 0.007 * style.x + 0.002 * style.z, 0.010 + 0.013 * style.x, hail);
  let radius = clamp(size, depth * 0.00073, depth * select(0.0026, 0.0042, hail));
  let coverage = min(1.0, size / radius);
  let exposure = min(1.0, depth * 0.035 / max(extent, 0.00001));
  let trail = extent * exposure / radius;
  let back = (1.0 - q.y) * 0.5;
  let end = p - travel * (exposure * back);
  let vertex = end + (side * q.x + along * q.y) * radius;
  return VsOut(particleClip(vertex), vec2f(q.x, back * trail - q.y), opacity * coverage, trail, sky);
}

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VsOut {
  // Strip B,C,A,D has the original A-C diagonal and both original CCW triangles.
  let quad = array(vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(-1, 1));
  let q = quad[vi];
  let span = precip.box.x;
  let time = precip.box.y;
  let mode = precip.box.z;
  let snow = mode == 1.0;
  let dust = mode == 2.0;
  let hail = mode == 3.0;
  let salt = u32(precip.eye.w) * 97397u;
  let seed = hash3(ii + salt);
  let style = hash3(ii + salt + 7919u);
  let ribbon = dust && (ii & 15u) == 0u;
  let fast = select(6.5 + 3.0 * style.x, 13.0 + 9.0 * style.x, hail);
  let slow = 0.85 + 1.15 * style.x;
  let dustSpeed = (5.0 + 13.0 * style.x) * select(1.0, 0.44, ribbon);
  let speed = select(select(fast, slow, snow), dustSpeed, dust);
  var phase = seed + vec3f(precip.wind.zw * speed, 0.0);
  let gust = time * (0.8 + style.y * 1.6) + style.z * 6.283;
  if (dust) {
    phase.z += sin(gust) * select(0.35, 0.72, ribbon) / span;
  } else {
    phase.z -= time * speed / span;
    if (snow) { phase += vec3f(sin(gust), cos(gust * 0.84), 0.0) * (0.12 + 0.27 * style.z) / span; }
  }
  let local = fract(phase - precip.eye.xyz + 0.5) - 0.5;
  let p = (precip.e.xyz * local.x + precip.n.xyz * local.y + precip.u.xyz * local.z) * span;

  let depth = dot(p, frame.camF.xyz);
  let edge = max(max(abs(local.x), abs(local.y)), abs(local.z));
  if (depth <= 0.9 || edge >= 0.50) {
    return VsOut(vec4f(0.0, 0.0, -1.0, 1.0), q, 0.0, 0.0, vec2f(0.0));
  }
  let fade = smoothstep(0.9, 3.2, depth) * (1.0 - 0.58 * smoothstep(7.0, 23.0, depth));
  let opacity = precip.box.w * fade * (1.0 - smoothstep(0.36, 0.50, edge));
  if (snow) {
    return snowFlake(p, depth, gust, style, q, opacity);
  }
  let wind = precip.e.xyz * precip.wind.x + precip.n.xyz * precip.wind.y;
  if (!dust) {
    return fastParticle(p, depth, (wind - precip.u.xyz) * speed, style, q, opacity * (0.55 + 0.45 * style.y), hail);
  }

  // Sparse wisps travel with the grains. Foreshorten both along the view ray.
  let flow = wind + precip.u.xyz * (0.06 * cos(gust));
  let projected = flow - p * (dot(flow, frame.camF.xyz) / depth);
  let extent = length(projected);
  let axis = select(normalize(frame.camU.xyz), projected / max(extent, 0.001), extent > 0.001);
  let side = cross(frame.camF.xyz, axis);
  let width = min(select(0.012, 0.24, ribbon) * (0.58 + 0.8 * style.z), depth * select(0.0025, 0.035, ribbon));
  let len = width * (1.0 + min(1.0, extent) * select(2.4, 3.4, ribbon));
  let vertex = p + axis * q.y * len + side * q.x * width;
  let sky = vec2f(dot(side, precip.u.xyz), dot(axis, precip.u.xyz));
  return VsOut(particleClip(vertex), q, opacity * select(0.56 + style.y * 0.44, 0.20, ribbon), select(0.0, 1.0, ribbon), sky);
}

@fragment
fn fs(v: VsOut) -> @location(0) vec4f {
  var a = v.a;
  var colour = precip.col.rgb;
  let r2 = dot(v.q, v.q);
  let normalZ = sqrt(max(0.0, 1.0 - r2));
  let skyLight = dot(v.q, v.sky);
  if (precip.box.z == 2.0) {
    let falloff = max(0.0, 1.0 - r2);
    a *= mix(falloff, falloff * falloff, v.shape);
    colour *= 0.65 + 0.30 * normalZ + 0.25 * skyLight;
  } else if (precip.box.z == 1.0) {
    // Six rounded crystal branches on nearby flakes, filtered into a soft
    // silhouette in the distance. The cubic is cos(3 * angle) on a unit disk.
    let dir = v.q * inverseSqrt(max(0.0001, r2));
    let arms = abs(dir.x * (dir.x * dir.x - 3.0 * dir.y * dir.y));
    let edge = mix(0.88, 0.40 + 0.58 * arms, v.shape);
    a *= 1.0 - smoothstep(edge * 0.21, edge, r2);
    colour *= 0.68 + 0.30 * normalZ + 0.22 * skyLight + v.shape * arms * 0.09;
  } else {
    // Reconstruct a spherical surface at the leading end of each trail.
    let rim = 1.0 - normalZ;
    let spec = v.q - v.sky * 0.46;
    let glint = 1.0 - smoothstep(0.01, 0.38, dot(spec, spec));
    let trail = v.shape;
    let t = clamp(v.q.y / max(1.0, trail), 0.0, 1.0);
    let wake = smoothstep(0.0, 0.8, v.q.y) * (1.0 - smoothstep(0.0, 1.0, t))
      * (1.0 - smoothstep(0.0, 1.0, abs(v.q.x) * (1.1 + t * 0.65))) * smoothstep(0.0, 1.0, trail);
    if (precip.box.z == 3.0) {
      // Dense white ice under a translucent shell, with a much shorter blur than rain.
      let ice = 1.0 - smoothstep(0.60, 1.0, r2);
      a *= max(ice, 0.37 * wake);
      colour *= mix(0.82, 0.49 + 0.37 * normalZ + 0.28 * skyLight + 0.40 * glint, ice);
    } else {
      let bead = (1.0 - smoothstep(0.53, 1.0, r2)) * (0.30 + 0.53 * rim + 0.60 * glint);
      a *= max(bead, 0.56 * wake);
      colour *= 0.73 + 0.18 * rim + 0.46 * glint;
    }
  }
  if (a < 0.003) {
    discard;
  }
  return vec4f(colour * a * precip.col.a, a * precip.col.a);
}
