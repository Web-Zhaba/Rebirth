import {describe,expect,it} from "vitest";
import {makeWorld,applyFoundingGeography,canonIdentity,canonRoster} from "./worldSeed";
import {CANON_FACTIONS,INITIAL_RELATIONS} from "./worldCanon";
import {CANON_VERSION} from "./worldTypes";
import {prepareMarketWorld,commitCharter,moneySupply,marketStore,type MarketContext,type MarketWorld,type Route,type TradeOrder} from "./marketDomain";
import {ITEM_REGISTRY,fullService} from "./goods";
import {emptyInventoryV2} from "./inventoryV2";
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
  const {ctx,p,s}=start();ctx.locals[p].ledger.reservations.hold={id:"hold",source:{owner:s,...grain},q:1000};
  const before=pack(ctx);expect(quoteOrder(ctx,sell(p)).ok).toBe(false);expect(dispatchOrder(ctx,sell(p)).ok).toBe(false);expect(pack(ctx)).toEqual(before);
  const r=book(ctx,{...sell(p),offer:{...grain,q:2000}}),n=reload(r.ctx);
  expect(n.locals[p].ledger.owners[s]).toEqual([{...grain,q:1000}]);
  expect(n.locals[p].ledger.reservations).toEqual(ctx.locals[p].ledger.reservations);
 });
});