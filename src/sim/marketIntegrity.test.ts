import {describe,expect,it} from "vitest";
import {makeWorld,applyFoundingGeography,canonIdentity,canonRoster} from "./worldSeed";
import {CANON_FACTIONS,INITIAL_RELATIONS} from "./worldCanon";
import {CANON_VERSION} from "./worldTypes";
import {prepareMarketWorld,commitCharter,moneySupply,marketStore,type MarketContext,type MarketWorld,type Route,type TradeOrder} from "./marketDomain";
import {ITEM_REGISTRY,fullService} from "./goods";
import {emptyInventoryV2} from "./inventoryV2";
import {validBatch,validItemDef} from "./itemLedger";
import {parseSaveV5,validLedgerV2} from "./saveV5";
import {validateMarketWorld} from "./worldMarketValidation";
import {quoteOrder,dispatchOrder,advanceShipments,recallShipment,occupiedCarts} from "./shipmentLedger";
import {quoteMinor} from "./marketQuotes";
import type {Batch,ItemLedgerState} from "./itemTypes";

const peer=CANON_FACTIONS[0].nodes[0].id,lngLat=[6.7,51.15] as const;
const grain:Batch={itemId:"food.grain",state:"fresh",q:3000},fish:Batch={itemId:"food.fish",state:"fresh",q:2250};
const shirt=(quality:"normal"|"sturdy"|"masterwork"="normal",q=1,serviceRemaining=fullService("gear.clothing.shirt",quality)*q):Batch=>
 ({itemId:"gear.clothing.shirt",quality,state:"used",q,serviceRemaining});
