#include "frame"

// Weather in the shading model: the weather cube pair and the base noise of the clouds
// (map/clouds: built by the cloud worker), and the town's weather on the ground. Bound in group 0 beside the frame, so
// every surface reads the same clouds: their shadows at the real world position, snow, ice and wet ground.
//
// The cube is in the old MapLibre unit-sphere frame (X to 90°E, Y north, Z to 0°E 0°N): an ECEF direction d is d.yzx
// there. Its texels: R cover, G type (sheet .. tower), B precipitation, A sea-level temperature (T + 40) / 80.

struct Weather {
  drift: vec4f,   // x, y weights of the two drifting noise layers (w0^2 + w1^2 = 1), z, w their ages (game days)
  off0: vec4f,    // xyz tile offset of noise layer 0, w share of cube B (the next interval)
  off1: vec4f,    // xyz tile offset of noise layer 1, w cloud visibility 0..1
  wind: vec4f,    // x westerlies, y trades (degrees of longitude per game day), z layer period (days), w game days
  shadow: vec4f,  // x shadow drift (degrees per game day), y town climate mean (°C), z 1 = mean is set, w local rain
  ground: vec4f,  // the town's ground: x settled snow depth (m), y wetness 0..1, z ice on water 0..1, w climate share elsewhere
  town: vec4f,    // xyz eye - town origin (m, subtracted in f64), w 1 = a town exists
  townE: vec4f,   // xyz the town origin's east axis, w ground weather visibility 0..1
  townN: vec4f,   // xyz its north axis, w rain impact density
  snowCol: vec4f, // rgb snow (sRGB)
  iceCol: vec4f,  // rgb ice (sRGB)
  front: vec4f,   // dust, thundercloud, lightning illumination, max of these channels
  frontWind: vec4f, // east/north, motion clock in seconds, noise quality (-1 unavailable)
  frontTint: vec4f, // display colour of distant air, +1 advancing / -1 clearing
  strikeBase: vec4f, // camera-relative metres, w = local strike
  strikeTop: vec4f,  // cloud endpoint in xyz, signed fog strength in w (negative for ice fog)
  cloudOffset: vec4f, // xyz integrated drift in world tiles, w orbital volume fade
  cloudLocal: vec4f, // cloud cover, type, rain; w = global DEV preview
};

@group(0) @binding(1) var<uniform> weather: Weather;
@group(0) @binding(2) var cubeA: texture_cube<f32>;
@group(0) @binding(3) var cubeB: texture_cube<f32>;
@group(0) @binding(4) var baseNoise: texture_3d<f32>;
@group(0) @binding(5) var weatherSampler: sampler;

fn fogColour() -> vec3f {
  return select(vec3f(0.73, 0.77, 0.79), vec3f(0.77, 0.84, 0.92), weather.strikeTop.w < 0.0);
}

const RAIN_HORIZON = vec3f(0.68, 0.74, 0.80);

// Let gusts take over smoothly from the prevailing wind. Opposing winds pass through a lull.
fn localWind(prevailing: vec2f) -> vec2f {
  return mix(prevailing, weather.frontWind.xy, smoothstep(0.0, 0.45, max(weather.front.x, weather.front.y)));
}

fn frontAxis() -> vec3f {
  return weather.townE.xyz * weather.frontWind.x + weather.townN.xyz * weather.frontWind.y;
}

// Early in the approach the upwind horizon disappears first. Once immersed, the whole
// horizon is veiled. On the way out the bank moves away downwind.
fn frontBank(ray: vec3f) -> f32 {
  let face = 0.5 - 0.5 * dot(frontAxis(), ray) * weather.frontTint.w;
  let a = max(weather.front.x, weather.front.y);
  return clamp(a * (0.32 + 2.45 * face * face + a * 0.85), 0.0, 1.0);
}

