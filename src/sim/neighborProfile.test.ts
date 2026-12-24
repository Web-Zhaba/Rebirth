import { it,expect } from "vitest";
// @ts-expect-error This opt-in Node benchmark is outside browser execution; project omits @types/node.
import { mkdirSync,writeFileSync,readFileSync } from "node:fs";
declare const process: { env: Record<string,string|undefined> };
import { buildNeighborLocal, advanceNeighborLocal } from "./neighborLocal";
import { neighborDay,neighborTick,startNeighborEconomy } from "./neighborEconomy";
import type { Region,Neighbor } from "./region";

const run=process.env.REBIRTH_NEIGHBOR_PROFILE==="1";
it.skipIf(!run)("exports comparable local-only regional cost",async()=>{
  const base:Neighbor={id:"benchmark",lat:56,lng:42,name:["Benchmark","Benchmark"],form:"republic",population:90};
  base.economy=startNeighborEconomy(base,"timber");
  const local=await buildNeighborLocal(base,async()=>({land:"forest",slope:0,elevation:200}));expect(local).toBeDefined();
  const dayTicks=144,days=10,rows:Record<string,unknown>[]=[];
  const measure=(count:number,mode:"legacy"|"exact_midnight"|"exact_tick")=>{
    let r:Region={neighbors:Array.from({length:count},(_,i)=>({...base,id:String(i),...(mode!=="legacy"&&{local:structuredClone(local!)})}))};
    const advance=(i:number)=>{
      if(mode==="exact_tick")r=neighborTick(r);
      else if(i%dayTicks===dayTicks-1){
        if(mode==="legacy")r=neighborDay(r);
        else r={...r,neighbors:r.neighbors.map(n=>({...n,local:advanceNeighborLocal(n.local!)}))};
      }
    };
    for(let i=0;i<dayTicks;i++)advance(i); // warmup, identical local age before measurement
    const timings:number[]=[];
    for(let i=0;i<dayTicks*days;i++){const t=performance.now();advance(i);timings.push(performance.now()-t);}
    const total=timings.reduce((a,b)=>a+b,0); timings.sort((a,b)=>a-b);
    const q=(p:number)=>timings[Math.min(timings.length-1,Math.floor(timings.length*p))];
    rows.push({towns:count,mode,total_ms:total,avg_ms_day:total/days,mean_ms_tick:total/(days*dayTicks),p50_ms_tick:q(.5),p95_ms_tick:q(.95),p99_ms_tick:q(.99),max_ms_tick:q(1),save_bytes:JSON.stringify(r).length});
    return r;
  };
  for(const count of [1,5,10]){
    measure(count,"legacy");
    const a=measure(count,"exact_midnight"),b=measure(count,"exact_tick");
    expect(a.neighbors.map(n=>n.local)).toEqual(b.neighbors.map(n=>n.local));
  }
  mkdirSync("evidence",{recursive:true});
  writeFileSync("evidence/neighbor-profile.json",JSON.stringify({
    date_utc:new Date().toISOString(),scenario:"90 residents per neighbor, verified synthetic flat forest, timber specialization; one warm-up day; 10 measured days, 144 ticks/day; no home city, renderer, serialization overhead or external trades in timings",
    mode_notes:{legacy:"prior aggregate production/no local buildings",exact_midnight:"new exact city simulated in one burst per day (pre-optimization)",exact_tick:"same exact city rules advanced once per home tick"},
    local_state_results_equal:true,rows
  },null,2));
},60000);

it.skipIf(process.env.REBIRTH_LOAD_FIXTURE!=="1")("loads actual local browser fixture through Handler",async()=>{
  const {Handler}=await import("./handler");
  const raw=JSON.parse(readFileSync("evidence/last-test-save.json","utf8"));
  const count=(s:typeof raw.sim)=>Object.values(s.residents as Record<string,{job:number|null}>).filter(p=>p.job===3).length;
  const h=new Handler({get:async()=>raw,put:async()=>{},clear:async()=>{}},()=>{}, async()=>({land:"forest",slope:0}),async()=>200);
  await h.handle({t:"load",now:raw.sim.realTime,legacy:null});
  const loaded=h["save"]!.sim;
  console.log("actual browser fixture",count(raw.sim),count(loaded),Object.keys(loaded.residents).length,loaded.gameMinutes);
  expect(count(loaded)).toBe(count(raw.sim));
});
