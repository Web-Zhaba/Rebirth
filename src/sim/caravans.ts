import {pinnedCorridor,sameAlignment} from "./caravanCorridor";
import { BUILDINGS, MIN_DURABILITY } from "./buildings";
import { CARAVAN_SPEED, caravanProgress, HOME, LOG_LIMIT, MAX_CARAVANS, MAX_ROUTE_POINTS, pathLength, samePair, type Caravan, type CaravanEvent, type Cargo } from "./caravanTypes";
import { clearNeighborBarter } from "./neighborBarter";
import { lotFront } from "./people";
import { marketStrength } from "./production";
import type { Region } from "./region";
import { Ledger } from "./storage";
import { dayOf } from "./time";
import { tradeDay, type TradeGood } from "./trade";
import { landTradeRoutes, shipmentPath } from "./tradeRoutes";
import type { SimState, Stock } from "./types";

export function dispatchDay(s:SimState,region:Region,ledger:Ledger):Region {
  const day=dayOf(s.gameMinutes);
  if(region.barter?.day===day)return region;
  const jobs=[...(region.caravans??[])], prior=jobs.length;
  let availablePoints=MAX_ROUTE_POINTS-jobs.reduce((v,j)=>v+j.path.length,0);
  const busy=(a:string,b:string,give?:TradeGood,get?:TradeGood)=>jobs.length>=MAX_CARAVANS||jobs.some(c=>samePair(c,a,b)&&(a!==HOME||c.give===give&&c.get===get));
  const incoming=(id:string,g:TradeGood)=>jobs.reduce((sum,c)=>sum+(c.returning?0:c.from===id&&c.get===g?c.got:c.to===id&&c.give===g?c.gave:0),0);
  const add=(deal:Omit<Cargo,"id">,fromMarket:number,toMarket:number)=>{
    const {from,to}=deal;if(busy(from,to,deal.give,deal.get))return false;
    const path=shipmentPath(region,from,to,s,fromMarket,toMarket);if(!path||path.length>availablePoints)return false;
    const metres=pathLength(path);if(!(metres>0&&metres<=1e8))return false;
    const id=day+":"+from+":"+to+":"+deal.give+":"+deal.get; // distinct stall orders may serve the same town
    if(from===HOME) {
      // The quoting ledger is a private copy. This is the only debit of the player's real stores.
      if(ledger.stock[deal.give]+1e-8<deal.gave)return false;
      ledger.take(deal.give,deal.gave,lotFront(s.buildings[fromMarket]));
    }
    availablePoints-=path.length;
    jobs.push({...deal,id,fromMarket,toMarket,path,metres,departed:s.gameMinutes,started:s.gameMinutes,progress:0,
      speed:CARAVAN_SPEED,status:"outbound",returning:false});
    return true;
  };
  const swap=s.levers.trade.some(o=>o.partnerId) && tradeDay(ledger.stock,region,s.levers.trade,
    landTradeRoutes({...s,region}),marketStrength(s),{food:ledger.roomFor("food"),wood:ledger.roomFor("logs"),stone:ledger.roomFor("stone"),goods:ledger.roomFor("tools")},
    {reserved:(id,give,get)=>busy(HOME,id,give,get),incoming,dispatch:(tx,a,b)=>add({from:HOME,to:tx.partnerId!,give:tx.give,get:tx.get,gave:tx.gave,got:tx.got},a,b)});
  const quoted=clearNeighborBarter(swap?swap.region:region,day,swap?swap.swaps:[],{busy,incoming,dispatch:add});
  // Receipts describe settlements, never departures. Leave the marker even on a day without a peer market.
  return {...quoted,received:undefined,barter:{day,receipts:(quoted.barter?.day===day?quoted.barter.receipts:[])},...(jobs.length!==prior&&{caravans:jobs})};
}
type End={local?:SimState;stock:Stock;market:number;index:number};
function endpoint(s:SimState,id:string,market:number):End|undefined {
  if(id===HOME)return {local:s,stock:s.stock,market,index:-1};
  const index=s.region!.neighbors.findIndex(n=>n.id===id),n=s.region!.neighbors[index];
  if(n?.economy)return {local:n.local,stock:n.local?.stock??n.economy.stock,market,index};
}
const marketOpen=(e:End|undefined)=>!!e&&(!e.local?e.market===0:(()=>{
  const b=e.local.buildings[e.market];return !!b&&b.state==="active"&&(b.durability??100)>=MIN_DURABILITY&&!!BUILDINGS[b.template]?.trades;
})());
interface Checked { topology:unknown[]; result:boolean }
const checked=new WeakMap<Caravan["path"],Checked>();
function roadOpen(c:Caravan,s:SimState,a:End|undefined,b:End|undefined){
  if(!a||!b)return false;
  const r=s.region!,topology=[r.links,r.origin,a.local?.roads,b.local?.roads,a.local?.buildings[a.market]?.door,b.local?.buildings[b.market]?.door,
    r.neighbors[a.index]?.lng,r.neighbors[a.index]?.lat,r.neighbors[b.index]?.lng,r.neighbors[b.index]?.lat];
  const old=checked.get(c.path);
  if(old&&old.topology.every((v,i)=>v===topology[i]))return old.result;
  const p=shipmentPath(r,c.from,c.to,s,c.fromMarket,c.toMarket,c.path);
  let result=!!p&&sameAlignment(c.path,p);
  if(p&&!result){ // A different cheapest path isn't evidence that this booked path disappeared.
    const pinned=shipmentPath(r,c.from,c.to,s,c.fromMarket,c.toMarket,c.path,pinnedCorridor(c.path));
    result=!!pinned&&sameAlignment(c.path,pinned);
  }
  checked.set(c.path,{topology,result});return result;
}
// Warehouse receipts are atomic. If capacity disappeared, both loads stay in escrow on their carriers.
function finish(s:SimState,c:Caravan,a:End,b:End):SimState|undefined {
  const [gA,qA,gB,qB]=c.returning?[c.give,c.gave,c.get,c.got] as const:[c.get,c.got,c.give,c.gave] as const;
  const stage=(e:End,g:TradeGood,q:number)=>{
    if(!e.local)return {stock:{...e.stock,[g]:e.stock[g]+q}};
    const l=new Ledger(e.local),at=e.local.buildings[e.market];
    if(l.roomFor(g)+1e-8<q || l.put(g,q,at?lotFront(at):[0,0]).stored+1e-8<q)return;
    return {stock:l.stock,stores:l.stores};
  };
  const A=stage(a,gA,qA),B=stage(b,gB,qB);if(!A||!B)return;
  const r=s.region!,neighbors=r.neighbors.slice();let next=s;
  for(const [e,v] of [[a,A],[b,B]] as const){
    if(e.index<0){next={...next,...v};continue;}
    const n=neighbors[e.index];neighbors[e.index]={...n,economy:{...n.economy!,stock:v.stock},...(n.local&&{local:{...n.local,...v}})};
  }
  const {id,from,to,give,get,gave,got}=c,minute=s.gameMinutes;
  const event:CaravanEvent={id,from,to,give,get,gave,got,minute,returned:c.returning};
  const caravanLog=[...(r.caravanLog??[]).slice(-(LOG_LIMIT-1)),event];
  const matching=!c.returning&&from!==HOME&&r.barter?.day===dayOf(minute);
  return {...next,region:{...r,neighbors,caravanLog,...(!c.returning&&from===HOME&&{received:[...(r.received??[]),{partnerId:to,give,get,gave,got}]}),...(matching&&{barter:{day:dayOf(minute),receipts:[...r.barter!.receipts,{from,to,give,get,gave,got,metres:c.metres}].slice(-64)}})}};
}

