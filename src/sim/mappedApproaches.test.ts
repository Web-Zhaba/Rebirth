import {describe,expect,it,vi} from "vitest";
import {makeFrame} from "../world/frame";
import type {MapRoad, Point} from "../world/regionalTiles";
import {buildRegionLinks} from "./regionNetwork";
import {fillRegionalGaps} from "./regionTerrainLinks";
import type {Neighbor} from "./region";
import type {Crossing} from "./terrainRoad";

const origin={lat:50,lng:10,foundedAt:1},f=makeFrame(origin.lat,origin.lng),geo=(x:number,y=0)=>f.toLngLat(x,y);
const gate=(id:string,x:number):Neighbor=>({id,name:[id,id],lng:geo(x)[0],lat:geo(x)[1],population:100,form:"monarchy"});
const neighbors=[gate("a",8000),gate("b",16000)], flat=async()=>({elevation:10,slope:0}),free=()=>false;
const road=(x:number,y:number):MapRoad=>({from:geo(x),to:geo(y),bridge:false});
const land:Crossing=()=>({kind:"land"}),dry=()=>true;
describe("only new attachments to the real road need a fine survey",()=>{
 it("a 100 m invented town entrance cannot cross a detailed-only lake; keeps it when both banks are dry",async()=>{
  const known=buildRegionLinks(origin,neighbors,[road(8100,15900)],dry);
  const frontier=vi.fn(async(lines:readonly(readonly Point[])[])=>{
   expect(lines).toHaveLength(2); // not the 7.8 km mapped road
   expect(lines.every(([a,b])=>Math.hypot(a[0]-b[0],a[1]-b[1])<101)).toBe(true);
   return ((a,b)=>Math.min(a[0],b[0])<8060 && Math.max(a[0],b[0])>8040?{kind:"blocked"}:{kind:"land"}) as Crossing;
  });
  const blocked=await fillRegionalGaps(origin,neighbors,known,{dry,crossing:land,refineCrossing:frontier},flat,free,false);
  expect(frontier).toHaveBeenCalledOnce();expect(blocked).toEqual([]);
  const ok=await fillRegionalGaps(origin,neighbors,known,{dry,crossing:land,refineCrossing:async()=>land},flat,free,false);
  expect(ok).toHaveLength(1);expect(ok[0]).not.toHaveProperty("pendingGround");
  expect(ok[0].sections).toEqual(known[0].sections);
 });
 it("a 20 m inferred OSM seam needs dry detailed evidence; no river bridge or guessed dry tile is allowed",async()=>{
  const known=buildRegionLinks(origin,neighbors,[road(8000,11990),road(12010,16000)],dry);
  expect(known).toHaveLength(1);
  const make=(refineCrossing?:()=>Promise<Crossing>)=>fillRegionalGaps(origin,neighbors,known,{dry,crossing:land,refineCrossing},flat,free,false);
  expect(await make(async()=>(a,b)=>({kind:"bridge",entry:a,exit:b}))).toEqual([]);
  expect(await make(async()=>{throw Error("tile missing")})).toEqual([]);
  expect(await make()).toEqual([]);
  expect(await make(async()=>land)).toHaveLength(1);
 });
 it("tries an existing alternative dry access with the same fine tiles, without inventing a replacement road",async()=>{
  // The straight access to the first OSM segment is wet. A second surveyed branch has a dry approach.
  const west=geo(8100),east=geo(16000),alternative=geo(8000,160);
  const ways:MapRoad[]=[{from:west,to:east,bridge:false},{from:alternative,to:east,bridge:false}];
  const known=buildRegionLinks(origin,neighbors,ways,dry);
  const strict:Crossing=(a,b)=>Math.max(a[1],b[1])<50 && Math.min(a[0],b[0])<8060 && Math.max(a[0],b[0])>8040?{kind:"blocked"}:{kind:"land"};
  const refine=vi.fn(async()=>strict);
  const out=await fillRegionalGaps(origin,neighbors,known,{dry,crossing:land,refineCrossing:refine},flat,free,false,
    allow=>buildRegionLinks(origin,neighbors,ways,allow));
  expect(refine).toHaveBeenCalledOnce();expect(out).toHaveLength(1);
  expect(out[0]).not.toHaveProperty("source","generated");expect(out[0].sections[0].points.some(p=>f.toLocal(...p)[1]>120)).toBe(true);
 });
 it("does not bypass surveying a 16 cm gate mismatch via the mapped tile-seam snap",async()=>{
  const known=buildRegionLinks(origin,neighbors,[road(8000.16,16000)],dry);
  expect(known[0].pendingGround).toHaveLength(1);
  const blocked:Crossing=()=>({kind:"blocked"});
  expect(await fillRegionalGaps(origin,neighbors,known,{dry,crossing:land,refineCrossing:async()=>blocked},flat,free,false)).toEqual([]);
 });
 it("does not resurvey or straighten a genuine mapped bend or accept an occupied approach",async()=>{
  const pivot=geo(12100,180);
  const ways:MapRoad[]=[{from:geo(8000),to:pivot,bridge:false},{from:pivot,to:geo(16000),bridge:false}];
  const known=buildRegionLinks(origin,neighbors,ways,dry);
  const refuse=vi.fn(async()=>{throw Error("no fine map")});
  const out=await fillRegionalGaps(origin,neighbors,known,{dry,crossing:land,refineCrossing:refuse},flat,()=>true,false);
  expect(refuse).not.toHaveBeenCalled();expect(out[0]).toBe(known[0]);
  expect(out[0].sections[0].points).toHaveLength(3);const bend=out[0].sections[0].points[1];expect(bend[0]).toBeCloseTo(pivot[0],10);expect(bend[1]).toBeCloseTo(pivot[1],10);
  const access=buildRegionLinks(origin,neighbors,[road(8100,16000)],dry);
  expect(await fillRegionalGaps(origin,neighbors,access,{dry,crossing:land,refineCrossing:refuse},flat,()=>true,false)).toEqual([]);
  expect(refuse).not.toHaveBeenCalled();
 });
});
