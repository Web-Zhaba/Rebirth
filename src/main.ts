import { render, h } from "preact";
import { computed, effect } from "@preact/signals";
import { attachArticles } from "./map/articles";
import { attachExcavation } from "./map/excavation";
import { attachPlaceTool } from "./map/placeTool";
import { attachStrokeTool } from "./map/strokeTool";
import { attachRevealTool } from "./map/revealTool";
import { attachRoadTool } from "./map/roadTool";
import { attachLandTool } from "./map/landTool";
import { previewClock, previewNow, previewWeather } from "./map/seasonPreview";
import * as simClient from "./simClient";
import { buildings, city, frame, state, gameClock, gameMinPerSec, gameNow, lifeTrips, load, loaded, loadFailure, roads, setSpeed, speed } from "./simClient";
import type { Speed } from "./sim/clock";
import { platform } from "./platform";
import { soundMutedByPlatform, soundPaused } from "./ui/sound";
import { tryMountEngineView } from "./view/engine/mount";
import type { View } from "./view/view";
import { TOWN_START_MPP } from "./view/scale";
import { foundingHandoffPending } from "./view/foundingScene";
import { enterTown } from "./view/townEntrance";
import { displayedRests } from "./view/workSpots";
import { attachArticleMarkers } from "./view/layers/articleMarkers";
import { attachBadges } from "./view/layers/badges";
import { attachBuildingPick } from "./view/layers/buildings";
import { attachServiceReach } from "./view/layers/reach";
import { attachSitePick } from "./view/layers/ruins";
import { attachClearingPick } from "./view/layers/land";
import { App } from "./ui/App";
import { followResidentById } from "./ui/follow";
import { lang } from "./i18n";
import { LANDMARK_LABELS } from "./ui/semanticModel";

document.documentElement.lang = lang;
const mapRoot = document.getElementById("map")!;
const uiRoot = document.getElementById("ui")!;
mapRoot.setAttribute("aria-label", LANDMARK_LABELS.map);
uiRoot.setAttribute("aria-label", LANDMARK_LABELS.interface);

// In dev the URL hash keeps the camera across reloads; it wins over the saved city.
// Read it before creating the map, which writes its own hash on construction.
const hasHash = import.meta.env.DEV && location.hash.length > 1;
// The portal's own pauses (its ads and overlays) stop the clock and the sound, then give back the speed the player had.
let speedBeforePause: Speed | null = null;
let graphicsUnavailable = false;
const blockGameKey = (event: KeyboardEvent) => {
  if (event.key === "Tab") return;
  event.preventDefault();
  event.stopImmediatePropagation();
};
platform.listen({
  pause(muteAudio = true) {
    if (speedBeforePause === null) {
      speedBeforePause = speed.peek();
      setSpeed(0);
    }
    if (muteAudio) soundPaused.value = true;
  },
  resume() {
    if (graphicsUnavailable) return; // the loss screen is terminal until a document reload
    if (speedBeforePause !== null) {
      setSpeed(speedBeforePause);
      speedBeforePause = null;
    }
    soundPaused.value = false;
  },
  blockInput(blocked) {
    mapRoot.inert = blocked;
    uiRoot.inert = blocked;
    if (blocked) window.addEventListener("keydown", blockGameKey, true);
    else window.removeEventListener("keydown", blockGameKey, true);
  },
  muteAudio(muted) {
    soundMutedByPlatform.value = muted;
  },
});
attachExcavation();
attachArticles();
// The map's clock and weather: the game's, or another season's while the admin panel previews one (seasonPreview.ts).
const mapClock = previewClock(gameClock);
const sunLight = { clock: mapClock, now: previewNow(gameNow), phase: computed(() => state.value?.weather?.site?.phase ?? null) };
const cloudSite = computed(() => {
  const w = state.value?.weather?.site;
  return w ? { seed: w.seed, phase: w.phase } : null;
});
const weatherNow = previewWeather(computed(() => state.value?.weather ?? null));
// The map: the own WebGPU engine (src/view/engine). Without WebGPU it shows why instead, and the game does not start.
const engineMount = await tryMountEngineView({
  container: "map",
  light: { ...sunLight, lng: computed(() => city.value?.lng ?? 0) },
  weather: weatherNow,
  cloudSite,
  debug3dModels: import.meta.env.DEV && localStorage.getItem("debug3dModels") === "1",
  life: { trips: lifeTrips, rests: displayedRests, gameMinutes: gameClock, gameMinPerSec, frame, roads, onWalker: followResidentById },
  ...(import.meta.env.DEV && { fp: { frame, buildings, roads } }),
});
if (engineMount) {
  start(engineMount.view);
  void engineMount.engine.device.lost.then(() => {
    graphicsUnavailable = true;
    simClient.suspendForGraphicsLoss();
    soundPaused.value = true;
  });
}
// Without the engine the page explains why; the portal still has to drop its loader to show that.
else platform.ready();

function start(view: View): void {
  // Picking what is on the map: clearings and old buildings first, so a building under the same click wins.
  attachClearingPick(view);
  attachSitePick(view);
  attachBuildingPick(view);
  attachBadges(view); // HTML badges above the buildings that need a look
  attachArticleMarkers(view); // the notebook's Wikipedia entries where they belong
  attachServiceReach(); // what a service reaches, and its coverage overlay while one is selected
  attachRoadTool(view);
  attachLandTool(view);
  attachPlaceTool(view);
  attachStrokeTool(view);
  if (import.meta.env.DEV) attachRevealTool(view); // admin-only; production has no admin panel
  let centred = false;
  effect(() => {
    const c = city.value;
    if (c && !centred) {
      centred = true;
      if (foundingHandoffPending.peek()) {
        enterTown(view, [c.lng, c.lat]);
      } else if (!hasHash) {
        view.jumpTo({ center: [c.lng, c.lat], mpp: TOWN_START_MPP });
      }
    }
  });
  effect(() => {
    if (simClient.foundFailed.value) foundingHandoffPending.value = false;
  });

  render(h(App, { view }), document.getElementById("ui")!);
  let ready = false;
  load();
  effect(() => {
    if (!ready && (loaded.value || loadFailure.value)) {
      ready = true;
      platform.ready();
    }
  });
  // The clock running is what the portal counts as play: a paused town (by the player or the portal) is not.
  const playing = computed(() => loaded.value && !loadFailure.value && speed.value > 0
    && (import.meta.env.VITE_PLATFORM !== "gamemonetize" || city.value !== null));
  effect(() => platform.gameplay(playing.value));

  // Handles for poking at the map and the sim from devtools during development. Use these instead of importing
  // simClient again: a second module instance would start a second worker writing the same save.
  if (import.meta.env.DEV) {
    Object.assign(window, { simClient, __engine: engineMount });
  }
}
