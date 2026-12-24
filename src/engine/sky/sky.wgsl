#include "frame"
#include "atmosphere"
#include "light"
#include "weather"
#include "celestial"

// Sky behind the terrain: a fullscreen triangle at depth 0 (reversed-Z infinity), drawn after the terrain with
// `greater-equal` so it only fills untouched pixels. Rays that still hit the ellipsoid there (polar caps above the
// mercator limit, nodes not loaded yet) get a plain lit sea so holes read as ocean, not as sky. Under a thick cloud
// deck the sky near the ground turns grey and the sun goes; on a clear night the stars come out.

const WGS_A = 6378137.0;
const WGS_B = 6356752.314245;
const ATMO_TOP = 100000.0;
// Forecast cover above the eye; off or missing clouds also disable the high veil.
fn skyCover() -> f32 {
  if (weather.off1.w <= 0.0) {
    return 0.0;
  }
  return weatherAt(normalize(frame.eye.xyz)).r;
}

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

// Entry/exit distances of a ray with a sphere around the earth's centre (x > y when missed).
fn sphereSpan(o: vec3f, d: vec3f, r: f32) -> vec2f {
  let b = dot(o, d);
  let c = dot(o, o) - r * r;
  let disc = b * b - c;
  if (disc < 0.0) {
    return vec2f(1.0, -1.0);
  }
  let s = sqrt(disc);
  return vec2f(-b - s, -b + s);
}

// First hit with the ellipsoid: scale z so it becomes a sphere of radius a (t is unchanged by the scaling).
fn ellipsoidHit(o: vec3f, d: vec3f) -> f32 {
  let k = WGS_A / WGS_B;
  let os = vec3f(o.xy, o.z * k);
  let ds = vec3f(d.xy, d.z * k);
  let a = dot(ds, ds);
  let b = dot(os, ds);
  let c = dot(os, os) - WGS_A * WGS_A;
  let disc = b * b - a * c;
  if (disc < 0.0) {
    return -1.0;
  }
  return (-b - sqrt(disc)) / a;
}

// Low-altitude scattering only. Keep the orbital limb and the night sky on the original extinction model.
fn skyScatter(d: vec3f, up: vec3f, scatter: vec3f, light: f32, angle2: f32) -> vec3f {
  let elevation = max(dot(d, up), 0.0);
  let horizon = 1.0 / (1.0 + 8.0 * elevation);
  let solar = dot(up, frame.sun.xyz);
  let dusk = 1.0 - smoothstep(0.0, 0.38, solar);
  let sunward = max(1.0 - 0.5 * angle2, 0.0);
  let warm = dusk * horizon * (0.25 + 0.75 * sunward * sunward);
  let blue = mix(vec3f(0.68, 0.99, 1.33), vec3f(1.09, 1.0, 0.93), horizon);
  let sky = scatter * mix(blue, vec3f(2.2, 0.82, 0.35), warm);

  // A wide veil and a narrow aureole. Squared chord length approximates squared radians near the sun.
  let glow = 0.20 / (1.0 + 18.0 * angle2) + 0.52 / (1.0 + 1650.0 * angle2);
  let tint = mix(vec3f(1.0, 0.89, 0.70), vec3f(1.0, 0.43, 0.12), dusk);
  // A narrow copper rim and a higher, softer mauve belt carry the twilight into the sky.
  let afterglow = smoothstep(-0.18, -0.03, solar) * (1.0 - smoothstep(0.025, 0.26, solar));
  let nearHorizon = 1.0 / (1.0 + 74.0 * elevation * elevation);
  let belt = (1.0 - nearHorizon) * horizon;
  let colour = vec3f(0.18, 0.048, 0.015) * nearHorizon + vec3f(0.15, 0.035, 0.078) * belt;
  return sky + tint * (glow * light) + colour * (afterglow * (0.19 + 0.81 * sunward * sunward));
}

