// @ts-expect-error The optional Node-only fixture exporter is not bundled into the game.
import {mkdirSync,writeFileSync} from "node:fs";
declare const process:{env:Record<string,string|undefined>};
import { Handler } from "./handler";
import type {SaveV4} from "./types";
import { beforeAll,describe,expect,it } from "vitest";
import { makeFrame } from "../world/frame";
import { STOCK_KEYS, zeroStock } from "./goods";
import { clearNeighborBarter } from "./neighborBarter";
import { offers,startNeighborEconomy, type Specialty } from "./neighborEconomy";
import { buildNeighborLocal } from "./neighborLocal";
import { dailyEconomy,marketStrength } from "./production";
import type { Neighbor,Region } from "./region";
import { emptyRoads } from "./roads";
import { savedRegion } from "./saveMigrations";
import { Ledger,withStock } from "./storage";
import { TRADE,tradeRate } from "./trade";
import { marketGateRoutes } from "./tradeRoutes";
import { makeWildland,WILD_SIDE } from "./wildland";

const frame=makeFrame(56,42), point=(x:number,y=0)=>frame.toLngLat(x,y);
const flat=async()=>({land:"forest" as const,slope:0,elevation:200});
const at=(i:number)=>point(i*1700+8000);
const place=async(i:number,specialty:Specialty,population=28)=>{
  const [lng,lat]=at(i), id="village-"+i;
  const n:Neighbor={id,lng,lat,name:[id,id],form:"monarchy",population};
  const e=startNeighborEconomy(n,specialty);
  const local=(await buildNeighborLocal({...n,economy:e},flat,undefined,{
    gameMinutes:1070, weather:{lat,lng,elev:200,biome:"broadleaf",seed:123456,phase:0},wildland:makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true),
  }))!;
  return {...n,local,economy:{...e,stock:local.stock},surveyedExpansion:true as const,surveyedLocal:true as const};
};
async function fixture(count:number,population=28):Promise<Region>{
  const neighbors=await Promise.all(Array.from({length:count},(_,i)=>place(i,(["timber","farm","crafts"] as const)[i%3],population)));
  return {origin:[42,56],networkVersion:2,neighbors,links:neighbors.slice(1).map((n,i)=>({
    from:neighbors[i].id,to:n.id,level:"dirt",sections:[{bridge:false,points:[at(i),at(i+1)]}],
  }))};
}
let region:Region;
beforeAll(async()=>{region=await fixture(3)});
const set=(r:Region,index:number,n:Neighbor):Region=>({...r,neighbors:r.neighbors.map((old,i)=>i===index?n:old)});
const pair=()=>({...region,neighbors:region.neighbors.slice(0,2),links:region.links!.slice(0,1)});
const counts=(r:Region)=>STOCK_KEYS.map(g=>r.neighbors.reduce((sum,n)=>sum+(n.local?.stock[g]??0),0));

