import { BUILDINGS } from "./buildings";
import {distToEdge} from "./roads";
import {canPlace,placeBuilding} from "./growth";
import { Handler } from "./handler";
import { tradeDay } from "./trade";
import {zeroStock} from "./goods";
import type {LandTradeRoute} from "./tradeRoutes";
import { step } from "./clock";
import type { SimState } from "./types";
import { describe,it,expect } from "vitest";
import { advanceNeighborLocal,advanceNeighborTick,buildNeighborLocal } from "./neighborLocal";
import { startNeighborEconomy,neighborDay,neighborTick } from "./neighborEconomy";
import { parseSave } from "./save";
import type { Neighbor, NeighborExpansion } from "./region";
const seed=():Neighbor=>{
  const n:Neighbor={id:"test-village",lat:56,lng:42,name:["Test","Test"],form:"republic",population:28};
  n.economy=startNeighborEconomy(n,"timber");return n;
};
describe("locally simulated neighbors",()=>{
  it("uses surveyed terrain, real construction and research, and round-trips the authoritative local state",async()=>{
    const n=seed();
    const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}));
    expect(local).toBeDefined(); expect(Object.keys(local!.residents)).toHaveLength(n.population);
    expect(Object.values(local!.buildings).some(b=>b.template==="market"&&b.state==="active")).toBe(true); expect(Object.values(local!.residents).some(r=>r.job!==null&&local!.buildings[r.job]?.template==="market")).toBe(true);
    expect(Object.values(local!.buildings).some(b=>b.zone==="res")).toBe(true);
    const next=advanceNeighborLocal(local!);
    expect(next.gameMinutes).toBe(1440);
    expect(next.progress.research.active?.done).toBeGreaterThan(0);
    expect(Object.values(next.buildings).some(b=>b.template==="sawpit")).toBe(true);
    const region={neighbors:[{...n,local:next}]};
    const withRegion={...local!,region};
    const saved=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:withRegion},1);
    expect(saved?.sim.region?.neighbors[0].local?.gameMinutes).toBe(next.gameMinutes);
    expect(saved?.sim.region?.neighbors[0].local?.region).toBeUndefined();
    const tick=neighborTick(region);
    expect(tick.neighbors[0].local?.gameMinutes).toBe(1450);
    const day=neighborDay(tick).neighbors[0];
    expect(day.local?.gameMinutes).toBe(1450); // no duplicate production at midnight
    expect(day.economy?.stock).toEqual(day.local?.stock);
  });
  it("does not put towns on unverified terrain",async()=>{
    expect(await buildNeighborLocal(seed(),async()=>({land:"water",slope:0,elevation:200}))).toBeUndefined();
  });
});

it("retains large legacy populations and distinguishes transient terrain failures",async()=>{
  const n=seed();n.population=400;expect(await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}))).toBeUndefined();
  await expect(buildNeighborLocal(seed(),async()=>{throw new Error("offline");})).rejects.toThrow("unavailable");
});
it("profiles 1, 5 and 10 local settlements over ten days",async()=>{
  const n=seed(), local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})); expect(local).toBeDefined();
  for(const count of [1,5,10]){
    const start=performance.now();let states=Array.from({length:count},()=>structuredClone(local!));
    for(let i=0;i<10;i++)states=states.map(s=>advanceNeighborLocal(s));
    console.log("neighbor local bench",count,"ten days ms",Math.round(performance.now()-start),"save bytes",JSON.stringify(states).length);
    expect(states.every(s=>s.gameMinutes===14_400)).toBe(true);
  }
});
it("supports common 36, 86 and 90-person villages without deleting residents",async()=>{
  for(const size of [36,86,90]){
    const n=seed();n.population=size;
    const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}));
    expect(local,"local size "+size).toBeDefined();
    expect(Object.keys(local!.residents)).toHaveLength(size);
    expect(Object.values(local!.households).every(h=>h.home!==null)).toBe(true); expect(Object.values(local!.residents).some(r=>r.job!==null&&local!.buildings[r.job]?.template==="market")).toBe(true);
    console.log("initial stage",size,"buildings",Object.keys(local!.buildings).length);
  }
});
it("builds a sawpit, researches a new tech and produces planks across seasons",async()=>{
  const n=seed(),local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}));
  expect(local).toBeDefined();
  let s=local!,made=0;
  for(let day=0;day<32;day++){
    s=advanceNeighborLocal(s);
    const saw=Object.values(s.buildings).find(b=>b.template==="sawpit");
    if(saw)made+=s.prod.yesterday[saw.id]??0;
  }
  console.log("year",Object.keys(s.residents).length,"food",s.stock.food,"planks made",made,"tech",s.progress.techs,"sawpit",Object.values(s.buildings).find(b=>b.template==="sawpit"));
  expect(Object.values(s.buildings).some(b=>b.template==="sawpit"&&b.state==="active")).toBe(true);
  expect(made).toBeGreaterThan(0);
  expect(s.progress.techs.length).toBeGreaterThan(local!.progress.techs.length);
});