// A thin high veil seen from below. Reuse the cloud volume and forecast: no
// layer at all in clear air, a storm, on low quality or above the local sky.
fn highVeil(colour: vec3f, ray: vec3f, up: vec3f, cover: f32, solar: f32, occult: f32) -> vec3f {
  let el = dot(ray, up);
  let broken = smoothstep(0.06, 0.30, cover) * (1.0 - smoothstep(0.52, 0.83, cover));
  let amount = broken * smoothstep(0.025, 0.13, el) * (1.0 - smoothstep(2600.0, 6200.0, frame.eye.w))
    * smoothstep(0.08, 0.45, solar) * (1.0 - smoothstep(0.0, 0.25, max(max(weather.shadow.w, weather.front.w), abs(weather.strikeTop.w))));
  if (amount <= 0.001 || weather.frontWind.w < 1.0) { return colour; }
  // Sample a shallow dome in earth-fixed coordinates. Zonal stretch makes
  // broad streaks narrow towards the horizon without swimming on camera turns.
  let p = frame.eye.xyz * 0.000036 + ray * (0.28 / (0.08 + max(0.0, el)));
  let uv = vec3f(p.xy * 0.60, p.z * 2.45 + p.x * 0.34) - weather.wind.w * vec3f(0.018, 0.011, 0.0);
  let n = textureSampleLevel(baseNoise, weatherSampler, uv, 0.0);
  let thread = textureSampleLevel(baseNoise, weatherSampler, uv * vec3f(2.4, 2.4, 5.3) + vec3f(0.0, 0.0, n.g * 0.57), 0.0);
  let wisps = smoothstep(0.42, 0.68, n.g * 0.78 + n.b * 0.22) * smoothstep(0.27, 0.63, thread.g * 0.8 + thread.b * 0.2);
  return mix(colour, vec3f(0.90, 0.92, 0.95), 0.59 * wisps * amount * (1.0 - occult));
}

// Deep-night airlight and broken cloud seen from below. Composite in linear light
// after the real celestial field: the same opacity hides stars and the lunar disc.
fn nightAir(celestialLight: vec3f, ray: vec3f, up: vec3f, cover: f32) -> vec3f {
  let el = max(0.0, dot(ray, up));
  let horizon = 1.0 / (1.0 + 4.0 * el);
  let lunar = frame.moon.w * frame.moon.w * smoothstep(-0.02, 0.30, dot(up, frame.moon.xyz));
  let facing = max(0.0, dot(ray, frame.moon.xyz));
  let fill = 0.24 + lunar * (0.67 + 0.65 * facing * facing * facing);
  let air = celestialLight + fill * (vec3f(0.0016, 0.0055, 0.021)
    + vec3f(0.006, 0.064, 0.094) * horizon * horizon);
  if (cover < 0.11) { return air; }

  // A thick cloud deck: blend towards its nearer face on grazing rays, so
  // distant billows do not collapse into horizontal stripes. No ray march.
  let height = max(500.0, 4800.0 - frame.eye.w);
  let path = (1.7 * height) / (0.16 + el + sqrt(el * el + 0.065));
  let p = (frame.eye.xyz + ray * path) * 0.000074 - weather.wind.w * vec3f(0.039, 0.022, 0.0);
  let broad = textureSampleLevel(baseNoise, weatherSampler, p, 0.0).g;
  let detail = textureSampleLevel(baseNoise, weatherSampler,
    p * 3.7 + vec3f(broad * 0.43, -broad * 0.22, broad * 0.16), 0.0);
  let n = 0.57 * broad + 0.24 * detail.g + 0.12 * detail.b + 0.07 * detail.a;
  let threshold = mix(0.83, 0.29, cover);
  let depth = smoothstep(threshold - 0.07, threshold + 0.082, n);
  let opaque = mix(depth, 1.0, smoothstep(0.84, 0.995, cover));
  let body = mix(0.65 * opaque + 0.17 * cover, opaque, smoothstep(0.0, 0.11, el)) * smoothstep(0.11, 0.27, cover);
  let adjacent = textureSampleLevel(baseNoise, weatherSampler, p + frame.moon.xyz * 0.055, 0.0).g;
  let relief = clamp(0.14 + (broad - adjacent) * 2.5 + (detail.g - 0.48) * 0.76, 0.0, 0.67);
  let edge = (1.0 - depth) * 0.49 + relief;
  let light = lunar * (0.36 + 0.64 * facing) * edge;
  let cloud = vec3f(0.0012, 0.0034, 0.0092) * (0.72 + 0.82 * horizon)
            + vec3f(0.0085, 0.055, 0.098) * light;
  return mix(air, cloud, body);
}

