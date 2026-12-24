import { beforeAll, describe, expect, it } from "vitest";
import { tileKey, tileToLngLat } from "../geo/mercator";
import { BLOCKS, PAGE_SIZE } from "../bake/terrarium";
import { DEM_MAX_ZOOM, HeightPages } from "./heightPages";

const device = {
  createTexture: () => ({}),
  queue: { writeTexture: () => {} },
} as unknown as GPUDevice;

const page = (x: number) => ({
  key: tileKey(DEM_MAX_ZOOM, x, 100),
  heights: new Float32Array(PAGE_SIZE * PAGE_SIZE),
  blocks: new Float32Array(BLOCKS * BLOCKS * 2),
  min: 0,
  max: 0,
});

describe("HeightPages.hold", () => {
  beforeAll(() => {
    // Node has no WebGPU: the flags only need to exist for the texture descriptor.
    Object.assign(globalThis, { GPUTextureUsage: { TEXTURE_BINDING: 4, COPY_DST: 2 } });
  });

  it("keeps a held page and its CPU copy through a pool's worth of newer pages", () => {
    const pages = new HeightPages(device, 100); // more than the 64 CPU copies kept
    const town = page(0);
    pages.hold(town.key);
    pages.upload([town]);
    for (let x = 1; x < 300; x++) {
      pages.frame++;
      pages.upload([page(x)]);
    }
    expect(pages.has(town.key)).toBe(true);
    expect(pages.has(page(1).key)).toBe(false);
    const at = tileToLngLat(DEM_MAX_ZOOM, 0, 100, 0.5, 0.5);
    expect(pages.zoomAt(at.lat, at.lng)).toBe(DEM_MAX_ZOOM);
  });

  it("keeps the ground under a low camera when visible GPU pages exceed CPU capacity", () => {
    const pages = new HeightPages(device, 100);
    const ground = page(0);
    ground.heights.fill(208);
    pages.upload([ground]);
    const at = tileToLngLat(DEM_MAX_ZOOM, 0, 100, 0.5, 0.5);
    for (let x = 1; x < 90; x++) {
      expect(pages.heightAt(at.lat, at.lng)).toBe(208);
      pages.frame++;
      pages.upload([page(x)]);
      for (let i = 0; i <= x; i++) pages.best(DEM_MAX_ZOOM, i, 100);
    }
    expect(pages.heightAt(at.lat, at.lng)).toBe(208);
    pages.frame += 2;
    pages.upload([page(90)]);
    expect(pages.heightAt(at.lat, at.lng)).toBe(208);
    expect(pages.zoomAt(at.lat,at.lng)).toBe(DEM_MAX_ZOOM);
  });

  it("keeps a cold GPU page exact after a neighbour arrives and can promote it for a held model",()=>{
    const pages = new HeightPages(device,128);
    const a=page(0);a.heights.fill(128);
    a.min=a.max=128;pages.upload([a]);
    for(let x=50;x<122;x++){pages.frame++;pages.upload([page(x)]);}
    const cold=pages.best(DEM_MAX_ZOOM,0,100)!;
    expect(cold.cpu).toBeNull();
    expect(cold.cold).toBeDefined();
    const b=page(1);b.heights.fill(160);b.min=b.max=160;
    pages.frame++;pages.upload([b]);
    const q=tileToLngLat(DEM_MAX_ZOOM,0,100,1-1/1024,.5);
    // At 1/4 texel inside the right edge, the next page contributes one quarter.
    expect(pages.heightAt(q.lat,q.lng)).toBeCloseTo(136,5);
    pages.hold(a.key);
    expect(cold.cpu).not.toBeNull();
    expect(cold.cold).toBeUndefined();
    expect(pages.heightAt(q.lat,q.lng)).toBeCloseTo(136,5);
  });

  it("lets a page go once every holder released it", () => {
    const pages = new HeightPages(device, 4);
    const town = page(0);
    pages.hold(town.key);
    pages.hold(town.key);
    pages.upload([town]);
    pages.release(town.key);
    pages.release(town.key);
    for (let x = 1; x < 10; x++) {
      pages.frame++;
      pages.upload([page(x)]);
    }
    expect(pages.has(town.key)).toBe(false);
  });
});
