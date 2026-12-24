import { describe,it,expect } from "vitest";
import { makeFrame } from "../world/frame";
import type { Neighbor,Region } from "../sim/region";
import { makeRegionalJunctions } from "./regionalJunction";
const f=makeFrame(56,37);
const p=(x:number,y:number)=>f.toLngLat(x,y);
const n=(id:string,x:number):Neighbor=>{const [lng,lat]=p(x,0);return {id,name:[id,id],lng,lat,population:28,form:"monarchy"};};
const a=n("a",0),b=n("b",100),c=n("c",200);
const region:Region={neighbors:[a,b,c],links:[
 {from:"a",to:"b",level:"path",sections:[{bridge:false,points:[p(0,0),p(100,0)]}]},
 {from:"b",to:"c",level:"stone",sections:[{bridge:true,points:[p(100,0),p(200,0)]}]},
]};
describe("regional road junction preview",()=>{
 it("snaps on land section and shows the connected component across a completed bridge",()=>{
  const snap=makeRegionalJunctions(region,f);
  expect(snap(42,4,8)?.ids.slice().sort()).toEqual(["a","b","c"]);
  expect(snap(42,4,8)?.y).toBeCloseTo(0,5);
  expect(snap(150,0,8)).toBeNull();
  expect(snap(42,12,8)).toBeNull();
 });
 it("refuses a broken link instead of snapping to its apparent first section",()=>{
  const links=[{...region.links![0],sections:[{bridge:false,points:[p(0,0),p(20,0)]},{bridge:false,points:[p(22,0),p(100,0)]}]}];
  expect(makeRegionalJunctions({...region,links},f)(10,0,4)).toBeNull();
 });
});