const SUN_OFF = ${SUN_OFF};
const SUN_FULL = ${SUN_FULL};
const SHADOW_DUSK = ${SHADOW_DUSK}; // the old shadow layer multiplied the map towards the palette's dusk
const TOWN_NEAR = ${TOWN_NEAR};
const TOWN_FAR = ${TOWN_FAR};
const SNOW_TEMP_NEAR = ${SNOW_TEMP_NEAR};
const SNOW_TEMP_FAR = ${SNOW_TEMP_FAR};
const CLIMATE_SNOW_M = ${CLIMATE_SNOW_M};
const SNOW_TOWN_NEAR = ${SNOW_TOWN_NEAR};
const SNOW_TOWN_FAR = ${SNOW_TOWN_FAR};

fn weatherAt(ecefDir: vec3f) -> vec4f {
  let d = ecefDir.yzx;
  let a = textureSampleLevel(cubeA, weatherSampler, d, 0.0);
  if (weather.off0.w <= 0.001) {
    return a;
  }
  return mix(a, textureSampleLevel(cubeB, weatherSampler, d, 0.0), weather.off0.w);
}

// Both the view ray and sunlight sample the same two optical sheets at physical
// altitudes above WGS84. Curvature limits grazing rays, and terrain altitude is
// part of the ray origin. No camera-facing dome or simulation-speed phase.
const LOW_CLOUD_M = ${LOW_CLOUD_M};
const HIGH_CLOUD_M = ${HIGH_CLOUD_M};
const CLOUD_TILE = ${CLOUD_TILE};
const CLOUD_A = 6378137.0;
const CLOUD_K = 6378137.0 / 6356752.314245;

fn cloudSpace(p: vec3f) -> vec3f { return vec3f(p.xy, p.z * CLOUD_K); }

// Stable quadratic in metres: rationalize the near root, avoiding cancellation
// for a close ray hit against an Earth-sized shell.
fn cloudHit(p: vec3f, ray: vec3f, height: f32) -> f32 {
  let o = cloudSpace(p);
  let d = cloudSpace(ray);
  let r = CLOUD_A + height;
  let a = dot(d, d);
  let b = dot(o, d);
  let l = length(o);
  let c = (l - r) * (l + r);
  let disc = b * b - a * c;
  if (disc < 0.0) { return -1.0; }
  let s = sqrt(disc);
  if (c < 0.0) { return -c / max(s + b, 0.001); }
  if (b >= 0.0) { return -1.0; }
  return c / max(s - b, 0.001);
}

struct CloudSample {
  alpha: f32,
  mass: f32,
  typ: f32,
  rain: f32,
  t: f32,
  point: vec3f,
  noiseUV: vec3f,
};

// A single continuously advected field. Metre-sized coordinates are rotated
// into the cube frame only for weather sampling. Noise motion uses an integrated,
// bounded world-space offset (meters / tile), independent of the game clock.
fn cloudClimate(p: vec3f) -> vec4f {
  var w = weatherAt(normalize(p));
  if (weather.town.w > 0.0 && weather.cloudLocal.x >= 0.0) {
    let local = 1.0 - smoothstep(TOWN_NEAR, TOWN_FAR, length(p - frame.eye.xyz + weather.town.xyz));
    w = mix(w, vec4f(weather.cloudLocal.xyz, w.a), local);
  }
  // Development previews drive the exact same field everywhere; no extra sky overlay.
  if (weather.cloudLocal.w > 0.5) { w = vec4f(weather.cloudLocal.xyz, w.a); }
  return w;
}

fn cloudFieldUV(p: vec3f, high: bool) -> vec3f {
  // A common UV is evaluated on each shell in metres. The high layer is sheared
  // zonally and moves more quickly (real-world high-altitude wind).
  let u = cloudSpace(p) / CLOUD_TILE;
  if (high) {
    return (u - weather.cloudOffset.xyz * 2.0) * vec3f(0.5, 0.5, 2.0) + vec3f(0.31, 0.77, 0.18);
  }
  return u - weather.cloudOffset.xyz;
}

