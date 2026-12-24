import { describe,it,expect } from "vitest";
import { makeFrame } from "../world/frame";
import { buildRegionLinks } from "./regionNetwork";
import { landTradeRoutes } from "./tradeRoutes";
import { addRoad,emptyRoads } from "./roads";
import type { Neighbor,Region } from "./region";
import type { Point } from "../world/regionalTiles";
import type { Building } from "./types";
const origin={lat:56,lng:37,foundedAt:1},f=makeFrame(origin.lat,origin.lng);
const p=(xy:Point)=>f.toLngLat(...xy);
function n(id:string,xy:Point):Neighbor {
 const [lng,lat]=p(xy);return {id,name:[id,id],lng,lat,population:120,form:"republic"};
}
const a=n("a",[3000,0]),b=n("b",[1000,1500]),c=n("c",[1000,-1700]);
const market={id:1,template:"market",state:"active",lot:{cx:16,cy:12,angle:0,w:1,d:1},door:[16,3],side:1} as Building;
const road=addRoad(emptyRoads(),[[0,0],[1000,0]],"dirt",1,[0]);
if(!road.ok)throw Error(road.reason);
const neighbors=[a,b,c];
const junction:Point=[1000,0];
const ways=[[[3000,0],junction],[[1000,1500],junction],[[1000,-1700],junction]].map(([x,y])=>({from:p(x as Point),to:p(y as Point),bridge:false}));
describe("survey road junction routing",()=>{
 it("takes the direct fork, without walking into town A then out again",()=>{
  const links=buildRegionLinks(origin,neighbors,ways,()=>true);
  expect(links).toHaveLength(2);
  const region:Region={origin:[37,56],neighbors,links};
  const result=()=>landTradeRoutes({region,roads:road.graph,buildings:{1:market}});
  const r=result(); const measurements=[...r].map(([id,path])=>[id,path[0].metres,path[0].haulMetres]);
  const start=performance.now();for(let i=0;i<1000;i++)result();
  console.info("fork route",JSON.stringify(measurements),"1000 route lookups ms",(performance.now()-start).toFixed(1));
  expect(r.get("c")![0].metres).toBeCloseTo(2687,1);
  expect(r.get("b")![0].metres).toBeCloseTo(2487,1);
  expect(r.get("a")![0].metres).toBeCloseTo(2987,1);
 });
 it("does not turn a geometric crossing without a shared vertex into a junction",()=>{
  const d=n("d",[1000,1000]),e=n("e",[1000,-1000]),g=n("g",[500,0]),h=n("h",[1500,0]);
  const region:Region={origin:[37,56],neighbors:[d,e,g,h],links:[
   {from:"d",to:"e",level:"dirt",sections:[{bridge:false,points:[p([1000,1000]),p([1000,-1000])]}]},
   {from:"g",to:"h",level:"path",sections:[{bridge:false,points:[p([500,0]),p([1500,0])]}]},
  ]};
  const short=addRoad(emptyRoads(),[[0,0],[550,0]],"dirt",1,[0]); if(!short.ok)throw Error(short.reason);
  const found=landTradeRoutes({region,roads:short.graph,buildings:{1:market}});
  expect([...found.keys()].sort()).toEqual(["g","h"]);
 });
 it("keeps an explicit vertex inside a bridge private from a ground road beneath it",()=>{
  const d=n("d",[1000,1000]),e=n("e",[1000,-1000]),g=n("g",[500,0]),h=n("h",[1500,0]);
  const region:Region={origin:[37,56],neighbors:[d,e,g,h],links:[
   {from:"d",to:"e",level:"dirt",sections:[{bridge:true,points:[p([1000,1000]),p([1000,0])]},{bridge:true,points:[p([1000,0]),p([1000,-1000])]}]},
   {from:"g",to:"h",level:"path",sections:[{bridge:false,points:[p([500,0]),p([1000,0]),p([1500,0])]}]},
  ]};
  const short=addRoad(emptyRoads(),[[0,0],[550,0]],"dirt",1,[0]); if(!short.ok)throw Error(short.reason);
  expect([...landTradeRoutes({region,roads:short.graph,buildings:{1:market}}).keys()].sort()).toEqual(["g","h"]);
 });
});