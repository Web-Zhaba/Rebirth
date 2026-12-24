import {describe,expect,it} from "vitest";
import {encodeWater, readWater} from "./waterCoverage";
describe("resident water coverage",()=>{
  for(const name of ["wet","coast","noise"]) it("round trips all alpha values: "+name,()=>{
    const rgba=new Uint8Array(256*256*4);
    for(let i=0;i<65536;i++) rgba[i*4+3]=name==="wet"?255:name==="coast"?(i%256<111?0:i%256===111?96:255):i%256;
    const mask=encodeWater(rgba);
    let mismatch=0; for(let i=0;i<65536;i++) if(readWater(mask,i)!==rgba[i*4+3]) mismatch++;
    expect(mismatch).toBe(0);
  });
});