fn cloudOptical(mass: f32, rayCos: f32) -> f32 {
  return 1.0 - exp(-mass / max(rayCos, 0.33));
}

fn cloudBillow(n: vec4f) -> f32 {
  return 0.60 * n.r + 0.28 * n.g + 0.08 * n.b + 0.04 * n.a
    + 0.24 * (n.b - 0.48) + 0.15 * (n.a - 0.48);
}

fn cloudBody(shape: f32, threshold: f32, edge: f32) -> f32 {
  return smoothstep(threshold - edge, threshold + edge, shape)
    * (0.70 + 0.30 * smoothstep(threshold, threshold + 0.09, shape));
}

// Orbital column LOD of the very same ECEF weather field. Macro UV derives
// from the metre-based wind phase, not a second animated noise clock. With
// a 256-tile phase period every octave and the two-tile vortex lattice wrap.
struct OrbitalColumn {
  base: f32, top: f32, density: f32, mask: f32,
  cirrus: f32, rainy: f32, convective: f32, relief: f32,
  uv: vec3f,
};

fn orbitalLod(footprint: f32, frequency: f32) -> f32 {
  return clamp(log2(max(1.0, footprint * frequency / (CLOUD_TILE * 128.0 / 64.0))), 0.0, 6.0);
}
fn orbitalRawUV(p: vec3f) -> vec3f {
  return (normalize(cloudSpace(p)) * CLOUD_A / CLOUD_TILE - weather.cloudOffset.xyz) / 128.0;
}
fn orbitalUV(p: vec3f, rainy: f32, footprint: f32) -> vec3f {
  let up = normalize(cloudSpace(p));
  var q = orbitalRawUV(p);
  // A continuous tangent-plane vortex warp, strongest in rainy weather. Edge
  // fade closes each two-tile cell without seams. Curly frontal ribbons rather
  // than injecting a new storm into the simulation.
  let cell = fract(q * 0.5) - 0.5;
  let tangent = cell - up * dot(cell, up);
  let edge = 1.0 - smoothstep(0.30, 0.49, max(abs(cell.x), max(abs(cell.y), abs(cell.z))));
  let turn = mix(-1.0, 1.0, smoothstep(-0.15, 0.15, up.z))
    * (0.28 + 1.45 * rainy) * edge * (1.0 - smoothstep(0.04, 0.42, length(tangent)));
  q += 2.0 * ((cos(turn) - 1.0) * tangent + sin(turn) * cross(up, tangent));
  // Moderate low-frequency distortion breaks straight cloud boundaries.
  let flow = textureSampleLevel(baseNoise, weatherSampler, q * 0.5 + vec3f(0.31, 0.53, 0.79), orbitalLod(footprint, 0.5));
  return q + vec3f(flow.r - 0.72, flow.g - 0.48, flow.r - flow.g - 0.24) * 0.24;
}

