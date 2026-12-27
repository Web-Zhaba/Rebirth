import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALM, emptyWeather, type Weather, type WeatherState } from "../sim/weather";

const store = new Map<string, string>();
const stubStorage = () =>
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });

const setup = async () => {
  vi.resetModules();
  store.clear();
  stubStorage();
  return import("./weatherSound");
};

const ws = (now: Partial<Weather>, site = true): WeatherState => ({
  ...emptyWeather(),
  site: site ? { lat: 50, lng: 30, elev: 0, seed: 1, phase: 0 } : null,
  now: { ...CALM, ...now },
});

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllGlobals());

describe("ambienceLevels", () => {
  it("is silent without weather or a site", async () => {
    const { ambienceLevels } = await setup();
    expect(ambienceLevels(null)).toEqual({ rain: 0, wind: 0, hush: 0 });
    expect(ambienceLevels(undefined)).toEqual({ rain: 0, wind: 0, hush: 0 });
    expect(ambienceLevels(ws({}, false))).toEqual({ rain: 0, wind: 0, hush: 0 });
  });

  it("is silent on a dry clear day", async () => {
    const { ambienceLevels } = await setup();
    expect(ambienceLevels(ws({ precip: 0, cloud: 0, wind: 2, snow: false }))).toEqual({ rain: 0, wind: 0, hush: 0 });
  });

  it("grows rain with precip and saturates", async () => {
    const { ambienceLevels } = await setup();
    const light = ambienceLevels(ws({ precip: 0.5 })).rain;
    const heavy = ambienceLevels(ws({ precip: 1.5 })).rain;
    const max = ambienceLevels(ws({ precip: 2.5 })).rain;
    expect(light).toBeGreaterThan(0);
    expect(heavy).toBeGreaterThan(light);
    expect(max).toBe(1);
  });

  it("switches rain off and raises hush in snow", async () => {
    const { ambienceLevels } = await setup();
    const snow = ambienceLevels(ws({ precip: 1.2, snow: true }));
    expect(snow.rain).toBe(0);
    expect(snow.hush).toBeGreaterThan(0);
    expect(ambienceLevels(ws({ precip: 1.2, snow: false })).hush).toBe(0);
  });

  it("grows wind and clamps it", async () => {
    const { ambienceLevels } = await setup();
    expect(ambienceLevels(ws({ wind: 2, cloud: 0 })).wind).toBe(0);
    expect(ambienceLevels(ws({ wind: 9, cloud: 0 })).wind).toBeGreaterThan(0);
    expect(ambienceLevels(ws({ wind: 100, cloud: 0 })).wind).toBe(1);
    expect(ambienceLevels(ws({ wind: 100, cloud: 1 })).wind).toBe(1);
  });

  it("lifts wind under heavy cloud", async () => {
    const { ambienceLevels } = await setup();
    const clear = ambienceLevels(ws({ wind: 9, cloud: 0 })).wind;
    const storm = ambienceLevels(ws({ wind: 9, cloud: 1 })).wind;
    expect(storm).toBeGreaterThan(clear);
  });
});

describe("thunder and grit", () => {
  it("plays each live cue once and skips a load or catch-up", async () => {
    const { thunderCue, ambienceLevels } = await setup();
    const storm: WeatherState = { ...ws({}), front: { kind: "thunderstorm", start: 0, peakStart: 60, peakEnd: 200, end: 260, strength: 1, direction: 0, dry: true, intensity: 1 } };
    expect(thunderCue(storm, 50, 60)).toBe("far");
    expect(thunderCue(storm, 60, 60)).toBeNull();
    storm.strike = { id: 0, at: 80, x: 10, y: 20, buildingId: 1 };
    expect(thunderCue(storm, 70, 80)).toBe("near");
    expect(thunderCue(storm, 80, 90)).toBeNull();
    expect(thunderCue(storm, null, 80)).toBeNull();
    expect(thunderCue(storm, 10, 110)).toBeNull();
    expect(thunderCue(storm, 100, 110)).toBe("far");
    storm.front!.kind = "dustStorm";
    expect(ambienceLevels(storm).hush).toBeGreaterThan(0);
    expect(thunderCue(storm, 100, 110)).toBeNull();
  });
});