// Domain unit topology only; geographic acceptance is covered separately by real Hills/Lakes replay.
const route=():Route=>({kind:"road",metres:4800,path:[[0,0],[4800,0]],fromMarket:1,toMarket:2});
const policy={items:ITEM_REGISTRY,canon:canonIdentity,roster:canonRoster,owner:()=>true,resident:()=>true,localRef:(r:string,id:string)=>r===id,worldExtension:validateMarketWorld};
const copy=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
function start(local:Batch[]= [grain],aggregate:Batch[]= [fish]){
 const before=prepareMarketWorld(makeWorld(),INITIAL_RELATIONS),req={name:"Trade integrity QA",lngLat,factionId:"faction.masonry",clientNonce:"qa:integrity",canonVersion:CANON_VERSION};
 const stage=applyFoundingGeography(before,req,{lngLat,dry:true});if(!stage.allowed)throw Error(stage.reason);
 const w=commitCharter(before,stage.world)!,p=w.playerSettlementId,s=marketStore(p),n=w.settlements[peer];
 if(n.mode!=="aggregate")throw Error("fixture");
 const world={...w,settlements:{...w.settlements,[peer]:{...n,batches:aggregate}}};
 const ledger:ItemLedgerState={owners:{...(local.length&&{[s]:local})},reservations:{}};
 const ports=Object.fromEntries([p,peer].map(id=>[id,{open:true,demand:()=>500000,capacity:()=>2000,communalOwners:[marketStore(id)],carts:1}]));
 const ctx:MarketContext={world,locals:{[p]:{settlementId:p,ledger}},ports,route};
 return {ctx,p,s};
}
function pack(c:MarketContext){
 const p=c.world.playerSettlementId;
 return copy({version:5,city:{name:"QA",lng:lngLat[0],lat:lngLat[1],foundedAt:1},sim:{gameMinutes:0,settlementId:p,inventory:emptyInventoryV2(),ledger:c.locals[p].ledger},world:c.world});
}
function reload(c:MarketContext):MarketContext{
 const parsed=parseSaveV5(pack(c),policy);expect(parsed).not.toBeNull();if(!parsed)throw Error("V5 invalid");
 const p=c.world.playerSettlementId;
 return {...c,world:parsed.world as MarketWorld,locals:{[p]:{settlementId:p,ledger:parsed.sim.ledger}}};
}
const book=(c:MarketContext,o:TradeOrder)=>{const a=dispatchOrder(c,o);if(!a.ok)throw Error(a.reason);return a;};
const sell=(p:string,payment:TradeOrder["payment"]={mode:"money"}):TradeOrder=>({from:p,to:peer,seq:1,offer:grain,payment});
const buy=(p:string,b:Batch):TradeOrder=>({from:peer,to:p,seq:1,offer:{itemId:b.itemId,q:b.q,state:b.state,quality:b.quality},payment:{mode:"money"}});
function lots(c:MarketContext,id:string):Batch[]{
 const n=c.world.settlements[id];return n.mode==="aggregate"?n.batches:Object.values(c.locals[n.localRef].ledger.owners).flat();
}
function totals(c:MarketContext){
 const rows=[...Object.keys(c.world.settlements).flatMap(id=>lots(c,id)),...Object.values(c.world.shipments).flatMap(j=>[...j.cargo,...j.returnCargo])];
 const result:Record<string,[number,number]>={};for(const b of rows){const t=result[b.itemId]??=[0,0];t[0]+=b.q;t[1]+=b.serviceRemaining??0;}return result;
}
describe("market ledger integrity",()=>{
 it("a cash shipment draining the final local lot has a valid sparse V5 checkpoint, physical delivery and refund",()=>{
  const {ctx,p,s}=start(),before=pack(ctx),assets=totals(ctx),s0=moneySupply(ctx.world.money);
  const illegal=copy(before);illegal.sim.ledger.owners[s]=[];expect(parseSaveV5(illegal,policy)).toBeNull();
  expect(quoteOrder(ctx,sell(p)).ok).toBe(true);
  const r=book(ctx,sell(p));expect(Object.hasOwn(r.ctx.locals[p].ledger.owners,s)).toBe(false);
  expect(validLedgerV2(r.ctx.locals[p].ledger,ITEM_REGISTRY,()=>true)).toBe(true);
  expect(pack(ctx)).toEqual(before);expect(totals(r.ctx)).toEqual(assets);
  const moving=reload(advanceShipments(reload(r.ctx),20));
  const recall=recallShipment(moving,r.id,p);if(!recall.ok)throw Error(recall.reason);
  const returned=reload(advanceShipments(reload(recall.ctx),20));
  expect(returned.locals[p].ledger.owners[s]).toEqual([grain]);expect(returned.world.money).toEqual(ctx.world.money);
  expect(occupiedCarts(Object.values(returned.world.shipments),p)).toBe(0);
  const done=reload(advanceShipments(moving,80));expect(done.world.shipments).toEqual({});
  expect(lots(done,peer)).toContainEqual(grain);expect(totals(done)).toEqual(assets);
  expect(moneySupply(done.world.money)).toBe(s0);expect(advanceShipments(done,100)).toBe(done);
 });
 it("barter may empty aggregate and local sources, but saves and settles each exact lot once; absent road retains both",()=>{
  const {ctx,p,s}=start(),before=pack(ctx),assets=totals(ctx);
  const r=book(ctx,sell(p,{mode:"barter",offer:fish}));
  expect(Object.hasOwn(r.ctx.locals[p].ledger.owners,s)).toBe(false);expect(lots(r.ctx,peer)).toEqual([]);
  const moving=advanceShipments(reload(r.ctx),40),park=reload(advanceShipments({...moving,route:()=>undefined},20));
  expect(park.world.shipments[r.id]).toMatchObject({status:"blocked",travelled:40});
  const resumed={...park,route};
  const recalled=recallShipment(resumed,r.id,p);if(!recalled.ok)throw Error(recalled.reason);
  const returned=reload(advanceShipments(reload(recalled.ctx),40));
  expect(lots(returned,p)).toEqual([grain]);expect(lots(returned,peer)).toEqual([fish]);
  const done=reload(advanceShipments(resumed,60));expect(lots(done,p)).toEqual([fish]);expect(lots(done,peer)).toEqual([grain]);
  for(const a of [returned,done]){expect(totals(a)).toEqual(assets);expect(a.world.money).toEqual(ctx.world.money);expect(Object.keys(a.world.shipments)).toHaveLength(0);}
  expect(pack(ctx)).toEqual(before);expect(advanceShipments(done,20)).toBe(done);
 });
 it("cannot drain a reserved last lot; selling only its free portion keeps the real reservation address",()=>{
  const {ctx,p,s}=start();ctx.locals[p].ledger.reservations.hold={id:"hold",source:{owner:s,itemId:grain.itemId,state:grain.state},q:1000};
  const before=pack(ctx);expect(quoteOrder(ctx,sell(p)).ok).toBe(false);expect(dispatchOrder(ctx,sell(p)).ok).toBe(false);expect(pack(ctx)).toEqual(before);
  const r=book(ctx,{...sell(p),offer:{...grain,q:2000}}),n=reload(r.ctx);
  expect(n.locals[p].ledger.owners[s]).toEqual([{...grain,q:1000}]);
  expect(n.locals[p].ledger.reservations).toEqual(ctx.locals[p].ledger.reservations);
 });
 it("refuses fractional pieces and impossible catalog wear before quote, debit, or save",()=>{
  const max=fullService("gear.clothing.shirt"),bad=[shirt("normal",.5,1700),shirt("normal",1.5,3400),shirt("normal",1,max+1)];
  for(const b of bad){
   const {ctx,p}=start([], [b]),before=pack(ctx),o=buy(p,{...b,q:1});
   expect(quoteMinor(b,10000)).toBeNull();
   expect(()=>quoteOrder(ctx,o)).not.toThrow();expect(quoteOrder(ctx,o).ok).toBe(false);expect(dispatchOrder(ctx,o).ok).toBe(false);
   expect(pack(ctx)).toEqual(before);expect(parseSaveV5(before,policy)).toBeNull();expect(validateMarketWorld(before.world as unknown as Record<string,unknown>)).toBe(false);
  }
  const {ctx,p}=start([], [shirt()]);
  expect(quoteOrder(ctx,buy(p,shirt("normal",.5,1700))).ok).toBe(false);
  expect(dispatchOrder(ctx,buy(p,shirt("normal",.5,1700))).ok).toBe(false);
  expect(parseSaveV5(pack(ctx),policy)).not.toBeNull();
 });
 it("quality-specific service bounds preserve exact split/recall and reject forged cargo on V5 load",()=>{
  const max=fullService("gear.clothing.shirt","sturdy"),b=shirt("sturdy",2,max*2-1),{ctx,p}=start([], [b]),assets=totals(ctx);
  expect(quoteMinor(shirt("sturdy",1,max),10000)).not.toBeNull();
  expect(quoteMinor(shirt("sturdy",1,max+1),10000)).toBeNull();
  const r=book(ctx,buy(p,{...b,q:1})),j=r.ctx.world.shipments[r.id];
  expect(j.cargo[0].serviceRemaining).toBe(max-1);expect(lots(r.ctx,peer)[0].serviceRemaining).toBe(max);
  const forged=pack(r.ctx);forged.world.shipments[r.id].cargo[0].serviceRemaining=max+1;
  expect(parseSaveV5(forged,policy)).toBeNull();
  const moving=reload(advanceShipments(reload(r.ctx),10)),back=recallShipment(moving,r.id,p);if(!back.ok)throw Error(back.reason);
  const returned=reload(advanceShipments(back.ctx,10));expect(lots(returned,peer)).toEqual([b]);expect(totals(returned)).toEqual(assets);expect(returned.world.money).toEqual(ctx.world.money);
 });
 it("catalog cap is enforced consistently on local warehouses, pockets, worn and reciprocal cargo; valid whole gear still uses prior value",()=>{
  for(const d of Object.values(ITEM_REGISTRY)){
   expect(validItemDef(d)).toBe(true);
   if(d.slot){
    const base=(d.slot==="tool"?500:d.slot==="clothing"?34:100)*100;
    expect(d.servicePerPiece).toEqual({normal:base,sturdy:Math.round(base*1.25),masterwork:Math.round(base*1.5)});
    expect(Object.isFrozen(d.servicePerPiece)).toBe(true);
   }
  }
  const cap=fullService("gear.clothing.shirt"),bad=shirt("normal",1,cap+1),good=shirt();
  expect(validBatch(bad,ITEM_REGISTRY)).toBe(false);expect(validBatch(good,ITEM_REGISTRY)).toBe(true);expect(quoteMinor(good,10000)).toBe(100);
  expect(validBatch(shirt("normal",Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER),ITEM_REGISTRY)).toBe(true);
  const local=start([bad]),invalid=pack(local.ctx),o={...sell(local.p),offer:{itemId:bad.itemId,q:1,quality:bad.quality,state:bad.state}};
  expect(parseSaveV5(invalid,policy)).toBeNull();expect(quoteOrder(local.ctx,o).ok).toBe(false);expect(dispatchOrder(local.ctx,o).ok).toBe(false);
  expect(pack(local.ctx)).toEqual(invalid);
  const poorDest=start([bad],[grain]),purchase=buy(poorDest.p,grain),poorBefore=pack(poorDest.ctx);
  expect(quoteOrder(poorDest.ctx,purchase).ok).toBe(false);expect(dispatchOrder(poorDest.ctx,purchase).ok).toBe(false);expect(pack(poorDest.ctx)).toEqual(poorBefore);
  const valid=start([good],[{...fish,q:25000}]),saved=pack(valid.ctx);
  const pocket=copy(saved);pocket.sim.inventory.pages["0"]={"1":{version:2,entries:[good]}};expect(parseSaveV5(pocket,policy)).not.toBeNull();
  pocket.sim.inventory.pages["0"]["1"].entries=[bad];expect(parseSaveV5(pocket,policy)).toBeNull();
  const worn=copy(saved);const {q:_,...goodWorn}=good;worn.sim.inventory.pages["0"]={"1":{version:2,entries:[],worn:{clothing:{...goodWorn,serviceRemaining:cap}}}};
  expect(parseSaveV5(worn,policy)).not.toBeNull();worn.sim.inventory.pages["0"]["1"].worn!.clothing!.serviceRemaining++;
  expect(parseSaveV5(worn,policy)).toBeNull();
  const exchange:TradeOrder={from:peer,to:valid.p,seq:1,offer:{...fish,q:25000},payment:{mode:"barter",offer:{itemId:good.itemId,q:1,quality:good.quality,state:good.state}}};
  const r=book(valid.ctx,exchange),loaded=reload(r.ctx);expect(loaded.world.shipments[r.id].returnCargo).toEqual([good]);
  const forged=pack(loaded);forged.world.shipments[r.id].returnCargo[0].serviceRemaining=cap+1;
  expect(parseSaveV5(forged,policy)).toBeNull();
  const done=reload(advanceShipments(loaded,100));expect(lots(done,peer)).toEqual([good]);expect(totals(done)).toEqual(totals(valid.ctx));
  expect(done.world.money).toEqual(valid.ctx.world.money);
 });
});