fn orbitalColumn(p: vec3f, w: vec4f, footprint: f32) -> OrbitalColumn {
  let rainy = smoothstep(0.02, 0.65, w.b);
  let cover = clamp(max(w.r, 0.82 * rainy), 0.0, 1.0);
  let cv = smoothstep(0.18, 0.73, mix(w.g, 0.96, rainy * 0.65));
  // Distinct synoptic, mesoscale and cellular octaves: large curving banks
  // contain smaller puffy edges, not a uniform sheet.
  let uv = orbitalUV(p, rainy, footprint);
  let wide = textureSampleLevel(baseNoise, weatherSampler, uv, orbitalLod(footprint, 1.0));
  let mid = textureSampleLevel(baseNoise, weatherSampler, uv * 4.0 + vec3f(0.13, 0.32, 0.41), orbitalLod(footprint, 4.0));
  let fine = textureSampleLevel(baseNoise, weatherSampler, mix(uv, orbitalRawUV(p), 0.62) * 10.0 + vec3f(0.43, 0.19, 0.27), orbitalLod(footprint, 10.0));
  let fineWeight = 1.0 - smoothstep(5500.0, 26000.0, footprint);
  let midWeight = 1.0 - smoothstep(18000.0, 90000.0, footprint);
  let broad = 0.46 * wide.r + 0.34 * wide.g + 0.20 * wide.b;
  let cells = mix(broad, 0.57 * mid.r + 0.30 * mid.g + 0.13 * mid.b, midWeight);
  let billow = mix(cells, 0.46 * fine.r + 0.32 * fine.g + 0.22 * fine.b, fineWeight);
  let shape = mix(0.61 * broad + 0.27 * cells + 0.12 * billow,
                  0.45 * broad + 0.37 * cells + 0.18 * billow, cv);
  let threshold = mix(0.76, 0.51, cover);
  let mask = smoothstep(threshold - 0.022, threshold + 0.060, shape) * smoothstep(0.025, 0.20, cover);
  let core = smoothstep(threshold + 0.015, threshold + 0.13, shape);
  let deck = smoothstep(0.78, 0.98, cover);
  let amount = mix(mask, 0.20 + 0.80 * mask, deck);
  let relief = clamp(0.43 + 2.25 * (cells - 0.60) + 0.75 * (billow - 0.60) * fineWeight, 0.0, 1.0);
  let bottom = 1150.0 + 300.0 * (wide.g - 0.48);
  // Stratocumulus tops are low cauliflower relief, convection taller;
  // precipitation grows broad anvil decks toward the tropopause.
  let stratus = 1050.0 + 1700.0 * relief + 650.0 * core;
  let tower = 1750.0 + 3800.0 * core + 1500.0 * relief + 3300.0 * rainy;
  let thick = mix(stratus, tower, cv) * (0.28 + 0.72 * amount);
  let density = amount * mix(0.77, 1.05, core) * (1.0 + 0.36 * rainy);
  let hiUv = cloudFieldUV(p, true) / 128.0;
  let ice = textureSampleLevel(baseNoise, weatherSampler, hiUv * 5.0 + vec3f(0.25, 0.22, 0.66), orbitalLod(footprint, 7.0));
  let wisps = mix(0.22, smoothstep(0.49, 0.73, 0.68 * ice.r + 0.32 * ice.b), midWeight);
  let cirrus = 0.33 * wisps * smoothstep(0.05, 0.30, cover)
    * (1.0 - smoothstep(0.60, 0.98, cover)) * (1.0 - rainy);
  return OrbitalColumn(bottom, min(11800.0, bottom + thick), density, amount,
                       cirrus, rainy, cv, relief, uv);
}

// The map-scale filtered optical thickness is the vertical integral of this
// same column profile, not an independent mask. Near ground/sky still resolves
// the kilometre field at its true height.
fn orbitalMass(c: OrbitalColumn) -> f32 {
  return 0.00155 * (c.top - c.base) * c.density * 0.66;
}