// A nearby front on a shallow dome. The same tiled volume already resident for
// cloud shadows gives it billowing edges. No local ray march or offscreen pass.
fn frontSky(clear: vec3f, ray: vec3f, up: vec3f, angle2: f32, disc: f32) -> vec3f {
  let dust = weather.front.x;
  let thunder = weather.front.y;
  let isDust = dust > 0.0;
  let bank = frontBank(ray);
  let elevation = max(0.0, dot(ray, up));
  let daylight = sunLightAt(up);
  let sunward = 1.0 / (1.0 + 5.0 * angle2);
  let drift = weather.frontWind.xy * weather.frontWind.z;
  let local = vec2f(dot(ray, weather.townE.xyz), dot(ray, weather.townN.xyz));
  let eyeXY = townXY(vec3f(0.0));
  let uv = eyeXY * 0.00019 + local * (0.32 / (0.46 + elevation));
  let time = weather.frontWind.z;
  var roll = 0.0;
  var fine = 0.0;
  if (weather.frontWind.w >= 0.0) {
    let p = vec3f(uv - drift * 0.011, elevation * 0.65 + time * 0.005);
    let n = textureSampleLevel(baseNoise, weatherSampler, p, 0.0);
    roll = n.g - 0.48;
    fine = n.b - 0.48;
    if (weather.frontWind.w >= 1.0) {
      let detail = textureSampleLevel(baseNoise, weatherSampler, p * 2.9 + vec3f(drift * 0.008, -time * 0.027), 0.0);
      fine += 0.76 * (detail.g - 0.48) + 0.46 * (detail.b - 0.48);
      // A third, sheared octave breaks up the sunlit edge at eye level.
      if (weather.frontWind.w >= 2.0) {
        let curl = textureSampleLevel(baseNoise, weatherSampler, p * 11.4 + vec3f(roll, fine, -time * 0.087), 0.0);
        fine += (curl.g - 0.48) * 0.38 + (curl.b - 0.48) * 0.22;
      }
    }
  }
  // The head of the front swells above the horizon, with thinner sunlit
  // filaments spilling over the crest and a darker, denser underside.
  let turbulence = roll * 0.68 + fine * 0.32;
  // Keep a low, irregular leading edge visible from a resident's eye before it fills the sky.
  let height = 0.026 + 0.62 * dust * dust * dust;
  let crest = bank * height * (1.0 + 1.65 * turbulence) - elevation;
  let wall = smoothstep(-0.021, 0.029, crest);
  let rim = 1.0 - smoothstep(0.0, 0.048, abs(crest));
  let dusk = 1.0 - smoothstep(-0.03, 0.36, dot(up, frame.sun.xyz));
  let night = vec3f(0.030, 0.042, 0.069) * frame.night.x;
  // Ordinary rain fills the dome behind an advancing storm. Keep the low sky
  // close to the haze colour, with more relief in the cloud base overhead.
  var background = clear;
  let rain = weather.shadow.w;
  if (rain > 0.0 && !isDust) {
    let high = smoothstep(0.0, 0.55, elevation);
    let base = mix(RAIN_HORIZON, vec3f(0.46, 0.52, 0.61) - 0.13 * rain, high);
    let folds = (0.78 * roll + 0.32 * fine) * mix(0.15, 1.0, high);
    let deck = base - folds + sunward * vec3f(0.15, 0.14, 0.12);
    let lit = mix(night * (1.3 - high * 0.46 - folds), max(deck, vec3f(0.08)), daylight);
    background = mix(clear, lit, 1.0 - pow(1.0 - rain, 4.0));
    if (weather.front.w <= 0.0) {
      return background;
    }
  }
  var cover: f32;
  var veil: vec3f;
  if (isDust) {
    let high = smoothstep(0.12, 0.85, elevation);
    let body = smoothstep(0.015, 0.12, elevation) * (1.0 - high);
    let sand = weather.frontTint.rgb * (0.89 - 0.23 * high - turbulence * 0.66 - body * 0.13);
    let halo = vec3f(1.0, 0.78, 0.43) * (sunward * 0.24 + 0.25 * rim + 0.55 / (1.0 + angle2 * 280.0));
    let lit = (sand + halo) * mix(vec3f(1.0), vec3f(1.0, 0.73, 0.57), dusk);
    veil = mix(night * vec3f(1.3, 0.96, 0.74), lit + vec3f(0.66, 0.55, 0.36) * disc, daylight);
    cover = mix(0.78 * dust * dust, smoothstep(0.0, 0.69, bank), wall);
  } else {
    let high = smoothstep(0.0, 0.36, elevation);
    let underside = mix(weather.frontTint.rgb * 0.94, vec3f(0.17, 0.22, 0.31), high);
    let cloud = underside - turbulence * 0.7 + sunward * vec3f(0.20, 0.17, 0.15);
    let opening = smoothstep(0.12, 0.30, -turbulence) * (1.0 - smoothstep(0.53, 0.95, thunder));
    veil = mix(night * (1.0 - turbulence - 0.35 * high), max(cloud, vec3f(0.05)), daylight);
    cover = smoothstep(0.0, 0.82, bank) * (1.0 - opening * 0.68);
  }
  let storm = mix(background, veil, cover);
  if (weather.front.z <= 0.0) { return storm; }
  // Sheet lightning lights a broad pocket behind the cloud bank. A ground
  // strike instead blooms out of the exact point where the bolt enters it.
  var source = normalize(-frontAxis() + up * 0.52);
  let strike = weather.strikeBase.w;
  if (strike > 0.0) {
    source = weather.strikeTop.xyz / max(1.0, length(weather.strikeTop.xyz));
  }
  let delta = ray - source;
  let r2 = dot(delta, delta);
  let pocket = 1.0 / (1.0 + r2 * mix(3.2, 15.0, strike));
  let scatter = clamp(0.76 - 1.35 * roll - 0.58 * fine, 0.18, 1.22);
  let bloom = strike * 0.62 / (1.0 + 270.0 * r2);
  let flash = vec3f(0.66, 0.74, 1.0) * scatter * (0.09 + 0.56 * pocket)
            + vec3f(0.95, 0.94, 1.0) * bloom;
  // Compress only the added light so folds remain visible around the hot spot.
  let room = max(vec3f(0.001), vec3f(1.0) - storm);
  return storm + room * (1.0 - exp(-flash * weather.front.z / room));
}

