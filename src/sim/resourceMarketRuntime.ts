import type {Batch,BatchKey} from "./itemTypes";
import {uint,rec,sameBatch,creditBatch,takeBatch} from "./itemLedger";
import {ITEM_REGISTRY,NEED_PER_PERSON} from "./goods";
import type {SimState} from "./types";
import type {Region} from "./region";
import type {ResourceTown} from "./resourceTown";
import {townAccess} from "./resourceEvents";
import {displayStock} from "./resourceLocal";
import {lotFront} from "./people";
import {BUILDINGS,MIN_DURABILITY} from "./buildings";
import {heatShares,marketStrength} from "./production";
import {HOME} from "./caravanTypes";
import {landTradeRoutes,marketGateRoutes,type LandTradeRoute} from "./tradeRoutes";
import {tradeAccount,own,type Port,type MarketContext,type MarketWorld,type TradeOrder,type Route,type LocalMarket,type Treaty} from "./marketDomain";
import {advanceShipments,dispatchOrder,quoteOrder,recallShipment,nextOrderSequence} from "./shipmentLedger";
import {localTradeRoute,networkTradeRoute,type TradeEdge} from "./worldMarketRoutes";
import {canonicalHubs,aggregatePorts,currentMarketPorts} from "./marketRuntime";
import {advanceWorldDay,demandFor,type Hub,type DayOptions} from "./worldEconomy";
import {freeQ} from "./resourceNeeds";
import {RECIPE_BY_ID} from "./resourceRecipes";
import {CANON_NODES,INDEPENDENT_NODES,CANON_FACTIONS,factionCard} from "./worldCanon";
import {recalculateAffectedCells} from "./worldTerritory";
import {regionalAdjacency,validAggregateCorridors,type CertifiedAggregateCorridor} from "./canonRegionSurvey";
import {verifiedMappedAggregateProof,type ApprovedMappedAggregateCorridor} from "./aggregateMappedProof";
import {tradeAccess,relation,offerTreaty,decideTreaty} from "./politics";
import {calendar,dayOf} from "./time";
import type {Order,Quote,AcceptedQuote,MarketRead,DiplomacyRead,TreatyOffer,Pair} from "./resourceRead";

