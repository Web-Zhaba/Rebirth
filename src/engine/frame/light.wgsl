#include "frame"
#include "weather"

// The light on what stands on the ground: buildings, roads, residents, trees. Their colours
// are display colours shaded flat, so the light is a display-space multiplier: a cool fill from the open sky on what
// faces up, a warm one from the ground on what faces down, and the sun on top, warming as it nears the horizon. In the
// sun's shadow only the fills are left, which is what turns a shadow ink blue.

const SKY_FILL = vec3f(0.50, 0.55, 0.66);
const GROUND_FILL = vec3f(0.52, 0.48, 0.42);
const SUN_HIGH = vec3f(1.0, 0.93, 0.80);  // with the sky's fill a sunlit roof comes out white
const SUN_LOW = vec3f(1.0, 0.72, 0.46);
const SUN_GAIN = 0.55;
const NIGHT = vec3f(0.13, 0.16, 0.24); // the old map's dusk blue

// How far the sun's light has warmed over a place whose up is `up` (unit ECEF): 0 at the horizon .. 1 high.
fn sunHeight(up: vec3f) -> f32 {
  return smoothstep(0.02, 0.42, dot(up, frame.sun.xyz));
}

// The sun's colour there, for display-space shading.
fn sunTint(up: vec3f) -> vec3f {
  return mix(SUN_LOW, SUN_HIGH, sunHeight(up));
}

// The same warmth for what is lit in linear space (the ground): white when the sun is high.
fn sunTintLinear(up: vec3f) -> vec3f {
  return mix(vec3f(1.0, 0.60, 0.34), vec3f(1.0), sunHeight(up));
}

// The night floor for atmospheric haze and other unlit details. The surfaces below shade each light separately.
fn nightFloor(strength: f32) -> vec3f {
  return mix(min(NIGHT * frame.night.x, vec3f(1.0)), vec3f(1.0), strength);
}

// Moonlight vanishes at moonset/new moon and yields to the sun, even in polar summer.
fn moonStrength(up: vec3f, solar: f32) -> f32 {
  let lunar = dot(up, frame.moon.xyz);
  return frame.moon.w * frame.moon.w * smoothstep(0.0, 0.14, lunar) *
    (1.0 - smoothstep(-0.15, 0.06, solar)) *
    (1.0 - 0.72 * max(max(weather.front.x, weather.front.y), weather.shadow.w));
}

fn horizonFacing(n: vec3f, up: vec3f, solar: f32) -> f32 {
  return max(dot(n, frame.sun.xyz) - dot(n, up) * solar, 0.0);
}

// Fade these contrast cues out before civil twilight; the 07:00 warm key and daylight remain unchanged.
fn deepNight(solar: f32) -> f32 {
  return 1.0 - smoothstep(-0.28, -0.13, solar);
}

// A low, broad key from the bright horizon and a cool overhead fill. The lowest-facing
// surfaces are not raised with the sky, so walls, roof facets and tree crowns stay distinct.
fn modelLight(n: vec3f, up: vec3f, s: f32, day: f32) -> vec3f {
  let nz = clamp(dot(n, up), -1.0, 1.0);
  let solar = dot(up, frame.sun.xyz);
  let incidence = max(dot(n, frame.sun.xyz), 0.0);
  let fill = mix(GROUND_FILL, SKY_FILL, 0.5 + 0.5 * nz);
  let direct = sunTint(up) * (SUN_GAIN * incidence * s);
  if (solar >= 0.34) { return fill + direct; }

  let skyView = 0.88 + 0.22 * nz;
  let night = min(NIGHT * frame.night.x, vec3f(1.0));
  let sunUp = smoothstep(-0.008, 0.105, solar);
  let dark = 1.0 - smoothstep(-0.16, 0.13, solar);
  let twilight = smoothstep(-0.19, -0.035, solar) * (1.0 - smoothstep(0.09, 0.34, solar));
  let dawn = 1.0 - smoothstep(0.10, 0.34, solar);
  let overcast = 1.0 - 0.68 * max(max(weather.front.x, weather.front.y), weather.shadow.w);
  let lunar = moonStrength(up, solar);
  // Redistribute the same ambient budget across the sky hemisphere. The broad, signed
  // lobe follows the sky towards twilight, not the viewer, and never casts another shadow.
  // When the moon is already a strong key, leave more of the original round fill.
  var nightAmbient = fill * night * skyView;
  if (solar < -0.13) {
    let side = dot(n, frame.sun.xyz) - nz * solar;
    let contrast = deepNight(solar) * (1.0 - 0.65 * lunar);
    let skyShape = clamp(0.78 * side + 0.21 * nz, -0.61, 0.70);
    nightAmbient *= 1.0 + contrast * (vec3f(0.83, 1.0, 1.10) * skyShape - 0.045);
  }
  let ambient = mix(nightAmbient, fill * (1.0 - 0.24 * dawn) *
    mix(vec3f(0.75, 0.89, 1.18), vec3f(1.0), 1.0 - dawn), day);
  let rim = vec3f(1.0, 0.55, 0.30) * horizonFacing(n, up, solar) * twilight * overcast * (0.13 + 0.10 * s);
  let moon = vec3f(0.63, 0.78, 1.0) * max(dot(n, frame.moon.xyz), 0.0) * lunar *
    (0.36 * min(frame.night.x, 1.7));
  return ambient + direct * sunUp * (1.0 + 0.48 * dawn) + rim + moon * dark;
}

