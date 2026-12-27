import { afterAll, describe, expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import type { TownMesh } from "../../engine/scene/townMesh";
import { buildCartRig } from "../../map/cartModel";
import type { Rest, Trip } from "../../map/life";
import { CART_SPEED } from "../../sim/life";
import { makeFrame } from "../../world/frame";
import type { Neighbor } from "../../sim/region";
import { emptyRoads } from "../../sim/roads";
import { createNeighborLife } from "./neighborLife";
import { neighborItems } from "./neighborTowns";

vi.mock("../../map/modelItems", () => ({}));
vi.mock("../../simClient", () => ({
  gameMinPerSec: () => 4,
  gameNow: () => 120,
  state: { peek: () => null },
}));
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

describe("createNeighborLife renderer", () => {
  it("renders 3D builders, walkers and carts up close, falls back to dots far away, freezes on pause, and clears cleanly", () => {
    let distance = 35;
    let mpp = 0.25;
    const engine = {
      frameU: {},
      drawables: [],
      width: 800,
      height: 600,
      view: { eye: [0, -35, 20], viewportH: 600, tanHalfY: Math.tan((30 * Math.PI) / 180) },
      get state() {
        return { distance, heading: 0, eyeAnchor: null };
      },
      metersPerPixel: () => mpp,
      groundAt: () => 10,
      project: () => [400, 300],
    } as unknown as Engine;

    const setFigures = vi.fn();
    const setFootShadows = vi.fn();
    const mesh = {
      look: { light: [0, 0, 1], sunStrength: 1 },
      setFigures,
      setFootShadows,
    } as unknown as TownMesh;

    const cartTrip: Trip = {
      id: 101,
      kind: "cart",
      cargo: "planks",
      pts: [
        [0, 0],
        [80, 0],
      ],
      depart: 480, // 08:00
      speed: CART_SPEED,
    };
    const walkerTrip: Trip = {
      id: 102,
      kind: "walk",
      who: 1,
      sex: "m",
      age: 30,
      purpose: "errand",
      carry: true,
      carryCargo: "water",
      pts: [
        [5, 0],
        [65, 0],
      ],
      depart: 480,
      speed: 35,
    };
    const builderRest: Rest = {
      who: 2,
      sex: "f",
      age: 26,
      home: null,
      work: { at: [12, 8], from: 420, to: 1140, build: true, facing: 0.4 },
    };

    const life = createNeighborLife(engine);
    expect(engine.drawables).toHaveLength(0);
    life.setTarget(mesh, makeFrame(56, 42), [cartTrip, walkerTrip], [builderRest]);
    const dots = engine.drawables[0] as unknown as { set: ReturnType<typeof vi.fn> };

    // Up close at 08:00 (gameMinutes = 120 because START_MINUTE_OF_DAY = 360).
    life.update(0, 120, 4);
    const cartOnlyVerts = buildCartRig("planks", 1).vertices;
    expect(setFigures).toHaveBeenCalledTimes(1);
    // Draws cart + puller + carrying walker + builder = well above cartOnlyVerts.
    expect(setFigures.mock.calls[0][1]).toBeGreaterThan(cartOnlyVerts * 2);
    // Contact shadows for cart + puller + walker + builder = 4 * 6 = 24 vertices.
    expect(setFootShadows).toHaveBeenLastCalledWith(expect.any(Float32Array), 24);
    expect(dots.set).toHaveBeenCalledWith(1, expect.any(Float32Array), 0);
    expect(dots.set).toHaveBeenCalledWith(2, expect.any(Float32Array), 0);

    // Pausing keeps figures rendered cleanly without crashing.
    setFigures.mockClear();
    life.update(100, 120, 0);
    expect(setFigures).toHaveBeenCalledTimes(1);
    expect(setFigures.mock.calls[0][1]).toBeGreaterThan(cartOnlyVerts * 2);

    // Zooming out falls back from 3D figures to distant dots.
    setFigures.mockClear();
    setFootShadows.mockClear();
    dots.set.mockClear();
    distance = 2200;
    mpp = 4;
    life.update(200, 120, 4);
    expect(setFigures).toHaveBeenLastCalledWith(expect.any(Float32Array), 0);
    expect(setFootShadows).toHaveBeenLastCalledWith(expect.any(Float32Array), 0);
    expect(dots.set).toHaveBeenCalledWith(1, expect.any(Float32Array), 1); // cart dot
    expect(dots.set).toHaveBeenCalledWith(2, expect.any(Float32Array), 2); // walker + builder dots

    // Clearing empties figures, shadows and dots.
    setFigures.mockClear();
    setFootShadows.mockClear();
    dots.set.mockClear();
    life.clear();
    expect(setFigures).toHaveBeenLastCalledWith(expect.any(Float32Array), 0);
    expect(setFootShadows).toHaveBeenLastCalledWith(expect.any(Float32Array), 0);
    expect(dots.set).toHaveBeenCalledWith(1, expect.any(Float32Array), 0);
    expect(dots.set).toHaveBeenCalledWith(2, expect.any(Float32Array), 0);
  });

  it("maps local neighbor scenes into ModelItems with window lamps, live construction progress, upgrades and shelters", () => {
    const scene: NonNullable<Neighbor["scene"]> = {
      marketApproach: 40,
      buildings: {
        1: {
          id: 1,
          template: "izba",
          zone: "res",
          lot: { cx: 10, cy: 10, angle: 0, w: 1, d: 1 },
          side: 1,
          footprint: [[6, 6], [14, 6], [14, 14], [6, 14]],
          height: 5,
          state: "active",
          labor: 40,
          done: 40,
          created: 0,
          paid: true,
          level: 1,
          streak: 0,
        },
        2: {
          id: 2,
          template: "sawpit",
          zone: "craft",
          lot: { cx: 28, cy: 10, angle: 0, w: 1, d: 1 },
          side: 1,
          footprint: [[24, 6], [32, 6], [32, 14], [24, 14]],
          height: 4,
          state: "building",
          labor: 40,
          done: 16,
          created: 0,
          paid: true,
          level: 1,
          streak: 0,
        },
      },
      roads: emptyRoads(),
      techs: ["carpentry"],
      activeTech: null,
      shelters: [{ id: 7, kind: "leanTo", x: 0, y: 20, angle: 0 }],
      life: {
        day: 1,
        trips: [],
        rests: [],
        lights: [{ id: 1, x: 10, y: 10, kind: "house" }],
      },
    };
    const items = neighborItems(scene);
    const home = items.find((i) => i.id === 1);
    const build = items.find((i) => i.id === 2);
    const shelter = items.find((i) => i.id === "shelter:7");
    expect(home?.progress).toBe(1);
    expect(home?.lamp).toBe("house");
    expect(build?.progress).toBeCloseTo(0.4);
    expect(build?.lamp).toBeUndefined();
    expect(shelter?.style).toBe("shelter");
  });
});

// Vitest reuses workers (isolate:false); do not leak render fakes into another suite.
afterAll(() => {
  vi.doUnmock("../../map/modelItems");   vi.doUnmock("../../simClient");   vi.doUnmock("../../engine/scene/townMesh");   vi.doUnmock("../../engine/scene/dots");
  vi.resetModules();
});