export interface ResourceMarketRuntime {
 world:MarketWorld;home:SimState;player:ResourceTown;
 details:Record<string,{town:SimState;resource:ResourceTown}>;region?:Region;
 aggregateCorridors?:readonly CertifiedAggregateCorridor[];
 officialMappedCorridors?:readonly ApprovedMappedAggregateCorridor[];
}
type Change={ok:true;runtime:ResourceMarketRuntime;id:string}|{ok:false;reason:string};
const invalid=(reason:string):{ok:false;reason:string}=>({ok:false,reason});
const nodes=new Map([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n]));
const roles=Object.fromEntries([...nodes].map(([id,n])=>[id,n.role]));
const active=(s:SimState,id:number)=>{const b=s.buildings[id];return !!b&&b.state==="active"&&(b.durability??100)>=MIN_DURABILITY&&!!BUILDINGS[b.template]?.trades};
const staffed=(s:SimState)=>{const strengths=marketStrength(s);return [...strengths].filter(([id,n])=>n>0&&active(s,id)).sort(([a],[b])=>a-b);};
const sharesSite=(a: readonly number[]|undefined,b: readonly number[])=>!!a&&a.length===2&&a.every((x,i)=>Math.abs(x-b[i])<1e-8);
const playerId=(r:ResourceMarketRuntime)=>r.world.playerSettlementId;
function materialized(r:ResourceMarketRuntime,id:string){
 const n=own(r.world.settlements,id);if(!n||n.mode!=="localRef")return;
 const d=id===playerId(r)?{town:r.home,resource:r.player}:own(r.details,n.localRef);
 if(!d||d.resource.settlementId!==id||(!own(r.details,n.localRef)&&id!==playerId(r)))return;
 return d;
}
function physicalDemand(t:SimState,v:ResourceTown):NonNullable<Hub["needs"]>{
 const tasks:NonNullable<Hub["needs"]>[number][]=[],plans=new Map<string,number>(),pop=Object.keys(t.residents).length;
 // Actual unfinished buildings need their stated materials, not the complete resource catalog.
 for(const b of Object.values(t.buildings)){
  if((b.state==="planned"||b.state==="building")&&!b.paid){const m=b.materials??BUILDINGS[b.template]?.materials;if(m){
    for(const [k,x] of [["raw.logs",m.logs],["mat.planks",m.planks],["raw.stone",m.stone]] as const)if(Number.isFinite(x)&&x>0)plans.set(k,(plans.get(k)??0)+Math.ceil(x*1000));
  }}
  const station=v.economy.work[b.id],recipe=station&&RECIPE_BY_ID.get(station.recipe);
  if(!recipe||b.state!=="active")continue;
  for(const a of recipe.inputs){const key=a.ids.join("|");plans.set(key,(plans.get(key)??0)+a.q);}
 }
 for(const [key,q] of plans)if(uint(q)&&q>0)tasks.push({priority:"materials",ids:key.split("|"),q});
 // These are actual needs already tracked by B's household/tool/heat rules.
 const heat=Math.ceil([...heatShares(t).values()].reduce((sum,n)=>sum+n,0)*4000);
 if(heat)tasks.push({priority:"heat",ids:["raw.logs"],q:heat});
 if(pop>0)tasks.push({priority:"service",ids:["gear.clothing.shirt","gear.clothing.warm"],q:Math.max(1,Math.ceil(pop*NEED_PER_PERSON.clothes*4))});
 return tasks;
}
const regionCache=new WeakMap<Region,{deps:unknown[];view:Region}>();
function regionFor(r:ResourceMarketRuntime){
 const source=r.region??r.home.region,p=own(r.world.settlements,playerId(r));
 if(!source||!p||!sharesSite(source.origin,p.lngLat))return undefined;
 // V4 local/economy/ordinal fields are never authority. Only the V5 refs inject temporary road and building geometry.
 const deps:unknown[]=[source.links,source.neighbors,source.origin];
 const neighbors=source.neighbors.flatMap(n=>{
  const w=own(r.world.settlements,n.id);if(!w||n.id===p.id||!sharesSite([n.lng,n.lat],w.lngLat))return [];
  const {local:_local,economy:_economy,ordinalInventory:_inv,...base}=n,d=materialized(r,n.id);
  deps.push(n.id,w.lngLat[0],w.lngLat[1],w.mode,d?.town.roads,d?.town.buildings);
  return [{...base,...(d&&{local:d.town})}];
 });
 // The router uses only roads and buildings of temporary local endpoints. Never use this cached view for economy or residents.
 const old=regionCache.get(source);if(old&&deps.length===old.deps.length&&deps.every((v,i)=>v===old.deps[i]))return old.view;
 const view={...source,neighbors,caravans:undefined,caravanLog:undefined,barter:undefined,received:undefined};regionCache.set(source,{deps,view});return view;
}
interface Prepared {ctx:MarketContext;hubs:Record<string,Hub>;season:0|1|2|3}
const corridorChecks=new WeakMap<readonly CertifiedAggregateCorridor[],{coords:string;ok:boolean}>();
const officialChecks=new WeakMap<readonly ApprovedMappedAggregateCorridor[],{coords:string;ok:boolean}>();
function mappedAggregateEdges(r:ResourceMarketRuntime):TradeEdge[]{
 const rows=r.aggregateCorridors;if(!rows||!Array.isArray(rows)||rows.length>128)return [];
 const coords=rows.map(c=>[c?.a,r.world.settlements[c?.a]?.lngLat,c?.b,r.world.settlements[c?.b]?.lngLat]).map(x=>JSON.stringify(x)).join("/");
 const prior=corridorChecks.get(rows),ok=prior?.coords===coords?prior.ok:validAggregateCorridors(r.world,rows);
 if(!prior||prior.coords!==coords)corridorChecks.set(rows,{coords,ok});
 if(!ok)return [];
 return rows.filter(x=>r.world.settlements[x.a].mode==="aggregate"&&r.world.settlements[x.b].mode==="aggregate").map(x=>({id:x.id,a:x.a,b:x.b,open:x.open,metres:x.metres}));
}
function aggregateEdges(r:ResourceMarketRuntime):TradeEdge[]{
 const rows=r.officialMappedCorridors,edges=mappedAggregateEdges(r);
 if(rows&&Array.isArray(rows)&&rows.length<=128){
  const coords=rows.map(c=>[c?.a,r.world.settlements[c?.a]?.lngLat,c?.b,r.world.settlements[c?.b]?.lngLat]).map(v=>JSON.stringify(v)).join("/");
  const prior=officialChecks.get(rows),ok=prior?.coords===coords?prior.ok:new Set(rows.map(c=>c?.id)).size===rows.length&&rows.every(c=>verifiedMappedAggregateProof(r.world,c));
  if(!prior||prior.coords!==coords)officialChecks.set(rows,{coords,ok});
  if(ok)for(const p of rows)if(r.world.settlements[p.a].mode==="aggregate"&&r.world.settlements[p.b].mode==="aggregate")edges.push({id:"official:"+p.id,a:p.a,b:p.b,metres:p.metres,open:true});
 }
 // These approved deck proofs are aggregate-only; never feed their geometry to the local router or renderer.
 return edges;
}
function prepare(input:ResourceMarketRuntime,minute=input.home.gameMinutes,planning=true):Prepared {
 const w=input.world,pid=playerId(input),region=regionFor(input);
 // During freight movement only current shipment endpoints can consume/deposit
 // cargo or change a convoy's open/recall status. Route geometry still includes
 // every certified intermediate link. The daily solver and all order/quote paths
 // retain all ports, demands and suppliers. No market is skipped at midnight.
 const moving=planning?undefined:new Set(Object.values(w.shipments).flatMap(j=>[j.from,j.to]));
 const ports=aggregatePorts(w,moving),locals:Record<string,LocalMarket>={},staff=new Map<string,number[]>(),edges:TradeEdge[]=[];
 const remote=aggregateEdges(input),remoteRoute=networkTradeRoute(remote);
 const idSet=new Set(region?.neighbors.map(n=>n.id)),manned=new Map<string,Set<number>>();
 const regional=planning&&region?regionalAdjacency(w,region):[];
 for(const [i,l] of regional.entries())if(idSet.has(l.from)&&idSet.has(l.to))edges.push({id:"region."+i,a:l.from,b:l.to,metres:l.distanceKm*1000,open:true});
 const playerRoutes=planning&&region?landTradeRoutes({...input.home,region}):new Map<string,LandTradeRoute[]>();
 // Every local port exists even if closed, so a convoy may return or wait for real warehouse capacity.
 for(const n of moving?[...moving].flatMap(id=>own(w.settlements,id)??[]):Object.values(w.settlements)){
  if(n.mode!=="localRef")continue;
  const d=materialized(input,n.id);if(!d)continue;
  const marketStaff=staffed(d.town);manned.set(n.id,new Set(marketStaff.map(([id])=>id)));
  const gates=n.id===pid?new Set([...playerRoutes.values()].flatMap(r=>r.map(x=>x.market))):new Set(planning?marketGateRoutes(d.town).map(x=>x.market):[]);
  const usable=marketStaff.filter(([id])=>gates.has(id));
  staff.set(n.id,usable.map(([id])=>id));
  const at=d.town.buildings[usable[0]?.[0]]?lotFront(d.town.buildings[usable[0][0]]):[0,0] as [number,number];
  const a=townAccess(n.id,d.resource.ledger,d.town,at);
  
  ports[n.id]={open:marketStaff.length>0,communalOwners:a.stores.map(s=>s.owner),capacity:a.capacity,carts:Math.ceil(usable.reduce((v,[,s])=>v+s,0)),demand:()=>0};
  locals[n.localRef]={settlementId:n.id,ledger:d.resource.ledger};
 }
 const route=(from:string,to:string,previous?:Route):Route|undefined=>{
  if(!own(w.settlements,from)||!own(w.settlements,to)||from===to)return;
  const remoteAllowed=w.settlements[from].mode==="aggregate"&&w.settlements[to].mode==="aggregate";
  if(previous?.kind==="network")return remoteAllowed?remoteRoute(from,to,previous):undefined;
  const fallback=()=>remoteAllowed&&!previous?remoteRoute(from,to):undefined;
  if(!region||from!==pid&&!idSet.has(from)||to!==pid&&!idSet.has(to))return fallback();
  // Even an aggregate endpoint must belong to this certified region. Never derive a path from faction/culture/geodesic.
  const possible=(id:string)=>w.settlements[id].mode==="aggregate"?[0]:staff.get(id)??[];
  const valid=(id:string)=>id===pid||!!region.neighbors.find(n=>n.id===id);
  if(!valid(from)||!valid(to)||[from,to].some(id=>w.settlements[id].mode==="localRef"&&!materialized(input,id)))return;
  const endpoints=(a:number,b:number)=>localTradeRoute(region,input.home,{[from]:{regionId:from===pid?HOME:from,market:a},[to]:{regionId:to===pid?HOME:to,market:b}});
  if(previous?.kind==="road"){
   const j=Object.values(w.shipments).find(j=>j.route===previous),returning=j?.recalling||!ports[from]?.open||!ports[to]?.open;
   if(!returning&&[[from,previous.fromMarket],[to,previous.toMarket]].some(([id,market])=>w.settlements[String(id)].mode==="localRef"&&!manned.get(String(id))?.has(Number(market))))return;
   return endpoints(previous.fromMarket,previous.toMarket)(from,to,previous);
  }
  let sources=possible(from),targets=possible(to);
  if(from===pid||to===pid){
   const peer=from===pid?to:from,markets=new Set((playerRoutes.get(peer)??[]).map(x=>x.market));if(from===pid)sources=sources.filter(x=>markets.has(x));else targets=targets.filter(x=>markets.has(x));
  }
  // Prefer a complete real route. Bound the exact trace attempts; typical villages have one staffed market.
  let attempts=0,best:Route|undefined;
  for(const a of sources.slice(0,4))for(const b of targets.slice(0,4)){if(++attempts>16)break;const x=endpoints(a,b)(from,to);if(x&&(!best||x.metres<best.metres))best=x;}
  return best??fallback();
 };
 const season=calendar(minute).season as 0|1|2|3;
 if(!planning)return {ctx:{world:w,locals,ports,route},hubs:{},season};
 const hubs=canonicalHubs(w,roles,[...edges,...remote],season);
 for(const id of Object.keys(w.settlements)){const d=materialized(input,id);if(d)hubs[id]={...hubs[id],needs:physicalDemand(d.town,d.resource)};}
 const base={world:w,locals,ports,route};return {ctx:{...base,ports:currentMarketPorts(base,hubs,season)},hubs,season};
}
export function marketContext(input:ResourceMarketRuntime):MarketContext{return prepare(input).ctx;}
function apply(r:ResourceMarketRuntime,ctx:MarketContext,completed:ReadonlyMap<string,number>=new Map()):ResourceMarketRuntime{
 let changed=r.world!==ctx.world,player=r.player,home=r.home,details=r.details;
 for(const n of Object.values(ctx.world.settlements)){
  if(n.mode!=="localRef")continue;
  const l=own(ctx.locals,n.localRef),old=materialized(r,n.id);if(!l||!old)continue;
  const delivered=completed.get(n.id)??0,prior=old.resource.ledger,owners=l.ledger.owners,was=prior.owners;
  const updated=l.ledger!==prior&&(l.ledger.reservations!==prior.reservations||Object.keys(was).length!==Object.keys(owners).length||Object.keys(owners).some(k=>owners[k]!==was[k]));
  if(!updated&&!delivered)continue;
  changed=true;const res={...old.resource,ledger:updated?l.ledger:prior,...(delivered&&{economy:{...old.resource.economy,activity:{...old.resource.economy.activity,deliveries:old.resource.economy.activity.deliveries+delivered}}})};
  // This frozen V4 stock-shaped object is only the existing read-only renderer projection.
  const town={...old.town,stock:displayStock(res,old.town)};
  if(n.id===playerId(r)){player=res;home=town;}else{if(details===r.details)details={...details};details[n.localRef]={town,resource:res};}
 }
 return changed?{...r,world:ctx.world,player,home,details}:r;
}
function cargoStep(r:ResourceMarketRuntime,minutes:number){
 if(!Object.keys(r.world.shipments).length)return r;
 const c=prepare(r,r.home.gameMinutes,false).ctx,next=advanceShipments(c,minutes),done=new Map<string,number>(),add=(id:string)=>done.set(id,(done.get(id)??0)+1);
 for(const j of Object.values(c.world.shipments))if(!own(next.world.shipments,j.id)&&!j.recalling){
  // If a market closed in this tick, advanceShipments may have implicitly recalled it.
  if(c.ports[j.from]?.open&&c.ports[j.to]?.open){add(j.to);if(j.returnCargo.length)add(j.from);}
 }
 return apply(r,next,done);
}
export function advanceMarketTick(r:ResourceMarketRuntime,elapsedWholeMinutes:number):ResourceMarketRuntime{
 if(!uint(elapsedWholeMinutes))throw new Error("Invalid world market elapsed");
 let next=cargoStep(r,elapsedWholeMinutes),day=dayOf(r.home.gameMinutes);
 if(next.world.market.lastDay>day)throw new Error("Market clock ahead of town");
 // G calls this exactly once after each 10-minute step, which is aligned with midnight. The day's new jobs start AFTER movement of the elapsed interval.
 for(let d=next.world.market.lastDay+1;d<=day;d++){
  const p=prepare(next,d*1440-360);
  const negotiations=Object.keys(next.world.factions).length&&d%30===0?proposalCandidates(next,p).filter(x=>x.offer.kind==="accession").slice(0,1).map(x=>({terms:x.offer,...x.benefit})):[];
  const options:DayOptions={day:d,season:p.season,hubs:p.hubs,updateCells:recalculateAffectedCells,diplomacy:negotiations};
  next=apply(next,advanceWorldDay(p.ctx,options));
 }return next;
}