// Ground and meadow work in linear light. Redistribute their night fill by exposure and
// let both sources graze the existing DEM and micro-relief normals, without moving terrain.
fn lowGroundLight(n: vec3f, up: vec3f, cavity: f32) -> vec3f {
  let solar = dot(up, frame.sun.xyz);
  let twilight = smoothstep(-0.18, -0.019, solar) * (1.0 - smoothstep(0.045, 0.29, solar));
  let open = clamp(dot(n, up), 0.0, 1.0);
  let lift = frame.night.x;
  let cool = vec3f(0.07, 0.085, 0.13) * lift * (0.62 + 0.32 * open) * (1.0 - 0.38 * cavity);
  let dawn = vec3f(0.21, 0.10, 0.053) * (0.08 * open + horizonFacing(n, up, solar)) * twilight;
  let moon = vec3f(0.062, 0.088, 0.16) * max(dot(n, frame.moon.xyz), 0.0) * moonStrength(up, solar) *
    min(lift, 1.7);
  return cool + dawn + moon;
}

// The little pools in front of active windows. A local bound skips the entire
// loop on most pixels and by day; the softened half-space keeps light outside.
fn lampSpill(rel: vec3f, n: vec3f) -> f32 {
  let count = u32(frame.lampMin.w);
  if (count == 0u || any(rel < frame.lampMin.xyz) || any(rel > frame.lampMax.xyz)) { return 0.0; }
  var light = 0.0;
  for (var i = 0u; i < count; i++) {
    let source = frame.lampPoints[i];
    let delta = source.xyz - rel;
    let r2 = dot(delta, delta);
    if (r2 < 42.25) {
      let front = 1.0 - smoothstep(0.35, 1.12, dot(delta, frame.lampFacing[i].xyz));
      let face = max(dot(n, delta) * inverseSqrt(max(r2, 0.04)), 0.0);
      let rangeFade = 1.0 - smoothstep(16.0, 42.25, r2);
      light += source.w * front * face * rangeFade / (1.0 + 0.33 * r2);
    }
  }
  return min(light, 1.4);
}

// Fair-weather ground mist is thinner than a weather event and shares its colour with the sky.
fn lowMist(up: vec3f) -> vec4f {
  let solar = dot(up, frame.sun.xyz);
  let dawnDusk = smoothstep(-0.25, -0.065, solar) * (1.0 - smoothstep(0.06, 0.47, solar));
  let layer = 1.0 - smoothstep(280.0, 2200.0, frame.eye.w);
  let unsettled = max(max(weather.front.x, weather.front.y), max(weather.shadow.w, abs(weather.strikeTop.w)));
  let clear = 1.0 - smoothstep(0.04, 0.48, unsettled);
  let humidity = clamp(weather.ground.y * weather.townE.w, 0.0, 1.0);
  let tint = mix(vec3f(0.68, 0.79, 0.86), vec3f(0.95, 0.74, 0.65), dawnDusk);
  return vec4f(tint, layer * clear * (0.43 + 0.41 * dawnDusk + 0.16 * humidity));
}

