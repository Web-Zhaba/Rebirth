import { effect, signal, type ReadonlySignal } from "@preact/signals";
import { sheetInterval } from "../sim/phenomena";
import type { WeatherState } from "../sim/weather";
import { createChannelVolume, soundPaused, soundVolume } from "./sound";

// Ambient weather (field-recorded rain, synthesized wind and snow hush) through the Web Audio API. Off by default, separate from UI
// clicks: it shares the master volume slider plus its own channel slider, and ignores `soundEnabled`. Nothing here ever throws.
const KEY = "rebirth.weatherSound";
const VOL_KEY = "rebirth.weatherSoundVolume";
const channelVol = createChannelVolume(VOL_KEY);
export const weatherSoundVolume = channelVol.level;
export const setWeatherSoundVolume = channelVol.set;
const MASTER_SCALE = 0.35; // ambience sits under the UI sounds
const RAMP = 0.25; // setTargetAtTime time constant, about 0.6 s to settle
const THROTTLE_MS = 500;
const RAIN_TRIM = 0.5;
const RAIN_LOOP_URL = new URL("../assets/audio/weather-rain.ogg", import.meta.url).href;
const THUNDER_URL = new URL("../assets/audio/weather-thunder.ogg", import.meta.url).href;
const WIND_TRIM = 0.6;
const HUSH_TRIM = 0.3;

export interface Ambience {
  rain: number; // 0..1
  wind: number; // 0..1
  hush: number; // 0..1
}

const ZERO: Ambience = { rain: 0, wind: 0, hush: 0 };

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function loadOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export const weatherSoundOn = signal<boolean>(loadOn());

function save(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

// Pure mapping from the weather snapshot to the three ambience levels; independent of the day/night cycle.
export function ambienceLevels(ws: WeatherState | null | undefined): Ambience {
  if (!ws || !ws.site || !ws.now) return ZERO;
  const w = ws.now;
  const rain = w.snow ? 0 : smoothstep(0.05, 2.5, w.precip);
  const hush = w.snow ? smoothstep(0.05, 1.5, w.precip) * 0.6 : 0;
  const wind = clamp01(smoothstep(2, 16, w.wind) + 0.1 * smoothstep(0.7, 1, w.cloud));
  // Dry grains ride above the low wind on the same high-pass bed as snow.
  const grit = ws.front?.kind === "dustStorm" ? ws.front.intensity * 0.48 : 0;
  return { rain, wind, hush: Math.max(hush, grit) };
}

let noiseData: Float32Array | null = null;

// White noise generated once and reused by every rebuilt graph.
function noise(): Float32Array {
  if (!noiseData) {
    noiseData = new Float32Array(44100 * 2);
    for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.random() * 2 - 1;
  }
  return noiseData;
}

interface AmbienceGraph {
  ctx: AudioContext;
  master: GainNode;
  buffer: AudioBuffer;
  distantThunder?: AudioBuffer;
  distantThunderUntil?: number;
  thunderRequest?: AbortController;
  rain: { gain: GainNode; filter: BiquadFilterNode; recording?: GainNode; request?: AbortController };
  wind: { gain: GainNode; filter: BiquadFilterNode; lfo: GainNode };
  hush: { gain: GainNode; filter: BiquadFilterNode };
  stop: () => void;
}

let ctx: AudioContext | null = null;

function context(): AudioContext | null {
  if (ctx) return ctx;
  try {
    const C =
      (globalThis as { AudioContext?: typeof AudioContext }).AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    ctx = C ? new C() : null;
  } catch {
    ctx = null;
  }
  return ctx;
}

function buildGraph(): AmbienceGraph | null {
  const c = context();
  if (!c) return null;
  try {
    const data = noise();
    const buffer = c.createBuffer(1, data.length, 44100);
    buffer.getChannelData(0).set(data);

    const shared = c.createBufferSource();
    shared.buffer = buffer;
    shared.loop = true;

    const master = c.createGain();
    master.gain.value = soundVolume.peek() * weatherSoundVolume.peek() * MASTER_SCALE;
    master.connect(c.destination);

    const rainFilter = c.createBiquadFilter();
    rainFilter.type = "lowpass";
    rainFilter.frequency.value = 900;
    rainFilter.Q.value = 0.5;
    const rainGain = c.createGain();
    rainGain.gain.value = 0;
    shared.connect(rainFilter).connect(rainGain).connect(master);

    const windFilter = c.createBiquadFilter();
    windFilter.type = "bandpass";
    windFilter.frequency.value = 250;
    windFilter.Q.value = 0.8;
    const windGain = c.createGain();
    windGain.gain.value = 0;
    shared.connect(windFilter).connect(windGain).connect(master);

    const lfo = c.createOscillator();
    lfo.type = "sine";
    lfo.frequency.value = 0.08;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 0;
    lfo.connect(lfoGain).connect(windGain.gain);
    lfo.start();

    const hushSrc = c.createBufferSource();
    hushSrc.buffer = buffer;
    hushSrc.loop = true;
    const hushFilter = c.createBiquadFilter();
    hushFilter.type = "highpass";
    hushFilter.frequency.value = 2000;
    hushFilter.Q.value = 0.7;
    const hushGain = c.createGain();
    hushGain.gain.value = 0;
    hushSrc.connect(hushFilter).connect(hushGain).connect(master);

    shared.start();
    hushSrc.start();

    const stop = () => {
      try {
        shared.stop();
        hushSrc.stop();
        lfo.stop();
      } catch {
        /* already stopped */
      }
      try {
        void c.close().catch(() => {});
      } catch {
        /* ignore */
      }
    };

    return {
      ctx: c,
      master,
      buffer,
      rain: { gain: rainGain, filter: rainFilter },
      wind: { gain: windGain, filter: windFilter, lfo: lfoGain },
      hush: { gain: hushGain, filter: hushFilter },
      stop,
    };
  } catch {
    return null;
  }
}

let graph: AmbienceGraph | null = null;
const current: Ambience = { rain: 0, wind: 0, hush: 0 };
let hidden = false;

function ensureGraph(): AmbienceGraph | null {
  if (graph) return graph;
  graph = buildGraph();
  if (graph && graph.ctx.state === "suspended") void graph.ctx.resume().catch(() => {});
  return graph;
}

async function loadRain(g: AmbienceGraph): Promise<void> {
  const request = g.rain.request = new AbortController();
  try {
    const response = await fetch(RAIN_LOOP_URL, { signal: request.signal });
    if (!response.ok) return;
    const buffer = await g.ctx.decodeAudioData(await response.arrayBuffer());
    if (graph !== g || request.signal.aborted) return;
    const source = g.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = g.ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain).connect(g.master);
    source.start();
    g.rain.recording = gain;
    apply();
  } catch {
    // Network failures and unsupported codecs keep the original synthesized rain.
  }
}

