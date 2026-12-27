import type { ReadonlySignal } from "@preact/signals";
import type { CameraView } from "../../engine/camera/camera";
import type { Engine } from "../../engine/engine";
import { madd, sub, dot, enuAt, geodeticToEcef, normalize, WGS84_A, WGS84_B, type Vec3 } from "../../engine/geo/ellipsoid";
import { Clouds } from "../../engine/sky/clouds";
import { Fireflies } from "../../engine/scene/fireflies";
import { Precip, PRECIP_MAX, RAIN_MAX, type PrecipAnchor } from "../../engine/scene/precip";
import { requestCube, requestNoise } from "../../map/clouds/cloudData";
import { smoothstep, cloudOpacity, MIN_OPACITY, needsMarch, PRESETS, orbitalScale, initialOrbitalBudget, updateOrbitalBudget, targetSize, type MadeMarch } from "../../map/clouds/cloudQuality";
import { CLOUD_TOP_M, CUBE_SIZE, FADE_TAU_MS, GLOBE_EXAGGERATION, interval, REBUILD_MIN } from "../../map/clouds/constants";
import { activeFlashes, FLASH_MAX } from "../../map/clouds/lightning";
import { cloudQuality, cloudsOn, type CloudSite } from "../../map/clouds/settings";
import { advectClouds, CLOUD_TILE_M } from "../../map/clouds/cloudField";
import { DRIFT_DEG, driftPhases } from "../../map/clouds/shadowMath";
import { cloudType, cubeBlend, dirToTexel, STORM_MAX } from "../../map/clouds/weatherCube";
import { EXAGGERATION } from "../../engine/terrain/terrain";
import { motionOn, motionTime, precipDensityScale } from "../../map/graphicsSettings";
import { canopySnow, rainDensity, precipDensity, precipSlant, precipVisibility, weatherCoverVisibility, WIND_DIR } from "../../map/weatherMath";
import { frontPreview, previewChannels } from "../../map/frontPreview";
import { weatherMapOn } from "../../map/weatherSettings";
import { rgb } from "../../map/modelGeometry";
import { DAY_MIN } from "../../sim/time";
import { climate, TUNING, yearFrac, type WeatherState } from "../../sim/weather";
import { frame, speed } from "../../simClient";
import { MAP_ONLY, PALETTE, TREE_COLORS } from "../../ui/palette";
import { zoomAtMpp } from "../view";
import { townBlend } from "../townEntrance";
import { CLIMATE_SNOW_M, SNOW_TOWN_FAR_M, SNOW_TOWN_NEAR_M } from "../../engine/sky/weather";
import { climateGround, foundingCubeFade, frontLook, snowAtTemp, townShare, townWeather, wetness, type CubeWeather, type TownWeather, type WeatherOverride } from "./townWeather";
import { boltTop } from "../../engine/scene/bolt";
import { incidentBolt, incidentFlash } from "./incident";

// The sky and weather of the game on the engine: the weather cube pair and the noise volumes
// from the cloud worker (map/clouds/cloudData.ts) into the engine's weather textures, the per-frame weather uniform
// (drift of the shadow noise, the town's snow, wet ground and ice), and the cloud volume of the globe views with its
// zoom fade, march cache and lightning (the old cloud layer's decisions, map/clouds/cloudQuality.ts), and the rain or
// snow falling around the eye near the town (as the old precipitation overlay).

// Visual speed of the cloud noise drift relative to the sim wind (the old cloud layer's DRIFT_SCALE).
const DRIFT_SCALE = 0.08;
const FRONT_DETAIL = { low: 0, medium: 1, high: 2 };
const GRIT_COUNT = { low: 720, medium: 1500, high: 2400 };

export interface WeatherOptions {
  now: () => number; // interpolated game minutes shared with the sun
  site: ReadonlySignal<CloudSite | null>;
  weather?: ReadonlySignal<WeatherState | null>;
}

interface Slot {
  k: number; // interval held, NaN when empty
  key: string; // site and size it was built for
  loaded: boolean;
  retryAt: number;
  storms: Float32Array;
  faces: Uint8Array[]; // a CPU copy, for the weather under the camera
}

const emptySlot = (): Slot => ({ k: Number.NaN, key: "", loaded: false, retryAt: Infinity, storms: new Float32Array(0), faces: [] });
const srgb = (hex: string): Vec3 => rgb(hex) as Vec3;

