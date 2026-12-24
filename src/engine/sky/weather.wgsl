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
  off1: vec4f,    // xyz tile offset of noise layer 1, w cloud shadows on (1) / off or not loaded (0)
  wind: vec4f,    // x westerlies, y trades (degrees of longitude per game day), z layer period (days), w game days
  shadow: vec4f,  // x shadow drift (degrees per game day), y town climate mean (°C), z 1 = mean is set, w local rain
  ground: vec4f,  // the town's ground: x settled snow depth (m), y wetness 0..1, z ice on water 0..1, w 1 = the cube's climate elsewhere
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

const EARTH_R = ${EARTH_R};
const NOISE_TILE = ${NOISE_TILE};
const SHADOW_HEIGHT = ${SHADOW_HEIGHT};
const SHADOW_MAX = ${SHADOW_MAX};
const OVERCAST_MAX = ${OVERCAST_MAX};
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
const SHADOW_NOISE_MEAN = 0.48; // base volume G (Worley fbm from 4 cells per tile): mean 0.48, 5..95 % = 0.29..0.68
const SHADOW_STRETCH = 2.2;     // widen it to about 0.1..0.9 so the patches have contrast

fn weatherAt(ecefDir: vec3f) -> vec4f {
  let d = ecefDir.yzx;
  let a = textureSampleLevel(cubeA, weatherSampler, d, 0.0);
  if (weather.off0.w <= 0.001) {
    return a;
  }
  return mix(a, textureSampleLevel(cubeB, weatherSampler, d, 0.0), weather.off0.w);
}

// Rotation about the polar axis of the cube's frame (+Y), eastward positive.
fn rotPolar(v: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

// How much the clouds darken a ground point (the old cloudShadows layer, map/clouds/shadowShaders.ts): 0 in the open,
// up to SHADOW_MAX under a cumulus patch plus OVERCAST_MAX under a thick deck. The point under the cloud that shades it
// lies towards the sun, height / tan(elevation) away. `rel` is camera-relative, `up` its up, `foot` the ground width
// of a pixel there (m): patches smaller than a few pixels give way to their mean.
fn cloudShade(rel: vec3f, up: vec3f, foot: f32) -> f32 {
  if (weather.off1.w <= 0.0) {
    return 0.0;
  }
  let sinEl = dot(up, frame.sun.xyz);
  let sun = smoothstep(SUN_OFF, SUN_FULL, sinEl);
  if (sun <= 0.0) {
    return 0.0;
  }
  let tang = frame.sun.xyz - sinEl * up;
  let q = frame.eye.xyz + rel + tang * (SHADOW_HEIGHT / sinEl);
  let n = normalize(q);
  let c = weatherAt(n);
  let cover = c.r;
  if (cover < 0.03) {
    return 0.0;
  }
  let d = n.yzx;
  let drift = radians(weather.shadow.x);
  let p0 = rotPolar(d, -drift * weather.drift.z) * (EARTH_R / NOISE_TILE) + weather.off0.xyz;
  let p1 = rotPolar(d, -drift * weather.drift.w) * (EARTH_R / NOISE_TILE) + weather.off1.xyz;
  var nv = 0.5 + weather.drift.x * (textureSampleLevel(baseNoise, weatherSampler, p0, 0.0).g - SHADOW_NOISE_MEAN)
    + weather.drift.y * (textureSampleLevel(baseNoise, weatherSampler, p1, 0.0).g - SHADOW_NOISE_MEAN);
  nv = clamp(0.5 + (nv - 0.5) * SHADOW_STRETCH, 0.0, 1.0);
  let detail = 1.0 - smoothstep(NOISE_TILE / 16.0, NOISE_TILE / 6.0, foot);
  let th = 1.0 - cover;
  let pat = (detail * smoothstep(th - 0.12, th + 0.12, nv) + (1.0 - detail) * cover) * smoothstep(0.05, 0.3, cover);
  let thick = smoothstep(0.45, 0.95, cover);
  return min(1.0, sun * (SHADOW_MAX * c.g * pat + OVERCAST_MAX * thick));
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
  if (weather.ground.w <= 0.0) {
    return own * fade; // no cube yet: the town's weather everywhere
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
  return vec3f(snow, mix(wetIce, own.yz, k)) * fade;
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
    return 0.97 * upness;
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
  return upness * (dusting + blanket);
}