// Low haze along grazing sightlines, shared in display space so the trees recede with the land.
// Keep the town centre, overhead maps and orbital views clear. The terrain's high atmosphere is separate.
fn groundHaze(colour: vec3f, rel: vec3f, up: vec3f, day: f32) -> vec3f {
  let distance = length(rel);
  let grazing = 1.0 - smoothstep(0.18, 0.67, abs(dot(rel, up)) / max(distance, 0.01));
  let layer = 1.0 - smoothstep(1400.0, 11500.0, frame.eye.w);
  let path = max(distance - 110.0, 0.0);
  let haze = grazing * layer * path / (path + 4400.0);
  let tint = mix(vec3f(0.97, 0.75, 0.57), vec3f(0.76, 0.84, 0.91), sunHeight(up));
  let floorLight = nightFloor(day);
  var clear = mix(colour, tint * floorLight, 0.88 * haze);
  if (distance > 240.0 && grazing > 0.0 && frame.eye.w < 2200.0) {
    let mist = lowMist(up);
    let far = smoothstep(240.0, 2100.0, distance);
    let thickness = 1.0 - smoothstep(32.0, 360.0, abs(dot(rel, up)));
    let band = 0.56 * far * thickness + 0.12 * haze;
    clear = mix(clear, mist.rgb * floorLight, mist.a * band * grazing);
  }
  // A cool, diffuse fill nearby and suspended spray along the horizon.
  // Let the front take over as thunder builds, without doubling its extinction.
  let rain = weather.shadow.w * (1.0 - weather.front.y);
  if (rain > 0.0 && weather.front.x <= 0.0) {
    let depth = max(distance - 5.0, 0.0) * 0.0032;
    let spray = grazing * layer * depth / (1.0 + depth);
    let overcast = clear * (1.0 - day * vec3f(0.23, 0.17, 0.09)) + 0.035 * floorLight;
    clear = mix(clear, mix(overcast, RAIN_HORIZON * floorLight, spray), rain);
  }
  let fog = abs(weather.strikeTop.w);
  if (fog > 0.0) {
    let shallow = 1.0 - smoothstep(25.0, 550.0, frame.eye.w);
    let tau = max(distance - 4.0, 0.0) * fog * select(0.018, 0.030, weather.strikeTop.w < 0.0);
    clear = mix(clear, fogColour() * floorLight, (1.0 - exp(-tau)) * mix(0.16, 1.0, grazing) * shallow);
  }
  if (weather.front.w <= 0.0) {
    return clear;
  }
  // A low layer has a short optical path looking down. Even at peak density the
  // street plan stays clear from above, while distant ridges disappear in order.
  let ray = rel / max(distance, 0.01);
  let bank = frontBank(ray);
  let dust = weather.front.x;
  let thunder = weather.front.y;
  let depth = max(distance - 6.0, 0.0) * (dust * 0.009 + thunder * 0.0012);
  let veil = depth / (1.0 + depth) * mix(0.21, 1.0, grazing) * bank;
  let lightFilter = vec3f(1.0) - day * (dust * vec3f(0.06, 0.18, 0.32) + thunder * vec3f(0.35, 0.26, 0.16));
  let lit = clear * lightFilter + floorLight * weather.frontTint.rgb * (0.055 * (dust + thunder));
  let air = weather.frontTint.rgb * floorLight * (0.90 + 0.14 * dot(ray, frame.sun.xyz));
  let storm = mix(lit, air, veil);
  if (weather.front.z <= 0.0) { return storm; }
  // Diffuse sky light reaches the whole scene. The hot channel lights a much
  // smaller patch of land and the nearby tree crowns, even at night.
  var fill = 0.072 + 0.34 * storm;
  if (weather.strikeBase.w > 0.0) {
    let delta = rel - weather.strikeBase.xyz;
    let direct = 1.0 / (1.0 + dot(delta, delta) * 0.0007);
    fill = 0.038 + 0.19 * storm + direct * (0.32 + 0.43 * storm);
  }
  return storm + weather.front.z * fill * vec3f(0.74, 0.84, 1.0);
}
