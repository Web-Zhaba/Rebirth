import {expect,it} from "vitest";
import {completeTerrainStencil, type DemBlock} from "./terrain";

it("requires every positive-weight DEM sample, not the unused diagonal in the fetch window",()=>{
 const block:DemBlock=Array(9).fill(null),page=new Float32Array(16*16).fill(100);
 block[4]=page;
 expect(completeTerrainStencil(block,8.5,8.5,16)).toBe(true);
 expect(completeTerrainStencil(block,1.5,8.5,16)).toBe(true);
 expect(completeTerrainStencil(block,.75,.75,16)).toBe(false);
 block[1]=page;block[3]=page;
 expect(completeTerrainStencil(block,.75,.75,16)).toBe(true);
 expect(completeTerrainStencil(block,.25,.25,16)).toBe(false);
 block[0]=page;expect(completeTerrainStencil(block,.25,.25,16)).toBe(true);
});