// Only towns experiencing a live storm fetch the optional distant-thunder sample.
async function loadThunder(g: AmbienceGraph): Promise<void> {
  const request = g.thunderRequest = new AbortController();
  try {
    const response = await fetch(THUNDER_URL, { signal: request.signal });
    if (!response.ok) return;
    const buffer = await g.ctx.decodeAudioData(await response.arrayBuffer());
    if (graph === g && !request.signal.aborted) g.distantThunder = buffer;
  } catch {
    // Every cue still has a synthesized fallback.
  }
}

function stopGraph(): void {
  const g = graph;
  graph = null;
  if (!g) return;
  try {
    g.rain.request?.abort();
    g.thunderRequest?.abort();
    g.stop();
  } catch {
    /* ignore */
  }
  // `stop()` closes the context; forget it so the next enable builds a fresh one.
  if (ctx === g.ctx) ctx = null;
}

function apply(): void {
  const g = graph;
  if (!g) return;
  try {
    const t = g.ctx.currentTime;
    const live = weatherSoundOn.peek() && !hidden && !soundPaused.peek();
    const rain = live ? current.rain : 0;
    const wind = live ? current.wind : 0;
    const hush = live ? current.hush : 0;
    g.master.gain.setTargetAtTime(live ? soundVolume.peek() * weatherSoundVolume.peek() * MASTER_SCALE : 0, t, RAMP);
    if (rain > 0 && !g.rain.request) void loadRain(g);
    // Keep a little filtered noise beneath the recording for a stronger downpour.
    g.rain.gain.gain.setTargetAtTime(rain * RAIN_TRIM * (g.rain.recording ? 0.22 : 1), t, RAMP);
    g.rain.recording?.gain.setTargetAtTime(rain * 0.72, t, RAMP);
    g.wind.gain.gain.setTargetAtTime(wind * WIND_TRIM, t, RAMP);
    g.wind.lfo.gain.setTargetAtTime(wind * WIND_TRIM * 0.35, t, RAMP);
    g.hush.gain.gain.setTargetAtTime(hush * HUSH_TRIM, t, RAMP);
    g.rain.filter.frequency.setTargetAtTime(900 + rain * 2300, t, RAMP);
    g.wind.filter.frequency.setTargetAtTime(250 + wind * 450, t, RAMP);
  } catch {
    /* audio is never worth a crash */
  }
}

// Called from the settings checkbox, so the first enable is a user gesture and may start the context.
export function setWeatherSound(on: boolean): void {
  weatherSoundOn.value = on;
  save(on);
  if (!on) {
    stopGraph();
    return;
  }
  if (ensureGraph()) apply();
}

