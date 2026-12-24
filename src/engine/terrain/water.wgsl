#include "frame"
#include "atmosphere"
#include "light"
#include "weather"

@group(1) @binding(7) var shorePages: texture_2d_array<f32>;
@group(1) @binding(8) var waveSpectrum: texture_3d<f32>;
@group(1) @binding(9) var waveSampler: sampler;

const SHORE_PAD: f32 = ${SHORE_PAD};
const WATER_EQUATOR: f32 = 40075016.7;
const DRAPE_FINEST: u32 = ${DRAPE_FINEST}u;
const WATER_PI: f32 = 3.14159265;

fn waveAt(pos: vec3f, period: f32, foot: f32) -> vec4f {
  let lod = log2(max(1.0, foot * f32(textureDimensions(waveSpectrum, 0).x) / period));
  let s = textureSampleLevel(waveSpectrum, waveSampler, pos / period, lod);
  return vec4f((s.rgb * 255.0 - 128.0) / 127.0, s.a);
}

fn waterFresnel(cosine: f32) -> f32 {
  let x = 1.0 - clamp(cosine, 0.0, 1.0);
  let x2 = x * x;
  return 0.0204 + 0.9796 * x2 * x2 * x;
}

// The half-vector distribution is GGX with height-correlated Smith visibility. Increase its width as the mips
// flatten the unresolved waves so distant highlights soften instead of getting sharper.
fn reflectedKey(n: vec3f, view: vec3f, dir: vec3f, intensity: f32, roughness: f32) -> f32 {
  let nl = max(dot(n, dir), 0.0);
  let nv = max(dot(n, view), 0.001);
  let sum = view + dir;
  let halfDir = sum * inverseSqrt(max(dot(sum, sum), 1e-6));
  let nh = max(dot(n, halfDir), 0.0);
  let a2 = roughness * roughness;
  let d = 1.0 + (a2 - 1.0) * nh * nh;
  let visibility = 0.5 / max(nl * sqrt(a2 + (1.0 - a2) * nv * nv) +
    nv * sqrt(a2 + (1.0 - a2) * nl * nl), 0.001);
  let glint = a2 * visibility * waterFresnel(dot(view, halfDir)) * nl * intensity / (WATER_PI * d * d);
  return glint / (1.0 + 0.52 * glint);
}

fn waterSky(rel: vec3f, up: vec3f, ray: vec3f, light: f32) -> vec3f {
  let elevation = max(dot(up, ray), 0.0);
  let horizon = exp2(-5.0 * elevation);
  let sunward = max(dot(ray, frame.sun.xyz), 0.0);
  let warmth = (1.0 - sunHeight(up)) * pow(sunward, 6.0) * horizon;
  var colour = mix(vec3f(0.070, 0.175, 0.32), vec3f(0.42, 0.56, 0.63), horizon);
  colour += vec3f(0.47, 0.20, 0.065) * warmth;

  // Reflect the same weather field that shades the ground. Ray length is capped at grazing angles.
  if (weather.off1.w > 0.0) {
    let point = normalize(frame.eye.xyz + rel + ray * (SHADOW_HEIGHT / max(elevation, 0.09)));
    let clouds = weatherAt(point).r;
    if (clouds > 0.06 && light > 0.01) {
      let noiseUv = rotPolar(point.yzx, -radians(weather.shadow.x) * weather.drift.z) * (EARTH_R / NOISE_TILE) + weather.off0.xyz;
      let noise = textureSampleLevel(baseNoise, weatherSampler, noiseUv, 0.0).g;
      let veil = smoothstep(0.72 - clouds * 0.5, 0.86 - clouds * 0.5, noise);
      colour = mix(colour, vec3f(0.57, 0.61, 0.64) * mix(0.70, 1.0, sunHeight(up)), veil * smoothstep(0.06, 0.45, clouds));
    }
  }
  return mix(vec3f(0.009, 0.014, 0.026) * frame.night.x, colour, light);
}

