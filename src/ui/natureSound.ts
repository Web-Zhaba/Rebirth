import { effect, signal } from "@preact/signals";
import type { Weather } from "../sim/weather";
import type { LngLat, View } from "../view/view";
import { makeFrame } from "../world/frame";
import { sampleSoundscape, type Soundscape } from "../world/soundscape";
import { FAR_MPP, natureLevels, QUIET } from "./natureModel";
import { createNaturePlayer } from "./naturePlayer";
import { createChannelVolume, soundMutedByPlatform, soundPaused, soundVolume } from "./sound";

const KEY = "rebirth.natureSound";
const VOL_KEY = "rebirth.natureSoundVolume";
const channelVol = createChannelVolume(VOL_KEY);
export const natureSoundVolume = channelVol.level;
export const setNatureSoundVolume = channelVol.set;
export const natureSoundOn = signal(false);
try {
  natureSoundOn.value = localStorage.getItem(KEY) === "1";
} catch { /* private browsing */ }

export function setNatureSound(on: boolean) {
  natureSoundOn.value = on;
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* session only */ }
}

interface Climate { gameMinutes: number; weather: { now: Weather } }

// Only poll while enabled. Reuse a sample across small camera movements, and
// discard old requests when flying to another location or closing the game.
export function attachNatureSound(view: View, climate: () => Climate | null) {
  return effect(() => {
    if (!natureSoundOn.value) return;
    let ctx: AudioContext | undefined;
    let player: ReturnType<typeof createNaturePlayer> | undefined;
    let anchor: LngLat | undefined;
    let site: Soundscape | undefined;
    let retryAt = 0;
    let timer: ReturnType<typeof setInterval> | undefined;

    function tick() {
      if (!player || !ctx) return;
      const muted = document.hidden || soundMutedByPlatform.peek() || soundPaused.peek() || !soundVolume.peek() || !natureSoundVolume.peek();
      const mpp = view.metersPerPixel();
      if (muted || mpp >= FAR_MPP || ctx.state !== "running") {
        player.update(QUIET, muted ? 0 : soundVolume.peek() * natureSoundVolume.peek());
        return;
      }
      const [lng, lat] = view.camera().center;
      const distance = anchor ? Math.hypot(...makeFrame(lat, lng).toLocal(...anchor)) : Infinity;
      if (distance > 600) site = undefined;
      if (distance >= 80 && ctx.currentTime >= retryAt) {
        const target = anchor = [lng, lat] as LngLat;
        void sampleSoundscape(lng, lat).then(result => {
          if (target === anchor) site = result;
        }).catch(() => {
          if (target !== anchor) return;
          anchor = undefined;
          retryAt = (ctx?.currentTime ?? 0) + 5;
        });
      }
      const state = climate();
      const levels = site ? natureLevels(site, mpp, state?.gameMinutes ?? 240, state?.weather.now) : QUIET;
      const indoors = view.firstPerson?.pose()?.interiorId != null;
      player.update(levels, soundVolume.peek() * natureSoundVolume.peek() * (indoors ? 0.18 : 1));
    }

    function wake() {
      if (document.hidden || soundMutedByPlatform.peek() || soundPaused.peek() || !soundVolume.peek() || !natureSoundVolume.peek()) return;
      try {
        if (!ctx) {
          ctx = new AudioContext();
          player = createNaturePlayer(ctx);
          timer = setInterval(tick, 500);
        }
        if (ctx.state === "suspended") void ctx.resume().catch(() => {});
      } catch { /* Web Audio unavailable */ }
    }
    const controls = effect(() => {
      void soundPaused.value;
      void soundMutedByPlatform.value;
      void soundVolume.value;
      void natureSoundVolume.value;
      if (navigator.userActivation?.hasBeenActive) wake();
      tick();
    });
    document.addEventListener("pointerdown", wake);
    document.addEventListener("keydown", wake);
    document.addEventListener("visibilitychange", tick);
    return () => {
      controls();
      clearInterval(timer);
      anchor = undefined;
      document.removeEventListener("pointerdown", wake);
      document.removeEventListener("keydown", wake);
      document.removeEventListener("visibilitychange", tick);
      player?.stop();
      void ctx?.close().catch(() => {});
    };
  });
}
