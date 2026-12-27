import { beforeAll, describe, expect, it } from "vitest";
import { tileKey, tileToLngLat } from "../geo/mercator";
import { BLOCKS, DEM_SIZE, PAGE_SIZE, samplePage } from "../bake/terrarium";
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

// Record the contents of the actual writeTexture calls (including later partial border writes).
// This tests the same texels the WGSL samples, not the shared CPU backing array, which would
// mask a stale packed border if the original Float32Array is changed after packing.
describe("HeightPages GPU/CPU border parity", () => {
  function recordingDevice() {
    const uploads = new Map<number, Float32Array>();
    const device = {
      createTexture: () => ({}),
      queue: { writeTexture: ({ origin: [x,y,layer] }: {origin: number[]}, source: Float32Array,
        { bytesPerRow }: {bytesPerRow: number}, [width,height]: number[]) => {
        let target = uploads.get(layer);
        if (!target) { target = new Float32Array(PAGE_SIZE * PAGE_SIZE); uploads.set(layer,target); }
        for (let j=0;j<height;j++) target.set(source.subarray(j*bytesPerRow/4,j*bytesPerRow/4+width), (y+j)*PAGE_SIZE+x);
      }},
    } as unknown as GPUDevice;
    return {device,uploads};
  }

  it.each([63,64])("packs all eight patched borders with %i held hot pages", (heldCount) => {
    const {device,uploads} = recordingDevice(), pages = new HeightPages(device,heldCount+9);
    const z=DEM_MAX_ZOOM, x=200, y=100;
    const dem=(tx:number,ty:number,h:number)=>({
      ...page(tx),key:tileKey(z,tx,ty),heights:new Float32Array(PAGE_SIZE*PAGE_SIZE).fill(h),min:h,max:h
    });
    for(let i=0;i<heldCount;i++){
      const d=dem(i,333,0);
      pages.hold(d.key);pages.upload([d]);
    }
    const heights=[10,20,30,40,0,60,70,80,90];
    const tiles=[];
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)if(i||j){
      const h=heights[(j+1)*3+i+1],d=dem(x+i,y+j,h);
      pages.upload([d]);tiles.push({x:x+i,y:y+j,h});
    }
    pages.frame++;
    const center=dem(x,y,0);
    pages.upload([center]);
    const central=pages.best(z,x,y)!;
    expect(!!central.cpu).toBe(heldCount===63);
    // Cold centre must have the same edges and corners as the GPU's uploaded page.
    const inset=1/(DEM_SIZE*4),samples=[inset,.5,1-inset];
    const assertParity=(tx:number,ty:number)=>{
      const p=pages.best(z,tx,ty)!;
      for(const u of samples)for(const v of samples){
        const {lat,lng}=tileToLngLat(z,tx,ty,u,v);
        expect(pages.heightAt(lat,lng)).toBeCloseTo(samplePage(uploads.get(p.layer)!,u,v),6);
      }
    };
    assertParity(x,y);
    for(const t of tiles)assertParity(t.x,t.y); // includes cold neighbours patched after packing
    const gpu=uploads.get(central.layer)!;
    expect([gpu[0],gpu[PAGE_SIZE-1],gpu[(PAGE_SIZE-1)*PAGE_SIZE],gpu[PAGE_SIZE*PAGE_SIZE-1]]).toEqual([10,30,70,90]);
    expect([gpu[128],gpu[(PAGE_SIZE-1)*PAGE_SIZE+128],gpu[128*PAGE_SIZE],gpu[128*PAGE_SIZE+PAGE_SIZE-1]]).toEqual([20,80,40,60]);

    // The compressed page also stays exact when promoted for a model.
    pages.hold(center.key);expect(central.cpu).not.toBeNull();assertParity(x,y);
    pages.release(center.key);
    // Force layer eviction/reuse and then reload the old corner. Both the arriving page and
    // resident neighbour's partial border updates must still match the actual upload bytes.
    pages.frame+=2;
    pages.upload([dem(x+5,y,123)]);
    expect(pages.has(tileKey(z,x-1,y-1))).toBe(false);
    pages.frame++;
    pages.upload([dem(x-1,y-1,10)]);
    assertParity(x-1,y-1);
    assertParity(x,y);
  });
});
