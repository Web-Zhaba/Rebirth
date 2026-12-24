import {describe,it,expect} from "vitest";
import {forkResourceTown} from "./resourceDraft";
import {emptyInventoryV2,forkInventoryV2,issueBatchV2,returnBatchV2,equipV2,unequipV2,movePocketV2,readBagV2,promoteBagsV2,discardBagV2,validInventoryV2} from "./inventoryV2";
import {createItemLedger,emptyItemLedger} from "./itemLedger";
import {ITEM_REGISTRY} from "./goods";
import {batchOf} from "./resourceEvents";
import {clotheDay,toolWork} from "./resourceNeeds";
import {townPhysicalPorts} from "./resourceLocal";
import {emptyResourceEconomy,type ResourceTown} from "./resourceTown";
import {emptyGrowth} from "./growth";
import {emptyRoads} from "./roads";
import {emptyZones} from "./zones";
import {emptyWeather} from "./weather";
import type {SimState} from "./types";
import {createResourceGame,initialResourceWorld,packResourceGame,restoreResourceGame,resourceSavePolicy} from "./resourceRuntime";
import {CANON_FACTIONS} from "./worldCanon";
import {foundingPreview} from "./worldSeed";
import {CANON_VERSION} from "./worldTypes";
import {parseSaveV5} from "./saveV5";
import {applyGear} from "./resourceCommandGear";

