import { signal } from "@preact/signals";
import { afterAll, expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import type { TownMesh } from "../../engine/scene/townMesh";
import type { Rest, Trip } from "../../map/life";
import { villagerLook } from "../../map/villagerModel";
import { makeFrame } from "../../world/frame";
import type { View } from "../view";
import { attachLife } from "./life";
import { residentEyeAt } from "./residentEye";

vi.mock("../../map/tools", () => ({ tool: { value: null } }));
vi.mock("../../engine/scene/townMesh", () => ({ FIGURE_VERTEX_FLOATS: 9, FOOT_VERTEX_FLOATS: 6 }));
vi.mock("../../engine/scene/dots", () => ({
  DOT_FLOATS: 8, colourBits: Number, writeDot: vi.fn(),
  Dots: class {
    setOrigin() {}
    toLocal = (v: readonly [number, number, number]) => [...v];
    local = () => [0, 0, 0];
    set = vi.fn();
  },
}));

const frame = makeFrame(55, 37);
const rest: Rest = { who: 13, age: 6.7, sex: "f", home: [0, 0] };
const walk: Trip = { id: 8, who: rest.who, kind: "walk", pts: [[0, 0], [10, 0], [10, -5]], depart: 1439, speed: 5 };

it("follows a walk through midnight, turning with the path and scaling to the resident", () => {
  const ground = vi.fn(() => 123);
  const eye = residentEyeAt(rest, [walk], 0.5, frame, ground)!;
  const [lng, lat] = frame.toLngLat(7.5, 0);
  expect(ground).toHaveBeenCalledWith(lat, lng);
  expect(eye).toEqual({ lat, lng, h: 123 + 1.6 * villagerLook(13, 6, "f").scale, heading: 90 });
  expect(residentEyeAt(rest, [walk], 1.5, frame, ground)?.heading).toBe(180);
});

it("uses the authored station elevation and facing instead of terrain", () => {
  const work: Rest["work"] = { from: 30, to: 600, at: [0, 0], facing: Math.PI, height: 212 };
  const eye = residentEyeAt({ ...rest, work }, [], 40, frame, () => null)!;
  expect(eye.heading).toBe(270);
  expect(eye.h).toBeCloseTo(212 + 1.6 * villagerLook(13, 6, "f").scale);
});

it("does not invent a pose indoors, without ground or outside the town", () => {
  expect(residentEyeAt({ ...rest, home: null }, [], 0, frame, () => 0)).toBeNull();
  expect(residentEyeAt(rest, [], 0, frame, () => null)).toBeNull();
  expect(residentEyeAt(rest, [], 0, null, () => 0)).toBeNull();
});

it("prefers liveWalk position and heading when supplied", () => {
  const ground = vi.fn(() => 50);
  const eye = residentEyeAt(rest, [walk], 0.5, frame, ground, { at: [3, 4], dir: [0, 1] })!;
  const [lng, lat] = frame.toLngLat(3, 4);
  expect(eye).toEqual({ lat, lng, h: 50 + 1.6 * villagerLook(13, 6, "f").scale, heading: 0 });
  const offWalk = residentEyeAt(rest, [walk], 0.5, frame, ground, null)!;
  const [homeLng, homeLat] = frame.toLngLat(0, 0);
  expect(offWalk.lat).toBe(homeLat);
  expect(offWalk.lng).toBe(homeLng);
});

it("tracks by id across snapshots even outside dot range and redraws immediately on visibility changes", () => {
  let draw!: (now: number) => void;
  let mpp = 1000;
  const engine = {
    frameU: {}, drawables: [], view: null,
    onBeforeFrame: (f: typeof draw) => (draw = f),
    metersPerPixel: () => mpp, groundAt: () => 10,
  } as unknown as Engine;
  const town = { look: { light: [0, 0, 1], sunStrength: 1 }, setFigures() {}, setFootShadows() {} } as unknown as TownMesh;
  const rests = signal([rest]);
  const life = attachLife(engine, {} as View, town, {
    frame: signal(frame), trips: signal([]), rests, gameMinutes: signal(0), gameMinPerSec: () => 0,
  });
  const dots = engine.drawables[0] as unknown as { set: ReturnType<typeof vi.fn> };
  draw(0);
  expect(life.residentEye(13)?.lat).toBe(55);
  expect(life.residentEye(14)).toBeNull();
  mpp = 1;
  draw(100);
  expect(dots.set).toHaveBeenLastCalledWith(2, expect.any(Float32Array), 1);
  life.hideResident(13);
  draw(101);
  expect(dots.set).toHaveBeenLastCalledWith(2, expect.any(Float32Array), 0);
  expect(life.residentEye(13)?.lat).toBe(55);
  life.hideResident(null);
  draw(102);
  expect(dots.set).toHaveBeenLastCalledWith(2, expect.any(Float32Array), 1);
  rests.value = [{ ...rest, who: 14 }];
  expect(life.residentEye(13)).toBeNull();
  expect(life.residentEye(14)?.lat).toBe(55);
});

// Vitest reuses workers (isolate:false); do not leak render fakes into another suite.
afterAll(() => {
  vi.doUnmock("../../map/tools");   vi.doUnmock("../../engine/scene/townMesh");   vi.doUnmock("../../engine/scene/dots");
  vi.resetModules();
});