it("profiles ten larger villages over ten days",async()=>{
  const n=seed();n.population=90;
  const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})); expect(local).toBeDefined();
  const states=Array.from({length:10},()=>structuredClone(local!));
  const start=performance.now();let next=states;for(let day=0;day<10;day++)next=next.map(s=>advanceNeighborLocal(s));
  console.log("10 x 90 residents, ten days ms",Math.round(performance.now()-start),"save bytes",JSON.stringify(next).length);
  expect(next.every(s=>s.gameMinutes===14400)).toBe(true);
});

it("advances regional cities through the actual home clock, with no midnight duplication or load divergence",async()=>{
  const n=seed(),local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})); expect(local).toBeDefined();
  const region={neighbors:[{...n,local:local!}]};
  const home={...local!,region};
  let direct:SimState=home;
  for(let i=0;i<144;i++)direct=step(direct);
  let split:SimState=home;
  for(let i=0;i<72;i++)split=step(split);
  const loaded=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:split},1);
  expect(loaded?.sim.region?.neighbors[0].local?.gameMinutes).toBe(720);
  // Parser may rebuild derived state; compare durable economics and progression.
  let resumed=loaded!.sim;
  for(let i=72;i<144;i++)resumed=step(resumed);
  expect(direct.region?.neighbors[0].local?.gameMinutes).toBe(1440);
  expect(resumed.region?.neighbors[0].local?.gameMinutes).toBe(1440);
  expect(resumed.region?.neighbors[0].local?.progress).toEqual(direct.region?.neighbors[0].local?.progress);
  expect(resumed.region?.neighbors[0].local?.stock).toEqual(direct.region?.neighbors[0].local?.stock);
});
it("profiles tick-spread simulation at 10 villages of 90 residents",async()=>{
  const n=seed();n.population=90;
  const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}));expect(local).toBeDefined();
  let region={neighbors:Array.from({length:10},(_,i)=>({...n,id:String(i),local:structuredClone(local!)}))};
  const measurements:number[]=[];
  for(let i=0;i<144;i++){const t=performance.now();region=neighborTick(region) as typeof region;measurements.push(performance.now()-t);}
  measurements.sort((a,b)=>a-b);
  console.log("10 x 90 exact ticks p50/p95/max ms",...([0.5,0.95,1].map(p=>measurements[Math.min(measurements.length-1,Math.floor(measurements.length*p))].toFixed(2))));
  expect(region.neighbors.every(n=>n.local.gameMinutes===1440)).toBe(true);
});

it("trades with real staffed village stores, refuses empty market, and reloads the exchange",async()=>{
  const n=seed(),local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})); expect(local).toBeDefined();
  const region={neighbors:[{...n,local:local!,economy:{...n.economy!,stock:local!.stock}}]};
  const stock={...zeroStock(),food:4000};
  const order={partnerId:n.id,give:"food",get:"logs",keep:0} as const;
  const routes=new Map<string,LandTradeRoute[]>([[n.id,[{mode:"land",market:1,metres:0}]]]);
  const workers=new Map([[1,4]]);
  const room={food:10000,wood:1000,goods:100,stone:100};
  const deal=tradeDay(stock,region,[order],routes,workers,room);
  expect(deal?.swaps).toHaveLength(1);
  const receipt=deal!.swaps[0],partner=deal!.region.neighbors[0];
  expect(partner.local!.stock.food-local!.stock.food).toBeCloseTo(receipt.gave);
  expect(local!.stock.logs-partner.local!.stock.logs).toBeCloseTo(receipt.got);
  const held=Object.values(partner.local!.stores).reduce((sum,p)=>sum+(p.food??0),0);
  expect(held).toBeCloseTo(partner.local!.stock.food);
  const nobody={...local!,residents:Object.fromEntries(Object.entries(local!.residents).map(([id,r])=>[id,{...r,job:null}]))};
  expect(tradeDay(stock,{neighbors:[{...region.neighbors[0],local:nobody}]},[order],routes,workers,room)).toBeNull();
  const world={...local!,region:deal!.region};
  const parsed=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:world},1);
  expect(parsed?.sim.region?.neighbors[0].local?.stock).toEqual(partner.local!.stock);
  expect(parsed?.sim.region?.neighbors[0].local?.stores).toEqual(partner.local!.stores);
});

