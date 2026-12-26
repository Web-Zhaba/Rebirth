import { ITEM_REGISTRY, fullService } from "./goods";
import type { Batch, ItemLedgerState, InventoryV2, SlotId, MaterialRequest } from "./itemTypes";
import { consumePoolService,createItemLedger,sameBatch,uint } from "./itemLedger";
import { drawWornServiceV2 as drawSlot } from "./inventoryV2";
import type { WeatherState } from "./weather";
import { spoilage } from "./weatherEffects";
import { FOOD } from "./people";

export const FOOD_ORDER:readonly string[]=Object.freeze(["food.fish","food.meat","food.dairy","food.produce","food.bread","food.grain","food.preserved","food.honey"]);
const rot:Readonly<Record<string,number>>=Object.freeze({"food.fish":.035,"food.meat":.03,"food.dairy":.03,"food.produce":.018,"food.bread":.012,"food.grain":.0005,"food.preserved":.00015,"food.honey":.0001});
export interface DemandPopulation {population:number;children?:number;dailyFoodKg?:number}
export function consumptionPlan(s:DemandPopulation){
  const n=uint(s.population)?s.population:0,child=Math.min(n,uint(s.children)?s.children:0);
  const kg=s.dailyFoodKg??((n-child)*FOOD.adult+child*FOOD.child);
  return {foodQ:Number.isFinite(kg)&&kg>=0?Math.round(kg*1000):0,accepted:FOOD_ORDER};
}
export function stockNeeds(s:DemandPopulation&{batches:readonly Batch[]},season:0|1|2|3,shipments:readonly Batch[]=[]){
  const plan=consumptionPlan(s),sum=(rows:readonly Batch[])=>rows.reduce((n,x)=>n+(FOOD_ORDER.includes(x.itemId)?x.q:0),0);
  const need=Math.max(0,plan.foodQ*([4,4,8,6][season])-sum(s.batches)-sum(shipments));
  return [{family:"food" as const,shortageQ:need,accepted:FOOD_ORDER}];
}
export function freeQ(state:ItemLedgerState,owner:string,b:Batch){
  let free=b.q;for(const id in state.reservations){if(!Object.hasOwn(state.reservations,id))continue;const h=state.reservations[id];if(h.source.owner===owner&&sameBatch(b,h.source))free-=h.q;}return Math.max(0,free);
}
/** Consume up to the requested amount; same food substitutes for any other at a 1:1 portion rate. */
export function serveFood(state:ItemLedgerState,owners:readonly string[],requestedQ:number){
  const ledger=createItemLedger(state,ITEM_REGISTRY);let left=uint(requestedQ)?requestedQ:0;const used:Record<string,number>={};
  if(left===0)return {servedQ:0,used};
  const rows=[...new Set(owners)].flatMap(owner=>(state.owners[owner]??[]).filter(b=>FOOD_ORDER.includes(b.itemId)).map(b=>({owner,b})));
  rows.sort((a,b)=>FOOD_ORDER.indexOf(a.b.itemId)-FOOD_ORDER.indexOf(b.b.itemId)||Number(b.b.state==="aging")-Number(a.b.state==="aging"));
  for(const {owner,b} of rows){const q=Math.min(left,freeQ(state,owner,b));if(q&&ledger.consume({owner,...b},q)){left-=q;used[b.itemId]=(used[b.itemId]??0)+q;}if(!left)break;}
  return {servedQ:requestedQ-left,used};
}
// Fractional rot retained per store/stack (not one timestamp per kg).
export function spoilFoodDay(state:ItemLedgerState,owner:string,weather:WeatherState,store:"open"|"dry"|"cool",remainders:Record<string,number>){
  let lostQ=0;const ledger=createItemLedger(state,ITEM_REGISTRY),env=Math.max(0,spoilage(weather,store==="dry"?1:0,store==="cool"?1:0));
  for(const b of ledger.read(owner)){if(!Object.hasOwn(rot,b.itemId))continue;
    const k=owner+"/"+b.itemId+"/"+(b.state??"none"),free=freeQ(state,owner,b);if(!free)continue;
    const n=free*Math.min(.95,rot[b.itemId]*(store==="cool"?.25:store==="dry"?.75:1)+env*Math.min(2,rot[b.itemId]*30))+(remainders[k]??0);
    const q=Math.min(free,Math.floor(n));if(q&&!ledger.consume({owner,...b},q))continue;
    lostQ+=q;if(q===free)delete remainders[k];else remainders[k]=n-q;
  }return lostQ;
}
export type ToolPurpose="field"|"workshop"|"build"|"service";
function toolRate(id:string,p:ToolPurpose){
  const d=ITEM_REGISTRY[id];if(d?.slot!=="tool")return 0;
  const target=d.tags?.[0];const generation=id.endsWith(".precise")?1.45:d.era>=4?1.30:d.era>=2?1.15:1;
  return (p===target?1:.8)*generation;
}
type PoolOption={owner:string;b:Batch;rate:number;rank:number};
type PoolRead={rows:Batch[]|undefined;options:PoolOption[]};
function drawPool(state:ItemLedgerState,owners:readonly string[],slot:SlotId,amount:number,score:(id:string)=>number,cache?:Map<string,PoolRead>){
  if(!amount||!owners.length)return {taken:0,weighted:0};
  let left=amount,weighted=0;
  // A well-kept older public tool may beat an almost spent expensive successor. Quality changes life, not its work rate.
  const options:PoolOption[]=[];
  for(const owner of owners.length===1?owners:new Set(owners)){
    const rows=state.owners[owner],prior=cache?.get(owner);
    if(prior&&prior.rows===rows){for(const x of prior.options)options.push(x);continue;}
    const found:PoolOption[]=cache?[]:options;
    for(const b of rows??[]){
      const d=ITEM_REGISTRY[b.itemId];if(d?.slot!==slot)continue;
      const rate=score(b.itemId);if(!(rate>0))continue;
      const rank=slot==="tool"?rate-.5*d.basePriceMinor/Math.max(1,(b.serviceRemaining??0)/(100*b.q)):rate;
      found.push({owner,b,rate,rank});
    }
    cache?.set(owner,{rows,options:found});
    if(cache)for(const x of found)options.push(x);
  }
  if(options.length>1)options.sort((a,b)=>b.rank-a.rank||a.b.itemId.localeCompare(b.b.itemId));
  for(const {owner,b,rate} of options){
    if(!left)break;
    const n=consumePoolService(state,ITEM_REGISTRY,owner,b,left,fullService(b.itemId,b.quality));
    left-=n;weighted+=n*rate;
  }
  return {taken:amount-left,weighted};
}
// Work is in centihours. Fractional work-tick -> centihour conversion belongs to the saved building clock.
function toolWorkInPool(state:ItemLedgerState,owners:readonly string[],inv:InventoryV2,id:number,purpose:ToolPurpose,centihours:number,cache?:Map<string,PoolRead>){
  if(!uint(centihours)||!centihours)return {effectiveHours:0,personal:0,communal:0,uncovered:0};
  const a=drawSlot(inv,id,"tool",centihours,g=>toolRate(g.itemId,purpose)),b=drawPool(state,owners,"tool",centihours-a.taken,x=>toolRate(x,purpose),cache);
  const uncovered=centihours-a.taken-b.taken;return {effectiveHours:(a.weighted+b.weighted+uncovered*.5)/100,personal:a.taken,communal:b.taken,uncovered};
}
export function toolWork(state:ItemLedgerState,owners:readonly string[],inv:InventoryV2,id:number,purpose:ToolPurpose,centihours:number){
  return toolWorkInPool(state,owners,inv,id,purpose,centihours);
}
// Within one synchronous work crew, consumePoolService replaces the affected row
// array. Reuse scans of untouched stores only; changed wear/rank is rebuilt
// before the next worker. Do not retain this scope across commands or ticks.
export function crewToolWork(state:ItemLedgerState,owners:readonly string[],inv:InventoryV2,purpose:ToolPurpose,visit:(work:(id:number,centihours:number)=>ReturnType<typeof toolWork>)=>void){
  const ordered=[...new Set(owners)],cache=new Map<string,PoolRead>();
  visit((id,centihours)=>toolWorkInPool(state,ordered,inv,id,purpose,centihours,cache));
}
// One garment-day per person. Cold protection slows warmth loss; it cannot provide heating.
export function clotheDay(state:ItemLedgerState,owners:readonly string[],inv:InventoryV2,id:number,cold:boolean){
  const value=(x:string)=>ITEM_REGISTRY[x]?.slot==="clothing"?(cold&&x==="gear.clothing.warm"?1.5:1):0;
  const a=drawSlot(inv,id,"clothing",100,g=>value(g.itemId)),b=drawPool(state,owners,"clothing",100-a.taken,value);
  return {served:(a.taken+b.taken)/100,coatShare:Math.max(0,(a.weighted+b.weighted-a.taken-b.taken)/50)};
}
/** Spend real parts, restore only part of missing service and never exceed original capacity. */
export function repairGear(state:ItemLedgerState,owner:string,key:Batch){
  const live=state.owners[owner]?.find(x=>sameBatch(key,x));if(!live||!ITEM_REGISTRY[live.itemId]?.slot||freeQ(state,owner,live)<live.q)return false;
  const max=fullService(live.itemId,live.quality)*live.q,old=live.serviceRemaining??0;
  if(old>=max)return false;
  const temp:ItemLedgerState={owners:{[owner]:state.owners[owner]},reservations:state.reservations},l=createItemLedger(temp,ITEM_REGISTRY);
  const part=ITEM_REGISTRY[live.itemId].slot==="clothing"?"mat.cloth":"mat.fittings";
  if(!l.consume({owner,itemId:part},100*live.q)||!l.consume({owner,...live},live.q)||
    !l.putProduction(owner,{...live,state:"used",serviceRemaining:old+Math.ceil((max-old)/2)}))return false;
  state.owners[owner]=temp.owners[owner];return true;
}
export function constructionMaterial(state:ItemLedgerState,owners:readonly string[],req:MaterialRequest,units:number,localLabor:number,era:number=1){
  if(!Number.isFinite(units)||units<=0||!Number.isFinite(localLabor)||localLabor<0)return null;
  const unique=[...new Set(owners)];const coeff:Readonly<Record<string,number>>={"raw.stone":1000,"raw.logs":1000,"mat.planks":800,"mat.brick":900};
  for(const itemId of req.options){if(!Object.hasOwn(coeff,itemId)||ITEM_REGISTRY[itemId].era>era)continue;
    const q=Math.ceil(coeff[itemId]*units),temp:ItemLedgerState={owners:Object.fromEntries(unique.map(o=>[o,state.owners[o]??[]])),reservations:state.reservations},l=createItemLedger(temp,ITEM_REGISTRY);let left=q;
    for(const o of unique)for(const b of l.read(o)){if(b.itemId!==itemId)continue;const n=Math.min(left,freeQ(temp,o,b));if(n&&l.consume({owner:o,...b},n))left-=n;}
    if(left)continue;for(const o of unique){if(temp.owners[o]?.length)state.owners[o]=temp.owners[o];else delete state.owners[o];}return {itemId,q,labor:0};
  }
  return req.localEarth&&localLabor>=4*units?{itemId:null,q:0,labor:4*units}:null;
}