fn cloudSample(origin: vec3f, ray: vec3f, high: bool, foot: f32, limit: f32) -> CloudSample {
  let height = select(LOW_CLOUD_M, HIGH_CLOUD_M, high);
  let t = cloudHit(origin, ray, height);
  if (t <= 0.0 || t >= limit) {
    return CloudSample(0.0, 0.0, 0.0, 0.0, t, vec3f(0.0), vec3f(0.0));
  }
  let p = origin + ray * t;
  let w = cloudClimate(p);
  let rainy = smoothstep(0.02, 0.65, w.b);
  let cover = clamp(max(w.r, 0.82 * rainy), 0.0, 1.0);
  let typ = mix(w.g, 0.93, rainy * 0.73);
  if (cover < 0.035) { return CloudSample(0.0, 0.0, typ, rainy, t, p, vec3f(0.0)); }
  if (high && (cover > 0.90 || rainy > 0.995)) { return CloudSample(0.0, 0.0, typ, rainy, t, p, vec3f(0.0)); }
  let uv = cloudFieldUV(p, high);
  let n = textureSampleLevel(baseNoise, weatherSampler, uv, 0.0);
  let broad = textureSampleLevel(baseNoise, weatherSampler, uv * 0.125 + vec3f(0.11, 0.43, 0.29), 0.0);
  let incidence = abs(dot(normalize(cloudSpace(p)), normalize(cloudSpace(ray))));
  // A grazing screen ray covers a long surface footprint: suppress aliasing
  // on the horizon and average kilometre-scale cells on the orbital map.
  let footprint = max(foot, -foot * t / max(incidence, 0.08));
  let resolveDetail = 1.0 - smoothstep(350.0, 2800.0, footprint);
  var mass: f32;
  if (high) {
    let cirrus = smoothstep(0.05, 0.28, cover) * (1.0 - smoothstep(0.52, 0.90, cover)) * (1.0 - rainy);
    let filaments = smoothstep(0.48, 0.69, n.r * 0.61 + n.b * 0.39);
    let wisps = filaments * smoothstep(0.28, 0.63, broad.g);
    mass = cirrus * mix(0.13, 0.65 * wisps, resolveDetail);
  } else {
    // Stratiform sheets are broader, connected and flatter; convection yields
    // isolated round billows, storm relief remains within a connected deck.
    let convective = smoothstep(0.29, 0.72, typ);
    let billow = cloudBillow(n);
    let sheet = 0.60 * broad.r + 0.28 * n.r + 0.12 * n.b;
    let shape = mix(sheet, billow, convective);
    let threshold = mix(0.80, 0.48, cover);
    let edge = mix(0.070, 0.015, convective);
    let mask = cloudBody(shape, threshold, edge) * smoothstep(0.035, 0.21, cover);
    let deck = smoothstep(0.71, 0.97, cover);
    var body = mask;
    // A small finite-thickness quadrature for the same advected 3D noise. Vertical
    // relief resolves rounded tops and flat bases rather than infinite 2D stripes.
    // Thin stratiform clouds need no extra samples; far zoom uses the broad field.
    if (convective > 0.01 && resolveDetail > 0.01) {
      let bottomHit = cloudHit(origin, ray, LOW_CLOUD_M - 650.0);
      let topHit = cloudHit(origin, ray, LOW_CLOUD_M + mix(550.0, 1650.0, rainy));
      var bottom = 0.0;
      var top = 0.0;
      if (bottomHit > 0.0 && bottomHit < limit) {
        let q = cloudFieldUV(origin + ray * bottomHit, false);
        let v = textureSampleLevel(baseNoise, weatherSampler, q, 0.0);
        bottom = cloudBody(cloudBillow(v), threshold + 0.018, edge);
      }
      if (topHit > 0.0 && topHit < limit) {
        let q = cloudFieldUV(origin + ray * topHit, false);
        let v = textureSampleLevel(baseNoise, weatherSampler, q, 0.0);
        top = cloudBody(cloudBillow(v), threshold + mix(0.060, -0.035, rainy), edge);
      }
      body = mix(mask, 0.33 * bottom + 0.45 * mask + 0.22 * top, convective);
    }
    let detailMass = mix(body * 2.85, 2.15 + 1.0 * n.g, deck);
    let localRegion = smoothstep(threshold - 0.12, threshold + 0.12, broad.r);
    var regionalMass = cover * (0.50 + 1.5 * cover) * mix(0.30, 1.7, localRegion);
    if (footprint > 2800.0) {
      // The distant volume and distant sun-shadow LOD integrate the same
      // physical column. Blend before the kilometre detail becomes subpixel.
      let column = orbitalColumn(p, w, footprint);
      regionalMass = mix(regionalMass, orbitalMass(column), smoothstep(2800.0, 7000.0, footprint));
    }
    mass = mix(regionalMass, detailMass, resolveDetail);
    mass *= 1.0 + 1.45 * rainy * (1.0 - smoothstep(2800.0, 7000.0, footprint));
  }
  return CloudSample(cloudOptical(mass, incidence), mass, typ, rainy, t, p, uv);
}

