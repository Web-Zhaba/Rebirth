import {marketStore,own,type Port,type MarketContext} from "./marketDomain";
import {demandFor,type Hub,type NationRole} from "./worldEconomy";
import type {TradeEdge} from "./worldMarketRoutes";
import {consumptionPlan} from "./resourceNeeds";

// Canonical settlements are already developed at game start. These are aggregate gameplay assets,
// NOT a geographical survey or permission to create a route. They are fixed at constitution.
export function canonicalHubs(w:MarketContext["world"],roles:Readonly<Record<string,NationRole>>,links:readonly TradeEdge[],season:0|1|2|3):Record<string,Hub>{
 const peers=new Map<string,Set<string>>();for(const e of links){if(!e.open||!Number.isFinite(e.metres)||e.metres<=0)continue;
  for(const [a,b] of [[e.a,e.b],[e.b,e.a]]){if(!own(w.settlements,a)||!own(w.settlements,b))continue;const list=peers.get(a)??new Set<string>();list.add(b);peers.set(a,list);}}
 const out:Record<string,Hub>={};
 for(const n of Object.values(w.settlements)){
  if(n.mode==="localRef"){out[n.id]={role:"local",suppliers:[...peers.get(n.id)??[]].sort()};continue;}
  const role=roles[n.id]??"independent",asset=w.market.assets[n.id],suppliers=[...peers.get(n.id)??[]].sort();
  if(!asset){out[n.id]={role,suppliers};continue;}
  // A fixed cultivated plot/established kitchen garden has a seasonal daily harvest limit.
  // No forest, mine, extra tech or fuel is inferred from culture/latitude. All output still costs labor.
  const crop=Math.floor(asset.plots*[.85,1.30,1.50,.12][season]),fieldHours=8*asset.fieldCrew,joinHours=8*asset.joiners;
  const needs:Hub["needs"]=asset.joiners?[{priority:"materials",ids:["raw.logs"],q:asset.joiners*1400}]:[];
  out[n.id]={role,suppliers,hours:fieldHours+joinHours,sourceCycles:{harvest:crop},techs:asset.joiners?["carpentry"]:[],
   works:[{recipeId:"grain",hours:fieldHours},...(asset.joiners?[{recipeId:"saw",hours:joinHours}]:[])],needs};
 }return out;
}
// Call again after each accepted order when asking for a fresh quote; demand includes actual firm inbound.
export function currentMarketPorts(c:MarketContext,hubs:Readonly<Record<string,Hub>>,season:0|1|2|3):Record<string,Port>{
 return Object.fromEntries(Object.entries(c.ports).map(([id,p])=>{const sums=demandFor(c,id,hubs[id],season);
  return [id,{...p,demand:k=>Math.max(0,...sums.filter(s=>s.ids.includes(k.itemId)).map(s=>s.shortage))}];
 }));
}
export function aggregatePorts(w:MarketContext["world"]):Record<string,Port>{
 const ports:Record<string,Port>={};
 for(const n of Object.values(w.settlements)){if(n.mode!=="aggregate")continue;const asset=own(w.market.assets,n.id),store=marketStore(n.id);
  if(!asset)continue;
  const foodSpace=consumptionPlan(n).foodQ/1000*20;
  // A mixed depot, with separate physical capacities rather than one cap per item ID.
  const cap:Record<string,number>={food:foodSpace,wood:Math.max(100,n.population),stone:Math.max(30,n.population*.25),bulk:Math.max(30,n.population*.25),goods:Math.max(150,n.population*2)};
  ports[n.id]={open:true,communalOwners:[store],carts:asset.carts,capacity:(owner,group)=>owner===store?cap[group]??0:0,demand:()=>0};
 }return ports;
}
