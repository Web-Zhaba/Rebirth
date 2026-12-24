// A cheap stand-in for the atmosphere LUTs of a later milestone: an exponential Rayleigh-like layer with a little grey
// haze. Extinction and in-scatter both come from the optical depth of the view segment, so the same function gives
// the blue sky from the ground, aerial perspective on far ridges and the bright rim around the planet from orbit.

const ATMO_SCALE_H = 8000.0;                               // m
const BETA = vec3f(5.8e-6, 13.5e-6, 33.1e-6);              // per m at sea level
const HAZE = 1.0e-6;                                       // grey, per m at sea level
const SKY_LIGHT = 1.4;
const SPACE = vec3f(0.002, 0.003, 0.008);

fn airDensity(h: f32) -> f32 {
  return exp(-max(h, 0.0) / ATMO_SCALE_H);
}

// Density-weighted length of a straight segment of length d between altitudes h0 and h1, for a flat layered
// atmosphere; capped near the horizontal, where the earth's curvature bounds the real path (~600 km at sea level).
fn opticalDepth(d: f32, h0: f32, h1: f32) -> f32 {
  let r0 = airDensity(h0);
  let r1 = airDensity(h1);
  let dh = abs(h0 - h1);
  var od = d * r0;
  if (dh > 1.0) {
    od = d * ATMO_SCALE_H * abs(r0 - r1) / dh;
  }
  return min(od, 600000.0 * max(r0, r1));
}

// Light reaching the scattering air: fades out across the terminator.
fn sunLightAt(up: vec3f) -> f32 {
  return smoothstep(-0.12, 0.2, dot(up, frame.sun.xyz));
}

fn applyAir(c: vec3f, od: f32, light: f32) -> vec3f {
  let t = exp(-(BETA + vec3f(HAZE)) * od);
  return c * t + SKY_LIGHT * light * (vec3f(1.0) - t);
}

fn toneMap(c: vec3f) -> vec3f {
  let m = vec3f(1.0) - exp(-c * 1.2);
  return pow(m, vec3f(1.0 / 2.2));
}

// Orbital twilight. A grazing solar ray passes through a much longer, denser
// column than a vertical ray; below the local horizon it crosses both sides
// of its tangent point. Use a spherical exponential atmosphere (bounded
// Chapman approximation), not a binary ground eclipse or a blurred screen line.
// shortcut: two exponential layers; use full scattering LUTs if photographic calibration is required.
const ORBIT_R = 6378137.0;
const ORBIT_PI = 3.14159265;
fn solarAirPath(h: f32, solar: f32, tangent: f32, scale: f32) -> f32 {
  let mu = abs(solar);
  let half = exp(-h / scale) * 2.0 * scale / (mu + sqrt(mu * mu + 8.0 * scale / (ORBIT_PI * ORBIT_R)));
  if (solar >= 0.0) { return half; }
  let full = sqrt(2.0 * ORBIT_PI * ORBIT_R * scale) * exp(-max(0.0, tangent) / scale);
  return max(half, full - half);
}

// h is the physical, unexaggerated height in metres. The Sun's finite angular
// radius and a small near-horizon refraction allowance soften the occultation;
// the atmosphere has usually absorbed the beam well before that edge.
fn orbitalSunTransmission(h: f32, solar: f32) -> vec3f {
  let height = max(0.0, h);
  let mu = clamp(solar, -1.0, 1.0);
  let tangent = height - (ORBIT_R + height) * mu * mu / (1.0 + sqrt(max(0.0, 1.0 - mu * mu)));
  let ratio = ORBIT_R / (ORBIT_R + height);
  let dip = sqrt(max(0.0, (1.0 - ratio) * (1.0 + ratio)));
  let visible = smoothstep(-0.00465, 0.00465, mu + dip + 0.003);
  if (visible <= 0.0) { return vec3f(0.0); }
  let molecular = solarAirPath(height, mu, tangent, ATMO_SCALE_H);
  let aerosol = solarAirPath(height, mu, tangent, 1600.0);
  return visible * exp(-BETA * molecular - vec3f(18e-6) * aerosol);
}

// Shared orbital air light, approximating the weak multiply scattered fill
// as well as the attenuated direct beam. The local atmosphere and its daylight
// calibration are unchanged; high sun also retains the original palette.
fn orbitalAirSource(h: f32, solar: f32) -> vec3f {
  let day = smoothstep(-0.12, 0.2, solar);
  if (solar >= 0.30 || solar <= -0.27) { return vec3f(day); }
  let twilight = 1.0 - smoothstep(0.10, 0.30, solar);
  let diffuse = day * vec3f(0.72, 0.9, 1.0);
  let source = 0.70 * orbitalSunTransmission(h, solar) + 0.30 * diffuse;
  return mix(vec3f(day), source, twilight);
}

fn orbitalAirWeight() -> f32 {
  return smoothstep(30000.0, 120000.0, frame.eye.w);
}

fn applyAirRgb(c: vec3f, od: f32, source: vec3f) -> vec3f {
  let t = exp(-(BETA + vec3f(HAZE)) * od);
  return c * t + SKY_LIGHT * source * (vec3f(1.0) - t);
}
