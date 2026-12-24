import { sampleLoader, type Sample } from "./audioSample";
import type { NatureLevels } from "./natureModel";

const LOOPS = {
  breeze: new URL("../assets/audio/nature-breeze.ogg", import.meta.url).href,
  wind: new URL("../assets/audio/nature-wind.ogg", import.meta.url).href,
  surf: new URL("../assets/audio/nature-surf.ogg", import.meta.url).href,
  birds: new URL("../assets/audio/nature-birds.ogg", import.meta.url).href,
};
const CALLS = [
  new URL("../assets/audio/nature-gull-1.ogg", import.meta.url).href,
  new URL("../assets/audio/nature-gull-2.ogg", import.meta.url).href,
  new URL("../assets/audio/nature-gull-3.ogg", import.meta.url).href,
];

interface Layer extends Sample {
  name: keyof typeof LOOPS;
  gain: GainNode;
  source?: AudioBufferSourceNode;
  lastHeard: number;
}

// Use the caller's half-second clock for both mixing and scheduling. No timers
// survive a paused game, and a delayed decode cannot start a now-distant sound.
export function createNaturePlayer(ctx: AudioContext) {
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  const channel = () => {
    const node = ctx.createGain();
    node.gain.value = 0;
    node.connect(master);
    return node;
  };
  const layers: Layer[] = (Object.keys(LOOPS) as (keyof typeof LOOPS)[]).map(name => ({
    name, url: LOOPS[name], gain: channel(), lastHeard: 0,
  }));
  const calls: Sample[] = CALLS.map(url => ({ url }));
  const gulls = channel();
  let call: AudioBufferSourceNode | undefined;
  let variant = Math.floor(Math.random() * calls.length);
  let nextCall: number | undefined;
  let stopped = false;

  const { load, release } = sampleLoader(ctx);

  function update(levels: NatureLevels, volume: number) {
    if (stopped) return;
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(volume, now, volume ? 0.1 : 0.008);
    for (const layer of layers) {
      const level = volume > 0 ? levels[layer.name] : 0;
      if (level > 0) {
        layer.lastHeard = now;
        if (!layer.buffer) void load(layer);
        else if (!layer.source) {
          const src = layer.source = ctx.createBufferSource();
          src.buffer = layer.buffer;
          src.loop = true;
          src.connect(layer.gain);
          src.start(now, Math.random() * layer.buffer.duration);
        }
      } else if (now - layer.lastHeard > 20) {
        layer.source?.stop();
        layer.source = undefined;
        release(layer);
      }
      layer.gain.gain.setTargetAtTime(layer.source ? level : 0, now, 0.48);
    }

    const level = volume > 0 ? levels.gulls : 0;
    gulls.gain.setTargetAtTime(level, now, level ? 0.35 : 0.08);
    if (!level) {
      if (nextCall !== undefined) call?.stop(now + 0.4);
      nextCall = undefined;
      return;
    }
    nextCall ??= now + 3 + Math.random() * 2;
    if (call || nextCall - now > 5) return;
    const sample = calls[variant];
    if (!sample.buffer && now >= (sample.retryAt ?? 0)) return void load(sample);
    if (sample.buffer) {
      if (now < nextCall) return;
      const src = call = ctx.createBufferSource();
      src.buffer = sample.buffer;
      src.playbackRate.value = 0.96 + Math.random() * 0.08;
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() - 0.5;
      const gain = ctx.createGain();
      gain.gain.value = 0.72 + Math.random() * 0.28;
      src.connect(pan).connect(gain).connect(gulls);
      src.onended = () => { call = undefined; };
      src.start();
    }
    variant = (variant + 1 + Math.floor(Math.random() * (calls.length - 1))) % calls.length;
    nextCall = now + 13 + Math.random() * 15;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    master.disconnect();
    call?.stop();
    for (const layer of layers) {
      layer.source?.stop();
      layer.source = undefined;
      release(layer);
    }
    calls.forEach(release);
  }

  return { update, stop };
}