const townId="settlement.test",owner=townId+"/store/0",other=townId+"/store/1",grain={itemId:"food.grain",state:"fresh"} as const;
const tools={itemId:"gear.tool.field.simple",quality:"normal",state:"new"} as const;
const clothes={itemId:"gear.clothing.shirt",quality:"normal",state:"new"} as const;
const alive=[1,2,256,257,1000,0xffffffff];
const sim:SimState={...emptyGrowth(81932,0),realTime:1800000000000,gameMinutes:0,roads:emptyRoads(),zones:emptyZones(),weather:emptyWeather()};
function initial():ResourceTown {
  const town:ResourceTown={settlementId:townId,gameMinutes:0,ledger:emptyItemLedger(),inventory:emptyInventoryV2(),economy:emptyResourceEconomy()},l=createItemLedger(town.ledger,ITEM_REGISTRY);
  l.putProduction(owner,{...grain,q:6000});l.putProduction(owner,{...tools,q:12,serviceRemaining:3000});l.putProduction(owner,{...clothes,q:12,serviceRemaining:3000});
  for(const id of alive){
    expect(issueBatchV2(town.inventory,id,l,{owner,...grain},25)).toBe(true);
    for(const [key,slot] of [[tools,"tool"],[clothes,"clothing"]] as const){
      expect(issueBatchV2(town.inventory,id,l,{owner,...key},1)).toBe(true);
      expect(equipV2(town.inventory,id,key,slot,ITEM_REGISTRY)).toBe(true);
    }
  }
  expect(l.reserve("held",{owner,...grain},500)).toBe(true);
  return town;
}
function edits(t:ResourceTown,tick:number) {
  const l=createItemLedger(t.ledger,ITEM_REGISTRY),i=t.inventory,id=alive[tick%alive.length],to=alive[(tick+1)%alive.length];
  const a=toolWork(t.ledger,[owner],i,id,"field",14),b=clotheDay(t.ledger,[owner],i,to,tick%2===0);
  const c=movePocketV2(i,id,to,grain,1),d=issueBatchV2(i,id,l,{owner,...grain},2),e=returnBatchV2(i,to,grain,1,l,other);
  const f=l.transfer({owner,...grain},other,3),g=l.consume({owner:other,...grain},1);
  // Wear- and estate-specific direct writes must detach pages as well.
  if(tick===5)townPhysicalPorts(t,sim).estate(256,257,"death");
  if(tick===6)townPhysicalPorts(t,sim).estate(0xffffffff,null,"death");
  if(tick===8)townPhysicalPorts(t,sim).estate(1000,null,"departure");
  if(tick===11)l.commit("held",other);
  t.economy.power.remaining=tick;t.economy.serviceCarry.a=tick;t.gameMinutes+=10;
  return {a,b,c,d,e,f,g};
}
describe("sparse resource draft COW",()=>{
 it("copies every mutable plain-data economy map and workplace row",()=>{
  const base=initial(),e=base.economy;
  e.work["7"]={recipe:"stone",quality:"normal",mode:"hand",carryHours:.25};
  e.machineHours["7"]=50;e.power.suppliedBy["7"]=1;e.power.remaining=4;e.activity.deliveries=2;
  e.rotCarry["old"]=.1;e.serviceCarry["work"]=.2;e.eraStreak.days=3;e.issue={day:0,used:1};
  const before=JSON.stringify(e),fork=forkResourceTown(base).economy,reference=structuredClone(e);
  expect(fork).toEqual(reference);
  fork.work["7"].carryHours=.8;fork.machineHours["7"]=45;fork.power.suppliedBy["7"]=3;fork.power.remaining=12;
  fork.activity.deliveries=8;fork.rotCarry.old=.4;fork.serviceCarry.work=.6;fork.eraStreak.days=4;fork.issue!.used=2;
  expect(JSON.stringify(e)).toBe(before);
 });

 it("copies no inventory until a write, detaches only the affected page, leaves all other owner arrays intact",()=>{
  const base=initial(),draft=forkResourceTown(base);const bytes=JSON.stringify(base);
  expect(draft.inventory.pages).toBe(base.inventory.pages);
  expect(draft.ledger.owners).not.toBe(base.ledger.owners);expect(draft.ledger.owners[owner]).toBe(base.ledger.owners[owner]);
  const l=createItemLedger(draft.ledger,ITEM_REGISTRY);
  expect(issueBatchV2(draft.inventory,1,l,{owner,...grain},1)).toBe(true);
  expect(draft.inventory.pages).not.toBe(base.inventory.pages);
  expect(draft.inventory.pages[0]).not.toBe(base.inventory.pages[0]);
  expect(draft.inventory.pages[1]).toBe(base.inventory.pages[1]);
  const page=draft.inventory.pages[0];expect(issueBatchV2(draft.inventory,2,l,{owner,...grain},1)).toBe(true);expect(draft.inventory.pages[0]).toBe(page);
  expect(draft.ledger.owners[owner]).not.toBe(base.ledger.owners[owner]);draft.economy.power.remaining=12;
  expect(JSON.stringify(base)).toBe(bytes);
 });
 it("isolates sibling and parent writes to the same page, including its deletion/recreation",()=>{
  const p=initial(),old=forkInventoryV2(p.inventory),next=forkInventoryV2(p.inventory);
  expect(discardBagV2(p.inventory,1)).toBe(true);
  expect(has(old,1)).toBe(true);expect(has(next,1)).toBe(true);
  const oldBytes=JSON.stringify(old);
  expect(discardBagV2(next,0xffffffff)).toBe(true);expect(has(old,0xffffffff)).toBe(true);
  const branch=forkInventoryV2(next);expect(discardBagV2(next,2)).toBe(true);expect(has(branch,2)).toBe(true);
  expect(JSON.stringify(old)).toBe(oldBytes);
  const ledger=createItemLedger(p.ledger,ITEM_REGISTRY);
  expect(issueBatchV2(next,0xffffffff,ledger,{owner,...grain},1)).toBe(true);
  expect(readBagV2(next,0xffffffff).entries[0].q).toBe(1);expect(readBagV2(old,0xffffffff).entries[0].q).toBe(25);
 });
 it("matches the deep-clone path byte for byte for a full day of 10-min differential ticks and keeps rejected drafts private",()=>{
  let original=initial(),copy=structuredClone(original);
  for(let tick=0;tick<144;tick++){
    const snapshot=JSON.stringify(original),draft=forkResourceTown(original),reference=structuredClone(copy);
    expect(edits(draft,tick)).toEqual(edits(reference,tick));expect(JSON.stringify(draft)).toBe(JSON.stringify(reference));
    expect(JSON.stringify(original)).toBe(snapshot);
    expect(validInventoryV2(draft.inventory,ITEM_REGISTRY)).toBe(true);
    const rejected=forkResourceTown(draft),old=JSON.stringify(draft);edits(rejected,tick+200);
    expect(JSON.stringify(draft)).toBe(old);original=draft;copy=reference;
  }
 });
 it("promotes a fork once without changing the prior source or a destination sibling",()=>{
  const state=initial().inventory,from=forkInventoryV2(state),dest=emptyInventoryV2(),otherDest=forkInventoryV2(dest);
  const before=JSON.stringify(state);expect(promoteBagsV2(from,dest,()=>2)).toBe(false);expect(JSON.stringify(state)).toBe(before);
  expect(promoteBagsV2(from,dest,id=>id)).toBe(true);expect(from).toEqual(emptyInventoryV2());
  expect(JSON.stringify(dest)).toBe(before);expect(JSON.stringify(state)).toBe(before);expect(otherDest).toEqual(emptyInventoryV2());
  expect(discardBagV2(dest,1)).toBe(true);expect(has(state,1)).toBe(true);
 });
 it("real V5 save/reload and real gear commands preserve earlier checkpoint; JSON carries no fork metadata",()=>{
   const p=[6.7,51.15] as const,world=initialResourceWorld(),faction=CANON_FACTIONS.find(x=>foundingPreview(world,x.id,p).allowed)!.id;
   const now=1800000000000,founded=createResourceGame({name:"QA",lngLat:p,factionId:faction,canonVersion:CANON_VERSION,clientNonce:"draft"},now,{lngLat:p,dry:true,buildable:true});
   if(!founded.ok)throw Error(founded.reason);const runtime=founded.runtime,person=Number(Object.keys(runtime.home.residents)[0]),checkpoint=packResourceGame(runtime),bytes=JSON.stringify(checkpoint);
   const v=forkResourceTown(runtime.player);const food=v.ledger.owners[v.settlementId+"/store/0"].find(b=>b.itemId==="food.grain")!;
   expect(applyGear(v,runtime.home,{kind:"issue",id:person,item:{...food,q:17}})).toBe(true);
   const broken=forkResourceTown(v);expect(applyGear(broken,runtime.home,{kind:"issue",id:person,item:{...food,q:Number.MAX_SAFE_INTEGER}})).toBe(false);
   expect(readBagV2(v.inventory,person).entries[0].q).toBe(17);
   expect(JSON.stringify(checkpoint)).toBe(bytes);
   const save=packResourceGame({...runtime,player:v}),raw=JSON.parse(JSON.stringify(save));
   expect(Object.keys(raw.sim.inventory).sort()).toEqual(["pages","version"]);
   expect(parseSaveV5(raw,resourceSavePolicy)).not.toBeNull();
   const reloaded=restoreResourceGame(raw,now)!;expect(reloaded.player.inventory).toEqual(v.inventory);
   const child=forkResourceTown(reloaded.player);discardBagV2(child.inventory,person);
   expect(readBagV2(reloaded.player.inventory,person).entries[0].q).toBe(17);
 });
});
const has=(i:ResourceTown["inventory"],id:number)=>readBagV2(i,id).entries.length>0;
