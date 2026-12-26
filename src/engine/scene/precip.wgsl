#include "frame"

// Each band repeats a fixed world lattice. Subtract the eye's phase before wrapping, so an existing
// particle moves by exactly the opposite of any camera translation. The wrap only replaces it at a faded edge.
// Billboard geometry faces the eye for legibility; it never changes the centre of a particle.
struct Precip {
  e: vec4f,
  n: vec4f,
  u: vec4f,
  box: vec4f,   // span in metres, time, 0 rain / 1 snow / 2 dust / 3 hail, opacity
  wind: vec4f,  // direction, integrated drift in periods per m/s of particle speed
  col: vec4f,
  eye: vec4f,   // eye xyz within a world period, w band number
  blend: vec4f, // instance activation fraction during scale transitions
};

@group(1) @binding(0) var<uniform> precip: Precip;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) q: vec2f,
  @location(1) a: f32,
  @location(2) streak: f32,
};

fn hash3(i: u32) -> vec3f {
  var h = vec3u(i * 1664525u + 1013904223u, i * 22695477u + 1u, i * 1103515245u + 12345u);
  h = (h ^ (h >> vec3u(16u))) * 0x45d9f3bu;
  h = h ^ (h >> vec3u(16u));
  return vec3f(h & vec3u(0xffffu)) / 65535.0;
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
  let fast = select(10.0, 17.0, hail) + 10.0 * style.x;
  let slow = 1.15 + 1.7 * style.x;
  let dustSpeed = (5.0 + 13.0 * style.x) * select(1.0, 0.44, ribbon);
  let speed = select(select(fast, slow, snow), dustSpeed, dust);
  var phase = seed + vec3f(precip.wind.zw * speed, 0.0);
  let gust = time * (0.8 + style.y * 1.6) + style.z * 6.283;
  if (dust) {
    phase.z += sin(gust) * select(0.017, 0.034, ribbon);
  } else {
    phase.z -= time * speed / span;
    if (snow) { phase += vec3f(sin(gust), cos(gust * 0.84), 0.0) * (0.7 + style.z) / span; }
  }
  let local = fract(phase - precip.eye.xyz + 0.5) - 0.5;
  let p = (precip.e.xyz * local.x + precip.n.xyz * local.y + precip.u.xyz * local.z) * span;

  let d = length(p);
  let right = normalize(frame.camR.xyz);
  let up = normalize(frame.camU.xyz);
  let flow = select(-precip.u.xyz, precip.u.xyz * (0.06 * cos(gust)), dust)
    + precip.e.xyz * precip.wind.x + precip.n.xyz * precip.wind.y;
  let along = vec2f(dot(flow, right), dot(flow, up));
  let extent = length(along);
  let axis = select(vec2f(0.0, -1.0), along / max(extent, 0.001), extent > 0.001);
  let side = vec2f(axis.y, -axis.x);
  // From above, rain becomes oblong bright drops rather than disappearing end-on.
  let cap = smoothstep(0.05, 0.74, extent);
  let bead = min(span * (0.00062 + 0.00051 * style.y), d * 0.0048);
  let streak = min(span * (0.0025 + 0.0040 * style.z), d * 0.013);
  var uv = axis * q.y * mix(bead, streak, cap) + side * q.x * bead * mix(1.35, 0.77, cap);
  if (snow || hail) {
    let radius = min(span * select(0.0012 + 0.00069 * style.z, 0.0010 + 0.00064 * style.z, hail), d * 0.0065);
    uv = q * radius;
  }
  if (dust) {
    let width = span * select(0.00059, 0.012, ribbon) * (0.58 + 0.8 * style.z);
    let len = span * select(0.0040, 0.052, ribbon) * (0.55 + 0.75 * style.z);
    uv = axis * q.y * len + side * q.x * width;
  }

  let edge = max(max(abs(local.x), abs(local.y)), abs(local.z));
  let fade = smoothstep(span * 0.045, span * 0.13, d) * (1.0 - smoothstep(0.36, 0.50, edge));
  // Dim a band during the initial handover so newly visible fields do not flash into view.
  let soft = smoothstep(0.0, 0.09, precip.blend.x) * select(0.56 + style.y * 0.44, 0.20, ribbon);
  var o: VsOut;
  o.pos = frame.viewProj * vec4f(p + right * uv.x + up * uv.y, 1.0);
  o.q = vec2f(q.x, -q.y);
  o.a = precip.box.w * fade * soft;
  o.streak = cap;
  return o;
}

@fragment
fn fs(v: VsOut) -> @location(0) vec4f {
  var a = v.a;
  if (precip.box.z == 2.0) {
    let falloff = max(0.0, 1.0 - dot(v.q, v.q));
    a *= falloff * falloff;
  } else if (precip.box.z == 3.0) {
    a *= 1.0 - smoothstep(0.62, 1.0, length(v.q));
  } else if (precip.box.z == 1.0) {
    a *= 1.0 - smoothstep(0.4, 1.0, length(v.q));
  } else {
    // A bright leading bead and a soft, tapering wake.
    let tail = v.q.y * 0.5 + 0.5;
    let wake = (1.0 - smoothstep(0.05, 1.0, abs(v.q.x) * (1.0 + tail * 0.6)))
       * (1.0 - smoothstep(0.12, 1.0, tail));
    let bead = 1.0 - smoothstep(0.12, 1.0, length(v.q));
    a *= mix(bead, wake, v.streak);
  }
  if (a < 0.003) {
    discard;
  }
  return vec4f(precip.col.rgb * a * precip.col.a, a * precip.col.a);
}