// The shadow and sky use the exact same intersection and optical depth, including
// the secondary cirrus. Soft opacity is intrinsic to the cloud edges, not a second map.
fn cloudShade(rel: vec3f, up: vec3f, foot: f32) -> f32 {
  if (weather.off1.w <= 0.0) { return 0.0; }
  let solar = dot(up, frame.sun.xyz);
  let gain = smoothstep(SUN_OFF, SUN_FULL, solar) * weather.off1.w;
  if (gain <= 0.0) { return 0.0; }
  let origin = frame.eye.xyz + rel;
  let low = cloudSample(origin, frame.sun.xyz, false, foot, 1e9);
  if (low.alpha > 0.985) { return ${CLOUD_SHADOW_STRENGTH} * gain * low.alpha; }
  let high = cloudSample(origin, frame.sun.xyz, true, foot, 1e9);
  return ${CLOUD_SHADOW_STRENGTH} * gain * (1.0 - (1.0 - low.alpha) * (1.0 - high.alpha));
}

// Directional relief and silver lining are sampled on the same field. The alpha
// stays untouched so every silhouette, regardless of lighting, casts its own shadow.
fn cloudColour(c: CloudSample, ray: vec3f, high: bool, foot: f32) -> vec3f {
  let up = normalize(c.point);
  let solar = dot(up, frame.sun.xyz);
  let lunar = frame.moon.w * frame.moon.w * smoothstep(-0.02, 0.28, dot(up, frame.moon.xyz));
  let day = smoothstep(-0.05, 0.21, solar);
  let warm = (1.0 - smoothstep(-0.015, 0.45, solar)) * smoothstep(-0.095, -0.035, solar);
  let toLight = normalize(mix(frame.moon.xyz, frame.sun.xyz, smoothstep(-0.09, 0.04, solar)) + up * 0.001);
  let n = textureSampleLevel(baseNoise, weatherSampler, c.noiseUV, 0.0);
  let next = textureSampleLevel(baseNoise, weatherSampler, c.noiseUV + toLight * 0.016, 0.0);
  let bump = clamp(0.50 + (n.r - next.r) * 7.8 + (n.g - next.g) * 3.5
    + (n.b - next.b) * 2.8 + (n.a - next.a) * 1.6 + (n.b - 0.47) * 0.95, 0.0, 1.0);
  let resolved = 1.0 - smoothstep(450.0, 2800.0, foot);
  let relief = mix(0.5, bump, resolved);
  let toward = pow(max(dot(ray, toLight), 0.0), 9.0);
  let edge = exp(-c.mass * 1.45);
  let underside = mix(vec3f(0.49, 0.56, 0.63), vec3f(0.99, 0.99, 0.98), 0.18 + relief * 0.74 + 0.08 * edge);
  let thick = smoothstep(0.32, 2.9, c.mass);
  let overcast = underside * mix(1.0, 0.62, thick * (0.28 + 0.72 * c.rain));
  var sunlit = mix(overcast, vec3f(1.0, 0.98, 0.93), toward * (0.14 + 0.48 * edge));
  let viewAbove = smoothstep(1000.0, 5000.0, frame.eye.w - select(LOW_CLOUD_M, HIGH_CLOUD_M, high));
  sunlit = mix(sunlit, vec3f(0.95, 0.96, 0.98) * (0.88 + 0.12 * relief), viewAbove * 0.55);
  if (high) { sunlit = mix(sunlit, vec3f(0.96, 0.96, 1.0), 0.64); }
  let dusk = mix(vec3f(0.49, 0.37, 0.42), vec3f(1.0, 0.63, 0.36), relief * 0.60 + toward * 0.25);
  let night = vec3f(0.044, 0.061, 0.094) * (0.7 + 0.5 * relief)
    + vec3f(0.15, 0.21, 0.31) * lunar * (0.22 + 0.54 * relief + 0.27 * toward * edge);
  var colour = mix(night, mix(sunlit, dusk, warm * 0.78), day);
  // Amber tops stay visible just after ground sunset.
  colour = mix(colour, dusk * (0.55 + 0.22 * relief), warm * (1.0 - day) * 0.88);
  let haze = (1.0 - exp(-c.t / 18500.0)) * day * (1.0 - smoothstep(5000.0, 35000.0, frame.eye.w));
  return mix(colour, vec3f(0.72, 0.78, 0.84), haze * 0.88);
}

