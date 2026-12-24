import {describe,expect,it} from "vitest";
import {tileKey} from "../geo/mercator";
import {DrapePlan} from "./drapePlan";
describe("drape grants",()=>{
  it("covers the last rows without jumping to the world atlas or overrunning the pool",()=>{
    const nodes=Array.from({length:400},(_,i)=>({x:1000+i%20,y:1000+Math.floor(i/20),z:13,dist:i+10}));
    const z=new Uint8Array(nodes.length),p=new DrapePlan();p.apply(nodes,127,z);
    expect(Math.min(...z)).toBeGreaterThanOrEqual(12);
    const keys=new Set(nodes.map((n,i)=>tileKey(z[i],n.x>>(n.z-z[i]),n.y>>(n.z-z[i]))));
    expect(keys.size).toBeLessThanOrEqual(127);
    const old=z.slice();p.apply(nodes,127,z);expect(z).toEqual(old);
  });
  it("retains full resolution when many mesh leaves use the same source",()=>{
    const nodes=Array.from({length:64},(_,i)=>({x:i%8,y:i>>3,z:19,dist:i}));
    const z=new Uint8Array(nodes.length);new DrapePlan().apply(nodes,1,z);expect([...z]).toEqual(Array(64).fill(16));
  });
});
