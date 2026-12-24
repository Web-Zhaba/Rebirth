import type {Batch,ItemLedgerState,OwnerCapacity} from "./itemTypes";
import {uint,takeBatch,creditBatch} from "./itemLedger";
import {ITEM_REGISTRY} from "./goods";
import {stockNeeds,serveFood,consumptionPlan,freeQ} from "./resourceNeeds";
import {runRecipe,RECIPE_BY_ID,type WorkMode} from "./resourceRecipes";
import {initialIndustry,marketStore,own,type Port,type MarketContext,type MarketWorld} from "./marketDomain";
import {collectContribution,advancePolitics,offerTreaty,openDispute,type UpdateCells} from "./politics";
import {firmInbound} from "./shipmentLedger";
import {chooseAIOrder} from "./aiMarketOrder";
import {nextScarcity} from "./marketQuotes";
import type {TreatyTerms} from "./marketDomain";

export interface Works {recipeId:string;hours:number;mode?:WorkMode}
export interface Hub {
 role:"capital"|"supplies"|"workshop"|"independent"|"local"; suppliers:readonly string[];works?:readonly Works[];
 sourceCycles?:Readonly<Record<string,number>>;techs?:readonly string[];hours?:number;machineService?:number;power?:number;
 needs?:readonly {priority:"heat"|"materials"|"service"|"optional";ids:readonly string[];q:number;alreadyQueued?:number}[];
 regularSurplusMinor?:number;regularDays?:number;
}
export interface DayOptions {day:number;season:0|1|2|3;hubs:Readonly<Record<string,Hub>>;updateCells:UpdateCells;
 diplomacy?:readonly {terms:TreatyTerms;shortageCovered:number;surplusSold:number}[];
 disputes?:readonly {town:string;claimant:string;support:number}[]}
