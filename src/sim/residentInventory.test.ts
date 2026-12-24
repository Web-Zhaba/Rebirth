import {describe,it,expect} from "vitest";
import {change,move,dress,discardOwner,inventoryView,quantity,restoreInventory,MAX_QUANTA,POCKETS,SLOTS,FITS,type Inv,type Pocket,type Edit} from "./residentInventory";
import {applyCmd} from "./commands";
import type {InventoryOp} from "./inventoryActions";
import {parseSave} from "./save";
import {toSnapshot} from "./handler";
import {dailyStep,killResident,queryResident} from "./people";
import {emptyGrowth} from "./growth";
import {emptyRoads} from "./roads";
import {emptyZones} from "./zones";
import { BUILDINGS, startLevel } from "./buildings";
import {zeroStock,STOCK_KEYS} from "./goods";
import {alterOrdinalPocket,moveOrdinalPocket,inspectNeighborInventory,promoteOrdinalInventory} from "./neighborInventory";
import type {Neighbor} from "./region";
import type {SimState} from "./types";
const unwrap=(v:Edit)=>{if(!v.ok)throw Error("rejected");return v.value;};
const add=(inv:Inv,id:number,k:Pocket,q:number)=>unwrap(change(inv,id,k,q));
const now=1800000000000;
const city={name:"Test",foundedAt:now,lat:50,lng:37};
function town():SimState {
  const stock={...zeroStock(),food:20,logs:1.75,tools:3,clothes:4};
  return {...emptyGrowth(8),realTime:now,gameMinutes:0,roads:emptyRoads(),zones:emptyZones(),stock,stores:{0:{...stock}}};
}
const edit=(s:SimState,op:InventoryOp)=>{const r=applyCmd(s,{type:"inventory",op},undefined);if(!r.ok)throw Error(r.reason);return r.sim;};
describe("sparse resident pockets",()=>{
  it("addresses every stock kind and sparse uint32 owner without allocating a roster",()=>{
    expect(POCKETS.filter(k=>STOCK_KEYS.includes(k as keyof SimState["stock"]))).toEqual(STOCK_KEYS);
    let inv:Inv;for(const k of POCKETS)inv=add(inv,MAX_QUANTA,k,3);
    expect(JSON.stringify(inv).length).toBeLessThan(2300);
    for(const k of POCKETS)expect(quantity(inv,MAX_QUANTA,k)).toBe(3);
    expect(inventoryView(inv,1)).toEqual({pockets:{},gear:{}});
    expect(discardOwner(inv,MAX_QUANTA)).toBeUndefined();
  });
  it("rejects fractional, NaN, overflow, exhausted and self moves atomically",()=>{
    const orig=add(add(undefined,64,"tools",MAX_QUANTA),65,"tools",1);
    for(const v of [0,NaN,Infinity,-Infinity,1.1,MAX_QUANTA+1])expect(change(orig,7,"food",v).ok).toBe(false);
    for(const id of [0,-1,1.5,NaN,MAX_QUANTA+1])expect(change(orig,id,"food",1).ok).toBe(false);
    for(const e of [change(orig,64,"tools",1),change(orig,65,"tools",-2),move(orig,65,64,"tools",1),move(orig,65,65,"tools",1),move(orig,65,66,"tools",-1)])expect(e.ok).toBe(false);
    const next=unwrap(move(orig,64,65,"tools",20));
    expect(quantity(next,65,"tools")).toBe(21);expect(quantity(orig,64,"tools")).toBe(MAX_QUANTA);
  });
  it("has four independently typed slots; returning a full-stack item fails without losing it",()=>{
    let inv:Inv;
    for(const slot of SLOTS){expect(dress(inv,63,slot,true).ok).toBe(false);inv=add(inv,63,FITS[slot],1);inv=unwrap(dress(inv,63,slot,true));}
    expect(inventoryView(inv,63)).toEqual({pockets:{},gear:FITS});
    expect(dress(inv,63,"weapon",true).ok).toBe(false);
    inv=add(inv,63,"weapon",MAX_QUANTA);expect(dress(inv,63,"weapon",false).ok).toBe(false);
    inv=unwrap(dress(inv,63,"armor",false));expect(inventoryView(inv,63).gear.weapon).toBe("weapon");expect(quantity(inv,63,"armor")).toBe(1);
  });
  it("differential checks 5,000 deterministic mutations versus an independent flat oracle",()=>{
    let inv:Inv,seed=17;const ref=new Map<string,number>(),rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8);
    for(let i=0;i<5000;i++){const id=1+rand()%110,k=POCKETS[rand()%POCKETS.length],to=1+rand()%110,n=1+rand()%7,kind=rand()%3;
      const a=id+":"+k,b=to+":"+k,old=ref.get(a)??0;
      const e=kind===2?move(inv,id,to,k,n):change(inv,id,k,kind===1?-n:n);
      const ok=kind===0||old>=n&&(kind!==2||to!==id);
      expect(e.ok).toBe(ok);if(!e.ok)continue;inv=e.value;
      ref.set(a,old+(kind===0?n:-n));if(kind===2)ref.set(b,(ref.get(b)??0)+n);
    }
    for(let id=1;id<=110;id++)for(const k of POCKETS)expect(quantity(inv,id,k)).toBe(ref.get(id+":"+k)??0);
  });
});
describe("worker commands, save migration and lifetime",()=>{
  it("old saves get empty pockets without drawing communal resources",()=>{
    const s=town(),p=parseSave({version:4,city,sim:s},now)!;
    expect(p.sim.inventory).toBeUndefined();expect(p.sim.stock).toEqual(s.stock);
  });
  it("reconciles stores + private goods in both directions, including exact fractional lots",()=>{
    let s=town();const before=s;
    s=edit(s,{kind:"issue",id:1,pocket:"logs",quanta:125});
    s=edit(s,{kind:"transfer",id:1,to:2,pocket:"logs",quanta:25});
    expect(s.stock.logs).toBe(1.625);expect(s.stores[0].logs).toBe(s.stock.logs);
    s=edit(s,{kind:"return",id:1,pocket:"logs",quanta:100});
    s=edit(s,{kind:"return",id:2,pocket:"logs",quanta:25});
    expect(s.stock).toEqual(before.stock);expect(s.inventory).toBeUndefined();expect(before.inventory).toBeUndefined();
  });
  it("commits neither half for unavailable stock, invalid owners or stores with no room",()=>{
    const s=town();expect(()=>edit(s,{kind:"issue",id:9000,pocket:"food",quanta:1})).toThrow();
    expect(()=>edit(s,{kind:"issue",id:1,pocket:"food",quanta:20001})).toThrow();
    expect(()=>edit(s,{kind:"issue",id:1,pocket:"armor" as "food",quanta:1})).toThrow();
    const full={...s,stock:{...s.stock,logs:200},stores:{0:{...s.stock,logs:200}},inventory:add(undefined,1,"logs",20)};
    expect(()=>edit(full,{kind:"return",id:1,pocket:"logs",quanta:20})).toThrow();
    expect(quantity(full.inventory,1,"logs")).toBe(20);expect(full.stock.logs).toBe(200);
  });
  it("round-trips JSON and structured clone; only selected owner crosses query boundary",()=>{
    let s=edit(town(),{kind:"issue",id:2,pocket:"tools",quanta:1});
    s=edit(s,{kind:"equip",id:2,slot:"tool"});s=edit(s,{kind:"issue",id:1,pocket:"food",quanta:375});
    const save={version:4,city,sim:s};
    for(const raw of [structuredClone(save),JSON.parse(JSON.stringify(save))]){
      const r=parseSave(raw,now)!.sim;
      expect(queryResident(r,1)?.inventory).toEqual({pockets:{food:375},gear:{}});
      expect(queryResident(r,2)?.inventory).toEqual({pockets:{},gear:{tool:"tools"}});
      expect(r.stock).toEqual(s.stock);expect(toSnapshot(r)).not.toHaveProperty("inventory");
    }
  });
  it("rejects duplicate slots, malformed ranges and unknown versions rather than minting quantities",()=>{
    const s=town(),inv=add(undefined,1,"tools",1)!;
    for(const p of [[23,1,23,2],[23,1.5],[30,1],[26,2],[16,MAX_QUANTA+1]]){
      const bad={v:1,p:[[[[p]]]]};expect(restoreInventory(bad,()=>true)).toBeNull();
      expect(parseSave({version:4,city,sim:{...s,inventory:bad}},now)).toBeNull();
    }
    expect(restoreInventory({...inv,v:99},()=>true)).toBeNull();expect(restoreInventory(inv,()=>false)).toBeUndefined();
    expect(parseSave({version:4,city,sim:{...s,residents:null,inventory:inv}},now)).toBeNull();
  });
  it("a departing household takes its private possessions; remaining owners are unchanged",()=>{
    let s=town();const house=BUILDINGS.izba;
    s.buildings={1:{id:1,template:"izba",zone:house.zone,lot:{cx:0,cy:15,angle:0,w:house.w,d:house.d},side:1,footprint:[[-4,3],[4,3],[4,11],[-4,11]],height:house.height,state:"active",labor:house.labor,done:house.labor,created:0,paid:true,level:startLevel("izba"),streak:0}};
    s.households[1]={...s.households[1],home:1,founder:false,mood:0};
    const left=s.households[1].members,stays=s.households[2].members[0];
    for(const id of [...left,stays])s={...s,inventory:add(s.inventory,id,"armor",1)};
    const after=dailyStep(s,{only:["emigration"],rand:()=>0});
    for(const id of left){expect(after.residents[id]).toBeUndefined();expect(quantity(after.inventory,id,"armor")).toBe(0);}
    expect(quantity(after.inventory,stays,"armor")).toBe(1);expect(after.residents[stays]).toBeDefined();
  });
  it("removes only the departed owner's belongings on death; never recreates public stock",()=>{
    let s=town();s=edit(s,{kind:"issue",id:1,pocket:"food",quanta:1000});s=edit(s,{kind:"issue",id:2,pocket:"food",quanta:1000});
    const killed=killResident(s,1);expect(queryResident(killed,1)).toBeNull();expect(quantity(killed.inventory,1,"food")).toBe(0);
    expect(quantity(killed.inventory,2,"food")).toBe(1000);expect(killed.stock.food).toBe(s.stock.food);
    expect(quantity(s.inventory,1,"food")).toBe(1000);
  });
});
describe("regional representation",()=>{
  const n:Neighbor={id:"remote",name:["Соседи","Neighbor"],form:"monarchy",population:1e6,lng:37.5,lat:50};
  it("one million ordinal handles: records only known personal items, no invented biographies",()=>{
    expect(inspectNeighborInventory(n,1e6)).toMatchObject({model:"ordinal",inventory:{pockets:{},gear:{}}});
    expect(inspectNeighborInventory(n,1000001)).toBeNull();
    const one=alterOrdinalPocket(n,999999,"armor",1)!;
    const two=moveOrdinalPocket(one,999999,1000000,"armor",1)!;
    expect(inspectNeighborInventory(two,1000000)?.inventory.pockets.armor).toBe(1);expect(n.ordinalInventory).toBeUndefined();
    const s={...town(),region:{neighbors:[two]}};expect(toSnapshot(s).region!.neighbors[0]).not.toHaveProperty("ordinalInventory");
    const saved=parseSave({version:4,city,sim:s},now)!.sim.region!.neighbors[0];expect(inspectNeighborInventory(saved,1000000)?.inventory.pockets.armor).toBe(1);
  });
  it("hands a real detail model its existing pockets exactly once",()=>{
    const s=town(),agg=alterOrdinalPocket({...n,population:Object.keys(s.residents).length},2,"tools",1)!;
    const detailed=promoteOrdinalInventory(agg,s)!;expect(quantity(detailed.inventory,2,"tools")).toBe(1);
    expect(promoteOrdinalInventory(agg,detailed)).toBeNull();expect(promoteOrdinalInventory({...agg,population:300},s)).toBeNull();
    expect(inspectNeighborInventory({...agg,local:detailed},2)?.model).toBe("resident");
  });
});
