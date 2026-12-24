import { describe, expect, it } from "vitest";
import { rockRibs, shapeMountains } from "./mountainRelief";
import { decodeToPage, DEM_SIZE, PAGE_SIZE, samplePage } from "./terrarium";

const tile = { z: 11, x: 1094, y: 722 };
function bytes(f: (x: number, y: number) => number) {
  const rgba = new Uint8Array(DEM_SIZE**2*4);
  for (let y=0;y<DEM_SIZE;y++) for(let x=0;x<DEM_SIZE;x++) {
    const h = Math.round(f(x,y)) + 32768, k = (y*DEM_SIZE+x)*4;
    rgba[k]=h>>8; rgba[k+1]=h&255; rgba[k+3]=255;
  }
  return rgba;
}
const sample = (p: Float32Array, x: number, y: number) => p[(y+1)*PAGE_SIZE+x+1];

describe("mountain relief", () => {
  it("preserves flat high plateaus, gentle settled ground, low terrain and overview pages exactly", () => {
    for (const f of [() => 2600, (x:number) => 1300+3*x, (x:number) => 75+Math.abs(128-x)]) {
      const raw = decodeToPage(bytes(f)), p = raw.heights.slice();
      shapeMountains(p,tile);
      expect(p.every((h,i) => h === raw.heights[i])).toBe(true);
    }
    const p = decodeToPage(bytes((x,y) => 2100+Math.abs(x*5-y*8))).heights;
    const before = p.slice(); shapeMountains(p,{...tile,z:6});
    expect(p.every((h,i) => h === before[i])).toBe(true);
  });

  it("sharpens existing two-sided divides and deepens ravines without moving the base", () => {
    for (const sign of [-1,1]) {
      const page = bytes(x => 3100 - sign*Math.abs(x-128)*36);
      const raw = decodeToPage(page), shaped = decodeToPage(page,tile);
      const at = (p: Float32Array) => sample(p,128,100) - (sample(p,120,100)+sample(p,136,100))/2;
      expect(sign*(at(shaped.heights)-at(raw.heights))).toBeGreaterThan(20);
      expect(shaped.min).toBeLessThanOrEqual(shaped.max);
      expect(samplePage(shaped.heights,0.5,0.5)).toBeGreaterThanOrEqual(shaped.min);
      expect(samplePage(shaped.heights,0.5,0.5)).toBeLessThanOrEqual(shaped.max);
    }
  });

  it("anchors the fine-scale rock fabric to the globe including across the date line", () => {
    for (const x of [0.125,127.5,256.5,12234.25]) {
      expect(rockRibs(x,195012.3,1)).toBeCloseTo(rockRibs(x+2**19,195012.3,1),6);
      expect(Math.abs(rockRibs(x-0.0001,195012.3,1)-rockRibs(x+0.0001,195012.3,1))).toBeLessThan(0.1);
    }
  });
});