export type NationRole=Hub["role"];
// Run on a virgin canonical world only. This is a declared INITIAL endowment, not daily replenishment.
export function equipInitialMarkets(w:MarketWorld,role:(id:string)=>NationRole):MarketWorld {
 if(w.day||w.playerSettlementId||w.market.endowed)throw new Error("Initial economy already started");
 const settlements={...w.settlements},assets={...w.market.assets};
 for(const n of Object.values(settlements)){if(n.mode!=="aggregate"||n.batches.length)throw new Error("Expected empty aggregate");
  const kind=role(n.id),days=kind==="supplies"?9:kind==="workshop"?3:6,food=consumptionPlan(n).foodQ,parts=kind==="workshop"?5:1;
  assets[n.id]=initialIndustry(n.population,kind);
  settlements[n.id]={...n,batches:[{itemId:"food.grain",state:"fresh",q:Math.max(1,food*days)},{itemId:"raw.logs",q:Math.max(1,n.population*100*parts)}]};
 }
 return {...w,settlements,market:{...w.market,endowed:true,assets}};
}
const priority={heat:1,materials:2,service:3,optional:4} as const;
export function availableMarketBatches(ctx:MarketContext,id:string):Batch[]{
 const n=ctx.world.settlements[id];if(!n)return [];
 if(n.mode==="aggregate")return n.batches;
 const s=own(ctx.locals,n.localRef)?.ledger,p=own(ctx.ports,id);if(!s||!p)return [];
 let rows:Batch[]=[];
 for(const o of new Set(p.communalOwners))if(o.startsWith(id+"/store/"))for(const b of s.owners[o]??[]){
  const q=freeQ(s,o,b),free=q?takeBatch([b],b,q)?.taken:undefined;
  if(free){const merged=creditBatch(rows,free);if(merged)rows=merged;}
 }
 return rows;
}
export function demandFor(ctx:MarketContext,id:string,hub:Hub|undefined,season:0|1|2|3){
 const n=ctx.world.settlements[id],stock=availableMarketBatches(ctx,id),incoming=firmInbound(ctx.world,id);
 const food=stockNeeds({...n,batches:stock},season,incoming)[0];
 const needs=[{priority:0,ids:food.accepted,shortage:food.shortageQ}];
 const observed=[...stock,...incoming];for(const g of hub?.needs??[]){
  if(!uint(g.q)||!uint(g.alreadyQueued??0))continue;
  needs.push({priority:priority[g.priority],ids:g.ids,shortage:Math.max(0,g.q-(g.alreadyQueued??0)-observed.reduce((n,b)=>n+(g.ids.includes(b.itemId)?b.q:0),0))});
 }return needs.sort((a,b)=>a.priority-b.priority);
}
// Preserve the actual local reserve before exporting. All interchangeable foods share one
// reserve; a material/service basket reserves its total, not a fictional reserve per subtype.
export function exportSurplus(ctx:MarketContext,id:string,stock:readonly Batch[],batch:Batch,hub:Hub|undefined,season:0|1|2|3){
 let surplus=batch.q;const food=consumptionPlan(ctx.world.settlements[id]);
 const sum=(rows:readonly Batch[],ids:readonly string[])=>rows.reduce((n,b)=>n+(ids.includes(b.itemId)?b.q:0),0);
 if(food.accepted.includes(batch.itemId))surplus=Math.min(surplus,Math.max(0,sum(stock,food.accepted)-food.foodQ*[4,4,8,6][season]));
 const incoming=firmInbound(ctx.world,id);
 for(const g of hub?.needs??[])if(g.ids.includes(batch.itemId)&&uint(g.q)&&uint(g.alreadyQueued??0)){
  const reserve=Math.max(0,g.q-(g.alreadyQueued??0)-sum(incoming,g.ids));
  surplus=Math.min(surplus,Math.max(0,sum(stock,g.ids)-reserve));
 }
 return surplus;
}
function aiPort(ctx:MarketContext,id:string,o:DayOptions):Port{
 const needs=demandFor(ctx,id,o.hubs[id],o.season);
 return {...ctx.ports[id],demand:k=>Math.max(0,...needs.filter(n=>n.ids.includes(k.itemId)).map(n=>n.shortage))};
}
function produceAggregate(w:MarketWorld,id:string,h:Hub|undefined,o:DayOptions,capacity?:OwnerCapacity){
 const n=w.settlements[id];if(n.mode!=="aggregate")return w;
 const store=marketStore(id),state:ItemLedgerState={owners:{[store]:n.batches},reservations:{}};
 const sources={...h?.sourceCycles},budget=Math.min((n.population*8),h?.hours??0);let hours=Number.isFinite(budget)?Math.max(0,budget):0;
 let machine=h?.machineService??0,power=h?.power??0;
 const carry={...w.market.workCarry};
 for(const job of (h?.works??[]).slice(0,12)){
  const recipe=RECIPE_BY_ID.get(job.recipeId);if(!recipe||!recipe.outputs.length||!Number.isFinite(job.hours)||job.hours<=0||hours<=0)continue;
  const key=id+"/"+recipe.id+"/normal",amount=Math.min(job.hours,hours),prev=carry[key]??0;
  const r=runRecipe({state,stores:[store],capacity,era:n.eraId,techs:h?.techs??[],role:recipe.role,season:o.season,hours:amount,mode:job.mode,
   carryHours:prev,sourceCycles:sources,machineService:machine,powerAvailable:power},recipe);
  // A staffed work interval cannot be spent twice; carry is scoped to this work/recipe.
  hours-=amount;machine-=r.machineWear;power-=r.powerUsed;
  if(r.carryHours)carry[key]=r.carryHours;else delete carry[key];
  if(recipe.site)sources[recipe.site]=Math.max(0,(sources[recipe.site]??0)-r.cycles);
 }
 serveFood(state,[store],consumptionPlan(n).foodQ);
 return {...w,settlements:{...w.settlements,[id]:{...n,batches:state.owners[store]??[]}},market:{...w.market,workCarry:carry}};
}
export function advanceWorldDay(ctx:MarketContext,o:DayOptions):MarketContext {
 if(o.day===ctx.world.market.lastDay)return ctx;
 if(!uint(o.day)||o.day!==ctx.world.market.lastDay+1||!Number.isInteger(o.season)||o.season<0||o.season>3)throw new Error("World days must advance in order");
 const ids=Object.keys(ctx.world.settlements).sort();let w={...ctx.world,day:o.day};
 for(const id of ids)w=produceAggregate(w,id,own(o.hubs,id),o,own(ctx.ports,id)?.capacity);
 let next={...ctx,world:w};
 const ratios={...w.market.ratios};
 for(const id of ids){
  const n=w.settlements[id],rows=availableMarketBatches(next,id),ins=firmInbound(w,id),plan=consumptionPlan(n),target=plan.foodQ*[4,4,8,6][o.season];
  const sum=(v:Batch[])=>v.reduce((n,b)=>n+(plan.accepted.includes(b.itemId)?b.q:0),0),key=id+"/food";
  ratios[key]=nextScarcity(ratios[key]??10000,target,sum(rows),sum(ins));
  const requested=new Map<string,number>();
  for(const g of o.hubs[id]?.needs??[]){if(!uint(g.q)||!uint(g.alreadyQueued??0))continue;
   const eligible=new Set(g.ids.filter(k=>own(ITEM_REGISTRY,k)&&ITEM_REGISTRY[k].category!=="food"));
   const stock=(v:Batch[])=>v.reduce((n,b)=>n+(eligible.has(b.itemId)?b.q:0),0),q=Math.max(0,g.q-(g.alreadyQueued??0));
   for(const item of eligible){const k=id+"/"+ITEM_REGISTRY[item].family;
    requested.set(k,Math.max(requested.get(k)??0,nextScarcity(ratios[k]??10000,q,stock(rows),stock(ins))));}
  }for(const [k,v] of requested)ratios[k]=v;
 }
 next={...next,world:{...w,market:{...w.market,ratios,lastDay:o.day}}};
 const pressure:Record<string,number>={};let scheduled=0;
 const proposals:NonNullable<DayOptions["diplomacy"]>[number][]=[];
 for(const id of ids){
  const h=own(o.hubs,id),n=next.world.settlements[id];if(!h)continue;
  const need=demandFor(next,id,h,o.season);
  const bias=n.ownerId?next.world.factions[n.ownerId]?.doctrine.trade??50:50;
  if(n.ownerId)pressure[n.ownerId]=Math.max(pressure[n.ownerId]??0,need[0].shortage/Math.max(1,consumptionPlan(n).foodQ*8));
  if(!own(next.ports,id)?.open||id===next.world.playerSettlementId||scheduled>=32)continue;
  let found=false;
  for(const g of need){if(!g.shortage)continue;
   for(const supplier of [...new Set(h.suppliers)].sort().slice(0,bias>=60?8:6)){
    if(supplier===id||supplier===w.playerSettlementId||!own(w.settlements,supplier)||!own(next.ports,supplier)?.open)continue;
    const sp=w.settlements[supplier],stock=availableMarketBatches(next,supplier),theirNeed=demandFor(next,supplier,o.hubs[supplier],o.season);
    const buyerStock=availableMarketBatches(next,id);
    const reciprocals=buyerStock.flatMap(batch=>{
     const d=ITEM_REGISTRY[batch.itemId],need=Math.max(0,...theirNeed.filter(k=>k.ids.includes(batch.itemId)).map(k=>k.shortage));
     const maxQ=Math.min(need,exportSurplus(next,id,buyerStock,batch,h,o.season),Math.floor(d.cartLoadUnits*d.quantaPerUnit*next.ports[id].carts));
     return maxQ>0?[{batch,maxQ}]:[];
    });
    const ports={...next.ports,[id]:aiPort(next,id,o),[supplier]:aiPort(next,supplier,o)};
    for(const x of stock){if(!g.ids.includes(x.itemId))continue;
     const def=ITEM_REGISTRY[x.itemId],canSell=exportSurplus(next,supplier,stock,x,o.hubs[supplier],o.season);
     const q=Math.min(g.shortage,canSell,x.q,Math.floor(def.cartLoadUnits*def.quantaPerUnit*ports[supplier].carts));
     if(!q)continue;
     const r=chooseAIOrder({...next,ports},supplier,id,{batch:x,maxQ:q},reciprocals);
     if(r.ok){next={...r.ctx,ports:ctx.ports};scheduled++;found=true;
      if(sp.ownerId&&sp.ownerId!==n.ownerId&&next.world.day%15===0){
       const town=n.ownerId?undefined:n.id,kind=town?"accession":"trade";
       proposals.push({terms:{kind,from:sp.ownerId,to:n.ownerId??n.id,town,autonomy:town?90:100,contributionBps:town?200:0},shortageCovered:Math.min(1,r.ctx.world.shipments[r.id].cargo[0].q/g.shortage),surplusSold:Math.min(1,r.ctx.world.shipments[r.id].cargo[0].q/x.q)});
      }break;}
    }if(found)break;
   }if(found)break;
  }
 }
 const turnover={...next.world.market.turnover};
 for(const id of ids){const h=o.hubs[id],entry=turnover[id];
  if(entry){const streak=entry.net>0?entry.streak+1:0;next={...next,world:collectContribution(next.world,id,Math.max(0,entry.net),streak)};
   if(streak)turnover[id]={net:0,streak};else delete turnover[id];
  }else if(h?.regularSurplusMinor)next={...next,world:collectContribution(next.world,id,h.regularSurplusMinor,h.regularDays??0)};
 }
 next={...next,world:{...next.world,market:{...next.world.market,turnover}}};
 // The player's decision is a separate command. These worker-authored candidates do not embody consent.
 for(const d of [...o.diplomacy??[],...proposals].slice(0,8))next={...next,world:offerTreaty(next.world,d.terms,d)??next.world};
 for(const d of (o.disputes??[]).slice(0,4))next={...next,world:openDispute(next.world,d.town,d.claimant,d.support)??next.world};
 return {...next,world:advancePolitics(next.world,o.updateCells,pressure)};
}
