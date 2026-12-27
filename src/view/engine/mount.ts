import { createCameraControl } from "../../engine/camera/controller";
import { Engine } from "../../engine/engine";
import { madd, normalize, sub } from "../../engine/geo/ellipsoid";
import { advanceTownEntrance, townBlend } from "../townEntrance";
import { createGeoModels } from "../../engine/scene/geoModels";
import { WebGpuUnavailable } from "../../engine/gpu/device";
import type { CameraControl } from "../../engine/camera/cameraControl";
import type { ReadonlySignal } from "@preact/signals";
import { defaultLight, SUN_INTENSITY } from "../../engine/engine";
import { celestialAt, gameEphemerisDate } from "../../engine/sky/astronomy";
import { DAY_MIN, START_MINUTE_OF_DAY, YEAR_MIN } from "../../sim/time";
import type { View, FirstPersonApi } from "../view";
import type { WeatherState } from "../../sim/weather";
import { attachToolContext } from "./context";
import { attachGameLabels } from "./gameLabels";
import { attachGameLayers } from "./gameLayers";
import { attachFields } from "./fields";
import { attachForest } from "./forest";
import { createFirstPerson, type FirstPersonDeps } from "./firstPerson";
import { createResidentCamera } from "./residentCamera";
import { buildings, gameNow, state } from "../../simClient";
import { attachLife, type LifeOptions } from "./life";
import { attachCaravans } from "./caravans";
import { attachFoundingScene } from "./foundingScene";
import { attachModels } from "./models";
import { attachPlaceLabels } from "./placeLabels";
import { attachStatsHud } from "./statsHud";
import { attachSmoke } from "./smoke";
import { attachIncident } from "./incident";
import { attachWeather } from "./weather";
import type { CloudSite } from "../../map/clouds/settings";
import { attachControls, credits } from "./controls";
import { createEngineView } from "./view";
import { ruinWallPieces } from "../layers/ruins";
import { ruinsAutoShown, ruinsShown } from "../ruinsShown";
import { mppAtZoom, zoomAtMpp } from "../view";
import { L } from "../../i18n";
import { antialias, shadowQuality } from "../../map/graphicsSettings";
import { wonderModel } from "../../map/wonderModels";
import { WONDERS, type WonderId } from "../../world/wonders";

export interface EngineMountOptions {
  container: string; // element id
  // The sun of the game clock (the map's clock: another season's while the admin panel previews one). Before a town
  // exists there is no climate phase and the engine keeps its fixed mid-morning sun. `now` reads that clock at this
  // instant (between the sim's snapshots), so the sun moves on every frame rather than with each snapshot.
  light?: { clock: ReadonlySignal<number>; now?: () => number; phase: ReadonlySignal<number | null>; lng: ReadonlySignal<number> };
  weather?: ReadonlySignal<WeatherState | null>; // the town's weather: snow, wet ground, ice, rain, smoke
  cloudSite?: ReadonlySignal<CloudSite | null>; // the weather site the clouds are drawn for (seed and phase)
  debug3dModels?: boolean;
  life?: LifeOptions; // walkers, carts and the evening glows
  fp?: FirstPersonDeps; // walkable first-person camera
}

export interface EngineMount {
  view: View;
  engine: Engine;
  camera: CameraControl;
  residentCamera: ReturnType<typeof createResidentCamera> | null;
}

