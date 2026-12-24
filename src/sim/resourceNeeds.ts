import { ITEM_REGISTRY, fullService } from "./goods";
import type { Batch, ItemLedgerState, InventoryV2, SlotEntry, SlotId, MaterialRequest } from "./itemTypes";
import { createItemLedger,sameBatch,uint } from "./itemLedger";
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
  let free=b.q;for(const h of Object.values(state.reservations))if(h.source.owner===owner&&sameBatch(b,h.source))free-=h.q;return Math.max(0,free);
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
function drawSlot(inv:InventoryV2,id:number,slot:SlotId,amount:number,accept:(g:SlotEntry)=>number){
  const page=inv.pages[Math.floor(id/256)],off=id%256,bag=page?.[off],gear=bag?.worn?.[slot];if(!gear||!bag)return {taken:0,weighted:0};
  const rate=accept(gear);if(rate<=0)return {taken:0,weighted:0};const n=Math.min(gear.serviceRemaining,amount);
  const remaining=gear.serviceRemaining-n,worn={...bag.worn};
  if(remaining)worn[slot]={...gear,serviceRemaining:remaining,state:"used"};else delete worn[slot];
  const any=Object.keys(worn).length>0;
  if(!bag.entries.length&&!any){delete page[off];if(!Object.keys(page).length)delete inv.pages[Math.floor(id/256)];}
  else page[off]={version:2,entries:bag.entries,...(any&&{worn})};return {taken:n,weighted:n*rate};
}
function drawPool(state:ItemLedgerState,owners:readonly string[],slot:SlotId,amount:number,score:(id:string)=>number){
  let left=amount,weighted=0;
  // A well-kept older public tool may beat an almost spent expensive successor. Quality changes life, not its work rate.
  const rank=(b:Batch)=>{const rate=score(b.itemId);if(slot!=="tool")return rate;const hours=(b.serviceRemaining??0)/(100*b.q);return rate-.5*ITEM_REGISTRY[b.itemId].basePriceMinor/Math.max(1,hours);};
  const options=[...new Set(owners)].flatMap(owner=>(state.owners[owner]??[]).filter(b=>ITEM_REGISTRY[b.itemId]?.slot===slot&&score(b.itemId)>0).map(b=>({owner,b}))).sort((a,b)=>rank(b.b)-rank(a.b)||a.b.itemId.localeCompare(b.b.itemId));
  for(const {owner,b} of options){if(!left)break;
    const live=state.owners[owner]?.find(x=>sameBatch(x,b));if(!live)continue;const free=freeQ(state,owner,live);if(!free||!live.serviceRemaining)continue;
    // Isolate only the freely usable service. Copy-on-write makes failed replacements atomic.
    const temp:ItemLedgerState={owners:{[owner]:state.owners[owner]},reservations:state.reservations},l=createItemLedger(temp,ITEM_REGISTRY);
    const service=Number(BigInt(live.serviceRemaining)*BigInt(free)/BigInt(live.q)),n=Math.min(left,service);
    if(!n||!l.consume({owner,...live},free))continue;
    const remain=service-n,unit=fullService(b.itemId,b.quality),count=Math.min(free,Math.ceil(remain/unit));
    if(remain&&!l.putProduction(owner,{...live,state:"used",q:count,serviceRemaining:remain}))continue;
    if(temp.owners[owner])state.owners[owner]=temp.owners[owner];else delete state.owners[owner];
    left-=n;weighted+=n*score(b.itemId);
  }
  return {taken:amount-left,weighted};
}
// Work is in centihours. Fractional work-tick -> centihour conversion belongs to the saved building clock.
export function toolWork(state:ItemLedgerState,owners:readonly string[],inv:InventoryV2,id:number,purpose:ToolPurpose,centihours:number){
  if(!uint(centihours)||!centihours)return {effectiveHours:0,personal:0,communal:0,uncovered:0};
  const a=drawSlot(inv,id,"tool",centihours,g=>toolRate(g.itemId,purpose)),b=drawPool(state,owners,"tool",centihours-a.taken,x=>toolRate(x,purpose));
  const uncovered=centihours-a.taken-b.taken;return {effectiveHours:(a.weighted+b.weighted+uncovered*.5)/100,personal:a.taken,communal:b.taken,uncovered};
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

