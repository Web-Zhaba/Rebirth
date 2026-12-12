#include "frame"
#include "atmosphere"
#include "light"
#include "weather"

@group(1) @binding(7) var shorePages: texture_2d_array<f32>;
@group(1) @binding(8) var waveSpectrum: texture_3d<f32>;
@group(1) @binding(9) var waveSampler: sampler;

const SHORE_PAD: f32 = ${SHORE_PAD};
const WATER_EQUATOR: f32 = 40075016.7;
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
fn reflectedSun(n: vec3f, view: vec3f, roughness: f32) -> f32 {
  let nl = max(dot(n, frame.sun.xyz), 0.0);
  let nv = max(dot(n, view), 0.001);
  let sum = view + frame.sun.xyz;
  let halfDir = sum * inverseSqrt(max(dot(sum, sum), 1e-6));
  let nh = max(dot(n, halfDir), 0.0);
  let a2 = roughness * roughness;
  let d = 1.0 + (a2 - 1.0) * nh * nh;
  let visibility = 0.5 / max(nl * sqrt(a2 + (1.0 - a2) * nv * nv) +
    nv * sqrt(a2 + (1.0 - a2) * nl * nl), 0.001);
  let glint = a2 * visibility * waterFresnel(dot(view, halfDir)) * nl * frame.sun.w / (WATER_PI * d * d);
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
    if (clouds > 0.06) {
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
  var shoreM = 0.0;
  let p = rel + frame.night.yzw;
  let shoreDetail = 1.0 - smoothstep(24.0, 48.0, foot);
  if (drapeLayer != 0xffffffffu && foot < 48.0) {
    let texelM = WATER_EQUATOR * exp2(-f32(zoom)) * max(length(up.xy), 0.001) / (256.0 * drapeScale);
    if (texelM < 40.0) {
      let reach = texelM * SHORE_PAD;
      shoreM = textureSampleLevel(shorePages, drapeSampler, duv, i32(drapeLayer), 0.0).r * reach;
      let shallows = min(54.0, reach);
      if (shoreM < shallows) {
        // Vary the apparent shelf width along the shoreline with a stationary field.
        let bed = waveAt(p.zxy + vec3f(31.0, 67.0, 17.0), 256.0, foot).a;
        let shelf = shallows * mix(0.55, 1.0, smoothstep(0.27, 0.73, bed));
        coast = (1.0 - smoothstep(0.0, max(shelf, 0.01), shoreM)) *
          (1.0 - smoothstep(12.0, 40.0, texelM)) * shoreDetail;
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
  let tilt = broad.rgb * 0.10 + swell.zxy * mix(0.17, 0.31, packet) +
    vec3f(-chop.x, chop.z, chop.y) * 0.20 * (1.0 - smoothstep(2.0, 5.0, foot));
  let detail = (1.0 - smoothstep(13.0, 48.0, foot)) * mix(1.0, 0.52, coast);
  let n = normalize(up - (tilt - up * dot(up, tilt)) * detail);
  let fresnel = waterFresnel(dot(n, view));
  let reflected = waterSky(rel, up, reflect(-view, n), light);
  let sun = reflectedSun(n, view, mix(0.071, 0.15, max(packet * 0.5, smoothstep(1.6, 18.0, foot))));
  let sunTint = sunTintLinear(up);
  let incident = 0.55 + 0.45 * shadow * max(dot(up, frame.sun.xyz), 0.0);

  let bottom = coast * coast;
  var body = mix(vec3f(0.012, 0.046, 0.063), vec3f(0.025, 0.119, 0.108), coast);
  body = mix(body, vec3f(0.114, 0.129, 0.077), bottom * 0.72);
  body *= mix(0.92, 1.08, packet);
  // Refracted light shimmers over the visible shelf. Mip filtering and the depth band keep it off the open water.
  let caustic = smoothstep(0.52, 0.68, chop.a + swell.a * 0.25 - 0.125);
  body += vec3f(0.11, 0.17, 0.092) * caustic * 0.43 * bottom * (1.0 - bottom) *
    (1.0 - smoothstep(1.0, 4.0, foot)) * shadow;

  var colour = mix(body * NIGHT_AMBIENT * frame.night.x, body * incident * mix(vec3f(0.9, 1.0, 1.05), sunTint, 0.32), light);
  colour = mix(colour, reflected, fresnel) + sun * sunTint * shadow * light * smoothstep(0.0, 0.12, dot(up, frame.sun.xyz));

  if (coast > 0.0 && foot < 4.0) {
    // Discrete wash patches peel away from the edge. Low-energy water keeps most of the bank clear.
    let surge = max(0.0, shoreM + (swell.a - 0.5) * 3.0);
    let wash = (1.0 - smoothstep(0.6, 4.0, surge)) * smoothstep(0.51, 0.67, swell.a * 0.65 + chop.a * 0.35);
    let foam = wash * coast * (1.0 - smoothstep(1.4, 4.0, foot)) * light * 0.58;
    colour = mix(colour, vec3f(0.44, 0.50, 0.46) * mix(0.62, 1.0, shadow), foam);
  }
  return colour;
}
