import { afterEach, describe, expect, it, vi } from "vitest";
import type { View } from "../view/view";
import { sampleSoundscape } from "../world/soundscape";
import { attachNatureSound, setNatureSound, setNatureSoundVolume } from "./natureSound";
import { soundMutedByPlatform, soundPaused } from "./sound";

const player = vi.hoisted(() => ({ update: vi.fn(), stop: vi.fn() }));
vi.mock("./naturePlayer", () => ({ createNaturePlayer: () => player }));
vi.mock("../world/soundscape", () => ({ sampleSoundscape: vi.fn() }));
const forest = { forest: 1, coast: 0, water: 0, elevation: 20, slope: 1 };

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("navigator", { userActivation: { hasBeenActive: false } });
  const close = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("AudioContext", class { currentTime = 0; state = "running"; close = close; });
  const camera = { center: [10, 45], mpp: 1 };
  const view = { camera: () => camera, metersPerPixel: () => camera.mpp } as unknown as View;
  const detach = attachNatureSound(view, () => null);
  return { camera, close, detach };
}

afterEach(() => {
  setNatureSound(false);
  setNatureSoundVolume(1);
  soundMutedByPlatform.value = soundPaused.value = false;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("nature sound controls", () => {
  it("waits for a gesture, honors portal and tab muting, and releases the context", async () => {
    const { close, detach } = setup();
    vi.mocked(sampleSoundscape).mockResolvedValue(forest);
    setNatureSound(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sampleSoundscape).not.toHaveBeenCalled();
    document.dispatchEvent(new Event("pointerdown"));
    await vi.advanceTimersByTimeAsync(1500);
    expect(sampleSoundscape).toHaveBeenCalledOnce();
    expect(player.update.mock.lastCall?.[0].birds).toBeGreaterThan(0);
    soundMutedByPlatform.value = true;
    expect(player.update.mock.lastCall?.[1]).toBe(0);
    soundMutedByPlatform.value = false;
    expect(player.update.mock.lastCall?.[1]).toBeGreaterThan(0);
    soundPaused.value = true;
    expect(player.update.mock.lastCall?.[1]).toBe(0);
    soundPaused.value = false;
    setNatureSoundVolume(0.2);
    expect(player.update.mock.lastCall?.[1]).toBeCloseTo(0.5 * 0.2, 5);
    setNatureSoundVolume(0);
    expect(player.update.mock.lastCall?.[1]).toBe(0);
    setNatureSoundVolume(1);
    Object.assign(document, { hidden: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(player.update.mock.lastCall?.[1]).toBe(0);
    setNatureSound(false);
    expect(close).toHaveBeenCalledOnce();
    expect(player.stop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    detach();
  });

  it("ignores delayed samples after a flight and skips distant map views", async () => {
    const { camera, detach } = setup();
    let finish!: (site: typeof forest) => void;
    vi.mocked(sampleSoundscape).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({ ...forest, forest: 0, coast: 1 });
    camera.mpp = 15;
    setNatureSound(true);
    document.dispatchEvent(new Event("keydown"));
    await vi.advanceTimersByTimeAsync(500);
    expect(sampleSoundscape).not.toHaveBeenCalled();
    camera.mpp = 1;
    await vi.advanceTimersByTimeAsync(500);
    camera.center = [12, 45];
    await vi.advanceTimersByTimeAsync(500);
    finish(forest);
    await vi.advanceTimersByTimeAsync(500);
    expect(player.update.mock.lastCall?.[0].surf).toBeGreaterThan(0);
    detach();
  });
});
