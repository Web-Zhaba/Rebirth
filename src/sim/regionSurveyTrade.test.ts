import {describe,it,expect} from "vitest";
import { Handler,type Storage } from "./handler";
import { buildNeighborLocal } from "./neighborLocal";
import { startNeighborEconomy } from "./neighborEconomy";
import { makeFrame } from "../world/frame";
import { marketTraders } from "./production";
import { withStock } from "./storage";
import type { Region,Neighbor } from "./region";
import type { City,SaveV4 } from "./types";
import type { FromWorker } from "./protocol";
const now=1800000000000;
const city:City={lng:41.86946,lat:56.26193,name:"Home",foundedAt:now};
const f=makeFrame(city.lat,city.lng);
const p=(x:number,y:number)=>f.toLngLat(x,y);
const terrain=async()=>({land:"forest" as const,slope:1,elevation:200});
const seed=(id:string,x:number,y:number,sp:"timber"|"crafts"|"farm"):Neighbor=>{
 const [lng,lat]=p(x,y),n:Neighbor={id,lng,lat,name:[id,id],form:"monarchy",population:28};
 n.economy=startNeighborEconomy(n,sp);return n;
};
describe("regional survey replay with real market commands",()=>{
 it("a fast and delayed survey yield the same entire save and a real trade receipt",async()=>{
  const homeSeed=seed("home",0,0,"timber");
  const homeLocal=await buildNeighborLocal(homeSeed,terrain);expect(homeLocal).toBeDefined();
  // Cross an actual finished home road, rather than assuming a straight
  // 240 m street east of the origin. Both survey timings use this same junction.
  const gate = Object.values(homeLocal!.roads.nodes).sort((a,b)=>b.x-a.x)[0];
  const a=seed("birch",gate.x,-800,"farm"),b=seed("cross",gate.x,800,"timber"),c=seed("hill",gate.x,2000,"crafts");
  const neighbors=[a,b,c];
  const region:Region={origin:[city.lng,city.lat],neighbors,links:[
   {from:a.id,to:b.id,level:"path",sections:[{bridge:false,points:[p(gate.x,-800),p(gate.x,800)]}]},
   {from:b.id,to:c.id,level:"stone",sections:[{bridge:false,points:[p(gate.x,800),p(gate.x,2000)]}]},
  ]};
  const surveyRegion:Region={...region,networkVersion:2,neighbors:await Promise.all(neighbors.map(async n=>{
   const local=await buildNeighborLocal(n,terrain);expect(local).toBeDefined();
   return {...n,local:{...local!,gameMinutes:960,realTime:now},economy:{...n.economy!,stock:local!.stock},surveyedLocal:true as const};
  }))};
  const sim=withStock({...homeLocal!,gameMinutes:960,realTime:now,region:{origin:region.origin,neighbors}}, {...homeLocal!.stock,logs:180});
  const old:SaveV4={version:4,city,sim};
  expect(marketTraders(sim)).toBeGreaterThan(0);
  const run=async(delayed:boolean)=>{
   let stored=structuredClone(old);
   const messages:FromWorker[]=[];
   const storage:Storage={get:async()=>structuredClone(stored),put:async v=>{stored=structuredClone(v);},clear:async()=>{}};
   let finish!:(r:Region)=>void;
   const pending=new Promise<Region>(r=>{finish=r;});
   let surveys=0;
   const h=new Handler(storage,m=>messages.push(m),terrain,async()=>200,undefined,undefined,async()=>{surveys++;return pending;},true);
   await h.handle({t:"load",now,legacy:null});
   if(!delayed){finish(structuredClone(surveyRegion));await h.idle();}
   await h.handle({t:"speed",speed:4,now});
   h.tick(now+250);
   await h.handle({t:"cmd",id:1,cmd:{type:"setTrade",orders:[{partnerId:"hill",give:"logs",get:"dishes"}]}});
   for(let ms=500;ms<=8500;ms+=250)h.tick(now+ms);
   await h.handle({t:"speed",speed:0,now:now+8750});
   await h.handle({t:"flush"});
   if(delayed){expect(messages.some(m=>m.t==="cmdResult")).toBe(false);finish(structuredClone(surveyRegion));}
   await h.idle();await h.handle({t:"flush"});await h.idle();
   expect(surveys).toBe(1);
   const result=messages.find(m=>m.t==="cmdResult"&&m.id===1);
   expect(result?.t==="cmdResult"&&result.ok).toBe(true);
   expect(stored.sim.gameMinutes).toBeGreaterThanOrEqual(1080);
   const receipt=stored.sim.region?.caravanLog?.find(r=>r.from==="$home"&&r.to==="hill"&&!r.returned);
   expect(receipt?.gave).toBeGreaterThan(0);expect(receipt?.got).toBeGreaterThan(0);
   expect(stored.sim.region?.neighbors.every(n=>n.local)).toBe(true);
   expect(marketTraders(stored.sim)).toBeGreaterThan(0);
   console.info(delayed?"late survey":"early survey",JSON.stringify({minute:stored.sim.gameMinutes,receipt,stocks:stored.sim.stock,partnerStock:stored.sim.region?.neighbors[2].local?.stock,surveys}));
   return {stored,result};
  };
  const early=await run(false),late=await run(true);
  expect(late.result).toEqual(early.result);
  expect(late.stored).toEqual(early.stored);
 });
});