// Builds the engine in a full-size canvas inside the container and returns the View the game talks to. Rejects when
// WebGPU is not available (WebGpuUnavailable); the canvas is removed again then.
export async function mountEngineView(o: EngineMountOptions): Promise<EngineMount> {
  const container = document.getElementById(o.container)!;
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;outline:none";
  container.prepend(canvas);
  let engine: Engine;
  try {
    engine = await Engine.create(canvas, antialias.peek());
  } catch (e) {
    canvas.remove();
    throw e;
  }
  shadowQuality.subscribe((q) => (engine.shadow.quality = q));
  const light = o.light;
  engine.onBeforeFrame(advanceTownEntrance);
  // The sun and weather share one eased sample per frame. Explicit jumps (loads and season previews) take effect at once.
  let clock = 0;
  let clockAt: number | null = null;
  if (light) {
    engine.onBeforeFrame((now) => {
      const target = light.now?.() ?? light.clock.peek();
      if (clockAt === null || Math.abs(target - clock) > 120) clock = target;
      else clock += (target - clock) * (1 - Math.exp(-(now - clockAt) / 250));
      clockAt = now;
    });
    let cached: ReturnType<typeof celestialAt> | undefined;
    let sampleClock = NaN;
    let samplePhase = NaN;
    let sampleLng = NaN;
    engine.light = (s) => {
      const phase = light.phase.peek();
      if (phase === null) return defaultLight(s);
      const lng = light.lng.peek();
      if (!cached || sampleClock !== clock || samplePhase !== phase || sampleLng !== lng) {
        sampleClock = clock;
        samplePhase = phase;
        sampleLng = lng;
        const total = clock + START_MINUTE_OF_DAY;
        // The compressed date controls the orbit. Keep noon on the settlement's meridian, regardless of latitude.
        cached = celestialAt(gameEphemerisDate(total, YEAR_MIN, phase), { lng, minuteOfDay: total % DAY_MIN });
      }
      const blend = townBlend();
      if (blend < 1) {
        const from = defaultLight(s).sun;
        const sun = normalize(madd(from, sub(cached.sun, from), blend));
        return { sun, intensity: SUN_INTENSITY, sky: { ...cached, sun } };
      }
      return { sun: cached.sun, intensity: SUN_INTENSITY, sky: cached };
    };
  }
  const camera = createCameraControl(engine);
  let firstPerson: FirstPersonApi | undefined;
  let lifeRef: ReturnType<typeof attachLife> | undefined;
  const view = createEngineView(engine, camera, container, () => firstPerson, (id) => lifeRef?.activeWalk(id) ?? null);
  if (import.meta.env.DEV) keepCameraInHash(engine, view, camera);
  const town = attachModels(engine, { light: o.light, debug: o.debug3dModels });
  if (!o.debug3dModels) attachFoundingScene(engine, town);
  if (!o.debug3dModels) attachCaravans(engine, town);
  const wonders = (Object.keys(WONDERS) as WonderId[]).map((id) => ({ ...WONDERS[id], mesh: wonderModel(id) }));
  engine.drawables.push(createGeoModels(engine, wonders));
  const life = o.life && attachLife(engine, view, town, { buildings, ...o.life, hunters: () => { const s = state.peek(); return { poses: s?.hunters, tick: s?.gameMinutes, clock: gameNow() }; }, fieldPatches: () => state.peek()?.fieldPatches }, o.weather);
  lifeRef = life;
  const residentCamera = life ? createResidentCamera(engine.state, life, camera) : null;
  if (residentCamera) engine.onBeforeFrame(residentCamera.update);
  attachGameLayers(engine);
  attachToolContext(engine);
  const weather = light && o.cloudSite ? attachWeather(engine, { now: () => clock, site: o.cloudSite, weather: o.weather }) : null;
  attachFields(engine, { clock: o.light?.clock });
  const incidentAnchor = attachIncident(engine, o.weather);
  type AnchorPin = ReturnType<typeof incidentAnchor>[number] | ReturnType<NonNullable<typeof life>["forestryPins"]>[number];
  const emptyPins: readonly AnchorPin[] = [];
  let lastIncidentPins: readonly AnchorPin[] | null = null;
  let lastForestryPins: readonly AnchorPin[] | null = null;
  let mergedPins: readonly AnchorPin[] = emptyPins;
  const anchor = () => {
    const a = incidentAnchor();
    const b = life ? life.forestryPins() : emptyPins;
    if (a === lastIncidentPins && b === lastForestryPins) return mergedPins;
    lastIncidentPins = a;
    lastForestryPins = b;
    if (!b.length) mergedPins = a;
    else if (!a.length) mergedPins = b;
    else mergedPins = [...a, ...b].sort((p, q) => p.kind - q.kind || p.x - q.x || p.y - q.y);
    return mergedPins;
  };
  const forest = attachForest(engine, { clock: o.light?.clock, weather: o.weather, snow: weather?.snowOnTrees, anchor, clearSpots: life ? () => life.forestryClears() : undefined });
  if (import.meta.env.DEV && life && o.fp) {
    firstPerson = createFirstPerson(engine, camera, life, {
      ...o.fp,
      ruins: ruinWallPieces,
      ruinsVisible: () => ruinsShown.peek() || ruinsAutoShown.peek(),
      nearbyTrees: (lat, lng, r) => forest.nearbyTrees(lat, lng, r),
      pickTree: (s, range) => forest.pickNearbyTree(s, range),
    });
  }
  attachSmoke(engine, { clock: o.light?.clock, weather: o.weather });
  attachPlaceLabels(engine, container);
  attachGameLabels(engine, container);
  attachControls(engine, camera, container);
  container.append(credits());
  attachStatsHud(engine, container, forest);
  engine.start();
  return { view, engine, camera, residentCamera };
}

// DEV: the camera in the URL hash (#zoom/lat/lng/heading/pitch, the old map's format), so a reload keeps the view.
function keepCameraInHash(engine: Engine, view: View, camera: CameraControl): void {
  const [zoom, lat, lng, heading, pitch] = location.hash.slice(1).split("/").map(Number);
  if ([zoom, lat, lng].every(Number.isFinite)) view.jumpTo({ center: [lng, lat], mpp: mppAtZoom(zoom), heading: heading || 0, pitch: pitch || 0 });
  camera.on("moveend", () => {
    const s = engine.state;
    if (s.eyeAnchor) return;
    const zoomNow = zoomAtMpp(engine.metersPerPixel());
    history.replaceState(history.state, "", `#${zoomNow.toFixed(2)}/${s.lat.toFixed(5)}/${s.lng.toFixed(5)}/${s.heading.toFixed(1)}/${s.pitch.toFixed(0)}`);
  });
}

// The engine's view, or null when it cannot start: then a screen in place of the game says why (the game needs WebGPU)
// and the error goes to the log.
export async function tryMountEngineView(o: EngineMountOptions): Promise<EngineMount | null> {
  try {
    return await mountEngineView(o);
  } catch (e) {
    console.error("[engine] cannot start:", e);
    const box = document.createElement("div");
    box.setAttribute("role", "alert");
    box.className = "engine-unsupported";
    const title = document.createElement("h1");
    const text = document.createElement("p");
    if (e instanceof WebGpuUnavailable) {
      title.textContent = L("Браузер не поддерживает WebGPU", "This browser does not support WebGPU");
      text.textContent = L("Карта игры рисуется через WebGPU. Откройте игру в свежем Chrome, Edge или Safari.", "The game map is drawn with WebGPU. Open the game in an up-to-date Chrome, Edge or Safari.");
    } else {
      title.textContent = L("Не удалось запустить карту", "Could not start the map");
      text.textContent = L("Видеокарта не смогла запустить карту игры. Обновите браузер или драйвер видеокарты и перезагрузите страницу.", "The graphics card could not start the game map. Update your browser or graphics driver and reload the page.");
    }
    box.append(title, text);
    document.body.append(box);
    return null;
  }
}
