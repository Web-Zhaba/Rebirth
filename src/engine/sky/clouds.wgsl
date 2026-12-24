#include "frame"
#include "weather"

// True finite-thickness orbital volume. Positions are sampled in the same
// physical ECEF column/phase as map shadows; only height in the globe view is
// exaggerated (the established 4x map readability scale).
struct Clouds {
  shell: vec4f,
  march: vec4f, // bounded primary and light steps, detail, lightning count
  texel: vec4f,
  flash: array<vec4f, ${FLASH_MAX}>,
};
@group(1) @binding(0) var<uniform> clouds: Clouds;
@group(1) @binding(1) var detailNoise: texture_3d<f32>;
@group(1) @binding(2) var marched: texture_2d<f32>;
@group(1) @binding(3) var marchSampler: sampler;

const MAX_ORBITAL_STEPS = ${MAX_STEPS};
const EXTINCTION = 0.00155;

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

// Stable intersections in the scaled WGS84 frame, metres, clipped to one
// near atmospheric slab when the ray reaches the surface.
fn orbitalSpan(o: vec3f, rd: vec3f, r: f32) -> vec2f {
  let b = dot(o, rd);
  let nearest = o - rd * b;
  let disc = r * r - dot(nearest, nearest);
  if (disc < 0.0) { return vec2f(1.0, -1.0); }
  let s = sqrt(disc);
  return vec2f(-b - s, -b + s);
}

fn physicalPoint(p: vec3f, exaggeration: f32) -> vec3f {
  let h = (length(p) - CLOUD_A) / exaggeration;
  let q = normalize(p) * (CLOUD_A + h);
  return vec3f(q.xy, q.z / CLOUD_K);
}

fn heightMetres(p: vec3f) -> f32 { return length(cloudSpace(p)) - CLOUD_A; }

struct VolumeSample {
  density: f32,
  cirrus: f32,
  detail: f32,
};

// Antiderivative of smoothstep: a thin sheet receives its fractional optical
// thickness even if the ray step straddles both edges. Prevents stipple.
fn smoothIntegral(a: f32, b: f32, x: f32) -> f32 {
  let t = clamp((x - a) / (b - a), 0.0, 1.0);
  return (b - a) * (t * t * t * (1.0 - 0.5 * t)) + max(0.0, x - b);
}
fn layerShare(a: f32, b: f32, c: f32, d: f32, h: f32, half: f32) -> f32 {
  if (half < 2.0) { return smoothstep(a,b,h) * (1.0 - smoothstep(c,d,h)); }
  let lo = h - half;
  let hi = h + half;
  return clamp((smoothIntegral(a,b,hi) - smoothIntegral(a,b,lo)
    - smoothIntegral(c,d,hi) + smoothIntegral(c,d,lo)) / (2.0 * half), 0.0, 1.0);
}
fn profile(p: vec3f, c: OrbitalColumn, highQuality: bool, footprint: f32, half: f32) -> VolumeSample {
  let h = heightMetres(p);
  let depth = max(300.0, c.top - c.base);
  let soften = min(750.0, 0.26 * depth);
  let gate = layerShare(c.base - 100.0, c.base + soften, c.top - soften, c.top + 100.0, h, half);
  let iceGate = layerShare(6950.0, 7520.0, 8300.0, 9050.0, h, half);
  if (gate < 0.001 && iceGate < 0.001) { return VolumeSample(0.0, 0.0, 0.5); }
  // 3D erosion (including variation along height). The bulbous silhouettes and
  // relief survive a tilted view; no surface normal painted on a 2D layer.
  let detailWeight = 1.0 - smoothstep(6500.0, 31000.0, footprint);
  if (detailWeight <= 0.001) { return VolumeSample(c.density * gate, c.cirrus * iceGate, 0.5); }
  let dir = normalize(cloudSpace(p));
  let uv = mix(c.uv, orbitalRawUV(p), 0.82) * 17.0 + dir * (h / 12000.0 * 0.73);
  let lod = clamp(log2(max(1.0, footprint * 17.0 / (CLOUD_TILE * 128.0 / 32.0))), 0.0, 5.0);
  let d = textureSampleLevel(detailNoise, weatherSampler, uv, lod);
  let noise = mix(0.5, 0.53 * d.r + 0.32 * d.g + 0.15 * d.b, detailWeight);
  var body = c.density * gate * mix(0.58, 1.18, smoothstep(0.26, 0.68, noise));
  if (highQuality && detailWeight > 0.2) {
    // An additional octave affects thin edges more than thick cores.
    let f = textureSampleLevel(detailNoise, weatherSampler, uv * 2.6, min(5.0, lod + 1.38)).g;
    let edge = (1.0 - smoothstep(0.34, 0.83, gate * c.density));
    body *= mix(1.0, smoothstep(0.24, 0.58, f + noise * 0.17), 0.48 * edge * detailWeight);
  }
  return VolumeSample(body, c.cirrus * iceGate, noise);
}