describe("physical daily barter between neighbours",()=>{
 it("takes from real stores in both directions, honours both reserves and the quote, and leaves its input untouched",()=>{
   const before=pair(), snapshot=structuredClone(before), next=clearNeighborBarter(before,1);
   expect(next.barter?.receipts).toHaveLength(1);
   const t=next.barter!.receipts[0], a=before.neighbors.find(n=>n.id===t.from)!,b=before.neighbors.find(n=>n.id===t.to)!;
   expect(t.metres).toBeGreaterThan(1700);expect(t.got).toBeCloseTo(t.gave*tradeRate(t));
   const x=offers(a,a.economy!),y=offers(b,b.economy!);
   expect(t.gave).toBeLessThanOrEqual(Math.min(x.sells[t.give],y.buys[t.give])+1e-6);
   expect(t.got).toBeLessThanOrEqual(Math.min(y.sells[t.get],x.buys[t.get])+1e-6);
   for(const g of STOCK_KEYS){
     expect(counts(next)[STOCK_KEYS.indexOf(g)]).toBeCloseTo(counts(before)[STOCK_KEYS.indexOf(g)],8);
     for(const n of next.neighbors){
       const old=before.neighbors.find(v=>n.id===v.id)!, sign=n.id===t.from?1:-1;
       expect(n.local!.stock[g]-old.local!.stock[g]).toBeCloseTo(sign*(g===t.get?t.got:g===t.give?-t.gave:0),8);
       expect(Object.values(n.local!.stores).reduce((sum,h)=>sum+(h[g]??0),0)).toBeCloseTo(n.local!.stock[g],8);
       expect(n.economy!.stock[g]).toBe(n.local!.stock[g]);
     }
   }
   expect(before).toEqual(snapshot);
   expect(clearNeighborBarter(next,1)).toBe(next);
   expect(clearNeighborBarter({...next,links:[]},2).barter).toEqual({day:2,receipts:[]});
 });
 it("refuses broken regional sections, a missing local feeder, an unstaffed or ruined market, and aggregate partners",()=>{
   const r=pair(),n=r.neighbors[1],local=n.local!,other=r.neighbors[0];
   const market=marketGateRoutes(local)[0].market;
   const bad:Region[]=[
     {...r,links:[{...r.links![0],sections:[{bridge:false,points:[at(0),point(8600)]},{bridge:false,points:[point(8650),at(1)]}]}]},
     set(r,1,{...n,local:{...local,roads:emptyRoads()}}),
     set(r,1,{...n,local:{...local,residents:Object.fromEntries(Object.entries(local.residents).map(([k,p])=>[k,{...p,job:null}]))}}),
     set(r,1,{...n,local:{...local,buildings:{...local.buildings,[market]:{...local.buildings[market],durability:0}}}}),
     set(r,1,{...n,local:undefined}), set(r,1,{...n,local:other.local,economy:other.economy}),
   ];
   for(const test of bad) expect(clearNeighborBarter(test,1).barter?.receipts??[]).toHaveLength(0);
 });
 it("does not export anything when the counter-load has no warehouse room",()=>{
    const r=pair(),[a,b]=r.neighbors;
    const reserve=new Ledger(a.local!).points.reduce((sum,p)=>sum+(p.room.wood??0),0);
    const local=withStock(a.local!,{...zeroStock(),food:1500,logs:reserve});
    const other=withStock(b.local!,{...zeroStock(),planks:60});
    const markets=set(set(r,0,{...a,local,economy:{...a.economy!,stock:local.stock}}),1,{...b,local:other,economy:{...b.economy!,stock:other.stock}});
    expect(new Ledger(local).roomFor("planks")).toBeCloseTo(0);
    expect(clearNeighborBarter(markets,1).barter!.receipts).toHaveLength(0);
 });
 it("will not reuse the work already charged to a village for the player's order",()=>{
    const r=pair(),n=r.neighbors[0], points=[...marketStrength(n.local!).values()].reduce((a,b)=>a+b,0)*TRADE.perWorker;
    const player={partnerId:n.id,give:"logs",get:"food",gave:points/TRADE.value.logs,got:1} as const;
    expect(clearNeighborBarter(r,1,[player]).barter!.receipts).toHaveLength(0);
    const small=clearNeighborBarter(r,1,[{...player,gave:(points-1)/TRADE.value.logs}]).barter!.receipts[0];
    const used=small.gave*TRADE.value[small.give]*(1+small.metres/10000);
    expect(used).toBeCloseTo(1);
 });
 it("shares the day's work across repeated partners and can reach a market beyond a staffed or aggregate intermediary",()=>{
   const r=clearNeighborBarter(region,1), reordered=clearNeighborBarter({...region,neighbors:[...region.neighbors].reverse()},1);
   expect(r.barter).toEqual(reordered.barter);
   expect(r.barter!.receipts.length).toBeGreaterThan(0);
   for(const n of region.neighbors){
     const spent=r.barter!.receipts.reduce((v,t)=>v+(t.from===n.id?t.gave*TRADE.value[t.give]:t.to===n.id?t.got*TRADE.value[t.get]:0)*(1+t.metres/10000),0);
     expect(spent).toBeLessThanOrEqual([...marketStrength(n.local!).values()].reduce((v,p)=>v+p,0)*TRADE.perWorker+1e-6);
   }
   const middle=set(region,1,{...region.neighbors[1],local:undefined});
   const t=clearNeighborBarter(middle,1).barter!.receipts[0];
   expect([t.from,t.to]).toEqual([middle.neighbors[0].id,middle.neighbors[2].id]);expect(t.metres).toBeGreaterThan(3400);
 });
 it("is booked by the existing daily economy and reloads without replay; old saves have no invented receipts",()=>{
   const home=region.neighbors[0].local!, s=dailyEconomy({...home,gameMinutes:1080,region});
   const seen=s.region!.barter!;expect(seen.receipts).toHaveLength(0);
   expect(s.region!.caravans?.length).toBeGreaterThan(0);
   const restored=savedRegion(JSON.parse(JSON.stringify(s.region)))!;expect(restored.barter).toEqual(seen);expect(restored.caravans).toEqual(s.region!.caravans);
   expect(restored.neighbors.map(n=>n.local!.stores)).toEqual(s.region!.neighbors.map(n=>n.local!.stores));
   expect(clearNeighborBarter(restored,seen.day)).toBe(restored);
   expect(savedRegion(region)?.barter).toBeUndefined();
   expect(savedRegion({...s.region,barter:{day:1,receipts:[{...seen.receipts[0],got:-1}]}})?.barter?.receipts).toEqual([]);
 });
 it("advances ten local forests through the real worker at ×4 and reloads the same settled day",async()=>{
    const r=await fixture(10,90),now=1800000000000;
    const names=["Лесной Ключ","Полевое","Гончарово","Сосновка","Нивы","Мастерово","Дубки","Рожки","Кузнецово","Берёзки"];
    for(const [i,n] of r.neighbors.entries())n.name=[names[i],names[i]];
    const home=await place(-1,"timber"), city={lng:42,lat:56,name:"Полевой стенд",foundedAt:now};
    const initial:SaveV4={version:4,city,sim:{...home.local,realTime:now,gameMinutes:930,region:r}};
    for(const n of r.neighbors)n.local={...n.local!,gameMinutes:930};
    let stored=structuredClone(initial);
    const h=new Handler({get:async()=>structuredClone(stored),put:async v=>{stored=structuredClone(v)},clear:async()=>{}},()=>{},flat,async()=>200);
    await h.handle({t:"load",now,legacy:null});await h.handle({t:"speed",speed:4,now});
    for(let ms=250;ms<=7000;ms+=250)h.tick(now+ms);
    await h.handle({t:"speed",speed:0,now:now+7000});await h.handle({t:"flush"});await h.idle();
    const result=stored.sim.region!;
    expect(result.neighbors).toHaveLength(10);
    expect(result.neighbors.every(n=>n.local!.gameMinutes===stored.sim.gameMinutes)).toBe(true);
    expect(result.barter!.receipts.length).toBeGreaterThan(0);
    const next=new Handler({get:async()=>structuredClone(stored),put:async()=>{},clear:async()=>{}},()=>{},flat,async()=>200);
    await next.handle({t:"load",now:now+7000,legacy:null});await next.idle();
    expect(next["save"]!.sim.region?.barter).toEqual(result.barter);
    if(process.env.REBIRTH_BARTER_EVIDENCE==="1"){
      mkdirSync("evidence",{recursive:true});
      writeFileSync("evidence/ten-qa-initial.json",JSON.stringify(initial));
      writeFileSync("evidence/ten-worker-result.json",JSON.stringify({towns:10,population:90,speed:4,minute:stored.sim.gameMinutes,barter:result.barter},null,2));
    }
 });
 it("does not mint goods or make a gift when both towns need the same thing",()=>{
    const r=pair(), simulated={...r,neighbors:r.neighbors.map(n=>{
      const local=withStock(n.local!,zeroStock());
      return {...n,local,economy:{...n.economy!,stock:local.stock}};
    })};
    expect(clearNeighborBarter(simulated,1).barter!.receipts).toHaveLength(0);
 });
});
