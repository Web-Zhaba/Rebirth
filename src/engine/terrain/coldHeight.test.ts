import {describe,expect,it} from "vitest";
import { PAGE_SIZE, samplePage } from "../bake/terrarium";
import { packColdHeight,sampleColdHeight,setColdBorder,unpackColdHeight } from "./coldHeight";
describe("lossless cold DEM residency",()=>{
  it("preserves source samples, negative elevations and mutable neighbour borders",()=>{
    const h=new Float32Array(PAGE_SIZE**2);
    for(let i=0;i<h.length;i++)h[i]=-35+(i%32000)/256;
    const c=packColdHeight(h,-35,100);
    expect(c.core).toBeInstanceOf(Uint16Array);
    expect(unpackColdHeight(c)).toEqual(h);
    setColdBorder(c,0,1,1000);h[PAGE_SIZE]=1000;
    setColdBorder(c,257,257,-12);h[h.length-1]=-12;
    for(const [u,v] of [[0,0],[.005,.003],[.51,.91],[1,1],[1,.5]])
      expect(sampleColdHeight(c,u,v)).toBe(samplePage(h,u,v));
  });
  it("never quantizes a mountain or a fractional measured tile",()=>{
    const h=new Float32Array(PAGE_SIZE**2);h[PAGE_SIZE*100+100]=3278.125;h[PAGE_SIZE+3]=.01937;
    const c=packColdHeight(h,0,3278.125);
    expect(c.core).toBeInstanceOf(Float32Array);expect(unpackColdHeight(c)).toEqual(h);
  });
});
