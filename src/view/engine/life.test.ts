import { signal } from "@preact/signals";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import type { TownMesh } from "../../engine/scene/townMesh";
import { buildCartRig } from "../../map/cartModel";
import type { Rest, Trip } from "../../map/life";
import { CART_SPEED } from "../../sim/life";
import { makeFrame } from "../../world/frame";
import type { View } from "../view";
import { attachLife } from "./life";

vi.mock("../../map/tools", () => ({ tool: { value: null } }));
vi.mock("../../engine/scene/townMesh", () => ({ FIGURE_VERTEX_FLOATS: 9, FOOT_VERTEX_FLOATS: 6 }));
vi.mock("../../engine/scene/dots", () => ({
  DOT_FLOATS: 8,
  colourBits: Number,
  writeDot: vi.fn(),
  Dots: class {
    setOrigin() {}
    toLocal = (v: readonly [number, number, number]) => [...v];
    local = (_lat: number, _lng: number, h: number) => [0, 0, h];
    set = vi.fn();
  },
}));

it("renders each fisher once and tracks the visible boat and shore hand back to the hut", () => {
  let draw!: (now: number) => void;
  const frame = makeFrame(55, 37);
  const engine = {
    frameU: {}, drawables: [], width: 800, height: 600,
    view: { eye: [0, -30, 20], viewportH: 600, tanHalfY: .58 },
    state: { distance: 36, heading: 0 },
    onBeforeFrame: (fn: typeof draw) => (draw = fn),
    metersPerPixel: () => .15, groundAt: () => 10, project: () => [400, 300],
    terrain: { waterAt: (lat: number, lng: number) => Number(frame.toLocal(lng, lat)[0] > 9.5) },
  } as unknown as Engine;
  let vertices = 0;
  const town = {
    look: { light: [0, 0, 1], sunStrength: 1 },
    setFigures: (_: Float32Array, count: number) => { vertices = count; }, setFootShadows() {},
  } as unknown as TownMesh;
  const crew: Rest[] = [0, 1].map(index => ({
    who: index + 1, age: 30, sex: "m", home: null, workDoor: [0, 0],
    work: { from: 420, to: 1140, at: [35, 0], boat: index ? true : undefined, fishing: { index, reach: 100 } },
  }));
  const boat: Trip = { id: 21, who: 2, purpose: "work", midday: true, kind: "boat",
    pts: [[1, 0], [60, 0]], depart: 480, speed: 40 };
  const life = attachLife(engine, {} as View, town, {
    frame: signal(frame), trips: signal([boat]), rests: signal(crew), gameMinutes: signal(120), gameMinPerSec: () => 4,
  });
  let wentOut = false, delivered = false;
  for (let i = 0; i < 220; i++) {
    draw(i * 200);
    const poses = life.walkersSnapshot();
    expect(poses).toHaveLength(2);
    expect(vertices).toBeGreaterThan(0);
    expect(poses.find(p => p.who === 1)!.x).toBeLessThan(9.5);
    const afloat = life.activeWalk(2)!;
    const eye = life.residentEye(2)!;
    expect(frame.toLocal(eye.lng, eye.lat)[0]).toBeCloseTo(afloat.pos[0], 5);
    if (afloat.trip.kind === "boat") {
      expect(afloat.pos[0]).toBeGreaterThan(9.5);
      wentOut = true;
    }
    if (wentOut && afloat.pos[0] === 0 && afloat.trip.carryCargo === "food") delivered = true;
  }
  expect(delivered).toBe(true);
});

describe("attachLife cart rendering", () => {
  it("draws carts as 3D models with contact shadows up close and falls back to dots far away", () => {
    let draw!: (now: number) => void;
    let distance = 40;
    const engine = {
      frameU: {},
      drawables: [],
      width: 800,
      height: 600,
      view: { eye: [0, -40, 25], viewportH: 600, tanHalfY: Math.tan((30 * Math.PI) / 180) },
      get state() {
        return { distance, heading: 0, eyeAnchor: null };
      },
      onBeforeFrame: (f: typeof draw) => (draw = f),
      metersPerPixel: () => 0.25,
      groundAt: () => 10,
      project: () => [400, 300],
    } as unknown as Engine;

    const setFigures = vi.fn();
    const setFootShadows = vi.fn();
    const town = {
      look: { light: [0, 0, 1], sunStrength: 1 },
      setFigures,
      setFootShadows,
    } as unknown as TownMesh;

    const cartTrip: Trip = {
      id: 1,
      kind: "cart",
      cargo: "logs",
      pts: [
        [0, 0],
        [100, 0],
      ],
      depart: 360,
      speed: CART_SPEED,
    };

    const view = {} as View;
    attachLife(engine, view, town, {
      frame: signal(makeFrame(55, 37)),
      trips: signal([cartTrip]),
      rests: signal([]),
      gameMinutes: signal(0), // 06:00 -> depart 360
      gameMinPerSec: () => 4,
    });

    const dots = engine.drawables[0] as unknown as { set: ReturnType<typeof vi.fn> };

    const cartOnlyVerts = buildCartRig("logs", 1).vertices;

    const listen = vi.fn();
    const off = view.onSettlementSound!(listen);
    draw(0);
    expect(listen.mock.lastCall?.[0].cart.gain).toBeGreaterThan(0);
    expect(setFigures).toHaveBeenCalledTimes(1);
    expect(setFigures.mock.calls[0][1]).toBeGreaterThan(cartOnlyVerts);
    expect(setFootShadows).toHaveBeenLastCalledWith(expect.any(Float32Array), 12);
    expect(dots.set).toHaveBeenCalledWith(1, expect.any(Float32Array), 0);

    setFigures.mockClear();
    setFootShadows.mockClear();
    dots.set.mockClear();
    distance = 2000;
    draw(100);
    expect(listen).toHaveBeenLastCalledWith({});
    off();
    expect(setFigures).toHaveBeenLastCalledWith(expect.any(Float32Array), 0);
    expect(setFootShadows).toHaveBeenLastCalledWith(expect.any(Float32Array), 0);
    expect(dots.set).toHaveBeenCalledWith(1, expect.any(Float32Array), 1);
  });
});

// Vitest reuses workers (isolate:false); do not leak render fakes into another suite.
afterAll(() => {
  vi.doUnmock("../../map/tools");   vi.doUnmock("../../engine/scene/townMesh");   vi.doUnmock("../../engine/scene/dots");
  vi.resetModules();
});