// Only a live edge produces sound. A resumed town can already have an old strike in its snapshot.
export function thunderCue(ws: WeatherState | null, prev: number | null, now: number): "near" | "far" | null {
  const f = ws?.front;
  if (!ws || !f || f.kind !== "thunderstorm" || prev === null || prev >= now || now - prev > 20) return null;
  if (ws.strike && prev < ws.strike.at && ws.strike.at <= now) return "near";
  const pulse = f.peakStart + Math.floor((now - f.peakStart) / sheetInterval) * sheetInterval;
  return pulse >= f.peakStart && pulse <= f.peakEnd && pulse > prev ? "far" : null;
}

// A sharp crack followed by two rolling, progressively lower echoes. Reuse the noise buffer.
function thunder(g: AmbienceGraph, near: boolean, delay: number): void {
  if (hidden || soundPaused.peek() || g.ctx.state !== "running") return;
  const c = g.ctx;
  function roll(offset: number, attack: number, decay: number, hz: number, volume: number) {
    const at = c.currentTime + delay + offset;
    const src = c.createBufferSource();
    src.buffer = g.buffer;
    src.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(hz, at);
    filter.frequency.exponentialRampToValueAtTime(58, at + decay);
    const gain = c.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.001, at + decay);
    src.connect(filter).connect(gain).connect(g.master);
    src.start(at, offset);
    src.stop(at + decay);
  }
  try {
    if (!near && g.distantThunder) {
      const at = c.currentTime + delay;
      if (at < (g.distantThunderUntil ?? 0)) return;
      const src = c.createBufferSource();
      src.buffer = g.distantThunder;
      const gain = c.createGain();
      gain.gain.value = 0.62;
      src.connect(gain).connect(g.master);
      src.start(at);
      g.distantThunderUntil = at + g.distantThunder.duration;
      return;
    }
    if (near) roll(0, 0.012, 0.45, 1700, 0.7);
    roll(0.04, 0.09, 2.8, near ? 310 : 165, near ? 2 : 1.2);
    roll(0.46, 0.24, 3.2, 110, near ? 1.3 : 0.86);
  } catch { /* tolerate a closing audio context */ }
}

export function attachWeatherSound(
  weather: ReadonlySignal<WeatherState | null>,
  minute: () => number = () => 0,
  visibility: () => number = () => 1,
): () => void {
  let previous: number | null = null;
  let previousSeed: number | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: Ambience = ZERO;
  let last = "";
  hidden = typeof document !== "undefined" && document.visibilityState === "hidden";

  const commit = () => {
    timer = null;
    const level = visibility();
    current.rain = pending.rain * level;
    current.wind = pending.wind * level;
    current.hush = pending.hush * level;
    // The cinematic runs on wall time even when the simulation is paused.
    if (level < 1 && weatherSoundOn.peek()) schedule();
    const key = `${Math.round(current.rain * 100)}:${Math.round(current.wind * 100)}:${Math.round(current.hush * 100)}`;
    if (key === last) return;
    last = key;
    apply();
  };

  const schedule = () => {
    if (timer === null) timer = setTimeout(commit, THROTTLE_MS);
  };

  const stopWeather = effect(() => {
    const ws = weather.value;
    const now = minute();
    const cue = thunderCue(ws, previousSeed === ws?.site?.seed ? previous : null, now);
    previous = ws ? now : null;
    previousSeed = ws?.site?.seed;
    if (!weatherSoundOn.value) {
      pending = ZERO;
      return;
    }
    const g = ensureGraph();
    if (g && ws?.front?.kind === "thunderstorm" && !hidden && !soundPaused.peek() && !g.thunderRequest) void loadThunder(g);
    if (cue && g) {
      const hit = ws?.strike;
      const delay = cue === "near" && hit ? Math.min(1.6, 0.1 + Math.hypot(hit.x, hit.y) / 343) : 1.75;
      thunder(g, cue === "near", delay);
    }
    pending = ambienceLevels(ws);
    schedule();
  });

  const stopControl = effect(() => {
    const on = weatherSoundOn.value;
    void soundVolume.value;
    void weatherSoundVolume.value;
    void soundPaused.value;
    if (!on) {
      stopGraph();
      return;
    }
    ensureGraph();
    apply();
  });

  const onVisibility = () => {
    hidden = document.visibilityState === "hidden";
    apply();
  };
  // A context created before any gesture starts suspended; the first interaction wakes a switch left on in storage.
  const wake = () => {
    if (!weatherSoundOn.peek()) return;
    const g = ensureGraph();
    if (g && g.ctx.state === "suspended") void g.ctx.resume().catch(() => {});
    apply();
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("pointerdown", wake);
    document.addEventListener("keydown", wake);
  }

  return () => {
    stopWeather();
    stopControl();
    if (timer !== null) clearTimeout(timer);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("pointerdown", wake);
      document.removeEventListener("keydown", wake);
    }
    stopGraph();
  };
}
