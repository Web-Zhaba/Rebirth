import { afterEach, describe, expect, it, vi } from "vitest";
import { createNaturePlayer } from "./naturePlayer";

const quiet = { breeze: 0, wind: 0, surf: 0, birds: 0, gulls: 0 };
const woods = { ...quiet, birds: 0.6 };
const coast = { ...quiet, gulls: 0.5 };
const decoded = () => new Promise(resolve => setTimeout(resolve, 0));

function fixture() {
  const fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(16) });
  vi.stubGlobal("fetch", fetch);
  const node = () => ({
    connect: (to: unknown) => to, disconnect: vi.fn(),
    gain: { value: 0, setTargetAtTime: vi.fn() }, pan: { value: 0 }, playbackRate: { value: 1 },
    loop: false, start: vi.fn(), stop: vi.fn(), onended: () => {},
  });
  const ctx = {
    currentTime: 0, destination: {}, createGain: vi.fn(node), createStereoPanner: vi.fn(node),
    createBufferSource: vi.fn(node), decodeAudioData: vi.fn().mockResolvedValue({ duration: 30 }),
  };
  const player = createNaturePlayer(ctx as unknown as AudioContext);
  return { player, ctx, fetch, sources: ctx.createBufferSource.mock.results, master: ctx.createGain.mock.results[0].value };
}

afterEach(() => vi.unstubAllGlobals());

describe("nature recordings", () => {
  it("only loads audible layers once and retires a loop after leaving its area", async () => {
    const { player, ctx, fetch, sources, master } = fixture();
    player.update(quiet, 1);
    player.update(woods, 0);
    expect(fetch).not.toHaveBeenCalled();
    player.update(woods, 1);
    player.update(woods, 1);
    await decoded();
    player.update(woods, 1);
    player.update(woods, 0.5);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("nature-birds.ogg"), expect.anything());
    expect(sources).toHaveLength(1);
    const src = sources[0].value;
    expect(src.loop).toBe(true);
    expect(src.start).toHaveBeenCalledWith(0, expect.any(Number));
    player.update(woods, 0);
    expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, 0.008);
    expect(src.stop).not.toHaveBeenCalled();
    ctx.currentTime = 21;
    player.update(quiet, 1);
    expect(src.stop).toHaveBeenCalledOnce();
    player.update(woods, 1);
    expect(fetch).toHaveBeenCalledTimes(2);
    player.stop();
  });

  it("delays gulls until the listener stays on the shore and never stacks calls", async () => {
    const { player, ctx, fetch, sources } = fixture();
    player.update(coast, 1);
    await decoded();
    ctx.currentTime = 2;
    player.update(coast, 1);
    ctx.currentTime = 6;
    player.update(quiet, 1);
    player.update(coast, 1);
    expect(sources).toHaveLength(0);
    ctx.currentTime = 11;
    player.update(coast, 1);
    expect(sources[0].value.loop).toBe(false);
    ctx.currentTime = 40;
    player.update(coast, 1);
    expect(sources).toHaveLength(1);
    sources[0].value.onended();
    player.update(coast, 1);
    await decoded();
    player.update(coast, 1);
    expect(fetch.mock.calls[0][0]).not.toBe(fetch.mock.calls[1][0]);
    expect(sources).toHaveLength(2);
    player.update(quiet, 1);
    expect(sources[1].value.stop).toHaveBeenCalledWith(40.4);
    player.stop();
  });

  it("aborts pending work on shutdown and ignores late decode results", async () => {
    const { player, ctx, fetch, sources, master } = fixture();
    let finish!: (buffer: AudioBuffer) => void;
    ctx.decodeAudioData.mockReturnValue(new Promise<AudioBuffer>(resolve => { finish = resolve; }));
    player.update(woods, 1);
    await decoded();
    player.stop();
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(master.disconnect).toHaveBeenCalledOnce();
    finish({ duration: 10 } as AudioBuffer);
    await decoded();
    player.update(woods, 1);
    expect(sources).toHaveLength(0);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("backs off after network failure and allows a later retry", async () => {
    const { player, ctx, fetch } = fixture();
    fetch.mockRejectedValueOnce(new Error("offline"));
    player.update(woods, 1);
    await decoded();
    ctx.currentTime = 5;
    player.update(woods, 1);
    expect(fetch).toHaveBeenCalledOnce();
    ctx.currentTime = 61;
    player.update(woods, 1);
    expect(fetch).toHaveBeenCalledTimes(2);
    player.stop();
  });
});
