// J2000 sky, with the three reference axes for each spherical texture expressed in ECEF.
struct Celestial {
  eqX: vec4f,
  eqY: vec4f,
  eqZ: vec4f,
  moon: vec4f, // topocentric direction / angular radius (0 when the game clock is not present)
  moonX: vec4f,
  moonY: vec4f,
  moonZ: vec4f,
  moonSun: vec4f, // unit illumination direction / visible fraction
  settings: vec4f, // solar angular radius / have stars / have lunar albedo
  meteorHead: vec4f, // apparent direction / opacity (0 between meteors)
  meteorBack: vec4f, // tangent towards the tail / tail angular length
};

struct CatalogStar {
  direction: vec3f,
  photometry: u32,
};

@group(1) @binding(0) var<uniform> celestial: Celestial;
@group(1) @binding(1) var<storage, read> starBins: array<u32>;
@group(1) @binding(2) var<storage, read> starCatalog: array<CatalogStar>;
@group(1) @binding(3) var moonAlbedo: texture_2d<f32>;
@group(1) @binding(4) var lunarSampler: sampler;
const STAR_GRID = 48u; // scripts/bake-stars.mjs

fn celestialBin(d: vec3f) -> u32 {
  let a = abs(d);
  var face = 0u;
  var uv = d.yz / a.x;
  if (a.x >= max(a.y, a.z)) {
    face = select(1u, 0u, d.x >= 0.0);
  } else if (a.y >= a.z) {
    face = select(3u, 2u, d.y >= 0.0);
    uv = d.xz / a.y;
  } else {
    face = select(5u, 4u, d.z >= 0.0);
    uv = d.xy / a.z;
  }
  let cell = vec2u(clamp((uv * 0.5 + 0.5) * f32(STAR_GRID), vec2f(0.0), vec2f(f32(STAR_GRID - 1u))));
  return (face * STAR_GRID + cell.y) * STAR_GRID + cell.x;
}

fn starField(d: vec3f, pixel: f32, groundNight: f32) -> vec3f {
  let j = vec3f(dot(d, celestial.eqX.xyz), dot(d, celestial.eqY.xyz), dot(d, celestial.eqZ.xyz));
  let i = celestialBin(j);
  let stop = starBins[i + 1u];
  var light = vec3f(0.0);
  for (var k = starBins[i]; k < stop; k++) {
    let star = starCatalog[starBins[k]];
    let diff = j - star.direction;
    let r2 = dot(diff, diff);
    if (r2 < 0.000144) {
      let mag = f32(star.photometry >> 10u) * 0.01 - 2.0;
      let bv = f32(star.photometry & 1023u) * 0.005 - 0.5;
      let size = clamp((4.5 - mag) / 5.0, 0.0, 1.0);
      let sigma = clamp(pixel * (0.56 + size * 0.50), 0.00016, 0.0038);
      // Under a bright local sky, resolve the brightest catalogue points a little wider.
      // Fainter than magnitude 3.8, the original point spread and energy stay unchanged.
      let resolved = (1.0 - smoothstep(1.25, 3.8, mag)) * groundNight;
      let relative = r2 / (sigma * sigma * (1.0 + 1.15 * resolved));
      let core = (1.0 + 0.30 * resolved) * exp(-0.75 * relative);
      let halo = (0.09 * size * size + 0.065 * resolved) * exp(-0.11 * relative);
      let cool = mix(vec3f(0.51, 0.70, 1.0), vec3f(1.0), smoothstep(-0.32, 0.30, bv));
      let colour = mix(cool, vec3f(1.0, 0.60, 0.34), smoothstep(0.45, 1.95, bv));
      light += colour * (core + halo) * 1.60 * exp2(-0.74 * (mag + 0.5));
    }
  }
  // Diffuse Milky Way, not extra pinpoints: its plane and centre follow the actual ICRS directions.
  let plane = dot(j, vec3f(-0.867666, -0.198076, 0.455984));
  let centre = max(0.0, 0.5 + 0.5 * dot(j, vec3f(-0.054876, -0.873437, -0.483835)));
  let streak = sin(dot(j, vec3f(39.1, -24.4, 17.9))) * sin(dot(j, vec3f(14.1, 21.3, -19.0)));
  let lane = 1.0 - 0.50 * exp(-1900.0 * (plane + 0.016 * streak) * (plane + 0.016 * streak));
  let diffuse = 0.0065 * exp(-97.0 * plane * plane) * (0.24 + 0.76 * centre * centre) * lane;
  return light + diffuse * vec3f(0.78, 0.86, 1.0);
}

fn sunPhotosphere(d: vec3f, angle2: f32, disc: f32, t: vec3f) -> vec3f {
  let rad = celestial.settings.x;
  let r = sqrt(angle2) / rad;
  // Forward scattering: warm wide haze and a smaller near-limb bloom, independent of the disc edge.
  let aureole = vec3f(1.0, 0.88, 0.65) * (0.52 * exp(-r * 0.55) + 1.38 * exp(-r * r * 0.74));
  let veil = vec3f(1.0, 0.71, 0.38) * 0.24 * exp(-r * 0.13);
  var colour = (aureole + veil) * t;
  if (disc > 0.0) {
    let axis = normalize(cross(frame.sun.xyz, vec3f(0.0, 0.0, 1.0)));
    let uv = vec2f(dot(d, axis), dot(d, cross(axis, frame.sun.xyz))) / rad;
    let mu = sqrt(max(1.0 - dot(uv, uv), 0.0));
    // Optical depth increases towards the limb; use filtered, stylised photospheric granulation, not solar activity.
    let granule = sin(uv.x * 32.0 + 1.2 * cos(uv.y * 28.0)) * cos(uv.y * 34.0 - 1.7 * sin(uv.x * 24.0));
    let photosphere = (0.78 + 2.65 * mu) * (0.93 + 0.07 * granule);
    let tint = mix(vec3f(1.0, 0.56, 0.20), vec3f(1.0, 0.96, 0.82), sqrt(mu));
    colour += tint * photosphere * disc * t * t;
  }
  return colour;
}

fn moonPixel(d: vec3f, r: f32, aa: f32, night: f32) -> vec4f {
  let moon = celestial.moon.xyz;
  let radius = celestial.moon.w;
  let alpha = 1.0 - smoothstep(radius - aa, radius + aa, r);
  if (radius <= 0.0 || alpha <= 0.0) {
    return vec4f(0.0);
  }
  let xy = (d - moon * dot(d, moon)) / radius;
  let normal = normalize(xy - moon * sqrt(max(0.0, 1.0 - dot(xy, xy))));
  let local = vec3f(dot(normal, celestial.moonX.xyz), dot(normal, celestial.moonY.xyz), dot(normal, celestial.moonZ.xyz));
  let uv = vec2f(0.5 + atan2(local.y, local.x) / 6.2831853, 0.5 - asin(clamp(local.z, -1.0, 1.0)) / 3.14159265);
  var rock = vec3f(0.16);
  if (celestial.settings.z > 0.0) {
    rock = textureSampleLevel(moonAlbedo, lunarSampler, uv, 0.0).rgb;
  }
  let incidence = dot(normal, celestial.moonSun.xyz);
  // Lambert-like incidence on the sphere, with a gentler falloff at the terminator.
  let sunlit = max(0.0, incidence);
  let reflected = vec3f(3.9 * pow(sunlit, 0.63));
  let earthshine = vec3f(0.09, 0.12, 0.17) * night * pow(1.0 - celestial.moonSun.w, 1.4);
  return vec4f(rock * (reflected + earthshine), alpha);
}
