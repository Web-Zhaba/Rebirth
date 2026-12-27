import { describe, expect, it, vi } from "vitest";
import { keyToTile, tileAt, tileKey } from "../geo/mercator";
import { habitatDemand, habitatReach, HABITAT_BASE, HABITAT_COARSE, HABITAT_FINE, HabitatPages, TREE_FAR_CAP } from "./habitatPages";
import { DRAPE_SIZE } from "../bake/drape";

describe("fixed-source vegetation residency", () => {
  it("streams multi-zoom forest cover out to 60+ km while respecting the polar atlas limit", () => {
    expect(habitatReach(56, 60_000)).toBeGreaterThanOrEqual(45_000);
    expect(habitatReach(56, TREE_FAR_CAP)).toBeGreaterThanOrEqual(45_000);
    expect(habitatReach(84, TREE_FAR_CAP)).toBeLessThan(12_000);
    const demand = habitatDemand(56, 42, true, 60_000);
    const { x, y } = tileAt(42, 56, HABITAT_BASE);
    expect(demand.has(tileKey(HABITAT_BASE, x + 2, y))).toBe(true);
    const coarse = tileAt(42, 56, HABITAT_COARSE);
    expect(demand.has(tileKey(HABITAT_COARSE, coarse.x + 1, coarse.y))).toBe(true);
    expect(demand.size).toBeLessThanOrEqual(160);
  });
  it("requests stable near, mid, and coarse coverage, with bounded polar and date-line keys", () => {
    for (const lat of [0, 59, 84, -84]) {
      const keys = habitatDemand(lat, 179.999, true);
      expect(keys.size).toBeLessThanOrEqual(160);
      expect(new Set([...keys.keys()].map((k) => keyToTile(k).z))).toEqual(new Set([10, 12, 15]));
      for (const key of keys.keys()) {
        const { z, x, y } = keyToTile(key);
        expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(2 ** z);
        expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThan(2 ** z);
      }
      const { x, y } = tileAt(179.999, lat, HABITAT_FINE);
      expect(keys.has(tileKey(HABITAT_FINE, x, y))).toBe(true);
    }
    const far = habitatDemand(56, 42, false);
    expect([...far.keys()].every((k) => keyToTile(k).z === HABITAT_BASE || keyToTile(k).z === HABITAT_COARSE)).toBe(true);
  });

  it("preserves a near page through unrelated terrain revisions and never chooses arbitrary terrain data", () => {
    vi.stubGlobal("GPUTextureUsage", { TEXTURE_BINDING: 1, COPY_DST: 2 });
    const messages: { type: string; id: number; z: number; x: number; y: number }[] = [];
    class WorkerStub { postMessage(m: typeof messages[number]) { messages.push(m); } }
    vi.stubGlobal("Worker", WorkerStub);
    try {
      const device = { createTexture: () => ({}), queue: { writeTexture: () => {} } } as unknown as GPUDevice;
      const p = new HabitatPages(device, 192, new WorkerStub() as unknown as Worker), cover = new Uint8Array(DRAPE_SIZE ** 2).fill(7), blocks = new Float32Array(1280);
      p.update(59, 37, 100, true);
      const coarse = tileAt(37, 59, HABITAT_COARSE), base = tileAt(37, 59, HABITAT_BASE), fine = tileAt(37, 59, HABITAT_FINE);
      const copy = (z: number, x: number, y: number) => p.stream.putBack([{ key: tileKey(z, x, y), cover, blocks }]);
      copy(HABITAT_COARSE, coarse.x, coarse.y); p.update(59, 37, 100, true);
      expect(p.best(15, fine.x, fine.y)?.z).toBe(10);
      copy(HABITAT_BASE, base.x, base.y); p.update(59, 37, 100, true);
      expect(p.best(15, fine.x, fine.y)?.z).toBe(12);
      copy(HABITAT_FINE, fine.x, fine.y); p.update(59, 37, 100, true);
      const resident = p.best(15, fine.x, fine.y);
      expect(resident?.z).toBe(15);
      for (let i = 0; i < 100; i++) p.update(59, 37, 100, true);
      expect(p.best(15, fine.x, fine.y)).toBe(resident);
      expect(p.best(15, 0, 0)).toBeNull();
      expect(p.resident).toBe(3);
    } finally { vi.unstubAllGlobals(); }
  });
});