@fragment
fn fs(v: VsOut) -> @location(0) vec4f {
  let d = normalize(frame.camF.xyz + frame.camR.xyz * v.ndc.x + frame.camU.xyz * v.ndc.y);
  let delta = d - frame.sun.xyz;
  let angle2 = dot(delta, delta);
  let edge = max(0.5 * fwidth(angle2), 1e-8);
  let pixel = max(length(dpdx(d)), length(dpdy(d)));
  let o = frame.eye.xyz;
  let ground = length(o) - frame.eye.w; // earth radius under the eye
  let top = ground + ATMO_TOP;
  let span = sphereSpan(o, d, top);
  let hit = ellipsoidHit(o, d);
  var t0 = max(span.x, 0.0);
  var t1 = span.y;
  if (hit > 0.0) {
    t1 = min(t1, hit);
  }

  var c = SPACE;
  var od = 0.0;
  var light = 0.0;
  if (t1 > t0) {
    // March the in-atmosphere part of the ray: 12 steps are plenty for an exponential layer.
    let steps = 12;
    let dt = (t1 - t0) / f32(steps);
    for (var s = 0; s < steps; s++) {
      let p = o + d * (t0 + (f32(s) + 0.5) * dt);
      od += airDensity(length(p) - ground) * dt;
    }
    light = sunLightAt(normalize(o + d * (0.5 * (t0 + t1))));
  }
  if (hit > 0.0) {
    let p = o + d * hit;
    let n = normalize(vec3f(p.xy, p.z * (WGS_A / WGS_B) * (WGS_A / WGS_B)));
    let sea = vec3f(0.015, 0.05, 0.11) * (frame.sun.w * max(dot(n, frame.sun.xyz), 0.0) + 0.2) * sunLightAt(n);
    c = applyAir(sea, od, light);
  } else {
    let cover = skyCover();
    let up = normalize(o);
    let storm = max(max(weather.front.w, weather.shadow.w), abs(weather.strikeTop.w));
    let localNight = select(0.0, deepNight(dot(up, frame.sun.xyz)) * (1.0 - smoothstep(2100.0, 4200.0, frame.eye.w))
      * (1.0 - smoothstep(0.0, 0.24, storm)), weather.off1.w > 0.0 && weather.frontWind.w >= 1.0);
    // The local night deck resolves gaps per ray instead of greying every star equally.
    let grey = smoothstep(0.45, 0.95, cover) * (1.0 - smoothstep(2500.0, 12000.0, frame.eye.w)) * (1.0 - localNight);
    let t = exp(-(BETA + vec3f(HAZE)) * od);
    let scatter = SKY_LIGHT * light * (vec3f(1.0) - t);
    let low = 1.0 - smoothstep(1500.0, 16000.0, frame.eye.w);
    let local = low * (1.0 - grey);
    // The solar disc spans about half a degree. Filter the rim over a pixel at any resolution.
    let radius2 = celestial.settings.x * celestial.settings.x;
    let disc = 1.0 - smoothstep(radius2 - edge, radius2 + edge, angle2);
    c = SPACE * t + mix(scatter, skyScatter(d, normalize(o), scatter, light, angle2), local);
    // Twilight, cloud and atmospheric extinction hide the more delicate highlights. Above the air the
    // celestial sphere stays visible even on the sunlit side of Earth, away from the glare.
    let dark = 1.0 - smoothstep(-0.25, 0.015, dot(up, frame.sun.xyz));
    let night = 1.0 - smoothstep(0.0, 0.38, light);
    let glow = vec3f(0.003, 0.007, 0.017) * (1.0 - t) * night * low;
    let clear = 1.0 - grey;
    c += glow + sunPhotosphere(d, angle2, disc, t) * clear;
    let deltaMoon = d - celestial.moon.xyz;
    let moonDist = length(deltaMoon);
    let moon = moonPixel(d, moonDist, 0.52 * pixel, dark);
    let moonVisible = select(0.0, (1.0 - disc) * clear, celestial.moon.w > 0.0);
    let moonGlow = moonVisible * celestial.moonSun.w * max(0.0, dot(celestial.moon.xyz, up) + 0.05)
      * (0.014 / (1.0 + 215.0 * moonDist * moonDist)) * mix(0.10, 1.0, low * dark);
    c += moon.rgb * moon.a * t * moonVisible + moonGlow * vec3f(0.65, 0.78, 1.0) * t;
    let starVisibility = clear * mix(1.0, dark, low) * (1.0 - disc) * (1.0 - moon.a)
      * (1.0 - 0.92 / (1.0 + 280.0 * angle2));
    if (starVisibility > 0.001 && celestial.settings.y > 0.0) {
      let extinction = mix(t * t, mix(t, vec3f(t.r), 0.7), low);
      let lunarBloom = 1.0 - 0.65 * celestial.moonSun.w * moonVisible / (1.0 + 95.0 * moonDist * moonDist);
      c += starField(d, pixel, localNight) * extinction * (starVisibility * lunarBloom * (1.0 + 0.52 * localNight));
    }
    if (celestial.meteorHead.w > 0.0 && dark > 0.12 && low > 0.0) {
      let clearNight = clear * clear * (1.0 - clamp(max(weather.front.w, weather.shadow.w), 0.0, 1.0));
      let delta = d - celestial.meteorHead.xyz;
      let along = clamp(dot(delta, celestial.meteorBack.xyz), 0.0, celestial.meteorBack.w);
      let across = delta - celestial.meteorBack.xyz * along;
      let width = max(pixel * 0.77, 0.00055);
      let q = dot(across, across) / (width * width);
      if (q < 25.0) {
        let decay = 1.0 - along / celestial.meteorBack.w;
        let streak = (1.45 * exp(-q) + 0.10 * exp(-0.18 * q)) * decay * decay;
        c += vec3f(0.73, 0.87, 1.0) * t * (celestial.meteorHead.w * low * dark * clearNight * streak * (1.0 - moon.a));
      }
    }
    if (grey > 0.0) {
      // Keep the cloud deck cool and independent of the solar glow.
      let lum = dot(SPACE * t + scatter + glow, vec3f(0.3, 0.59, 0.11));
      c = mix(c, vec3f(lum) * vec3f(0.9, 0.94, 1.0) * 0.85, 0.85 * grey);
    }
    if (localNight > 0.0) {
      c = mix(c, nightAir(c, d, up, cover), localNight);
    }
    var display = highVeil(toneMap(c), d, up, cover, dot(up, frame.sun.xyz), max(disc, moon.a));
    if (weather.front.w > 0.0 || weather.shadow.w > 0.0) {
      display = frontSky(display, d, normalize(o), angle2, disc);
    }
    if (frame.eye.w < 2200.0) {
      let mist = lowMist(up);
      let rim = 1.0 - smoothstep(0.007, 0.087, abs(dot(d, up)));
      display = mix(display, mist.rgb * nightFloor(light), 0.32 * mist.a * rim * clear * (1.0 - 0.94 * max(disc, moon.a)));
    }
    let fog = abs(weather.strikeTop.w);
    if (fog > 0.0) {
      let shallow = 1.0 - smoothstep(25.0, 550.0, frame.eye.w);
      let horizon = 1.0 - smoothstep(0.06, 0.48, abs(dot(d, normalize(o))));
      display = mix(display, fogColour() * (0.17 + 0.83 * sunLightAt(normalize(o))), fog * shallow * horizon);
    }
    return vec4f(display, 1.0);
  }
  return vec4f(toneMap(c), 1.0);
}
