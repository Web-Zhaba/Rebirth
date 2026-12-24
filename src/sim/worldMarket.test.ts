import {describe,it,expect} from "vitest";
import geo from "../../dev/caravan-canada.json";
import {makeFrame} from "../world/frame";
import {prepareMarketWorld,tradeAccount,marketStore,commitCharter,moneySupply,transfer,type MarketContext,type TradeOrder,type MarketWorld} from "./marketDomain";
import {CANON_VERSION,WORLD_CURRENCY,type WorldState,type WorldSettlement} from "./worldTypes";
import {quoteOrder,dispatchOrder,advanceShipments,recallShipment,firmInbound,nextOrderSequence,occupiedCarts} from "./shipmentLedger";
import {localTradeRoute,networkTradeRoute} from "./worldMarketRoutes";
import {offerTreaty,decideTreaty,collectContribution,advancePolitics,openDispute,resolveDispute} from "./politics";
import {promoteMarketTown,demoteMarketTown} from "./marketMaterialization";
import {validateMarketWorld} from "./worldMarketValidation";
import type {Region} from "./region";
import type {SimState} from "./types";
import {accountView,payHouseholds} from "./marketAccounts";
import {nextScarcity,quoteMinor} from "./marketQuotes";
const A="settlement.a.01",B="settlement.b.01",P="settlement.player.01",F="faction.a",G="faction.b";
function base():WorldState {
 const factions=Object.fromEntries([[F,A],[G,B]].map(([f,c])=>[f,{id:f,canonId:f,leaderId:f.replace("faction","leader")+".01",capitalId:c,treasuryAccountId:f+"/treasury",institutions:[],doctrine:{}}]));
 function town(id:string,ownerId:string):WorldSettlement{return {id,ownerId,cultureId:"culture."+id,lngLat:[0,0],eraId:2,population:100,mode:"aggregate",batches:[{itemId:"food.grain",q:20000,state:"fresh"},{itemId:"food.fish",q:25000,state:"fresh"},{itemId:"gear.tool.field.iron",quality:"sturdy",q:2,serviceRemaining:30000,state:"used"}]};}
 return {seed:15,canonVersion:CANON_VERSION,factions,settlements:{[A]:town(A,F),[B]:town(B,G)},shipments:{},territory:{},money:{currency:WORLD_CURRENCY,balances:{},escrow:{}},day:0,playerSettlementId:""};
}
const ready=()=>prepareMarketWorld(base());
const charter=(w:MarketWorld)=>({...w,playerSettlementId:P,settlements:{...w.settlements,[P]:{id:P,ownerId:F,cultureId:"culture.origin",lngLat:[0,1] as const,eraId:2 as const,population:8,mode:"localRef" as const,localRef:P,revision:0}}});
const road=networkTradeRoute([{id:"link.1",a:A,b:B,metres:4800,open:true}]);
function ctx(world=ready()):MarketContext{
 const ports=Object.fromEntries(Object.keys(world.settlements).map(id=>[id,{open:true,demand:()=>500000,capacity:()=>2000,communalOwners:[marketStore(id)],carts:1}]));
 return {world,locals:{},ports,route:road};
}
const order=(changes:Partial<TradeOrder>={}):TradeOrder=>({from:A,to:B,seq:1,payment:{mode:"money"},offer:{itemId:"food.grain",q:10000,state:"fresh"},...changes});
function book(c:MarketContext,o=order()){const r=dispatchOrder(c,o);if(!r.ok)throw Error(r.reason);return r;}
const graphOnly=(w:Record<string,unknown>)=>validateMarketWorld(w);
const packed=(w:MarketWorld)=>JSON.parse(JSON.stringify(w));
describe("physical V5 markets",()=>{
 it("a charter transfers 10000 minor from the chosen reserve, with no second mint or loss on abort",()=>{
  const w=ready(),s0=moneySupply(w.money),g=charter(w),n=commitCharter(w,g)!;
  expect(n.money.balances[tradeAccount(P)]).toBe(10000);expect(n.money.balances[F+"/treasury"]).toBe(0);
  expect(moneySupply(n.money)).toBe(s0);expect(w.money.balances[F+"/treasury"]).toBe(10000);
  expect(commitCharter(n,g)).toBeNull();expect(prepareMarketWorld.bind(null,n)).toThrow();expect(graphOnly(packed(n))).toBe(true);
 });
 it("validates before publication; one quoted price/fee, credit only on physical arrival",()=>{
  const c=ctx(),baseline=packed(c.world),order1=order();
  expect(quoteOrder(c,order1)).toMatchObject({ok:true,quoteMinor:31,goodsMinor:30,feeMinor:1,duration:100});
  expect(c.world).toEqual(baseline);
  const r=book(c),w=r.ctx.world;expect(w.money.balances[tradeAccount(A)]).toBe(8000);
  expect(w.money.balances[tradeAccount(B)]).toBe(7969);expect(w.money.escrow[r.id].minor).toBe(31);
  expect(firmInbound(w,B)).toEqual([order1.offer]);expect(dispatchOrder(r.ctx,order1)).toMatchObject({ok:false,reason:"order"});
  const done=advanceShipments(r.ctx,100);expect(done.world.shipments).toEqual({});expect(done.world.money.balances[tradeAccount(A)]).toBe(8030);
  expect(done.world.money.balances[F+"/treasury"]).toBe(10001);expect(moneySupply(w.money)).toBe(moneySupply(done.world.money));
  expect(advanceShipments(done,1)).toBe(done);expect(dispatchOrder(done,order1).ok).toBe(false);
 });
 it("insufficient funds, unpaid or inaccessible cargo, full receiver, cart limit and closed road are atomic",()=>{
  const c=ctx(),base=JSON.stringify(c.world);
  expect(quoteOrder({...c,route:()=>undefined},order())).toEqual({ok:false,reason:"route"});
  expect(quoteOrder({...c,ports:{...c.ports,[B]:{...c.ports[B],capacity:()=>0}}},order()).ok).toBe(false);
  expect(quoteOrder({...c,ports:{...c.ports,[A]:{...c.ports[A],carts:0}}},order()).ok).toBe(false);
  expect(quoteOrder({...c,world:{...c.world,money:{...c.world.money,balances:{...c.world.money.balances,[tradeAccount(B)]:0}}}},order())).toEqual({ok:false,reason:"funds"});
  expect(quoteOrder(c,order({offer:{itemId:"no.good",q:1}}))).toEqual({ok:false,reason:"stock"});expect(JSON.stringify(c.world)).toBe(base);
 });
 it("recovers a saved shipment, freezes on a lost road, refunds only on return, preserves quality and service",()=>{
  const w=ready(),c=ctx(commitCharter(w,charter(w))!);const r=book(c,order({offer:{itemId:"gear.tool.field.iron",quality:"sturdy",state:"used",q:1}}));
  let mid=advanceShipments(r.ctx,30);const raw=packed(mid.world);expect(graphOnly(raw)).toBe(true);
  raw.shipments[r.id].returnCargo=[{itemId:"invented",q:1}];expect(graphOnly(raw)).toBe(false);
  mid={...mid,world:packed(mid.world)};expect(mid.world.shipments[r.id].cargo[0].serviceRemaining).toBe(15000);
  const stopped=advanceShipments({...mid,route:()=>undefined},15);expect(stopped.world.shipments[r.id]).toMatchObject({status:"blocked",travelled:30});
  expect(recallShipment(stopped,r.id).ok).toBe(false);const recall=recallShipment(stopped,r.id,A);if(!recall.ok)throw Error("recall");expect(recallShipment(recall.ctx,r.id,A).ok).toBe(false);
  expect(advanceShipments(recall.ctx,90).world.money.escrow).toEqual(mid.world.money.escrow);
  const done=advanceShipments({...recall.ctx,route:road},30);
  expect(done.world.money).toEqual(c.world.money);expect(done.world.settlements).toEqual(c.world.settlements);
 });
 it("books actual transport across orders, blocks and returns without releasing carts twice",()=>{
  const c=ctx(),r=book(c),job=r.ctx.world.shipments[r.id],second=order({seq:2,offer:{itemId:"food.fish",state:"fresh",q:1000}});
  expect(occupiedCarts(Object.values(r.ctx.world.shipments),A)).toBe(1);
  expect(occupiedCarts(Object.values(r.ctx.world.shipments),B)).toBe(0);
  expect(quoteOrder(r.ctx,second)).toMatchObject({ok:false,reason:"capacity"});
  const mid=advanceShipments(r.ctx,10),blocked=advanceShipments({...mid,route:()=>undefined},10),loaded={...blocked,world:packed(blocked.world)};
  const restore={...loaded,route:road};expect(quoteOrder(restore,second)).toMatchObject({ok:false,reason:"capacity"});
  const recalled=recallShipment(restore,r.id,A);if(!recalled.ok)throw Error(recalled.reason);
  expect(quoteOrder(recalled.ctx,second)).toMatchObject({ok:false,reason:"capacity"});
  const returned=advanceShipments(recalled.ctx,10);expect(occupiedCarts(Object.values(returned.world.shipments),A)).toBe(0);
  expect(dispatchOrder(returned,second).ok).toBe(true);
  const swap=book(c,order({payment:{mode:"barter",offer:{itemId:"food.fish",state:"fresh",q:7500}}}));
  expect(occupiedCarts(Object.values(swap.ctx.world.shipments),A)).toBe(1);
  expect(occupiedCarts(Object.values(swap.ctx.world.shipments),B)).toBe(1);
  const other=order({from:B,to:A,offer:{itemId:"food.grain",state:"fresh",q:1000},seq:nextOrderSequence(swap.ctx.world,B)});
  expect(quoteOrder(swap.ctx,other)).toMatchObject({ok:false,reason:"capacity"});
  const done=advanceShipments(swap.ctx,swap.ctx.world.shipments[swap.id].duration);
  expect(occupiedCarts(Object.values(done.world.shipments),B)).toBe(0);expect(dispatchOrder(done,other).ok).toBe(true);
  expect(moneySupply(done.world.money)).toBe(moneySupply(c.world.money));
 });
 it("both barter lots leave once and stay in transit when a room fills",()=>{
  const c=ctx(),r=book(c,order({payment:{mode:"barter",offer:{itemId:"food.fish",state:"fresh",q:7500}}}));
  const full={...r.ctx,ports:{...r.ctx.ports,[B]:{...r.ctx.ports[B],capacity:()=>0}}};
  const held=advanceShipments(full,100);expect(held.world.shipments[r.id].status).toBe("blocked");
  expect(held.world.money).toEqual(c.world.money);expect(held.world.settlements).toEqual(r.ctx.world.settlements);
  expect(advanceShipments({...held,ports:c.ports},0).world.shipments).toEqual({});
 });
 it("certifies the actual archived Canadian road and bridge for a paid order, then refuses removed links",()=>{
  const region=geo as unknown as Region,a=region.links![1],terminals={[A]:{regionId:a.from,market:0},[B]:{regionId:a.to,market:0}};
  const home={roads:{nodes:{},edges:{}},buildings:{}} as Pick<SimState,"roads"|"buildings">,c={...ctx(),route:localTradeRoute(region,home,terminals)};
  const r=book(c),j=r.ctx.world.shipments[r.id];if(j.route.kind!=="road")throw Error("No road");
  const frame=makeFrame(region.origin![1],region.origin![0]),path=j.route.path;
  expect(a.sections.some(s=>s.bridge&&s.points.every(p=>{const [x,y]=frame.toLocal(...p);return path.some(q=>Math.hypot(q[0]-x,q[1]-y)<.005)}))).toBe(true);
  const move=advanceShipments(r.ctx,2),stop=advanceShipments({...move,route:localTradeRoute({...region,links:[]},home,terminals)},50);
  expect(stop.world.shipments[r.id]).toMatchObject({status:"blocked",travelled:2});expect(advanceShipments({...stop,route:c.route},j.duration).world.shipments).toEqual({});
  const before=c.world.money.balances,transit=r.ctx.world.money.balances,paid=advanceShipments({...stop,route:c.route},j.duration).world.money.balances;
  expect([before[tradeAccount(A)],transit[tradeAccount(A)],paid[tradeAccount(A)]]).toEqual([8000,8000,8030]);
  expect([before[tradeAccount(B)],transit[tradeAccount(B)],paid[tradeAccount(B)]]).toEqual([8000,7968,7968]);
  expect([before[F+"/treasury"],transit[F+"/treasury"],paid[F+"/treasury"]]).toEqual([10000,10000,10002]);
  console.info("MARKET_SURVEYED",JSON.stringify({metres:j.route.metres,points:path.length,gameMinutes:j.duration,goodsMinor:j.goodsMinor,feeMinor:j.feeMinor}));
 });
 it("honours local reservations and does not sell personal items or a second legacy copy",()=>{
  const w=ready(),p=commitCharter(w,charter(w))!,c=ctx(p),local=marketStore(P);
  const route=()=>({kind:"road" as const,metres:480,path:[[0,0],[480,0]] as [number,number][],fromMarket:1,toMarket:0});
  const supply=[{itemId:"food.grain",q:10000,state:"fresh" as const}];
  const state={owners:{[local]:supply,[P+"/installed/1"]:supply},reservations:{hold:{id:"hold",source:{owner:local,itemId:"food.grain",state:"fresh" as const},q:4000}}};
  const next={...c,route,locals:{[P]:{settlementId:P,ledger:state}}};
  expect(quoteOrder(next,order({from:P})).ok).toBe(false);
  const r=book(next,order({from:P,offer:{itemId:"food.grain",state:"fresh",q:6000}}));expect(r.ctx.locals[P].ledger.owners[local][0].q).toBe(4000);
  expect(r.ctx.locals[P].ledger.owners[P+"/installed/1"]).toEqual(supply);
 });
});
describe("consent and ownership",()=>{
 const update=(w:WorldState,ids:readonly string[])=>{const id=ids[0];w.territory[id]={cellId:id,ownerId:w.settlements[id].ownerId,sphereId:null,contested:false};};
 it("consent is explicit; cargo, culture, local simulation and accounts survive changed owner",()=>{
  const w=ready(),c=commitCharter(w,charter(w))!,raw=offerTreaty(c,{kind:"accession",from:G,to:F,town:P,autonomy:90,contributionBps:100},{shortageCovered:1,surplusSold:1})!;
  const t=Object.values(raw.market.treaties).at(-1)!;expect(decideTreaty(raw,t.id,G,true,update)).toBeNull();
  const next=decideTreaty(raw,t.id,F,true,update)!;expect(next.settlements[P]).toEqual({...c.settlements[P],ownerId:G});
  expect(next.territory[P].ownerId).toBe(G);expect(next.money).toBe(c.money);expect(decideTreaty(next,t.id,F,true,update)).toBeNull();
  expect(collectContribution(next,P,1000,1)).toBe(next);const tax=collectContribution(next,P,1000,30);
  expect(tax.money.balances[G+"/treasury"]).toBe(next.money.balances[G+"/treasury"]+10);
  expect(collectContribution(tax,P,1000,30)).toBe(tax);
 });
 it("joins an independent council by consent; a signed shipment and payable remain with the named endpoints",()=>{
  const baseWorld=base(),village="community.test.01",source=baseWorld.settlements[A];
  baseWorld.settlements[village]={...source,id:village,ownerId:null};const w=prepareMarketWorld(baseWorld);
  const c=ctx(commitCharter(w,charter(w))!),route=networkTradeRoute([{id:"link.test",a:A,b:village,open:true,metres:4800}]);
  const shipped=book({...c,route},order({to:village})),moving=advanceShipments(shipped.ctx,10);
  const submitted=offerTreaty(moving.world,{kind:"accession",from:G,to:village,town:village,autonomy:95,contributionBps:100},{shortageCovered:1,surplusSold:1})!;
  const treaty=Object.values(submitted.market.treaties).at(-1)!,accepted=decideTreaty(submitted,treaty.id,village,true,update)!;
  expect(accepted.settlements[village].ownerId).toBe(G);expect(accepted.settlements[village].cultureId).toBe(source.cultureId);
  expect(accepted.shipments).toBe(moving.world.shipments);expect(accepted.money).toBe(moving.world.money);
  const delivered=advanceShipments({...moving,world:accepted},90);expect(delivered.world.shipments).toEqual({});expect(delivered.world.money.balances[tradeAccount(A)]).toBe(8030);
 });
 it("keeps a single grouped household balance, rejects replay and never mints a wage",()=>{
  const s=ready(),w=commitCharter(s,charter(s))!,paid=payHouseholds(w,P,270,1)!;
  expect(moneySupply(paid.money)).toBe(moneySupply(w.money));expect(accountView(paid,P)).toContainEqual({id:P+"/households",owner:P,kind:"grouped_households",balanceMinor:270});
  expect(payHouseholds(paid,P,270,1)).toBeNull();expect(payHouseholds(paid,P,10000,2)).toBeNull();expect(graphOnly(packed(paid))).toBe(true);
 });
 it("abstract dispute cannot eliminate a new/player city without consent; leader changes are deterministic",()=>{
  const w=ready(),n=commitCharter(w,charter(w))!,p={...n,market:{...n.market,relations:{[F+"|"+G]:-50}}};
  expect(openDispute(p,P,G,90)).toBeNull();
  const talks=openDispute({...p,day:100},P,G,90)!;expect(resolveDispute({...talks,day:130},P,update)!.settlements[P].ownerId).toBe(F);
  expect(resolveDispute({...talks,day:130},P,update,true)!.settlements[P].ownerId).toBe(G);
  expect(advancePolitics({...n,day:360},update).factions[F].leaderId).toBe("leader.a.02");
 });
 it("materialization preserves bags, shipments and warehouses or refuses with no mutation",()=>{
  const c=book(ctx()),w=c.ctx.world,s={world:w,locals:{}};
  expect(promoteMarketTown(s,A,"sim.a",()=>false,i=>i)).toBeNull();
  const p=promoteMarketTown(s,A,"sim.a",()=>true,i=>i+100)!;expect(p.world.shipments).toBe(w.shipments);
  expect(p.world.settlements[A]).not.toHaveProperty("batches");expect(p.locals["sim.a"].ledger.owners[marketStore(A)]).toEqual((w.settlements[A] as Extract<WorldSettlement,{mode:"aggregate"}>).batches);
  const d=demoteMarketTown(p,A,i=>i-100)!;expect(d.locals).toEqual({});expect(d.world.shipments).toBe(w.shipments);
  expect(d.world.settlements[A]).toMatchObject(w.settlements[A]);
 });
 it("checks duplicate integer transfers, roundoff and whole supply for >100 trades",()=>{
  let w=ready();const supply=moneySupply(w.money);
  for(let i=1;i<=180;i++){
   const u=transfer(w,tradeAccount(A),tradeAccount(B),3,"service",i)!;
   expect(transfer(u,tradeAccount(A),tradeAccount(B),3,"service",i)).toBeNull();
   w=transfer(u,tradeAccount(B),tradeAccount(A),3,"service",i)!;expect(moneySupply(w.money)).toBe(supply);
  }
  expect(quoteMinor({itemId:"food.grain",q:3000},10000)).toBe(9);expect(quoteMinor({itemId:"food.grain",q:1},10000)).toBe(1);
  expect(nextScarcity(15000,100,0,100)).toBe(13750);expect(transfer(w,tradeAccount(A),tradeAccount(B),NaN,"service",181)).toBeNull();
 });
});
