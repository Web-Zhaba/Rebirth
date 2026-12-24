import { expect, it, vi } from "vitest";
import { Handler } from "./handler";
import { buildNeighborLocal } from "./neighborLocal";
import { startNeighborEconomy } from "./neighborEconomy";
import type { Region, Neighbor } from "./region";
import type { SaveV4 } from "./types";
const now=1800000000000, city={lng:42,lat:56,name:"Home",foundedAt:now};
const n:Neighbor={id:"test",name:["test","test"],lat:56,lng:42.13,population:28,form:"republic"};
n.economy=startNeighborEconomy(n,"timber");
it("an asynchronous survey preserves tick, speed and command ordering at x4",async()=>{
  const local=(await buildNeighborLocal(n,async()=>({land:"forest",slope:0})))!;
  async function run(slow:boolean){
    let raw:SaveV4|undefined;
    let done!:(r:Region)=>void;
    const survey=()=>new Promise<Region>(resolve=>{done=resolve;});
    const h=new Handler({get:async()=>raw,put:async r=>{raw=structuredClone(r);},clear:async()=>{}},()=>{},undefined,undefined,undefined,undefined,survey,true);
    const region={neighbors:[{...n,local:structuredClone(local)}]};
    await h.handle({t:"found",city,now,elevation:200});
    if(!slow){done(region);await h.idle();}
    await h.handle({t:"speed",speed:4,now});
    for(let i=1;i<=40;i++)h.tick(now+i*250);
    if(slow){done(region);await h.idle();}
    await h.handle({t:"flush"});
    return raw!;
  }
  const quick=await run(false),late=await run(true);
  console.info("survey x4: home / early / late",late.sim.gameMinutes,quick.sim.region!.neighbors[0].local!.gameMinutes,late.sim.region!.neighbors[0].local!.gameMinutes);
  expect(late.sim.gameMinutes).toBe(160);
  expect(late.sim.region!.neighbors[0].local!.gameMinutes).toBe(160);
  expect(late).toEqual(quick);
});

it("accepts a survey after 30 seconds; flush journals an unacknowledged road across tab close",async()=>{
 const local=(await buildNeighborLocal(n,async()=>({land:"forest",slope:0})))!;
 const road={t:"cmd" as const,id:8,cmd:{type:"addRoad" as const,kind:"dirt" as const,pts:[[0,0],[120,0]] as [number,number][],snapTol:1,labor:[0]}};
 const region=()=>({neighbors:[{...n,local:structuredClone(local)}]});
 let raw:SaveV4|undefined;const messages:string[]=[];
 const storage={get:async()=>structuredClone(raw),put:async(r:SaveV4)=>{raw=structuredClone(r);},clear:async()=>{}};
 let done!:(r:Region)=>void;
 const worker=()=>new Handler(storage,m=>messages.push(m.t+("pending" in m?":"+m.pending:"")),undefined,undefined,undefined,undefined,()=>new Promise<Region>(ok=>{done=ok;}),true);
 vi.useFakeTimers();
 try{
   const first=worker();await first.handle({t:"found",city,now,elevation:200});
   await first.handle({t:"speed",speed:4,now});await first.handle(road);
   for(let ms=250;ms<=31000;ms+=250)first.tick(now+ms);
   await vi.advanceTimersByTimeAsync(31000);
   expect(messages).not.toContain("regionSurvey:false");
   await first.handle({t:"flush"});
   const checkpoint=structuredClone(raw)!;
   expect(Object.values(checkpoint.sim.roads.edges)).toHaveLength(0);
   done(region());await first.idle();
   expect(raw!.sim.region!.neighbors[0].local!.gameMinutes).toBe(490);
   expect(Object.values(raw!.sim.roads.edges)).toHaveLength(1);
   const completed=structuredClone(raw)!;
   // A fresh worker reads exactly the durable checkpoint captured at pagehide.
   raw=checkpoint;
   const second=worker();await second.handle({t:"load",now:now+86400000,legacy:null});
   done(region());await second.idle();
   expect(raw!.sim.gameMinutes).toBe(completed.sim.gameMinutes);
   expect(raw!.sim.roads).toEqual(completed.sim.roads);
   expect(raw!.sim.region).toEqual(completed.sim.region);
   expect(raw).not.toHaveProperty("regionJournal");
 }finally{vi.useRealTimers();}
});