fn cloudLayer(c: CloudSample, ray: vec3f, high: bool, foot: f32) -> vec4f {
  if (c.alpha < 0.002) { return vec4f(0.0); }
  // At grazing distances the true air path attenuates contrast; softens
  // flattened silhouettes but still leaves the real weather gaps.
  let horizonFilter = select(1.0, 1.0 - 0.82 * smoothstep(15000.0, 85000.0, c.t), frame.eye.w < 1500.0);
  let alpha = c.alpha * horizonFilter;
  return vec4f(cloudColour(c, ray, high, foot) * alpha, alpha);
}

// Premultiplied display-space colour. Depth order reverses when seen from above.
fn cloudRay(origin: vec3f, ray: vec3f, pixel: f32, limit: f32) -> vec4f {
  if (weather.off1.w <= 0.0) { return vec4f(0.0); }
  // The footprint is the approximate width on the curved layer, not a function
  // of time or camera pan. Broad weather structures remain legible on the globe.
  let low = cloudSample(origin, ray, false, -pixel, limit);
  let high = cloudSample(origin, ray, true, -pixel, limit);
  let a = cloudLayer(low, ray, false, pixel * max(0.0, low.t));
  let b = cloudLayer(high, ray, true, pixel * max(0.0, high.t));
  if (low.t <= 0.0 || (high.t > 0.0 && high.t < low.t)) { return (b + (1.0 - b.a) * a) * weather.off1.w; }
  return (a + (1.0 - a.a) * b) * weather.off1.w;
}

// The darkening as a multiplier of a display-space colour, the way the old layer blended it over the map.
fn cloudDim(a: f32) -> vec3f {
  return vec3f(1.0) - a * (vec3f(1.0) - SHADOW_DUSK);
}

fn srgbToLinear(c: vec3f) -> vec3f {
  return pow(c, vec3f(2.2));
}

// Town east/north metres of a camera-relative point: a stable phase for the snow across tiles and camera poses.
fn townXY(rel: vec3f) -> vec2f {
  let p = weather.town.xyz + rel;
  return vec2f(dot(p, weather.townE.xyz), dot(p, weather.townN.xyz));
}