describe("weather sound setting", () => {
  it("is off by default", async () => {
    const s = await setup();
    expect(s.weatherSoundOn.value).toBe(false);
  });

  it("persists and reloads", async () => {
    const s = await setup();
    s.setWeatherSound(true);
    expect(s.weatherSoundOn.value).toBe(true);
    expect(store.get("rebirth.weatherSound")).toBe("1");

    vi.resetModules();
    const again = await import("./weatherSound");
    expect(again.weatherSoundOn.value).toBe(true);
  });

  it("survives broken storage", async () => {
    const s = await setup();
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("x");
      },
      setItem: () => {
        throw new Error("x");
      },
    });
    expect(() => s.setWeatherSound(true)).not.toThrow();
    expect(s.weatherSoundOn.value).toBe(true);
  });

  it("does not throw without AudioContext", async () => {
    const s = await setup();
    expect(() => s.setWeatherSound(true)).not.toThrow();
    expect(() => s.setWeatherSound(false)).not.toThrow();
  });

  it("persists and clamps weatherSoundVolume", async () => {
    const s = await setup();
    expect(s.weatherSoundVolume.value).toBe(1);
    s.setWeatherSoundVolume(0.35);
    expect(s.weatherSoundVolume.value).toBe(0.35);
    expect(store.get("rebirth.weatherSoundVolume")).toBe("0.35");
    s.setWeatherSoundVolume(4);
    expect(s.weatherSoundVolume.value).toBe(1);
    s.setWeatherSoundVolume(-2);
    expect(s.weatherSoundVolume.value).toBe(0);
  });
});

describe("recorded rain", () => {
  function audio() {
    const starts = vi.fn();
    const decode = vi.fn().mockResolvedValue({ duration: 8.5 });
    const param = () => ({ value: 0, setTargetAtTime: vi.fn() });
    const node = () => {
      const n = { connect: vi.fn(), start: starts, stop: vi.fn(), gain: param(), frequency: param(), Q: param() };
      n.connect.mockImplementation((destination) => destination);
      return n;
    };
    vi.stubGlobal("AudioContext", class {
      state = "running";
      currentTime = 0;
      destination = {};
      createBuffer = () => ({ getChannelData: () => new Float32Array(88200) });
      createBufferSource = node;
      createGain = node;
      createOscillator = node;
      createBiquadFilter = node;
      close = () => Promise.resolve();
      decodeAudioData = decode;
    });
    return { starts, decode };
  }

  it("waits for rain to become visible during founding even if the clock is paused", async () => {
    vi.useFakeTimers();
    const { attachWeatherSound, setWeatherSound } = await setup();
    audio();
    const fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) });
    vi.stubGlobal("fetch", fetch);
    let visibility = 0;
    const detach = attachWeatherSound(signal(ws({ precip: 3 })), () => 0, () => visibility);
    try {
      setWeatherSound(true);
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).not.toHaveBeenCalled();
      visibility = 1;
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).toHaveBeenCalledOnce();
    } finally { detach(); vi.useRealTimers(); }
  });

  it("lazily downloads and starts one recording after audible rain", async () => {
    vi.useFakeTimers();
    const { attachWeatherSound, setWeatherSound } = await setup();
    const { starts, decode } = audio();
    const fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) });
    vi.stubGlobal("fetch", fetch);
    const weather = signal(ws({ precip: 0 }));
    const detach = attachWeatherSound(weather);
    try {
      setWeatherSound(true);
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).not.toHaveBeenCalled();
      expect(starts).toHaveBeenCalledTimes(3);
      weather.value = ws({ precip: 3 });
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(decode).toHaveBeenCalledTimes(1);
      expect(starts).toHaveBeenCalledTimes(4);
      weather.value = ws({ precip: 2 });
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally { detach(); vi.useRealTimers(); }
  });

  it("fetches distant thunder only in a storm and plays one rumble at a time", async () => {
    vi.useFakeTimers();
    const { attachWeatherSound, setWeatherSound } = await setup();
    const { starts } = audio();
    const fetch = vi.fn().mockResolvedValue({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(16)) });
    vi.stubGlobal("fetch", fetch);
    const weather = signal(ws({}));
    let minute = 40;
    const detach = attachWeatherSound(weather, () => minute);
    const storm: WeatherState = { ...ws({}), front: { kind: "thunderstorm", start: 0, peakStart: 60, peakEnd: 200, end: 260, strength: 1, direction: 0, dry: true, intensity: 1 } };
    try {
      setWeatherSound(true);
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).not.toHaveBeenCalled();
      minute = 50;
      weather.value = storm;
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).toHaveBeenCalledWith(expect.stringContaining("weather-thunder.ogg"), expect.anything());
      expect(starts).toHaveBeenCalledTimes(3);
      minute = 60;
      weather.value = { ...storm };
      expect(starts).toHaveBeenCalledTimes(4);
      for (minute of [80, 90, 110]) weather.value = { ...storm };
      expect(starts).toHaveBeenCalledTimes(4);
    } finally { detach(); vi.useRealTimers(); }
  });

  it("retains synthesized sources when the recording is unavailable", async () => {
    vi.useFakeTimers();
    const { attachWeatherSound, setWeatherSound } = await setup();
    const { starts, decode } = audio();
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    const detach = attachWeatherSound(signal(ws({ precip: 3 })));
    try {
      setWeatherSound(true);
      await vi.advanceTimersByTimeAsync(500);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(decode).not.toHaveBeenCalled();
      expect(starts).toHaveBeenCalledTimes(3);
    } finally { detach(); vi.useRealTimers(); }
  });
});