export function recallCaravan(s:SimState,id:string):SimState|undefined {
  const r=s.region,c=r?.caravans?.find(j=>j.id===id&&j.from===HOME&&!j.returning);if(!r||!c)return;
  const progress=caravanProgress(c,s.gameMinutes),job:Caravan={...c,returning:true,started:s.gameMinutes,progress,
    status:progress===0?"refunding":c.status==="blocked"?"blocked":"returning"};
  return {...s,region:{...r,caravans:r.caravans!.map(j=>j===c?job:j)}};
}
// No moving entity ticks: only topology identity / event deadline checks per bounded, outstanding deal.
// Positions between events come from two timestamps in simulation time. Never use wall-clock time in the worker.
export function advanceCaravans(s:SimState,previousMinute:number):SimState{
  const jobs=s.region?.caravans;if(!jobs?.length)return s;
  let next=s,changed=false;
  const remaining:Caravan[]=[];
  for(const original of jobs){
    let c=original;
    const now=s.gameMinutes, a=endpoint(next,c.from,c.fromMarket),b=endpoint(next,c.to,c.toMarket);
    const open=roadOpen(c,next,a,b);
    let p=caravanProgress(c,previousMinute);
    if(!c.returning&&(!marketOpen(a)||!marketOpen(b))) c={...c,progress:p,started:previousMinute,returning:true,status:"returning"};
    if(c.status!=="unloading"&&c.status!=="refunding"){
      if(!open&&!(c.returning&&p===0)) {
        if(c.status!=="blocked")c={...c,started:previousMinute,progress:p,status:"blocked"};
      } else {
        if(c.status==="blocked")c={...c,started:previousMinute,progress:p,status:c.returning?"returning":"outbound"};
        p=caravanProgress(c,now);
        if(c.returning?p===0:p===1)c={...c,started:now,progress:p,status:c.returning?"refunding":"unloading"};
      }
    }
    if((c.status==="unloading"||c.status==="refunding")&&a&&b){
      const settled=finish(next,c,a,b);if(settled){next=settled;changed=true;continue;}
    }
    remaining.push(c);if(c!==original)changed=true;
  }
  return changed?{...next,region:{...next.region!,caravans:remaining.length?remaining:undefined}}:s;
}
