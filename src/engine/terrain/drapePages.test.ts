import { describe, expect, it, vi } from "vitest";
import { DRAPE_MAX_ZOOM, DRAPE_SIZE } from "../bake/drape";
import { tileKey } from "../geo/mercator";
import { DrapePages } from "./drapePages";

describe("drape page residency", () => {
  it("retains vegetation for CPU picking as long as it is resident on the GPU", () => {
    vi.stubGlobal("GPUTextureUsage", { TEXTURE_BINDING: 4, COPY_DST: 2 });
    try {
      const device = { createTexture: () => ({}), queue: { writeTexture: () => {} } } as unknown as GPUDevice;
      const pages = new DrapePages(device, 80);
      const rgba = new Uint8Array(DRAPE_SIZE * DRAPE_SIZE * 4);
      const cover = new Uint8Array(DRAPE_SIZE * DRAPE_SIZE).fill(1);
      const blocks = new Float32Array();
      const page = (x: number) => ({ key: tileKey(DRAPE_MAX_ZOOM, x, 100), rgba, cover, blocks });
      for (let x = 0; x < 80; x++) {
        pages.frame++;
        pages.upload([page(x)]);
      }
      const older = pages.best(DRAPE_MAX_ZOOM, 0, 100);
      expect(older?.water).toBeNull(); // out of the CPU water-mask cache
      expect(older?.cover).toBe(cover); // still the same cells that render trees on the GPU
      pages.frame++;
      pages.upload([page(80)]);
      expect(pages.has(page(1).key)).toBe(false); // vegetation follows eviction of the GPU page
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