it("preserves initial market workers across actual Handler.load",async()=>{
  const n=seed(),local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})); expect(local).toBeDefined();
  const raw={version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:local!};
  const jobs=(s:SimState)=>Object.values(s.residents).filter(r=>r.job!==null&&s.buildings[r.job]?.template==="market").length;
  const parsed=parseSave(raw,1)!;
  const h=new Handler({get:async()=>raw,put:async()=>{},clear:async()=>{}},()=>{}, async()=>({land:"forest",slope:0}),async()=>200);
  await h.handle({t:"load",now:1,legacy:null});
  const loaded=h["save"]!.sim;
  console.log("load market workers",jobs(local!),jobs(parsed.sim),jobs(loaded),"houses",Object.keys(local!.households).length,Object.keys(loaded.households).length,"population",Object.keys(local!.residents).length,Object.keys(loaded.residents).length,"roads",Object.keys(loaded.roads.edges).length);
  expect(jobs(loaded)).toBe(jobs(local!));
});

it.skipIf(!(import.meta.env as Record<string,unknown>).DEV)("loaded representative seed at late game minute retains staffed market",async()=>{
  const n=seed();n.lat=56.26193;n.lng=41.86946;
  const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})); expect(local).toBeDefined();
  const raw={version:4,city:{name:"Home",lng:n.lng,lat:n.lat,foundedAt:1772700000000},sim:{...local!,gameMinutes:960}};
  const jobs=(s:SimState)=>Object.values(s.residents).filter(r=>r.job!==null&&s.buildings[r.job]?.template==="market").length;
  const h=new Handler({get:async()=>raw,put:async()=>{},clear:async()=>{}},()=>{}, async()=>({land:"forest",slope:0}),async()=>200);
  await h.handle({t:"load",now:1,legacy:null});
  const loaded=h["save"]!.sim;
  console.log("late fixture workers",jobs(local!),jobs(loaded));
  expect(jobs(loaded)).toBe(jobs(local!));
});

it("spends real labor on a surveyed street extension, then builds and operates on its new plots",async()=>{
  const n=seed();let expansion:NeighborExpansion|undefined;
  const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}),p=>{expansion=p;});
  expect(local).toBeDefined();expect(expansion?.labor).toBeGreaterThan(0);
  let s=local!;
  // Pre-existing development occupies every remaining original roadside slot.
  // Construct the fixture with the actual lot/footprint rules and keep these old
  // structures out of the workforce so there is labor available to expand.
  for(const c of s.zones.cells){
    if(c.depth||!canPlace(s,BUILDINGS.woodcutter,c.edge,c.side,c.i,{forest:1,water:0,rock:0}).ok)continue;
    const id=s.nextBuildingId; s=placeBuilding(s,BUILDINGS.woodcutter,c.edge,c.side,c.i,{forest:1,water:0,rock:0});
    const b=s.buildings[id];s.buildings[id]={...b,state:"active",done:b.labor,paid:true,staff:0};
  }
  expect(Object.values(s.buildings).some(b=>b.template==="sawpit")).toBe(false);
  const count=Object.keys(s.roads.edges).length;expect(count).toBeGreaterThan(1);
  const expanded=advanceNeighborTick(s,expansion);
  expect(Object.keys(expanded.roads.edges)).toHaveLength(count+1);
  const edge=Object.values(expanded.roads.edges).find(e=>e.labor>0)!;
  expect(edge.done).toBeLessThan(edge.labor);
  expect(expanded.zones.cells.some(c=>c.edge===edge.id&&!c.block)).toBe(true);
  const saved=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:{...s,region:{neighbors:[{...n,local:expanded,expansion}]}}},1);
  expect(saved?.sim.region?.neighbors[0].expansion).toEqual(expansion);
  let end=expanded,made=0;
  for(let day=0;day<35;day++){
    end=advanceNeighborLocal(end,expansion);
    const saw=Object.values(end.buildings).find(b=>b.template==="sawpit");
    if(saw)made+=end.prod.yesterday[saw.id]??0;
  }
  const saw=Object.values(end.buildings).find(b=>b.template==="sawpit");
  console.log("new road labor",edge.labor,"finished",end.roads.edges[edge.id].done,"sawmill",saw?.state,saw?.lot.cx,"planks",made);
  expect(end.roads.edges[edge.id].done).toBe(edge.labor);
  expect(saw?.state).toBe("active");
  expect(distToEdge(end.roads,end.roads.edges[edge.id],saw!.lot.cx,saw!.lot.cy)).toBeLessThan(20);
  expect(made).toBeGreaterThan(0);
  expect(end.progress.techs).not.toContain("fishing");
});
it("never plans an extension across water or unavailable elevation",async()=>{
  const n=seed();let expansion:NeighborExpansion|undefined,baseline:NeighborExpansion|undefined;
  await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}),p=>{baseline=p;});
  expect(baseline).toBeDefined();
  const local=await buildNeighborLocal(n,async(x,y)=>({land:Math.hypot(x-baseline!.to[0],y-baseline!.to[1])<20?"water":"forest",slope:0,elevation:200}),p=>{expansion=p;});
  expect(local).toBeDefined();expect(expansion).toBeUndefined();
});
