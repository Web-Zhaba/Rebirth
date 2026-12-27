import { effect, signal } from "@preact/signals";
import type { SettlementLevels, SettlementSound } from "../view/settlement";
import type { View } from "../view/view";
import { sampleLoader, type Sample } from "./audioSample";
import { createChannelVolume, soundMutedByPlatform, soundPaused, soundVolume } from "./sound";

const KEY = "rebirth.settlementSound";
const VOL_KEY = "rebirth.settlementSoundVolume";
const channelVol = createChannelVolume(VOL_KEY);
export const settlementSoundVolume = channelVol.level;
export const setSettlementSoundVolume = channelVol.set;
export const settlementSoundOn = signal(false);
try {
  settlementSoundOn.value = localStorage.getItem(KEY) === "1";
} catch { /* private browsing */ }

export function setSettlementSound(on: boolean) {
  settlementSoundOn.value = on;
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* session only */ }
}

const sounds = {
  axe: new URL("../assets/audio/settlement-axe.ogg", import.meta.url).href,
  hammer: new URL("../assets/audio/settlement-hammer.ogg", import.meta.url).href,
  voices: new URL("../assets/audio/settlement-voices.ogg", import.meta.url).href,
  cart: new URL("../assets/audio/settlement-cart.ogg", import.meta.url).href,
  saw: new URL("../assets/audio/settlement-saw.ogg", import.meta.url).href,
  steps: new URL("../assets/audio/settlement-steps.ogg", import.meta.url).href,
};
const volumes: Record<SettlementSound, number> = {
  axe: 0.68, hammer: 0.56, voices: 0.33, cart: 0.5, saw: 0.44, steps: 0.32,
};
interface Channel extends Sample {
  name: SettlementSound;
  gain: GainNode;
  pan: StereoPannerNode;
  source?: AudioBufferSourceNode;
  lastHeard: number;
}

function createPlayer(ctx: AudioContext) {
  const { load, release } = sampleLoader(ctx);
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  const channels: Channel[] = (Object.keys(sounds) as SettlementSound[]).map(name => {
    const pan = ctx.createStereoPanner();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    pan.connect(gain).connect(master);
    return { name, url: sounds[name], gain, pan, lastHeard: 0 };
  });

  function update(levels: SettlementLevels, volume: number) {
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(volume, now, volume ? 0.09 : 0.008);
    for (const channel of channels) {
      const { name, gain, pan } = channel;
      const level = levels[name];
      const amount = level && volume ? level.gain * volumes[name] : 0;
      if (level && amount > 0.001) {
        channel.lastHeard = now;
        if (!channel.buffer) void load(channel);
        else if (!channel.source) {
          const source = channel.source = ctx.createBufferSource();
          source.buffer = channel.buffer;
          source.loop = true;
          source.playbackRate.value = 0.97 + Math.random() * 0.06;
          source.connect(pan);
          source.start(now, Math.random() * channel.buffer.duration);
        }
        pan.pan.setTargetAtTime(level.pan, now, 0.12);
      } else if (!volume || now - channel.lastHeard > 1) {
        channel.source?.stop(now + (volume ? 0 : 0.05));
        channel.source = undefined;
        if (now - channel.lastHeard > 20) release(channel);
      }
      gain.gain.setTargetAtTime(channel.source ? amount : 0, now, 0.12);
    }
  }
  function stop() {
    master.disconnect();
    for (const channel of channels) {
      channel.source?.stop();
      release(channel);
    }
  }
  return { update, stop };
}

export function attachSettlementSound(view: View) {
  return effect(() => {
    if (!settlementSoundOn.value || !view.onSettlementSound) return;
    let ctx: AudioContext | undefined;
    let player: ReturnType<typeof createPlayer> | undefined;
    let unsubscribe: (() => void) | undefined;
    const muted = () => document.hidden || soundMutedByPlatform.peek() || soundPaused.peek() || !soundVolume.peek() || !settlementSoundVolume.peek();
    function update(levels: SettlementLevels) {
      const indoors = view.firstPerson?.pose()?.interiorId != null;
      player?.update(levels, ctx?.state === "running" ? soundVolume.peek() * settlementSoundVolume.peek() * (indoors ? 0.18 : 1) : 0);
    }
    function wake() {
      if (muted()) return;
      try {
        ctx ??= new AudioContext();
        player ??= createPlayer(ctx);
        if (ctx.state === "suspended") void ctx.resume().catch(() => {});
        unsubscribe ??= view.onSettlementSound?.(update);
      } catch { /* Web Audio unavailable */ }
    }
    function sync() {
      if (muted()) {
        unsubscribe?.();
        unsubscribe = undefined;
        player?.update({}, 0);
      } else if (ctx || navigator.userActivation?.hasBeenActive) wake();
    }
    const controls = effect(() => {
      void soundPaused.value;
      void soundMutedByPlatform.value;
      void soundVolume.value;
      void settlementSoundVolume.value;
      sync();
    });
    document.addEventListener("pointerdown", wake);
    document.addEventListener("keydown", wake);
    document.addEventListener("visibilitychange", sync);
    return () => {
      controls();
      unsubscribe?.();
      document.removeEventListener("pointerdown", wake);
      document.removeEventListener("keydown", wake);
      document.removeEventListener("visibilitychange", sync);
      player?.stop();
      void ctx?.close().catch(() => {});
    };
  });
}
