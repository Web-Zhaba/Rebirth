import { afterEach, expect, it, vi } from "vitest";
import type { SettlementLevels } from "../view/settlement";
import type { View } from "../view/view";
import { attachSettlementSound, setSettlementSound, setSettlementSoundVolume } from "./settlementSound";
import { soundMutedByPlatform, soundPaused, soundVolume } from "./sound";

afterEach(() => {
  setSettlementSound(false);
  setSettlementSoundVolume(1);
  soundMutedByPlatform.value = soundPaused.value = false;
  soundVolume.value = 0.5;
  vi.unstubAllGlobals();
});

it("loads nearby activities after activation, pans them and shuts down on mute or detach", async () => {
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("navigator", { userActivation: { hasBeenActive: false } });
  const fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) });
  vi.stubGlobal("fetch", fetch);
  const node = () => ({
    connect: (to: unknown) => to, disconnect: vi.fn(),
    gain: { value: 0, setTargetAtTime: vi.fn() }, pan: { setTargetAtTime: vi.fn() }, playbackRate: { value: 1 },
    start: vi.fn(), stop: vi.fn(),
  });
  const close = vi.fn().mockResolvedValue(undefined);
  const createBufferSource = vi.fn(node), createStereoPanner = vi.fn(node);
  vi.stubGlobal("AudioContext", class {
    currentTime = 0;
    state = "running";
    createGain = node;
    createStereoPanner = createStereoPanner;
    createBufferSource = createBufferSource;
    decodeAudioData = async () => ({ duration: 10 });
    close = close;
  });
  const listeners = new Set<(levels: SettlementLevels) => void>();
  const view = { onSettlementSound(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; } } as View;
  const tick = () => listeners.forEach(fn => fn({ cart: { gain: 0.5, pan: -0.5 } }));
  const detach = attachSettlementSound(view);
  setSettlementSound(true);
  expect(listeners.size).toBe(0);
  document.dispatchEvent(new Event("pointerdown"));
  expect(listeners.size).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
  tick();
  tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  tick();
  expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("settlement-cart.ogg"), expect.anything());
  expect(createBufferSource).toHaveBeenCalledOnce();
  expect(createStereoPanner.mock.results.some(r => r.value.pan.setTargetAtTime.mock.lastCall?.[0] === -0.5)).toBe(true);
  soundPaused.value = true;
  expect(listeners.size).toBe(0);
  expect(createBufferSource.mock.results[0].value.stop).toHaveBeenCalledOnce();
  soundPaused.value = false;
  expect(listeners.size).toBe(1);
  soundMutedByPlatform.value = true;
  expect(listeners.size).toBe(0);
  soundMutedByPlatform.value = false;
  soundVolume.value = 0;
  expect(listeners.size).toBe(0);
  soundVolume.value = 1;
  expect(listeners.size).toBe(1);
  setSettlementSoundVolume(0);
  expect(listeners.size).toBe(0);
  setSettlementSoundVolume(0.4);
  expect(listeners.size).toBe(1);
  Object.assign(document, { hidden: true });
  document.dispatchEvent(new Event("visibilitychange"));
  expect(listeners.size).toBe(0);
  detach();
  expect(close).toHaveBeenCalledOnce();
});
