import {pinnedCorridor,sameAlignment} from "./caravanCorridor";
import {HOME,pathLength} from "./caravanTypes";
import {shipmentPath} from "./tradeRoutes";
import type {Region} from "./region";
import type {SimState} from "./types";
import {own,type Route} from "./marketDomain";
const pinnedChecks=new WeakMap<Route,{deps:unknown[];ok:boolean}>();
export interface MarketTerminal {regionId:string;market:number}
// A known settlement ID is not a road. Local terminals share the existing physical caravan router.
export function localTradeRoute(region:Region,home:Pick<SimState,"roads"|"buildings">,terminals:Readonly<Record<string,MarketTerminal>>){
 return (from:string,to:string,previous?:Route):Route|undefined=>{
  const a=own(terminals,from),b=own(terminals,to);if(!a||!b||a.regionId===b.regionId||previous&&previous.kind!=="road")return;
  const reverse=b.regionId===HOME,[first,last]=reverse?[b,a]:[a,b];
  const fm=previous?(reverse?previous.toMarket:previous.fromMarket):first.market,tm=previous?(reverse?previous.fromMarket:previous.toMarket):last.market;
  const source=region.neighbors.find(n=>n.id===first.regionId),target=region.neighbors.find(n=>n.id===last.regionId);
  const locA=first.regionId===HOME?home:source?.local,locB=target?.local;
  const deps=[first.regionId,last.regionId,fm,tm,region.links,region.origin?.[0],region.origin?.[1],region.homeTerminal,region.homeAccess,home.roads,locA?.roads,locB?.roads,locA?.buildings[fm],locB?.buildings[tm],source?.lng,source?.lat,target?.lng,target?.lat,region.neighbors];
  if(previous){const cache=pinnedChecks.get(previous);if(cache&&deps.every((v,i)=>v===cache.deps[i]))return cache.ok?previous:undefined;}
  const old=previous?(reverse?previous.path.slice().reverse():previous.path):undefined;
  let points=shipmentPath(region,first.regionId,last.regionId,home,fm,tm,old);
  if(old&&(!points||!sameAlignment(old,points)))points=shipmentPath(region,first.regionId,last.regionId,home,fm,tm,old,pinnedCorridor(old));
  const ok=!!points&&(!old||sameAlignment(old,points));if(previous)pinnedChecks.set(previous,{deps,ok});if(!points||!ok)return;
  return previous??{kind:"road",metres:pathLength(points),path:reverse?points.reverse():points,fromMarket:a.market,toMarket:b.market};
 };
}
export interface TradeEdge {id:string;a:string;b:string;metres:number;open:boolean}
// Far towns use ONLY scheduled/certified links, never a straight-line shortcut. Pinned path on reload.
export function networkTradeRoute(edges:readonly TradeEdge[]){
 const byId=new Map<string,TradeEdge>(),adj=new Map<string,TradeEdge[]>();
 for(const e of edges){if(!e.open||!Number.isFinite(e.metres)||e.metres<=0)continue;byId.set(e.id,e);
  for(const k of [e.a,e.b]){const rows=adj.get(k)??[];rows.push(e);adj.set(k,rows);}}
 for(const v of adj.values())v.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 return (from:string,to:string,previous?:Route):Route|undefined=>{
  if(from===to)return;
  if(previous){if(previous.kind!=="network")return;let node=from,metres=0;
   for(const id of previous.edgeIds){const e=byId.get(id);if(!e||e.a!==node&&e.b!==node)return;node=node===e.a?e.b:e.a;metres+=e.metres;}
   return node===to&&metres===previous.metres?previous:undefined;
  }
  const queue=[{id:from,dist:0}],pred=new Map<string,TradeEdge>(),dist=new Map([[from,0]]);
  while(queue.length){queue.sort((a,b)=>b.dist-a.dist||(a.id<b.id?1:-1));const p=queue.pop()!;if(dist.get(p.id)!==p.dist)continue;
   if(p.id===to){const ids:string[]=[];let n=to;while(n!==from){const e=pred.get(n)!;ids.push(e.id);n=n===e.a?e.b:e.a;}return {kind:"network",metres:p.dist,edgeIds:ids.reverse()};}
   for(const e of adj.get(p.id)??[]){const n=e.a===p.id?e.b:e.a,d=p.dist+e.metres;if(d>=(dist.get(n)??Infinity))continue;dist.set(n,d);pred.set(n,e);queue.push({id:n,dist:d});}
  }
 };
}