export interface EngineWeather {
  clouds: Clouds;
  precip: Precip;
  snowOnTrees: () => number; // 0..1 at the camera target
  rain: () => number; // mm/h of rain (not snow) falling at the camera target, 0 while the weather is off the map
  override: WeatherOverride; // DEV
}

export function attachWeather(engine: Engine, o: WeatherOptions): EngineWeather {
  const gpu = engine.weather;
  const cubeFade = foundingCubeFade();
  const clouds = new Clouds(engine.device, engine.target, engine.frameU.layout, () => engine.frameU.bindGroup, gpu.detail);
  let orbitalBudget = initialOrbitalBudget();
  engine.onGpu(ms => { if (clouds.pass) orbitalBudget = updateOrbitalBudget(orbitalBudget, ms, performance.now()); });
  const precip = new Precip(engine.device, engine.target, engine.frameU.layout);
  const fireflies = new Fireflies(engine);
  const override: WeatherOverride = {};
  const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const rainColour: Vec3 = [0.82, 0.91, 1];
  const flakeColour = srgb(MAP_ONLY.snowSheet);
  let slots: [Slot, Slot] = [emptySlot(), emptySlot()];
  let cubeMix = 0;
  let cubeClock = Number.NaN;
  let cubeAt = 0;
  let noiseAsked = false;
  let made: MadeMarch | null = null;
  let fade = 0;
  let fadeAt = -1;
  const flashes = new Float32Array(FLASH_MAX * 4);
  let snowOnTrees = 0;
  let rain = 0;
  let cloudOffset: Vec3 = [0, 0, 0];
  let cloudAt = -1;
  let cloudLocal: [number, number, number] | null = null;
  let freeAnchor: { origin: Vec3; east: Vec3; north: Vec3; up: Vec3 } | null = null;
  let urbanBasis: { origin: Vec3; east: Vec3; north: Vec3; up: Vec3; lat: number; lng: number } | null = null;
  // Anchor directly to the town when it is on screen. Free exploration keeps its own fixed
  // tangent plane across normal pans; a jump to another region just creates a new local plane.
  const particleAnchor = (view: CameraView, share: number): PrecipAnchor => {
    let basis: { origin: Vec3; east: Vec3; north: Vec3; up: Vec3 } | null = share > 0 ? urbanBasis : null;
    if (!basis) {
      const { lat, lng } = engine.state;
      const ground = geodeticToEcef(lat, lng, 0);
      if (!freeAnchor || Math.hypot(...sub(ground, freeAnchor.origin)) > 12000) {
        freeAnchor = { origin: ground, ...enuAt(lat, lng) };
      }
      basis = freeAnchor;
    }
    const eye = sub(view.eye, basis.origin);
    return { east: basis.east, north: basis.north, up: basis.up, eye: [dot(eye, basis.east), dot(eye, basis.north), dot(eye, basis.up)] };
  };
  const snowColour = srgb(TREE_COLORS.snow);
  const iceColour = srgb(PALETTE.mapIce);

  // The two cubes stay bound until the blend reaches B, even if the worker misses the interval boundary.
  const fill = (which: 0 | 1, k: number, key: string, site: CloudSite, size: number) => {
    const slot = slots[which];
    slot.k = k;
    slot.key = key;
    slot.loaded = false;
    slot.retryAt = Infinity;
    requestCube(k * REBUILD_MIN, site.seed, site.phase, size).then(
      (res) => {
        // The slot may have been swapped or refilled meanwhile: find the one still waiting for this cube.
        const i = slots.findIndex((s) => s.k === k && s.key === key && !s.loaded);
        if (i < 0 || gpu.cubeSize !== size) return;
        gpu.writeCube(i as 0 | 1, res.faces);
        slots[i].loaded = true;
        slots[i].storms = res.storms.cells.length ? Float32Array.from(res.storms.cells) : new Float32Array(0);
        slots[i].faces = res.faces.map((b) => new Uint8Array(b));
      },
      (e: unknown) => {
        if (slot.k === k && slot.key === key) slot.retryAt = performance.now() + 1000;
        console.warn("cloud cube failed", e);
      },
    );
  };

  const cubes = (t: number, now: number, site: CloudSite, size: number): { ready: boolean; mix: number; storms: Float32Array } => {
    if (gpu.cubeSize !== size) {
      gpu.resizeCubes(size);
      slots = [emptySlot(), emptySlot()];
    }
    if (!noiseAsked) {
      noiseAsked = true;
      requestNoise().then(
        (n) => gpu.writeNoise(n.base, n.detail),
        (e: unknown) => {
          noiseAsked = false;
          console.warn("cloud noise failed", e);
        },
      );
    }
    const { k } = interval(t);
    const key = `${site.seed}:${site.phase}:${size}`;
    const [a, b] = slots;
    if (a.key !== key || Math.abs(t - cubeClock) > 120) {
      fill(0, k, key, site, size);
      fill(1, k + 1, key, site, size);
      cubeMix = 0;
    } else {
      if (now >= a.retryAt) fill(0, a.k, key, site, size);
      if (now >= b.retryAt) fill(1, b.k, key, site, size);
      if (a.loaded && b.loaded) cubeMix = cubeBlend(t, a.k, b.k, cubeMix, now - cubeAt);
    }
    cubeClock = t;
    cubeAt = now;
    if (cubeMix === 1) {
      slots = [b, a];
      gpu.swapCubes();
      fill(1, k + 1, key, site, size);
      cubeMix = 0;
    }
    const [sa, sb] = slots;
    return { ready: sa.loaded && gpu.noiseReady, mix: cubeMix, storms: (cubeMix >= 0.5 ? sb : sa).storms };
  };

  // The cube pair at an ECEF direction (nearest texel, mixed like the shaders), or null before cube A is there.
  const sampleCube = (d: Vec3, mix: number): CubeWeather | null => {
    const [a, b] = slots;
    if (!a.loaded || !a.faces.length) return null;
    const size = gpu.cubeSize;
    const { face, i, j } = dirToTexel(d[1], d[2], d[0], size);
    const at = (sl: Slot, c: number) => sl.faces[face][(j * size + i) * 4 + c] / 255;
    const v = (c: number) => (b.loaded && b.faces.length && mix > 0 ? at(a, c) * (1 - mix) + at(b, c) * mix : at(a, c));
    return { cover: v(0), precip: v(2), temp: v(3) * 80 - 40 };
  };

  // Falling precipitation blends by distance from town. Snow on the trees follows the same temperature band as the ground.
  const weatherAtTarget = (tw: TownWeather | null, up: Vec3, k: number, snowTown: number, townTemp: number | null, mix: number) => {
    const s = engine.state;
    const c = sampleCube(up, mix);
    const local = c && climateGround(c, s.h / EXAGGERATION, TUNING.precipMax);
    if (!local) return tw ? { precip: tw.precip, snowing: tw.snowing, treeSnow: canopySnow(tw.snowpack) } : null;
    if (!tw) return { precip: local.precip, snowing: local.snowing, treeSnow: canopySnow(local.snow * CLIMATE_SNOW_M) };
    return {
      precip: local.precip + (tw.precip - local.precip) * k,
      snowing: k > 0.5 ? tw.snowing : local.snowing,
      treeSnow: canopySnow(snowAtTemp(tw.snowpack, local.snow * CLIMATE_SNOW_M, local.temp, townTemp, snowTown)),
    };
  };

  // A zoom jump (wheel tick, double click, fly-to) must not blink the deck: the fade follows its target.
  const easeFade = (target: number, now: number): number => {
    if (fadeAt < 0) fade = target;
    else {
      const dt = Math.min(Math.max(now - fadeAt, 0), 100);
      fade += (target - fade) * (1 - Math.exp(-dt / FADE_TAU_MS));
      if (Math.abs(target - fade) < 0.002) fade = target;
    }
    fadeAt = now;
    return fade;
  };

  // Lightning of this moment from the real-time schedule, only where it can be seen: on the camera's side of the
  // planet and not in full daylight.
  const strikes = (storms: Float32Array, cam: Vec3, sun: Vec3): number =>
    activeFlashes(storms, Math.min(STORM_MAX, storms.length / 4), Date.now() / 1000, flashes, (x, y, z) => {
      if (sun[0] * x + sun[1] * y + sun[2] * z > 0.3) return false;
      return cam[0] * x + cam[1] * y + cam[2] * z > 0.85;
    });

  const update = (view: CameraView) => {
    const now = performance.now();
    const t = o.now();
    const site = o.site.peek();
    const zoom = zoomAtMpp(engine.metersPerPixel());
    const quality = cloudQuality.peek(); // WebGPU always renders to rgba16float: no step down
    // The cubes are kept whenever there is a site: the ground's climate needs them even with the clouds off.
    const c = site ? cubes(t, now, site, CUBE_SIZE[quality]) : null;
    const entrance = townBlend();
    const cubeOpacity = cubeFade(now, !!c?.ready, entrance);
    const cloudOpacityHere = cloudsOn.peek() ? cubeOpacity : 0;
    // The local weather already fades with the town. Introduce only the
    // remaining difference from the distant climate as textures arrive.
    const climateShare = entrance > 0 ? cubeOpacity / entrance : 0;
    const ph = driftPhases(t / DAY_MIN);
    const weather = o.weather?.peek();
    const preview = import.meta.env.DEV ? frontPreview.peek() : null;
    const channels: WeatherOverride = preview ? previewChannels(preview, now) : override;
    const own = townWeather(weather, channels);
    const townSite = weather?.site;
    const townTemp = townSite ? climate(townSite.lat, townSite.elev, yearFrac(t, townSite.phase), townSite.biome).mean : null;
    const shown = weatherMapOn.peek();
    const tw = shown ? own : null;
    const tf = frame.peek();
    let town = null;
    let origin: Vec3 | null = null;
    if (tf) {
      const [lng0, lat0] = tf.toLngLat(0, 0);
      if (!urbanBasis || urbanBasis.lat !== lat0 || urbanBasis.lng !== lng0) {
        urbanBasis = { lat: lat0, lng: lng0, origin: geodeticToEcef(lat0, lng0, 0), ...enuAt(lat0, lng0) };
      }
      origin = urbanBasis.origin;
      town = { eye: sub(view.eye, origin), east: urbanBasis.east, north: urbanBasis.north };
    } else urbanBasis = null;
    const sunE = engine.light(engine.state).sun;
    const ground = geodeticToEcef(engine.state.lat, engine.state.lng, 0);
    const dist = origin ? Math.hypot(ground[0] - origin[0], ground[1] - origin[1], ground[2] - origin[2]) : 0;
    const share = townShare(dist);
    const snowTown = 1 - smoothstep(SNOW_TOWN_NEAR_M, SNOW_TOWN_FAR_M, dist);
    const nearFade = weatherCoverVisibility(zoom);
    // Once the weather cube is ready, ground snow/climate cover stays visible at every zoom (town to globe).
    const groundFade = shown ? Math.max(cubeOpacity, nearFade * entrance) : 0;
    const moving = !reducedMotion?.matches && motionOn.peek();
    // A paused clock can land on the crest of a pulse. Don't hold a flash on screen.
    const flashesOn = moving && (speed.peek() > 0 || channels.flash !== undefined || incidentFlash() > 0);
    const front = shown ? frontLook(weather, channels, t, share * nearFade * entrance, cloudsOn.peek(), flashesOn, incidentFlash()) : null;
    const up = normalize(ground);
    const sunHeight = dot(sunE, up);
    const here = weatherAtTarget(own, up, 1 - (1 - share) * climateShare, 1 - (1 - snowTown) * climateShare, townTemp, c?.mix ?? 0);
    const rainRate = shown && here && !here.snowing ? here.precip : 0;
    rain = rainRate * entrance;
    const drops = rainDensity(rainRate) * entrance;
    const localRain = drops * nearFade;
    const bolt = front?.flash ? incidentBolt() : null;
    let strike;
    if (bolt) {
      // Match the endpoints in boltVs. Subtract the eye before rounding to GPU precision.
      const { east, north, up } = bolt.axes;
      const base = madd(sub(bolt.origin, view.eye), up, bolt.height * 0.96);
      const [x, y, z] = boltTop(bolt.seed);
      strike = { base, top: madd(madd(madd(base, east, x), north, y), up, z) };
    }
    // The local simulated weather drives the common cloud field; ease weather-tick
    // transitions and integrate actual wind in world metres per visual second.
    const dt = cloudAt < 0 ? 0 : (now - cloudAt) / 1000;
    cloudAt = now;
    const windBasis = urbanBasis ?? enuAt(engine.state.lat, engine.state.lng);
    const frontalWind = smoothstep(0, 0.45, Math.max(front?.dust ?? 0, front?.thunder ?? 0));
    const dir = front ? WIND_DIR.map((v, i) => v + (front.wind[i] - v) * frontalWind) : WIND_DIR;
    const windMps = 4 + (Math.min(25, Math.max(1, own?.wind ?? 4)) - 4) * entrance;
    const cloudVelocity = madd(madd([0, 0, 0], windBasis.east, dir[0] * windMps), windBasis.north, dir[1] * windMps);
    cloudOffset = advectClouds(cloudOffset, cloudVelocity, dt, moving);
    const offset = channels.cloudTime === undefined ? cloudOffset : cloudVelocity.map(v => v * channels.cloudTime!) as Vec3;
    const previewCloud = channels.cloudCover !== undefined || channels.cloudType !== undefined;
    const cloudRain = Math.min(1, Math.max((own?.precip ?? 0) / TUNING.precipMax, front?.thunder ?? 0));
    const cloudCover = Math.max(weather?.now.cloud ?? 0, (front?.thunder ?? 0) * 0.96, cloudRain * 0.9);
    const target: [number, number, number] = [
      cloudCover, cloudType(townTemp ?? 12, cloudRain, townSite?.lat ?? engine.state.lat), cloudRain,
    ];
    if (!cloudLocal || !weather || previewCloud) cloudLocal = target;
    else cloudLocal = cloudLocal.map((v, i) => v + (target[i] - v) * (1 - Math.exp(-Math.min(dt, 0.15) / 2))) as [number, number, number];
    const visualCloud = previewCloud || weather ? [
      channels.cloudCover ?? cloudLocal[0], channels.cloudType ?? cloudLocal[1], cloudLocal[2], previewCloud ? 1 : 0,
    ] as [number, number, number, number] : undefined;
    const f = easeFade(cloudOpacityHere > 0 ? cloudOpacity(zoom) : 0, now);
    gpu.write({
      orbitalFade: f > MIN_OPACITY ? f : 0,
      cloudOffset: offset.map(v => v / CLOUD_TILE_M) as Vec3,
      cloudLocal: visualCloud,
      strike,
      rain: cloudsOn.peek() ? localRain : 0,
      impacts: moving ? localRain : 0,
      rainWind: localRain ? WIND_DIR : undefined,
      weights: [ph[0].w, ph[1].w],
      ages: [ph[0].tau, ph[1].tau],
      offsets: [ph[0].off, ph[1].off],
      mix: c?.mix ?? 0,
      shadows: cloudOpacityHere,
      wind: [TUNING.windDeg * DRIFT_SCALE, TUNING.tradeDeg * DRIFT_SCALE, TUNING.layerDays],
      days: t / DAY_MIN,
      shadowDrift: DRIFT_DEG,
      snow: tw ? tw.snowpack : 0,
      townTemp,
      wet: tw ? wetness(tw.precip, tw.snowing, tw.soil) : 0,
      ice: tw?.ice ?? 0,
      climate: groundFade > 0 ? cubeOpacity / groundFade : 0,
      town,
      groundFade,
      snowColour,
      iceColour,
      front,
      frontTime: (front || localRain) && moving ? motionTime() : 0,
      frontDetail: gpu.noiseReady ? FRONT_DETAIL[quality] : -1,
    });

    snowOnTrees = shown ? (here?.treeSnow ?? 0) * entrance : 0;

    const localTemp = weather?.now.temp ?? townTemp ?? -10;
    const warmth = Math.max(0, Math.min(1, (localTemp - 7) / 9));
    const twilight = Math.max(0, Math.min(1, (-sunHeight - 0.035) / 0.145));
    fireflies.visibility = moving && shown && share > 0.5 && (here?.precip ?? 0) < 0.03 &&
        (snowOnTrees < 0.03) && (front?.dust ?? 0) < 0.04 && (front?.thunder ?? 0) < 0.04
      ? twilight * warmth * (1 - 0.85 * Math.abs(front?.fog ?? 0)) * entrance
      : 0;

    // Rain and snow where the camera looks, at town scale.
    const falling = shown && here && moving ? here : null;
    const density = falling?.snowing ? Math.sqrt(precipDensity(falling.precip)) * entrance : drops;
    const hail = (front?.hail ?? 0) > 0.03;
    const freezingRain = (front?.freezingRain ?? 0) > 0.03;
    const grit = moving && front ? front.dust * precipVisibility(zoom) : 0;
    const precipScale = precipDensityScale.peek();
    if (front && grit > 0.02 && precipScale > 0) {
      const day = Math.min(1, Math.max(0, (sunHeight + 0.12) / 0.32));
      // Reuse the precipitation draw. Grit travels horizontally and lifts in gusts.
      precip.look = {
        count: GRIT_COUNT[quality] * (0.32 + 0.68 * grit) * precipScale,
        anchor: particleAnchor(view, share),
        snow: false, dust: true,
        opacity: 0.64 * grit,
        drift: front.wind,
        colour: front.tint.map((v) => (v * 0.75 + 0.33) * (0.22 + 0.78 * day)) as Vec3,
        time: channels.particleTime ?? motionTime(),
      };
    } else if (falling && density * precipVisibility(zoom) > 0.01 && precipScale > 0) {
      const slant = precipSlant(own?.wind ?? 2) * (falling.snowing ? 0.5 : 1);
      const dir = front?.wind ?? WIND_DIR;
      const daylight = Math.min(1, Math.max(0, (sunHeight + 0.12) / 0.32));
      const colour = (hail ? [0.91, 0.96, 1] : freezingRain ? [0.71, 0.85, 1] : falling.snowing ? flakeColour : rainColour).map((c) => c * (0.35 + 0.65 * daylight)) as Vec3;
      precip.look = {
        count: (falling.snowing ? PRECIP_MAX : RAIN_MAX) * density * precipScale,
        anchor: particleAnchor(view, share),
        snow: falling.snowing && !hail && !freezingRain,
        hail,
        opacity: (falling.snowing ? 0.8 * (0.35 + 0.65 * density) : 0.64 + 0.21 * density) * precipVisibility(zoom),
        drift: [dir[0] * slant, dir[1] * slant],
        colour,
        time: channels.particleTime ?? motionTime(),
      };
    } else precip.look = null;

    // The cloud volume: far globe views only.
    if (!c || !cloudOpacityHere || f <= MIN_OPACITY) {
      clouds.pass = null;
      made = null;
      clouds.forget();
      return;
    }
    const preset = PRESETS[quality];
    const sun: Vec3 = [sunE[1], sunE[2], sunE[0]];
    const cam: Vec3 = [view.eye[1] / WGS84_A, view.eye[2] / WGS84_B, view.eye[0] / WGS84_A];
    const flashCount = moving ? strikes(c.storms, cam, sun) : 0;
    const scale = orbitalScale(engine.canvas.width, engine.canvas.height, quality, orbitalBudget.factor);
    const size = targetSize(engine.canvas.width, engine.canvas.height, scale);
    const key = {
      matrix: [...view.viewProj, ...view.eye],
      width: size.width,
      height: size.height,
      clock: t,
      appearance: previewCloud || channels.cloudTime !== undefined ? [channels.cloudCover, channels.cloudType, channels.cloudTime, cloudRain].join("/") : undefined,
      mix: Math.round(c.mix * 32) / 32,
      version: gpu.version,
      quality,
      generation: 0,
      flash: flashCount > 0,
    };
    // Reproject on every camera/weather change; at globe pixel footprints even a
    // 25 m/s wind travels less than a pixel in 600 ms, so a stationary view can
    // reuse the coarse image briefly. Local sky and shadows are never cached.
    const march = needsMarch(made, key, flashCount > 0, now) || (moving && !!made && now - made.at >= 600);
    if (march) made = { ...key, matrix: Float64Array.from(key.matrix), at: now };
    clouds.pass = {
      rBase: 1 + (700 * GLOBE_EXAGGERATION) / WGS84_A,
      rTop: 1 + (CLOUD_TOP_M * GLOBE_EXAGGERATION) / WGS84_A,
      fade: f * cloudOpacityHere,
      steps: preset.steps,
      lightSteps: preset.lightSteps,
      detail: preset.detail,
      scale,
      flashes,
      flashCount,
      march,
    };
  };

  // The uniform writer goes first, so the cloud pass it decides is there for the clouds' own update.
  engine.drawables.push({ update, draw: () => {} }, precip, fireflies, clouds);
  if (import.meta.env.DEV) Object.assign(window, { engineWeather: { override, clouds, precip, info: () => ({ slots: slots.map((s) => ({ k: s.k, loaded: s.loaded })), fade, marches: clouds.marches, orbitalBudget: orbitalBudget.factor }) } });
  return { clouds, precip, override, snowOnTrees: () => snowOnTrees, rain: () => rain };
}
