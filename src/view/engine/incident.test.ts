import { signal } from "@preact/signals";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import type { Incident } from "../../engine/scene/incident";
import { MAX_EMITTERS } from "../../engine/scene/incidentBatch";
import { SPREAD } from "../../sim/fireSpread";
import type { WeatherState } from "../../sim/weather";
import { frame, state } from "../../simClient";
import { makeFrame } from "../../world/frame";
import { attachIncident } from "./incident";

vi.mock("../../simClient", async () => {
  const { signal } = await import("@preact/signals");
  return { frame: signal(null), state: signal(null) };
});
vi.mock("../../engine/scene/incident", () => ({ Incident: class { looks = []; } }));

afterEach(() => vi.unstubAllGlobals());

it("has a render slot for every simultaneous fire", () => {
  expect(MAX_EMITTERS).toBeGreaterThanOrEqual(SPREAD.active);
});

it("keeps tree anchors through promotion and updates terrain only on ground changes", () => {
  vi.stubGlobal("window", {});
  frame.value = makeFrame(60, 30);
  const drawables: Incident[] = [];
  let tick!: (now: number) => void;
  const engine = {
    drawables, groundVersion: 1, groundAt: vi.fn(() => 12), metersPerPixel: () => 0.1,
    onBeforeFrame: (fn: typeof tick) => { tick = fn; },
  };
  const weather = signal<WeatherState | null>(null);
  const anchors = attachIncident(engine as unknown as Engine, weather);
  tick(0);
  expect(drawables).toHaveLength(0);
  const a = { x: 10, y: 1, at: 5, phase: "burning", intensity: 1, buildingId: 0 } as const;
  const b = { ...a, x: 20, phase: "smoulder", intensity: 0.3 } as const;
  weather.value = { now: { wind: 5 }, fire: { ...a, neighbors: [b], direction: Math.PI / 2 } } as WeatherState;
  tick(10);
  const pins = anchors();
  expect(pins).toHaveLength(2);
  expect(drawables).toHaveLength(1);
  const looks = drawables[0].looks;
  expect(looks.map(l => l.burning)).toEqual([true, false]);
  expect(looks[1].windY).toBeCloseTo(5);
  expect(looks[0].time).not.toBe(looks[1].time);
  const origin = looks[1].origin;
  weather.value.fire = { ...b, phase: "burning", intensity: 0.7, neighbors: [a] };
  tick(20);
  expect(anchors()).toBe(pins);
  expect(looks[0].origin).toBe(origin);
  expect(engine.groundAt).toHaveBeenCalledTimes(2);
  engine.groundVersion++;
  tick(30);
  expect(engine.groundAt).toHaveBeenCalledTimes(4);
  expect(anchors()).toBe(pins);
  weather.value = null;
  tick(40);
  expect(anchors()).toHaveLength(0);
  expect(looks).toHaveLength(0);
});

it("renders a full front in one drawable and excludes roofs from the tree mask", () => {
  vi.stubGlobal("window", {});
  frame.value = makeFrame(60, 30);
  const drawables: Incident[] = [];
  let tick!: (now: number) => void;
  const engine = {
    drawables, groundVersion: 1, groundAt: vi.fn(() => 12), metersPerPixel: () => 0.1,
    onBeforeFrame: (fn: typeof tick) => { tick = fn; },
  };
  const weather = signal<WeatherState | null>(null);
  const anchors = attachIncident(engine as unknown as Engine, weather);
  const tree = { x: 10, y: 1, at: 5, phase: "burning", intensity: 0.9, buildingId: 0 } as const;
  const house = { ...tree, structureId: 7, y: 12.5 };
  const trees = Array.from({ length: MAX_EMITTERS - 1 }, (_, i) => ({ ...tree, x: i * 8 }));
  state.value = { gameMinutes: 10, buildings: { 7: { id: 7, height: 7, lot: { w: 2, d: 1 } } } } as unknown as typeof state.value;
  weather.value = { now: { wind: 5 }, fire: { ...house, neighbors: trees } } as unknown as WeatherState;
  tick(0);
  expect(drawables).toHaveLength(1);
  const looks = drawables[0].looks;
  expect(looks).toHaveLength(MAX_EMITTERS);
  expect(looks[0]).toMatchObject({ height: 7.8, crown: -1 });
  const pins = anchors();
  expect(pins).toHaveLength(MAX_EMITTERS - 1);
  state.value = null;
  tick(10);
  expect(looks).toHaveLength(MAX_EMITTERS - 1);
  expect(anchors()).toBe(pins);
  expect(engine.groundAt).toHaveBeenCalledTimes(MAX_EMITTERS);
});

// Vitest reuses workers (isolate:false); do not leak render fakes into another suite.
afterAll(() => {
  vi.doUnmock("../../simClient");   vi.doUnmock("../../engine/scene/incident");
  vi.resetModules();
});