// Weather at a camera-relative point at altM metres: snow depth (m), wetness, ice on water.
// Simulated snow takes precedence in town; farther out it persists wherever the climate is similar.
fn groundWeather(rel: vec3f, altM: f32) -> vec3f {
  let fade = weather.townE.w;
  if (fade <= 0.0) {
    return vec3f(0.0);
  }
  let own = weather.ground.xyz;
  // Snow depth is physical. Fade the visible coverage after applying the
  // accumulation thresholds, or a deep pack turns white almost instantly.
  let visibility = vec3f(1.0, fade, fade);
  if (weather.ground.w <= 0.0) {
    return own * visibility; // no cube yet: the town's weather everywhere
  }
  var k = 0.0;
  var snowTown = 0.0;
  if (weather.town.w > 0.0) {
    let dist = length(weather.town.xyz + rel);
    k = 1.0 - smoothstep(TOWN_NEAR, TOWN_FAR, dist);
    snowTown = 1.0 - smoothstep(SNOW_TOWN_NEAR, SNOW_TOWN_FAR, dist);
  }
  let c = weatherAt(normalize(frame.eye.xyz + rel));
  let t = c.a * 80.0 - 40.0 - 0.0065 * altM;
  let climateSnow = CLIMATE_SNOW_M * (1.0 - smoothstep(-6.0, 1.0, t));
  let coldDifference = select(1.0, smoothstep(SNOW_TEMP_NEAR, SNOW_TEMP_FAR, abs(t - weather.shadow.y)), weather.shadow.z > 0.0);
  let snow = mix(own.x, climateSnow, (1.0 - snowTown) * coldDifference);
  let falling = smoothstep(0.03, 0.4, c.b);
  let wetIce = vec2f(falling * smoothstep(0.0, 2.0, t), 1.0 - smoothstep(-10.0, -2.0, t));
  return mix(own, vec3f(snow, mix(wetIce, own.yz, k)), weather.ground.w) * visibility;
}

fn hash2(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

// Smooth value noise 0..1.
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1.0, 0.0)), f.x), mix(hash2(i + vec2f(0.0, 1.0)), hash2(i + vec2f(1.0, 1.0)), f.x), f.y);
}

fn snowGrad(p: vec2i) -> vec2f {
  var q = bitcast<vec2u>(p);
  q = q * vec2u(1597334673u, 3812015801u);
  var n = (q.x ^ q.y) * 1597334673u;
  n = (n ^ (n >> 15u)) * 0x85ebca6bu;
  n = n ^ (n >> 13u);
  let a = f32(n & 0xffffu) * 9.58738e-5; // 2 * pi / 65536
  return vec2f(cos(a), sin(a));
}

// Quintic 2D gradient noise 0..1 (mean 0.5) with integer hashing so large town coordinates never band.
fn snowNoise(p: vec2f) -> f32 {
  let f0 = floor(p);
  let i = vec2i(f0);
  let f = p - f0;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let v00 = dot(snowGrad(i), f);
  let v10 = dot(snowGrad(i + vec2i(1, 0)), f - vec2f(1.0, 0.0));
  let v01 = dot(snowGrad(i + vec2i(0, 1)), f - vec2f(0.0, 1.0));
  let v11 = dot(snowGrad(i + vec2i(1, 1)), f - vec2f(1.0, 1.0));
  return 0.5 + 0.7 * mix(mix(v00, v10, u.x), mix(v01, v11, u.x), u.y);
}

// An optically thin dusting whitens the whole surface rather than switching on solid white islands. A few
// centimetres make a continuous blanket. Small depth variations are visible only as the last of the snow thins,
// and fade to their mean when finer than a couple of screen pixels. Slope and material retention come from the caller.
fn snowShare(xy: vec2f, upness: f32, depth: f32, foot: f32) -> f32 {
  if (depth <= 0.0 || upness <= 0.0) {
    return 0.0;
  }
  if (depth >= 0.038) {
    return 0.97 * upness * weather.townE.w;
  }
  let broad = 1.0 - smoothstep(0.9, 2.8, foot);
  let fine = 1.0 - smoothstep(0.25, 1.1, foot);
  var variation = 1.0;
  if (broad > 0.0) {
    variation += 0.62 * broad * (snowNoise(xy * 0.105) - 0.5);
  }
  if (fine > 0.0) {
    variation += 0.30 * fine * (snowNoise(xy * 0.38 + vec2f(15.7, -9.3)) - 0.5);
  }
  let layer = depth * variation;
  let dusting = 0.44 * smoothstep(0.00035, 0.006, layer);
  let blanket = 0.53 * smoothstep(0.002, 0.020, layer);
  return upness * (dusting + blanket) * weather.townE.w;
}
