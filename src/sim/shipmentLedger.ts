import {sameAlignment} from "./caravanCorridor";
import {CARAVAN_SPEED,MAX_CARAVANS,MAX_ROUTE_POINTS,pathLength} from "./caravanTypes";
import {cleanId,uint} from "./itemLedger";
import {ITEM_REGISTRY} from "./goods";
import type {Batch} from "./itemTypes";
import {storeStage} from "./marketStores";
import {tradeAccess} from "./politics";
import {quoteMinor} from "./marketQuotes";
import {own,tradeAccount,type MarketContext,type TradeOrder,type Route,type TradeShipment} from "./marketDomain";

export type Refusal="order"|"market"|"route"|"busy"|"stock"|"demand"|"capacity"|"funds"|"price"|"access";
export type QuoteResult={ok:false;reason:Refusal}|{ok:true;quoteMinor:number;goodsMinor:number;feeMinor:number;duration:number;metres:number};
export type TradeResult={ok:false;reason:Refusal}|{ok:true;ctx:MarketContext;id:string};
const fail=(reason:Refusal):{ok:false;reason:Refusal}=>({ok:false,reason});
const idFor=(a:string,seq:number)=>a+"/shipment/"+seq;
export const nextOrderSequence=(w:MarketContext["world"],seller:string)=>1+(own(w.market.sequences,seller+"/dispatch")??0);
const ownRoute=(r:Route)=>r.kind==="road"?{...r,path:r.path.map(([x,y]):[number,number]=>[x,y])}:{...r,edgeIds:[...r.edgeIds]};
export function validRoute(r:Route):boolean{
 if(!(Number.isFinite(r.metres)&&r.metres>0&&r.metres<=1e8))return false;
 if(r.kind==="network")return Array.isArray(r.edgeIds)&&r.edgeIds.length>0&&r.edgeIds.length<=256&&r.edgeIds.every(cleanId);
 return r.kind==="road"&&uint(r.fromMarket)&&uint(r.toMarket)&&Array.isArray(r.path)&&r.path.length>=2&&r.path.length<=16384&&
  r.path.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=3e7))&&Math.abs(pathLength(r.path)-r.metres)<1e-4;
}
const load=(b:Batch)=>{const d=ITEM_REGISTRY[b.itemId];return b.q/d.quantaPerUnit/d.cartLoadUnits;};
const cartsFor=(lots:readonly Batch[])=>Math.ceil(lots.reduce((sum,b)=>sum+load(b),0));
export function occupiedCarts(jobs:readonly TradeShipment[],id:string):number{
 return jobs.reduce((n,j)=>n+(j.from===id?cartsFor(j.cargo):0)+(j.to===id?cartsFor(j.returnCargo):0),0);
}
function plan(ctx:MarketContext,o:TradeOrder){
 const {world:w}=ctx,a=own(w.settlements,o.from),b=own(w.settlements,o.to),pa=own(ctx.ports,o.from),pb=own(ctx.ports,o.to);
 if(!a||!b||a===b||!o.offer||!uint(o.offer.q)||o.offer.q===0||!uint(o.seq)||o.seq!==nextOrderSequence(w,o.from)||!o.payment||!["money","barter"].includes(o.payment.mode))return fail("order");
 if(!tradeAccess(w,o.from,o.to))return fail("access");
 if(!pa?.open||!pb?.open)return fail("market");
 const jobs=Object.values(w.shipments);
 if(jobs.length>=MAX_CARAVANS||jobs.some(j=>j.from===o.from&&j.to===o.to&&j.cargo[0]?.itemId===o.offer.itemId))return fail("busy");
 const route=ctx.route(o.from,o.to);if(!route||!validRoute(route)||route.kind==="network"&&(a.mode==="localRef"||b.mode==="localRef"))return fail("route");
 if(route.kind==="road"&&route.path.length+jobs.reduce((s,j)=>s+(j.route.kind==="road"?j.route.path.length:0),0)>MAX_ROUTE_POINTS)return fail("busy");
 const from=storeStage(ctx,a.id),to=storeStage(ctx,b.id);if(!from||!to)return fail("market");
 if(!(pb.demand(o.offer)>=o.offer.q))return fail("demand");
 const goods=from.withdraw(o.offer);if(!goods)return fail("stock");
 let back:Batch|null=null;
 if(o.payment.mode==="barter"){const offer=o.payment.offer;if(!offer||offer.itemId===o.offer.itemId||!uint(offer.q)||!(pa.demand(offer)>=offer.q))return fail("demand");
   back=to.withdraw(offer);if(!back)return fail("stock");
 }
 if(!uint(pa.carts)||!uint(pb.carts)||cartsFor([goods])>Math.max(0,pa.carts-occupiedCarts(jobs,a.id))||
  back&&cartsFor([back])>Math.max(0,pb.carts-occupiedCarts(jobs,b.id)))return fail("capacity");
 // Availability including both debits is staged; delivery repeats capacity checks because rooms can fill on the road.
 const debited=to.publish(from.publish(ctx));
 const receive=storeStage(debited,b.id),counter=storeStage(debited,a.id);
 if(!receive||!counter)return fail("market");
 for(const job of jobs){for(const [target,rows] of [[job.recalling?job.from:job.to,job.cargo],[job.recalling?job.to:job.from,job.returnCargo]] as const){
  const staged=target===b.id?receive:target===a.id?counter:null;if(staged&&rows.some(x=>!staged.deposit(x)))return fail("capacity");
 }}
 if(!receive.deposit(goods)||(back&&!counter.deposit(back)))return fail("capacity");
 const seller=tradeAccount(a.id),buyer=tradeAccount(b.id),carrier=a.ownerId?own(w.factions,a.ownerId)?.treasuryAccountId:seller;
 if(!carrier||own(w.money.balances,carrier)===undefined)return fail("market");
 const price=(batch:Batch,where:string)=>quoteMinor(batch,own(w.market.ratios,where+"/"+(ITEM_REGISTRY[batch.itemId].category==="food"?"food":ITEM_REGISTRY[batch.itemId].family))??10000);
 const priceA=price(goods,b.id);if(priceA===null)return fail("price");
 if(back){const priceB=price(back,a.id);if(priceB===null||priceB<priceA||BigInt(priceB)*4n>BigInt(priceA)*5n)return fail("price");}
 const quote=back?0:priceA,fee=back?0:Math.max(1,Math.ceil(route.metres/1000*Math.max(.1,load(goods))));
 if(!uint(quote+fee)||(!back&&(own(w.money.balances,buyer)??-1)<quote+fee))return fail("funds");
 const duration=Math.max(1,Math.ceil(route.metres/CARAVAN_SPEED)),id=idFor(o.from,o.seq);
 const job:TradeShipment={id,from:a.id,to:b.id,cargo:[goods],returnCargo:back?[back]:[],payment:o.payment.mode,quoteMinor:quote+fee,goodsMinor:quote,status:"outbound",remainingMinutes:duration,
  route:ownRoute(route),duration,travelled:0,recalling:false,feeMinor:fee,feeAccount:carrier,fromAccount:seller,toAccount:buyer,seq:o.seq};
 return {ok:true as const,job,debited};
}
export function quoteOrder(ctx:MarketContext,order:TradeOrder):QuoteResult {
 const p=plan(ctx,order);if(!p.ok)return p;const j=p.job;
 return {ok:true,quoteMinor:j.quoteMinor,goodsMinor:j.goodsMinor,feeMinor:j.feeMinor,duration:j.duration,metres:j.route.metres};
}
export function dispatchOrder(ctx:MarketContext,order:TradeOrder):TradeResult{
 const p=plan(ctx,order);if(!p.ok)return p;const j=p.job,w=p.debited.world,m=w.money,total=j.quoteMinor;
 const money=j.payment==="barter"?m:{...m,balances:{...m.balances,[j.toAccount]:m.balances[j.toAccount]-total},escrow:{...m.escrow,[j.id]:{payer:j.toAccount,payee:j.fromAccount,minor:total}}};
 return {ok:true,id:j.id,ctx:{...p.debited,world:{...w,money,shipments:{...w.shipments,[j.id]:j},market:{...w.market,sequences:{...w.market.sequences,[order.from+"/dispatch"]:order.seq}}}}};
}
function replace(ctx:MarketContext,j:TradeShipment){return {...ctx,world:{...ctx.world,shipments:{...ctx.world.shipments,[j.id]:j}}};}
export function recallShipment(ctx:MarketContext,id:string,actor=ctx.world.playerSettlementId):TradeResult {
 const j=own(ctx.world.shipments,id);if(!j||j.recalling||actor!==j.from&&actor!==j.to)return fail("order");
 return {ok:true,id,ctx:replace(ctx,{...j,recalling:true,status:"returning",remainingMinutes:j.travelled})};
}
function finish(ctx:MarketContext,j:TradeShipment):MarketContext|undefined{
 const a=storeStage(ctx,j.from),b=storeStage(ctx,j.to);if(!a||!b)return;
 for(const x of j.cargo)if(!(j.recalling?a:b).deposit(x))return;
 for(const x of j.returnCargo)if(!(j.recalling?b:a).deposit(x))return;
 const w=ctx.world,m=w.money,escrow={...m.escrow},balances={...m.balances},jobs={...w.shipments};
 if(j.payment==="money"){const e=own(escrow,j.id);if(!e||e.payer!==j.toAccount||e.payee!==j.fromAccount||e.minor!==j.quoteMinor)return;
  for(const [acct,n] of j.recalling?[[j.toAccount,e.minor] as const]:[[j.fromAccount,j.goodsMinor] as const,[j.feeAccount,j.feeMinor] as const]){
   if(!uint(own(balances,acct))||!uint(balances[acct]+n))return;balances[acct]+=n;
  }delete escrow[j.id];
 }
 delete jobs[j.id];let market=w.market;
 if(!j.recalling&&j.payment==="money"){
  const turnover={...market.turnover};for(const [id,n] of [[j.from,j.goodsMinor],[j.to,-j.quoteMinor]] as const){
   const old=turnover[id]??{net:0,streak:0},net=old.net+n;if(!Number.isSafeInteger(net))return;turnover[id]={...old,net};
  }market={...market,turnover};
 }
 return b.publish(a.publish({...ctx,world:{...w,market,shipments:jobs,money:{...m,escrow,balances}}}));
}
export function advanceShipments(ctx:MarketContext,minutes:number):MarketContext{
 if(!uint(minutes))throw new RangeError("Invalid elapsed game minutes");
 let next=ctx;
 for(const id of Object.keys(ctx.world.shipments).sort()){
  const old=next.world.shipments[id],recalling=old.recalling||!own(next.ports,old.from)?.open||!own(next.ports,old.to)?.open;
  const total=old.duration,at=old.travelled,landed=recalling?at===0:at===total;
  const verified=landed?old.route:next.route(old.from,old.to,old.route),booked=old.route;
  const open=verified===booked||!!verified&&verified.metres===booked.metres&&(verified.kind==="road"&&booked.kind==="road"?sameAlignment(booked.path,verified.path):verified.kind==="network"&&booked.kind==="network"&&verified.edgeIds.length===booked.edgeIds.length&&verified.edgeIds.every((id,i)=>id===booked.edgeIds[i]));
  const travelled=open?Math.max(0,Math.min(total,at+(recalling?-minutes:minutes))):at;
  const j:TradeShipment={...old,recalling,travelled,remainingMinutes:recalling?travelled:total-travelled,status:!open?"blocked":recalling?"returning":"outbound"};
  if(j.remainingMinutes===0){const done=finish(next,j);if(done){next=done;continue;}j.status="blocked";}
  if(j.travelled!==at||j.status!==old.status||recalling!==old.recalling)next=replace(next,j);
 }return next;
}
export function firmInbound(w:MarketContext["world"],id:string):Batch[]{
 const rows:Batch[]=[];for(const j of Object.values(w.shipments)){
  if(j.status==="blocked"||j.recalling)continue;
  if(j.to===id)rows.push(...j.cargo);if(j.from===id)rows.push(...j.returnCargo);
 }return rows;
}
