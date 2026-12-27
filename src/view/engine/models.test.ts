import type { Signal } from "@preact/signals";
import { afterAll, expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import type { ModelItem } from "../../map/modelItems";
import { standAt } from "../../map/life";
import { DEFAULT_FLAG } from "../../sim/heraldry";
import { frame, lifeRests } from "../../simClient";
import { makeFrame, type Frame } from "../../world/frame";
import { buildingItems } from "../layers/buildings";
import { roadItems } from "../layers/roads";
import { displayedRests } from "../workSpots";
import { attachModels } from "./models";

vi.mock("../../simClient", async () => {
  const { signal } = await import("@preact/signals");
  return { frame: signal(null), city: signal(null), lifeRests: signal([]), state: signal(null), fpView: signal(null) };
});
vi.mock("../layers/buildings", async () => ({ buildingItems: (await import("@preact/signals")).signal([]) }));
vi.mock("../layers/fieldModels", async () => {
  const { signal } = await import("@preact/signals");
  return { fieldModelItems: () => signal([]) };
});
vi.mock("../layers/fieldPatches", async () => ({ fieldPatchItems: (await import("@preact/signals")).signal([]) }));
vi.mock("../layers/roads", async () => ({ roadItems: (await import("@preact/signals")).signal([]) }));
vi.mock("../layers/ruins", async () => ({ ruinWallPieces: (await import("@preact/signals")).signal([]) }));
vi.mock("../../engine/scene/townMesh", () => ({
  TOWN_VERTEX_FLOATS: 15,
  FOOT_VERTEX_FLOATS: 6,
  TownMesh: class {
    setOrigin() {}
    setRoads = vi.fn();
    setBuildings = vi.fn();
    patchBuilding = vi.fn();
    toLocal = () => [0, 0, 1];
  },
}));
vi.hoisted(() => vi.stubGlobal("window", {}));

it("uploads only the changed model group and rebuilds both after the origin changes", () => {
  let draw!: (now: number) => void;
  const engine = {
    frameU: {},
    state: { distance: 83 },
    drawables: [],
    terrain: { pages: { hold() {}, release() {}, has: () => true } },
    groundAt: () => 0,
    groundZoomAt: () => 11,
    metersPerPixel: () => 1000,
    light: () => ({ sun: [0, 0, 1] }),
    onBeforeFrame: (callback: typeof draw) => (draw = callback),
  } as unknown as Engine;
  const origin = frame as Signal<Frame | null>;
  const buildings = buildingItems as Signal<ModelItem[]>;
  const roads = roadItems as Signal<ModelItem[]>;
  const house: ModelItem = { id: 1, ring: [[0, 4], [8, 4], [8, 12], [0, 12]], height: 4, kind: "izba", style: "town", progress: 0.25 };
  origin.value = makeFrame(50, 30);
  buildings.value = [house];
  roads.value = [{ id: 2, ring: [[0, 0], [20, 0]], height: 0, kind: "path", style: "road", progress: 1 }];
  const mesh = attachModels(engine, {});
  draw(0);
  expect(mesh.setRoads).toHaveBeenCalledTimes(1);
  expect(mesh.setBuildings).toHaveBeenCalledTimes(1);

  buildings.value = [{ ...house, progress: 0.5 }];
  draw(1);
  expect(mesh.setRoads).toHaveBeenCalledTimes(1);
  expect(mesh.setBuildings).toHaveBeenCalledTimes(2);

  origin.value = makeFrame(51, 31);
  draw(2);
  expect(mesh.setRoads).toHaveBeenCalledTimes(2);
  expect(mesh.setBuildings).toHaveBeenCalledTimes(3);

  const hall: ModelItem = { ...house, kind: "townhall", progress: 1, flag: DEFAULT_FLAG };
  buildings.value = [hall];
  draw(3);
  buildings.value = [{ ...hall, flag: { ...DEFAULT_FLAG, field: "#884422" } }];
  draw(4);
  expect(mesh.setBuildings).toHaveBeenCalledTimes(5);
  expect(mesh.setRoads).toHaveBeenCalledTimes(2);
  buildings.value = [structuredClone(buildings.value[0])];
  draw(5);
  expect(mesh.setBuildings).toHaveBeenCalledTimes(5);

  buildings.value = [{ ...house, kind: "market", progress: 1, ring: [[0, 4], [15, 4], [15, 20], [0, 20]] }];
  const base = { who: 1, sex: "m" as const, age: 30, home: [1, 2] as [number, number] };
  const work = { at: [2, 5] as [number, number], from: 420, to: 1140 };
  lifeRests.value = [
    { ...base, work: { ...work, station: { building: 1, index: 0 } } },
    { ...base, who: 2, work: { ...work, station: { building: 1, index: 1 } } },
    { ...base, who: 3, work: { ...work, station: { building: 1, index: 99 } } },
  ];
  draw(6);
  const [first, second, overflow] = displayedRests.peek();
  const working = standAt(first, [], 600)!;
  expect(working).toMatchObject({ working: true, height: 0.03 });
  expect(working.at).not.toEqual(work.at);
  expect(second.work?.at).not.toEqual(working.at);
  expect(overflow.work?.at).toEqual(work.at);
  expect(standAt(first, [], 1200)).toMatchObject({ at: base.home, working: false });

  // A new burn changes only the material lane of the affected pack, including
  // a restored building. No re-upload of neighbours or loss of facade codes.
  const town = { ...house, progress: 1 };
  const old: ModelItem = { ...town, id: 8, style: "heritage", kind: "house", ring: [[12, 4], [20, 4], [20, 12], [12, 12]] };
  buildings.value = [town, old];
  draw(7);
  const uploads = vi.mocked(mesh.setBuildings).mock.calls;
  const before = uploads.length;
  const original = uploads.at(-1)![0].vertices;
  buildings.value = [town, { ...old, damage: 166 }];
  draw(8);
  expect(mesh.setBuildings).toHaveBeenCalledTimes(before);
  expect(mesh.patchBuilding).toHaveBeenCalledTimes(1);
  const [offset, data] = vi.mocked(mesh.patchBuilding).mock.calls[0];
  expect(offset).toBeGreaterThan(0);
  expect(offset + data.byteLength).toBe(original.byteLength);
  const start = offset / Float32Array.BYTES_PER_ELEMENT;
  for (let j = 12; j < data.length; j += 15) {
    expect(data[j]).toBe(original[start + j] + (166 << 6));
  }
  buildings.value = [town, { ...old, damage: 166 }];
  draw(9);
  expect(mesh.patchBuilding).toHaveBeenCalledTimes(1);
  buildings.value = [town, old];
  draw(10);
  expect(mesh.patchBuilding).toHaveBeenCalledTimes(2);
  expect(data).toEqual(original.slice(start));
  buildings.value = [{ ...town, damage: 32 }, old];
  draw(11);
  expect(mesh.patchBuilding).toHaveBeenCalledTimes(3);
  expect(vi.mocked(mesh.patchBuilding).mock.calls[2][0]).toBe(0);
  expect(mesh.setBuildings).toHaveBeenCalledTimes(before);

  origin.value = makeFrame(55, 31);
  expect(displayedRests.peek()).toBe(lifeRests.peek());
});

// Vitest reuses workers (isolate:false); do not leak render fakes into another suite.
afterAll(() => {
  vi.doUnmock("../../simClient");   vi.doUnmock("../layers/buildings");   vi.doUnmock("../layers/fieldModels");   vi.doUnmock("../layers/fieldPatches");   vi.doUnmock("../layers/roads");   vi.doUnmock("../layers/ruins");   vi.doUnmock("../../engine/scene/townMesh");
  vi.resetModules();
});