fn shadeWater(rel: vec3f, up: vec3f, view: vec3f, foot: f32, light: f32, shadow: f32,
              duv: vec2f, drapeScale: f32, drapeLayer: u32, zoom: u32) -> vec3f {
  var coast = 0.0;
  var exposedBed = 0.0;
  var shoreM = 0.0;
  var bedTexture = 0.5;
  let p = rel + frame.night.yzw;
  let shoreDetail = 1.0 - smoothstep(24.0, 48.0, foot);
  if (drapeLayer != 0xffffffffu && foot < 48.0) {
    let texelM = WATER_EQUATOR * exp2(-f32(zoom)) * max(length(up.xy), 0.001) / (f32(DRAPE_SIZE) * drapeScale);
    if (texelM < 40.0) {
      let reach = texelM * SHORE_PAD;
      shoreM = textureSampleLevel(shorePages, drapeSampler, duv, i32(drapeLayer), 0.0).r * reach;
      // Fixed metres at a given latitude, not a new shelf width at every drape LOD.
      // Bound it by the distance represented in even the finest resident page.
      let finestReach = SHORE_PAD * WATER_EQUATOR * max(length(up.xy), 0.001) /
                        (f32(DRAPE_SIZE) * exp2(f32(DRAPE_FINEST)));
      let shallows = min(95.0, finestReach);
      if (shoreM < shallows) {
        // Horizontal distance is a depth proxy, not bathymetry. Break up the shelf with a stationary field.
        bedTexture = waveAt(p.zxy + vec3f(31.0, 67.0, 17.0), 256.0, foot).a;
        let shelf = shallows * mix(0.66, 1.0, smoothstep(0.22, 0.76, bedTexture));
        let quality = (1.0 - smoothstep(14.0, 40.0, texelM)) * shoreDetail;
        coast = (1.0 - smoothstep(0.0, max(shelf, 0.01), shoreM)) * quality;
        exposedBed = (1.0 - smoothstep(0.0, max(shelf * 0.58, 0.01), shoreM)) * quality;
      }
    }
  }

  var broad = vec4f(0.0, 0.0, 0.0, 0.5);
  var swell = broad;
  var chop = broad;
  // ECEF cell sizes divide the 2048 m camera wrap, so the sampled surface stays continuous as the eye moves.
  let t = frame.params.z;
  if (foot < 48.0) {
    broad = waveAt(p + vec3f(0.63, -0.39, 0.25) * t, 256.0, foot);
    let p1 = p.yzx + vec3f(67.0, 13.0, 37.0) + vec3f(-0.39, 0.56, 0.13) * t;
    swell = waveAt(p1, 64.0, foot);
    if (foot < 5.0) {
      let p2 = vec3f(-p.x, p.z, p.y) + vec3f(3.0, 17.0, 9.0) + vec3f(0.42, 0.07, -0.28) * t;
      chop = waveAt(p2, 16.0, foot);
    }
  }
  let packet = mix(0.5, smoothstep(0.32, 0.68, broad.a), shoreDetail);
  let roughWater = clamp(weather.shadow.w * 0.34 + weather.front.y * 0.62, 0.0, 1.0);
  let tilt = broad.rgb * 0.15 + swell.zxy * mix(0.11, 0.24, packet) +
    vec3f(-chop.x, chop.z, chop.y) * 0.19 * (1.0 - smoothstep(1.5, 5.0, foot));
  let detail = (1.0 - smoothstep(13.0, 48.0, foot)) * mix(1.0, 0.38, exposedBed) * (1.0 + 0.37 * roughWater);
  var n = normalize(up - (tilt - up * dot(up, tilt)) * detail);
  var breakerFoam = 0.0;
  if (coast > 0.0 && shoreM < 23.0 && foot < 1.5 && light > 0.0) {
    // The four neighbours in the distance page give the local offshore direction (drape y points south).
    // Only the lighting normal tilts: the real shoreline and the water height stay where they are.
    let g = textureGather(0, shorePages, drapeSampler, duv, i32(drapeLayer));
    let grad = vec2f(g.y + g.z - g.x - g.w, g.z + g.w - g.x - g.y) * (0.5 * SHORE_PAD);
    let east = normalize(vec3f(-up.y, up.x, 0.0));
    let offshore = (east * grad.x + cross(up, east) * grad.y) * inverseSqrt(max(dot(grad, grad), 1.0));
    let reach = smoothstep(0.5, 2.2, shoreM) * (1.0 - smoothstep(8.0, 23.0, shoreM));
    let shape = reach * coast * (1.0 - smoothstep(0.28, 1.5, foot));
    // The front slows at the bank. Cross-chop bends its tips, and low packets pass without breaking.
    let phase = fract(shoreM * 0.087 + 0.35 * sqrt(shoreM + 0.25) + t * 0.18 +
      1.62 * (broad.a - 0.5) + 1.05 * (swell.a - 0.5) + 0.14 * (chop.a - 0.5));
    let angle = phase * (2.0 * WATER_PI);
    let energy = smoothstep(0.30, 0.68, 0.40 * broad.a + 0.60 * swell.a);
    // A steeper sunward or skyward face, not a second white stripe.
    n = normalize(n - offshore * (0.09 + 0.23 * energy) * cos(angle) * (0.75 + 0.25 * sin(angle)) * shape);
    let lace = smoothstep(0.32, 0.68, 0.75 * chop.a + 0.25 * swell.a);
    let width = mix(0.035, 0.16, energy * lace);
    let cap = 1.0 - smoothstep(width * 0.25, width, abs(phase - 0.25));
    breakerFoam = shape * light * smoothstep(0.32, 0.77, energy) * lace * cap * 0.56;
  }
  let fresnel = waterFresnel(dot(n, view));
  let reflected = waterSky(rel, up, reflect(-view, n), light);
  let roughness = mix(0.078, 0.17, max(packet * 0.5, smoothstep(1.6, 18.0, foot))) + roughWater * 0.042;
  let sun = reflectedKey(n, view, frame.sun.xyz, frame.sun.w, roughness);
  let sunTint = sunTintLinear(up);
  let incident = 0.56 + 0.44 * shadow * max(dot(up, frame.sun.xyz), 0.0);

  var body = mix(vec3f(0.010, 0.035, 0.052), vec3f(0.032, 0.169, 0.151), coast);
  let bedTint = mix(vec3f(0.094, 0.145, 0.116), vec3f(0.24, 0.21, 0.116), smoothstep(0.22, 0.78, bedTexture));
  // Looking straight down reveals the bed; at a low angle the water column absorbs its colour.
  let through = exposedBed * mix(0.30, 0.88, smoothstep(0.04, 0.8, dot(up, view)));
  body = mix(body, bedTint, through) * mix(0.88, 1.12, packet);
  if (exposedBed > 0.0 && foot < 4.0) {
    let lacing = abs(chop.a - swell.a * 0.43 - 0.285);
    let caustic = (1.0 - smoothstep(0.005, 0.07, lacing)) * smoothstep(0.35, 0.64, swell.a);
    body += vec3f(0.08, 0.145, 0.10) * caustic * through * (1.0 - roughWater) *
      (1.0 - smoothstep(0.75, 4.0, foot)) * shadow;
  }

  var colour = mix(body * NIGHT_AMBIENT * frame.night.x, body * incident * mix(vec3f(0.9, 1.0, 1.05), sunTint, 0.32), light);
  colour = mix(colour, reflected, fresnel) + sun * sunTint * shadow * light * smoothstep(0.0, 0.12, dot(up, frame.sun.xyz));

  // Broken silver path between the real moon and the viewer, not a second sun.
  let moon = moonStrength(up, dot(up, frame.sun.xyz));
  if (moon > 0.002) {
    colour += vec3f(0.46, 0.64, 0.96) * reflectedKey(n, view, frame.moon.xyz, moon * 0.13, roughness * 1.18);
  }
  if (coast > 0.0 && foot < 4.0) {
    colour = mix(colour, vec3f(0.47, 0.59, 0.56) * mix(0.56, 1.0, shadow), breakerFoam);
    // Broken swash, displaced by the long waves; no continuous outline around the shore.
    let surge = max(0.0, shoreM + (swell.a - 0.5) * 3.5);
    let broken = smoothstep(0.44, 0.68, swell.a * 0.70 + chop.a * 0.30 + roughWater * 0.09);
    let edge = 1.0 - smoothstep(0.0, 0.85 + 0.65 * foot, abs(surge - 1.35));
    let wash = 1.0 - smoothstep(0.3, 5.5, surge);
    let foam = (edge * 0.43 + wash * 0.21) * broken * coast * (1.0 - smoothstep(1.4, 4.0, foot)) * light;
    colour = mix(colour, vec3f(0.53, 0.62, 0.60) * mix(0.58, 1.0, shadow), foam);
  }
  return colour;
}