// Fraction of direct solar light left after geometrical eclipse by Earth. The
// geometry is physical (unexaggerated), so taller clouds remain sunlit into
// twilight, but never glow white on the night side.
fn solarVisible(p: vec3f, lightRay: vec3f) -> f32 {
  let o = cloudSpace(p);
  let ray = normalize(cloudSpace(lightRay));
  let b = dot(o, ray);
  if (b >= 0.0) { return 1.0; }
  let near = length(o - ray * b);
  return smoothstep(-1600.0, 2600.0, near - CLOUD_A);
}

// Light path through a column plus a bounded neighboring-column estimate.
// This reveals shaded sidewalls and tall turret shadows at low sun angles with
// a fixed tiny lighting budget instead of nesting a long march at every sample.
fn lightColumn(p: vec3f, c: OrbitalColumn, neighbor: OrbitalColumn, h: f32, solar: f32) -> f32 {
  let above = max(c.top - h, 0.0);
  let own = above * c.density * EXTINCTION * 0.66 / max(0.20, solar);
  let across = max(neighbor.top - h - 2500.0 * max(solar, 0.0), 0.0)
    * neighbor.density * EXTINCTION * 0.43;
  return 0.74 * exp(-own * 0.65 - across * 0.55) + 0.26 * exp(-own * 0.16 - across * 0.10);
}

fn cloudRadiance(p: vec3f, ray: vec3f, c: OrbitalColumn, neighbor: OrbitalColumn,
                 v: VolumeSample, glow: f32) -> vec3f {
  let up = normalize(p);
  let h = heightMetres(p);
  let solar = dot(up, frame.sun.xyz);
  let sunVis = solarVisible(p, frame.sun.xyz);
  let day = smoothstep(-0.15, 0.12, solar);
  let lunarEl = dot(up, frame.moon.xyz);
  let lunar = frame.moon.w * frame.moon.w * smoothstep(-0.02, 0.24, lunarEl)
    * (1.0 - smoothstep(-0.16, -0.035, solar));
  let light = lightColumn(p, c, neighbor, h, solar);
  let exposed = clamp(0.53 + (c.top - neighbor.top) / 2250.0 + (v.detail - 0.48) * 0.65, 0.06, 0.99);
  let phase = 0.86 + 0.14 * pow(max(dot(ray, frame.sun.xyz), 0.0), 5.0);
  let warm = 1.0 - smoothstep(0.015, 0.32, solar);
  let sunTint = mix(vec3f(1.0, 0.52, 0.25), vec3f(1.0, 0.967, 0.906), 1.0 - warm);
  let fill = mix(vec3f(0.18, 0.24, 0.34), vec3f(0.39, 0.47, 0.56), smoothstep(0.0, 0.45, solar));
  let diffuse = fill * day * (0.68 + 0.32 * exposed) * (0.80 + 0.20 * (1.0 - c.rainy));
  let direct = sunTint * sunVis * light * phase * (0.43 + 0.33 * exposed);
  // Cloud ice at higher altitude has a thin, bright edge.
  let ice = v.cirrus / max(0.001, v.density + v.cirrus);
  let reflected = (vec3f(0.045, 0.060, 0.085) + lunar * vec3f(0.15, 0.20, 0.28))
    * (0.62 + 0.38 * exposed) * (1.0 - 0.8 * day);
  let colour = diffuse + direct + reflected + ice * 0.13 * sunVis * sunTint;
  return min(vec3f(1.0), colour + glow * vec3f(0.56, 0.70, 1.0));
}

fn cloudFlash(p: vec3f) -> f32 {
  if (clouds.march.w < 0.5) { return 0.0; }
  let n = normalize(p).yzx;
  var glow = 0.0;
  for (var i = 0; i < ${FLASH_MAX}; i++) {
    if (f32(i) >= clouds.march.w) { break; }
    let d = n - clouds.flash[i].xyz;
    glow += clouds.flash[i].w * exp(-dot(d, d) / (2.0 * 0.016 * 0.016));
  }
  return glow;
}

