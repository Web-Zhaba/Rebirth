import { createCameraControl } from "../../engine/camera/controller";
import { Engine } from "../../engine/engine";
import { createGeoModels } from "../../engine/scene/geoModels";
import { WebGpuUnavailable } from "../../engine/gpu/device";
import type { CameraControl } from "../../engine/camera/cameraControl";
import type { ReadonlySignal } from "@preact/signals";
import { defaultLight, SUN_INTENSITY } from "../../engine/engine";
import { sunDirection } from "../../sim/weather";
import type { View } from "../view";
import type { WeatherState } from "../../sim/weather";
import { attachToolContext } from "./context";
import { attachGameLabels } from "./gameLabels";
import { attachGameLayers } from "./gameLayers";
import { attachFields } from "./fields";
import { attachForest } from "./forest";
import { attachLife, type LifeOptions } from "./life";
import { attachModels } from "./models";
import { attachPlaceLabels } from "./placeLabels";
import { attachStatsHud } from "./statsHud";
import { attachSmoke } from "./smoke";
import { attachWeather } from "./weather";
import type { CloudSite } from "../../map/clouds/settings";
import { attachControls, credits } from "./controls";
import { createEngineView } from "./view";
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
}

export interface EngineMount {
  view: View;
  engine: Engine;
  camera: CameraControl;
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
    engine.light = (s) => {
      const phase = light.phase.peek();
      if (phase === null) return defaultLight(s);
      // sim/weather's sun vector is in ECEF axes (x to 0°E 0°N, y to 90°E, z north) with noon over Greenwich. The game
      // clock is the town's own time (night and day follow sim/clock.ts daylight by its hour), so the sun is turned to
      // stand over the town's meridian at the clock's noon.
      const [x, y, z] = sunDirection(clock, phase);
      const a = (light.lng.peek() * Math.PI) / 180;
      return { sun: [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z], intensity: SUN_INTENSITY };
    };
  }
  const camera = createCameraControl(engine);
  const view = createEngineView(engine, camera, container);
  if (import.meta.env.DEV) keepCameraInHash(engine, view, camera);
  const town = attachModels(engine, { light: o.light, debug: o.debug3dModels });
  const wonders = (Object.keys(WONDERS) as WonderId[]).map((id) => ({ ...WONDERS[id], mesh: wonderModel(id) }));
  engine.drawables.push(createGeoModels(engine, wonders));
  if (o.life) attachLife(engine, view, town, o.life);
  attachGameLayers(engine);
  attachToolContext(engine);
  const weather = light && o.cloudSite ? attachWeather(engine, { now: () => clock, site: o.cloudSite, weather: o.weather }) : null;
  attachFields(engine, { clock: o.light?.clock });
  const forest = attachForest(engine, { clock: o.light?.clock, weather: o.weather, snow: weather?.snowOnTrees });
  attachSmoke(engine, { clock: o.light?.clock, weather: o.weather });
  attachPlaceLabels(engine, container);
  attachGameLabels(engine, container);
  attachControls(engine, camera, container);
  container.append(credits());
  attachStatsHud(engine, container, forest);
  engine.start();
  return { view, engine, camera };
}

// DEV: the camera in the URL hash (#zoom/lat/lng/heading/pitch, the old map's format), so a reload keeps the view.
function keepCameraInHash(engine: Engine, view: View, camera: CameraControl): void {
  const [zoom, lat, lng, heading, pitch] = location.hash.slice(1).split("/").map(Number);
  if ([zoom, lat, lng].every(Number.isFinite)) view.jumpTo({ center: [lng, lat], mpp: mppAtZoom(zoom), heading: heading || 0, pitch: pitch || 0 });
  camera.on("moveend", () => {
    const s = engine.state;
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
