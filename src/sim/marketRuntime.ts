import {ITEM_REGISTRY,fullService} from "./goods";
import {RECIPE_BY_ID} from "./resourceRecipes";
import {marketStore,own,type Port,type MarketContext} from "./marketDomain";
import {demandFor,type Hub,type NationRole} from "./worldEconomy";
import type {TradeEdge} from "./worldMarketRoutes";
import {consumptionPlan} from "./resourceNeeds";

// Canonical settlements are already developed at game start. These are aggregate gameplay assets,
// NOT a geographical survey or permission to create a route. They are fixed at constitution.
export function canonicalHubs(w:MarketContext["world"],roles:Readonly<Record<string,NationRole>>,links:readonly TradeEdge[],season:0|1|2|3):Record<string,Hub>{
 const peers=new Map<string,Set<string>>();for(const e of links){if(!e.open||!Number.isFinite(e.metres)||e.metres<=0)continue;
  for(const [a,b] of [[e.a,e.b],[e.b,e.a]]){if(!own(w.settlements,a)||!own(w.settlements,b))continue;const list=peers.get(a)??new Set<string>();list.add(b);peers.set(a,list);}}
 const out:Record<string,Hub>={},toolIds=Object.values(ITEM_REGISTRY).filter(d=>d.slot==="tool").map(d=>d.id).sort();
 for(const n of Object.values(w.settlements)){
  if(n.mode==="localRef"){out[n.id]={role:"local",suppliers:[...peers.get(n.id)??[]].sort()};continue;}
  const role=roles[n.id]??"independent",asset=w.market.assets[n.id],suppliers=[...peers.get(n.id)??[]].sort();
  if(!asset){out[n.id]={role,suppliers};continue;}
  // A fixed cultivated plot/established kitchen garden has a seasonal daily harvest limit.
  // Local forestry supplies timber for heating, crafts and housing growth using real labor hours.
  const crop=Math.floor(asset.plots*[.85,1.30,1.50,.12][season]),fieldHours=8*asset.fieldCrew,joinHours=8*asset.joiners;
  const timberCrew=Math.max(1,Math.floor(asset.fieldCrew*.18)),timberHours=8*timberCrew;
  const timberCap=Math.max(1,Math.ceil(asset.plots*.08));
  // Actual staffed workloads demand one common service reserve, including worn/imported legal tools.
  const service=(fieldHours+joinHours)*100*8;
  const needs:NonNullable<Hub["needs"]>[number][]=service?[{priority:"service",ids:toolIds,q:Math.ceil(service/fullService("gear.tool.field.simple")),servicePoints:service}]:[];
  // A workshop's existing craft labor is split between timber and B's actual simple-tool recipes.
  // No extra worker, mine, fuel, or output is inferred from culture or geography.
  const smithHours=joinHours/2,sawHours=joinHours-smithHours;
  if(asset.joiners){
   const recipe=RECIPE_BY_ID.get("make.gear.tool.field.simple")!,stone=recipe.inputs.filter(x=>x.ids.includes("raw.stone")).reduce((n,x)=>n+x.q,0);
   needs.push({priority:"materials",ids:["raw.logs"],q:asset.joiners*1400},
    {priority:"materials",ids:["raw.stone"],q:Math.ceil(smithHours*8/recipe.laborHours)*stone});
  }
  out[n.id]={role,suppliers,hours:fieldHours+joinHours+timberHours,sourceCycles:{harvest:crop,forest:timberCap},techs:asset.joiners?["carpentry","crafts"]:[],
   works:[{recipeId:"grain",hours:fieldHours},{recipeId:"cut",hours:timberHours},...(asset.joiners?[{recipeId:"saw",hours:sawHours},
    {recipeId:"make.gear.tool.field.simple",hours:smithHours*.75},{recipeId:"make.gear.tool.workshop.simple",hours:smithHours*.25}]:[])],needs};
 }return out;
}
// Call again after each accepted order when asking for a fresh quote; demand includes actual firm inbound.
export function currentMarketPorts(c:MarketContext,hubs:Readonly<Record<string,Hub>>,season:0|1|2|3):Record<string,Port>{
 return Object.fromEntries(Object.entries(c.ports).map(([id,p])=>{const sums=demandFor(c,id,hubs[id],season);
  return [id,{...p,demand:k=>Math.max(0,...sums.filter(s=>s.ids.includes(k.itemId)).map(s=>s.shortage))}];
 }));
}
export function aggregatePorts(w:MarketContext["world"],ids?:ReadonlySet<string>):Record<string,Port>{
 const ports:Record<string,Port>={};
 const settlements=ids?[...ids].flatMap(id=>own(w.settlements,id)??[]):Object.values(w.settlements);
 for(const n of settlements){if(n.mode!=="aggregate")continue;const asset=own(w.market.assets,n.id),store=marketStore(n.id);
  if(!asset)continue;
  const foodSpace=consumptionPlan(n).foodQ/1000*20;
  // A mixed depot, with separate physical capacities rather than one cap per item ID.
  const cap:Record<string,number>={food:foodSpace,wood:Math.max(100,n.population),stone:Math.max(30,n.population*.25),bulk:Math.max(30,n.population*.25),goods:Math.max(150,n.population*2)};
  ports[n.id]={open:true,communalOwners:[store],carts:asset.carts,capacity:(owner,group)=>owner===store?cap[group]??0:0,demand:()=>0};
 }return ports;
}