function readStock(c:MarketContext,id:string):Batch[]{
 const port=own(c.ports,id),n=own(c.world.settlements,id);if(!port||!n)return [];
 if(n.mode==="aggregate")return n.batches;
 const l=own(c.locals,n.localRef)?.ledger;if(!l)return [];
 let batches:Batch[]=[];
 for(const o of new Set(port.communalOwners))for(const b of l.owners[o]??[]){
  const q=freeQ(l,o,b);if(!q)continue;const free=takeBatch([b],b,q);if(!free)continue;const merge=creditBatch(batches,free.taken);if(merge)batches=merge;
 }
 return batches;
}
function cleanLine(v:unknown){
 if(!rec(v)||typeof v.itemId!=="string"||!own(ITEM_REGISTRY,v.itemId)||!uint(v.q)||!v.q)return;
 const key={itemId:v.itemId,...(v.quality!==undefined&&{quality:v.quality}),...(v.state!==undefined&&{state:v.state})};
 const d=ITEM_REGISTRY[v.itemId];if(d.qualities?!d.qualities.some(q=>q===v.quality):v.quality!==undefined)return;
 if(v.state!==undefined&&!(d.slot?["new","used","worn"]:d.category==="food"?["fresh","aging"]:[]).some(s=>s===v.state))return;
 return {...key,q:v.q} as TradeOrder["offer"];
}
function authorizedOrder(r:ResourceMarketRuntime,raw:Order){
 if(!rec(raw)||typeof raw.from!=="string"||typeof raw.to!=="string"||raw.from===raw.to||!rec(raw.payment)||raw.from!==playerId(r)&&raw.to!==playerId(r))return;
 const offer=cleanLine(raw.offer),counter=raw.payment.mode==="barter"?cleanLine(raw.payment.offer):undefined;
 if(!offer||raw.payment.mode!=="money"&&(raw.payment.mode!=="barter"||!counter))return;
 const c=marketContext(r),pid=playerId(r),port=own(c.ports,pid);if(!port||!own(c.ports,raw.from)||!own(c.ports,raw.to))return;
 // A specific player purchase or reciprocal lot is explicit local demand, not permission to change the peer's real basket/stock/route.
 const requested=raw.to===pid?offer:counter,request=(key:BatchKey)=>requested&&sameBatch(key,requested)?requested.q:0;
 const order:TradeOrder={from:raw.from,to:raw.to,seq:nextOrderSequence(c.world,raw.from),offer,payment:counter?{mode:"barter",offer:counter}:{mode:"money"}};
 return {ctx:{...c,ports:{...c.ports,[pid]:{...port,demand:request}}},order};
}
export function quoteResourceOrder(r:ResourceMarketRuntime,o:Order):Quote{const q=authorizedOrder(r,o);return q?quoteOrder(q.ctx,q.order):invalid("order");}
export function dispatchResourceOrder(r:ResourceMarketRuntime,o:Order,expected:AcceptedQuote):Change{
 const q=authorizedOrder(r,o);if(!q)return invalid("order");
 const quote=quoteOrder(q.ctx,q.order);
 if(!quote.ok)return quote;
 // A live tick can change price, availability or physical travel. Never charge for
 // a different waybill than the one the player explicitly accepted.
 if(!rec(expected)||expected.ok!==true||(["quoteMinor","goodsMinor","feeMinor","duration","metres"] as const).some(k=>expected[k]!==quote[k]))
  return invalid("quote-changed");
 const result=dispatchOrder(q.ctx,q.order);
 return result.ok?{ok:true,runtime:apply(r,result.ctx),id:result.id}:result;
}
export function recallResourceOrder(r:ResourceMarketRuntime,id:string):Change{
 const result=recallShipment(marketContext(r),id,playerId(r));return result.ok?{ok:true,runtime:apply(r,result.ctx),id:result.id}:result;
}
const pname=(r:ResourceMarketRuntime,id:string):Pair=>nodes.get(id)?.name??r.region?.neighbors.find(n=>n.id===id)?.name??[id,id];
export function resourceMarketRead(r:ResourceMarketRuntime,partnerId?:string):MarketRead{
 const c=marketContext(r),pid=playerId(r),partners=(r.region??r.home.region)?.neighbors.flatMap(n=>c.ports[pid]?.open&&c.ports[n.id]?.open&&tradeAccess(c.world,pid,n.id)&&c.route(pid,n.id)?[{id:n.id,name:pname(r,n.id)}]:[])??[];
 const available=partnerId&&partners.some(p=>p.id===partnerId)?readStock(c,partnerId):[];
 return {playerId:pid,partners,available:available.slice(0,256),local:readStock(c,pid).slice(0,256),reserveMinor:Object.values(c.world.money.escrow).filter(e=>e.payer===tradeAccount(pid)).reduce((n,e)=>n+e.minor,0),
 deliveries:Object.values(c.world.shipments).filter(j=>j.from===pid||j.to===pid).sort((a,b)=>a.id.localeCompare(b.id,"en")).map(j=>({id:j.id,from:j.from,to:j.to,cargo:[...j.cargo,...j.returnCargo],payment:j.payment,quoteMinor:j.quoteMinor,status:j.status,recalling:j.recalling,canRecall:!j.recalling}))};
}
export interface ResourceCaravan {
 id:string;path:[number,number][];status:"outbound"|"returning"|"blocked";progress:number;started:number;speed:number;metres:number;returning:boolean;
 cargo:readonly {kind:"food"|"logs"|"planks"|"stone"|"goods";qty:number;side:0|1}[];
}
export const resourceCaravanView=(r:ResourceMarketRuntime):ResourceCaravan[]=>roadFreightRows(r.world,r.home.gameMinutes);
export function roadFreightRows(world:MarketWorld,gameMinutes:number):ResourceCaravan[]{
 return Object.values(world.shipments).flatMap(j=>{
  if(j.route.kind!=="road")return [];
  const rows=j.route,kind=(id:string):ResourceCaravan["cargo"][number]["kind"]=>id==="raw.logs"?"logs":id==="mat.planks"?"planks":id==="raw.stone"?"stone":ITEM_REGISTRY[id].category==="food"?"food":"goods";
  const cargo=[j.cargo,j.returnCargo].flatMap((batches,side)=>batches.map(b=>({kind:kind(b.itemId),qty:b.q/ITEM_REGISTRY[b.itemId].quantaPerUnit,side:side as 0|1})));
  return [{id:j.id,path:rows.path,status:j.status,progress:j.travelled/j.duration,started:gameMinutes,speed:rows.metres/j.duration,metres:rows.metres,returning:j.recalling,cargo}];
 });
}
const kinds:Record<Treaty["kind"],Pair>={trade:["Торговля","Trade"],transit:["Проход","Transit"],nonaggression:["Ненападение","Non-aggression"],association:["Ассоциация","Association"],accession:["Присоединение","Accession"],secession:["Выход","Secession"]};
const stages:Record<Treaty["status"],Pair>={offered:["Предложен","Offered"],accepted:["Принят","Accepted"],refused:["Отклонён","Declined"],expired:["Истёк","Expired"]};
const why:Record<Treaty["cause"],Pair>={tradeGain:["Торговая выгода","Trade benefit"],selfRule:["Местная автономия","Local autonomy"],neutralTransit:["Доступ к рынкам","Market access"],peace:["Переговоры","Negotiation"]};
const terms=(t:TreatyOffer):Pair=>["Автономия "+t.autonomy+"%; взнос не более "+(t.contributionBps/100)+"%","Autonomy "+t.autonomy+"%; contribution up to "+(t.contributionBps/100)+"%"];
function proposalCandidates(r:ResourceMarketRuntime,prepared=prepare(r)): {offer:TreatyOffer;benefit:{shortageCovered:number;surplusSold:number}}[]{
 const w=r.world,p=w.settlements[playerId(r)],from=p?.ownerId;if(!from)return [];
 const {ctx,hubs,season}=prepared,best=new Map<string,{shortageCovered:number;surplusSold:number}>();
 const share=(receiver:string,sender:string)=>{
  const stock=readStock(ctx,sender);return Math.max(0,...demandFor(ctx,receiver,hubs[receiver],season).filter(n=>n.shortage>0).map(n=>Math.min(1,stock.reduce((v,b)=>v+(n.ids.includes(b.itemId)?b.q:0),0)/n.shortage)));
 };
 for(const n of (r.region??r.home.region)?.neighbors??[]){
  const to=w.settlements[n.id]?.ownerId;if(!to||to===from||!ctx.ports[p.id]?.open||!ctx.ports[n.id]?.open||!ctx.route(p.id,n.id))continue;
  const x={shortageCovered:share(p.id,n.id),surplusSold:share(n.id,p.id)},old=best.get(to);
  if(!old||x.shortageCovered+x.surplusSold>old.shortageCovered+old.surplusSold)best.set(to,x);
 }
 const out:ReturnType<typeof proposalCandidates>=[];
 for(const [to,benefit] of [...best].sort(([a],[b])=>a<b?-1:1)){
  if(benefit.shortageCovered+benefit.surplusSold===0)continue;
  const trade:TreatyOffer={kind:"trade",from,to,autonomy:100,contributionBps:0};
  const charter:TreatyOffer={kind:"accession",from:to,to:from,town:p.id,autonomy:90,contributionBps:200};
  for(const offer of [trade,charter]){
   const staged=offerTreaty(w,offer,benefit);if(!staged)continue;
   // An invitation to change charter comes from a willing foreign sponsor; player still decides locally.
   const score=staged.market.treaties["treaty."+staged.market.serial].score;
   if(offer.kind==="trade"||score>=15)out.push({offer,benefit});
  }
 }
 return out;
}
export function resourceDiplomacyRead(r:ResourceMarketRuntime):DiplomacyRead{
 const w=r.world,p=w.settlements[playerId(r)],owner=p?.ownerId,card=owner?factionCard(owner):undefined,culture=CANON_FACTIONS.find(f=>f.cultureId===p?.cultureId),leader=owner?w.factions[owner]?.leaderId:undefined;
 const visible=Object.values(w.market.treaties).filter(t=>t.town===p?.id||!t.town&&!!owner&&(t.to===owner||t.from===owner));
 return {owner:card?.name??null,culture:culture?.name??["Независимая община","Independent commune"],...(card&&{leader:leader===card.leaderId?card.leader:[leader??"",leader??""] as Pair}),...(w.day<90&&{grace:["Хартия: "+(90-w.day)+" дней","Charter grace: "+(90-w.day)+" days"] as Pair}),
 relations:owner?CANON_FACTIONS.filter(f=>f.id!==owner).map(f=>{const score=relation(w,owner,f.id),pact=visible.find(t=>t.status==="accepted"&&(t.to===f.id||t.from===f.id));return {id:f.id,name:f.name,standing:[String(score),String(score)],cause:pact?why[pact.cause]:["Без нового соглашения","No new agreement"]};}):[],
 treaties:visible.map(t=>({id:t.id,name:kinds[t.kind],status:stages[t.status],terms:terms(t),canDecide:t.status==="offered"&&w.day<t.reviewDay&&!!owner&&t.to===owner&&(!t.town||t.town===p.id)})),
 offers:proposalCandidates(r).map(({offer:o})=>({name:o.kind==="accession"?["Новая хартия: "+(factionCard(o.from)?.name[0]??o.from),"New charter: "+(factionCard(o.from)?.name[1]??o.from)]:factionCard(o.to)?.name??[o.to,o.to],terms:terms(o),offer:o}))};
}
export function offerResourceTreaty(r:ResourceMarketRuntime,o:TreatyOffer):Change{
 const proposed=proposalCandidates(r).find(({offer:t})=>t.from===o?.from&&t.to===o.to&&t.kind===o.kind&&t.town===o.town&&t.autonomy===o.autonomy&&t.contributionBps===o.contributionBps);
 if(!proposed)return invalid("access");const w=offerTreaty(r.world,proposed.offer,proposed.benefit);return w?{ok:true,id:"treaty."+w.market.serial,runtime:{...r,world:w}}:invalid("order");
}
export function decideResourceTreaty(r:ResourceMarketRuntime,id:string,accept:boolean):Change{
 const p=r.world.settlements[playerId(r)],t=own(r.world.market.treaties,id);
 if(!p?.ownerId||!t||t.to!==p.ownerId||t.town&&t.town!==p.id)return invalid("access");
 const w=decideTreaty(r.world,id,p.ownerId,accept,recalculateAffectedCells);return w?{ok:true,id,runtime:{...r,world:w}}:invalid("order");
}
