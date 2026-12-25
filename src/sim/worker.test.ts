import { afterEach, expect, it, vi } from "vitest";
import type { FromWorker, ToWorker } from "./protocol";

const storage = vi.hoisted(() => ({
  get: vi.fn(async () => undefined),
  put: vi.fn(async () => {}),
  clear: vi.fn(async () => {}),
}));
const resourceStorage = vi.hoisted(() => ({
  get: vi.fn(async () => undefined),
  put: vi.fn(async () => {}),
  clear: vi.fn(async () => {}),
}));
vi.mock("./idbStorage", () => ({ idbStorage: storage, idbStorageV5: () => resourceStorage, readLegacyIdbV5: async () => undefined }));
vi.mock("./worldSampler", () => ({
  worldSampler: async () => ({ land: "meadow", slope: 0 }),
  worldElevation: async () => 0,
  worldBiome: async () => "broadleaf",
  worldRegion: async () => { throw new Error("offline fixture"); },
  worldWoodland: async () => { throw new Error("offline fixture"); },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.doUnmock("./saveNamespace");
  vi.doUnmock("./resourceProtocol");
  vi.resetModules();
});

async function workerWithLock(available: boolean, resourceMode = false) {
  // Exercise both namespace paths independently of the chosen public release flag.
  vi.doMock("./saveNamespace", async original => ({ ...await original<typeof import("./saveNamespace")>(), RESOURCE_V5_ENABLED: resourceMode }));
  vi.doMock("./resourceProtocol", () => ({ RESOURCE_V5_PRIVATE_QA: false }));
  vi.useFakeTimers();
  const postMessage = vi.fn<(msg: FromWorker) => void>();
  const self: { postMessage: typeof postMessage; onmessage?: (e: { data: ToWorker }) => void } = { postMessage };
  let released = false;
  const request = vi.fn(async (name: string, options: LockOptions, run: (lock: object | null) => Promise<unknown>) => {
    const result = await run(available ? { name, mode: options.mode ?? "exclusive" } : null);
    released = true;
    return result;
  });
  vi.stubGlobal("self", self);
  vi.stubGlobal("navigator", { locks: { request } });
  await import("./worker");
  return { send: (data: ToWorker) => self.onmessage?.({ data }), postMessage, request, released: () => released };
}

const now = 1_800_000_000_000;
const load: ToWorker = { t: "load", now, legacy: null };
const found: ToWorker = { t: "found", now, city: { name: "Речной", lat: 50, lng: 37, foundedAt: now }, elevation: 0 };

it("blocks all save operations when another tab holds the lock", async () => {
  const worker = await workerWithLock(false);
  worker.send(load);
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.postMessage).toHaveBeenCalledWith({ t: "loadFailed", reason: "locked" });
  worker.send(found);
  worker.send({ t: "flush" });
  worker.send({ t: "reset" });
  await vi.advanceTimersByTimeAsync(0);
  expect(storage.get).not.toHaveBeenCalled();
  expect(storage.put).not.toHaveBeenCalled();
  expect(storage.clear).not.toHaveBeenCalled();
});

it("holds the lock after loading and keeps it while the owning tab is hidden", async () => {
  const worker = await workerWithLock(true);
  worker.send(load);
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.request).toHaveBeenCalledWith("rebirth-save", { ifAvailable: true }, expect.any(Function));
  expect(worker.postMessage).toHaveBeenCalledWith({ t: "loaded", save: null, migrated: false });
  worker.send(found);
  await vi.advanceTimersByTimeAsync(0);
  worker.send({ t: "visibility", hidden: true, now });
  worker.send({ t: "flush" });
  await vi.advanceTimersByTimeAsync(0);
  expect(storage.put).toHaveBeenCalledTimes(2);
  expect(worker.released()).toBe(false);
});

it("V5 refuses a competing tab before reading either save namespace", async () => {
  const worker = await workerWithLock(false, true);
  worker.send(load);
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.request).toHaveBeenCalledWith("rebirth-independent-v5-save", { ifAvailable: true }, expect.any(Function));
  expect(worker.postMessage).toHaveBeenCalledWith({ t: "loadFailed", reason: "locked" });
  worker.send(found);
  worker.send({ t: "flush" });
  worker.send({ t: "reset" });
  await vi.advanceTimersByTimeAsync(0);
  for (const store of [storage, resourceStorage]) {
    expect(store.get).not.toHaveBeenCalled();
    expect(store.put).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
  }
});

it("V5 keeps its own lock, exposes legacy bytes read-only and refuses V4 founding", async () => {
  const worker = await workerWithLock(true, true), legacy = "synthetic earlier save";
  worker.send({ ...load, t: "load", legacy });
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.request).toHaveBeenCalledWith("rebirth-independent-v5-save", { ifAvailable: true }, expect.any(Function));
  expect(worker.postMessage).toHaveBeenCalledWith({ t: "resourceLegacy", present: true });
  expect(worker.postMessage).toHaveBeenCalledWith({ t: "loaded", save: null, migrated: false });
  worker.send({ t: "resource", id: 1, request: { kind: "legacyArchive" } });
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.postMessage).toHaveBeenCalledWith({ t: "resourceResult", id: 1, ok: true, data: legacy });
  worker.send(found);
  await vi.advanceTimersByTimeAsync(0);
  expect(worker.postMessage).toHaveBeenCalledWith({ t: "foundFailed" });
  worker.send({ t: "visibility", hidden: true, now });
  worker.send({ t: "flush" });
  await vi.advanceTimersByTimeAsync(0);
  expect(resourceStorage.get).toHaveBeenCalledTimes(1);
  expect(resourceStorage.put).not.toHaveBeenCalled();
  expect(storage.get).not.toHaveBeenCalled();
  expect(storage.put).not.toHaveBeenCalled();
  expect(storage.clear).not.toHaveBeenCalled();
  expect(worker.released()).toBe(false);
});
