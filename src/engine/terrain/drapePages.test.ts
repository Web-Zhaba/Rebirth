import { describe, expect, it, vi } from "vitest";
import { DRAPE_MAX_ZOOM, DRAPE_SIZE } from "../bake/drape";
import { tileKey, tileToLngLat } from "../geo/mercator";
import { DrapePages } from "./drapePages";

describe("drape page residency", () => {
  it("retains precise water and vegetation for CPU picking as long as it is resident on the GPU", () => {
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
      expect(older?.water).toBe(0); // uniform mask, stored with no pixel-array allocation
      const ll=tileToLngLat(DRAPE_MAX_ZOOM,0,100,.5,.5);
      expect(pages.waterAt(ll.lat,ll.lng)).toBe(0);
      expect(older?.cover).toBe(cover); // still the same cells that render trees on the GPU
      older!.drawRevision = pages.drawRevision;
      // The table can remain unchanged for many animation frames, even though its LRU
      // timestamp is old. Its live texture layer must still not be recycled.
      pages.frame += 1000;
      pages.upload([page(80)]);
      expect(pages.has(page(0).key)).toBe(true);
      expect(pages.has(page(1).key)).toBe(false); // vegetation follows eviction of the GPU page
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("recent source coverage",()=>{
  it("keeps a visited z12 anchor independently from moving high-detail rows",()=>{
    vi.stubGlobal("GPUTextureUsage",{TEXTURE_BINDING:4,COPY_DST:2});
    try{
      const device={createTexture:()=>({}),queue:{writeTexture:()=>{}}} as unknown as GPUDevice;
      const pages=new DrapePages(device,128);
      const rgba=new Uint8Array(DRAPE_SIZE**2*4),cover=new Uint8Array(DRAPE_SIZE**2),blocks=new Float32Array();
      const p=(z:number,x:number)=>({key:tileKey(z,x,100),rgba,cover,blocks});
      const anchor=p(12,9);pages.retainAnchors([anchor.key]);pages.upload([anchor]);
      for(let x=0;x<180;x++){pages.frame++;pages.upload([p(15,x)]);}
      expect(pages.has(anchor.key)).toBe(true);
      expect(pages.best(12,9,100)?.key).toBe(anchor.key);
      expect(pages.resident).toBeLessThanOrEqual(128);
    }finally{vi.unstubAllGlobals();}
  });
});