@fragment
fn march(v: VsOut) -> @location(0) vec4f {
  if (weather.off1.w <= 0.0) { return vec4f(0.0); }
  let ray = normalize(frame.camF.xyz + frame.camR.xyz * v.ndc.x + frame.camU.xyz * v.ndc.y);
  let pixel = max(length(dpdx(ray)), length(dpdy(ray)));
  let o = cloudSpace(frame.eye.xyz);
  let rd = normalize(cloudSpace(ray));
  let topR = clouds.shell.y * CLOUD_A;
  let baseR = clouds.shell.x * CLOUD_A;
  let top = orbitalSpan(o, rd, topR);
  if (top.x > top.y || top.y <= 0.0) { return vec4f(0.0); }
  let bottom = orbitalSpan(o, rd, baseR);
  let earth = orbitalSpan(o, rd, CLOUD_A);
  let t0 = max(0.0, top.x);
  var t1 = top.y;
  // The planet terminates the view. Off-limb rays continue through the
  // visible atmosphere, so cloud tops actually break the silhouette.
  if (earth.x <= earth.y && earth.x > 0.0) {
    t1 = min(t1, select(earth.x, bottom.x, bottom.x > t0 && bottom.x < bottom.y));
  }
  if (t1 <= t0) { return vec4f(0.0); }
  let exaggeration = max(1.0, (topR - CLOUD_A) / 12000.0);
  let mid = physicalPoint(o + rd * (0.5 * (t0 + t1)), exaggeration);
  let wMid = cloudClimate(mid);
  let up = normalize(cloudSpace(mid));
  let radial = abs(dot(rd, up));
  let footprint = max(1.0, pixel * 0.5 * (t0 + t1) / max(radial, 0.16));
  let varies = radial < 0.76 || t1 - t0 > 100000.0;
  if (!varies && wMid.r < 0.025 && wMid.b < 0.025) { return vec4f(0.0); }
  let center = orbitalColumn(mid, wMid, footprint);

  // One neighboring column at low quality, two at higher quality. Cache these
  // for near-normal views; tilted rays recompute their own horizontal column.
  let tangent = frame.sun.xyz - normalize(mid) * dot(normalize(mid), frame.sun.xyz);
  let sunOffset = tangent * mix(18000.0, 42000.0, 1.0 - smoothstep(0.06, 0.60, dot(normalize(mid), frame.sun.xyz)));
  let lightP = mid + sunOffset;
  var neighbor = orbitalColumn(lightP, cloudClimate(lightP), footprint);
  if (clouds.march.y > 1.5) {
    let lightFar = mid + sunOffset * 2.2;
    let far = orbitalColumn(lightFar, cloudClimate(lightFar), footprint);
    neighbor.top = mix(neighbor.top, far.top, 0.27);
    neighbor.density = mix(neighbor.density, far.density, 0.27);
  }

  let steps = i32(clouds.march.x);
  let dt = (t1 - t0) / f32(max(1, steps));
  // Stable per-pixel stratification, independent of frame/time. Small jitter
  // removes slice bands without temporal crawling.
  let jitter = fract(52.9829189 * fract(dot(v.pos.xy, vec2f(0.06711056, 0.00583715))));
  var colour = vec3f(0.0);
  var trans = 1.0;
  let glow = cloudFlash(mid);
  for (var i = 0; i < MAX_ORBITAL_STEPS; i++) {
    if (i >= steps || trans < 0.015) { break; }
    let t = t0 + (f32(i) + mix(0.46, 0.54, jitter)) * dt;
    let q = o + rd * t;
    let h = (length(q) - CLOUD_A) / exaggeration;
    if (h < 600.0 || h > 12000.0) { continue; }
    let p = physicalPoint(q, exaggeration);
    var c = center;
    var adjacent = neighbor;
    if (varies) {
      let w = cloudClimate(p);
      if (w.r < 0.025 && w.b < 0.025) { continue; }
      c = orbitalColumn(p, w, footprint);
      // Reuse cached light direction but sample the actual nearby cloud column.
      // No nested light march even for a long grazing primary ray.
      let np = p + sunOffset;
      adjacent = orbitalColumn(np, w, footprint);
    }
    let cosRay = abs(dot(rd, normalize(q)));
    let sample = profile(p, c, clouds.march.z > 0.5, footprint, 0.5 * dt * cosRay / exaggeration);
    let density = sample.density + 0.24 * sample.cirrus;
    if (density < 0.001) { continue; }
    // Only the radial height is exaggerated; optical distance is physical.
    let physicalDt = dt * sqrt(1.0 - cosRay * cosRay + cosRay * cosRay / (exaggeration * exaggeration));
    let grazing = select(mix(0.45, 0.88, smoothstep(0.0, 0.28, cosRay)), 1.0, earth.x <= earth.y && earth.x > 0.0);
    let a = 1.0 - exp(-density * EXTINCTION * physicalDt * grazing);
    let light = cloudRadiance(p, ray, c, adjacent, sample, glow);
    colour += trans * a * light;
    trans *= 1.0 - a;
  }
  return vec4f(colour, 1.0 - trans);
}

@fragment
fn composite(v: VsOut) -> @location(0) vec4f {
  let uv = vec2f(v.ndc.x * 0.5 + 0.5, 0.5 - v.ndc.y * 0.5);
  // Small spatial filter only; preserve cellular silhouette and relief.
  let e = clouds.texel.xy * 0.52;
  var c = textureSampleLevel(marched, marchSampler, uv, 0.0) * 0.60;
  c += textureSampleLevel(marched, marchSampler, uv + vec2f(e.x, e.y), 0.0) * 0.10;
  c += textureSampleLevel(marched, marchSampler, uv + vec2f(-e.x, e.y), 0.0) * 0.10;
  c += textureSampleLevel(marched, marchSampler, uv + vec2f(e.x, -e.y), 0.0) * 0.10;
  c += textureSampleLevel(marched, marchSampler, uv - e, 0.0) * 0.10;
  return c * clouds.shell.z;
}
