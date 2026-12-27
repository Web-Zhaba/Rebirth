import type {Batch,InventoryV2,ItemLedgerState,OwnerCapacity} from "./itemTypes";
import {uint,takeBatch,creditBatch,createItemLedger} from "./itemLedger";
import type {EraId} from "./epochDefs";
import {ITEM_REGISTRY,fullService} from "./goods";
import {stockNeeds,serveFood,consumptionPlan,freeQ,toolWork,type ToolPurpose} from "./resourceNeeds";
import {emptyInventoryV2} from "./inventoryV2";
import {batchOf} from "./resourceEvents";
import {runRecipe,recipeForecast,RECIPE_BY_ID,type WorkMode,type WorkContext,type RecipeDef} from "./resourceRecipes";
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
 needs?:readonly {priority:"heat"|"materials"|"service"|"optional";ids:readonly string[];q:number;alreadyQueued?:number;servicePoints?:number}[];
 regularSurplusMinor?:number;regularDays?:number;
}
export interface DayOptions {day:number;season:0|1|2|3;hubs:Readonly<Record<string,Hub>>;updateCells:UpdateCells;
 diplomacy?:readonly {terms:TreatyTerms;shortageCovered:number;surplusSold:number}[];
 disputes?:readonly {town:string;claimant:string;support:number}[]}
export type NationRole=Hub["role"];
// Run on a virgin canonical world only. This is a declared INITIAL endowment, not daily replenishment.
export function initialAggregateEndowment(n:Extract<MarketWorld["settlements"][string],{mode:"aggregate"}>,kind:NationRole){
 const days=kind==="supplies"?9:kind==="workshop"?3:6,food=consumptionPlan(n).foodQ,parts=kind==="workshop"?5:1;
 const a=initialIndustry(n.population,kind),fieldTools=Math.ceil(a.fieldCrew*(kind==="independent"?.75:1));
 return {asset:a,town:{...n,batches:[batchOf("food.grain",Math.max(1,food*days)),batchOf("raw.logs",Math.max(1,n.population*100*parts)),
  ...(fieldTools?[batchOf("gear.tool.field.simple",fieldTools)]:[]),...(a.joiners?[batchOf("gear.tool.workshop.simple",a.joiners),batchOf("raw.stone",Math.max(1,n.population*10))]:[])]}};
}
export function equipInitialMarkets(w:MarketWorld,role:(id:string)=>NationRole):MarketWorld {
 if(w.day||w.playerSettlementId||w.market.endowed)throw new Error("Initial economy already started");
 const settlements={...w.settlements},assets={...w.market.assets};
 for(const n of Object.values(settlements)){if(n.mode!=="aggregate"||n.batches.length)throw new Error("Expected empty aggregate");
  const initial=initialAggregateEndowment(n,role(n.id));
  assets[n.id]=initial.asset;settlements[n.id]=initial.town;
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
  const service=g.servicePoints!==undefined&&uint(g.servicePoints),have=observed.reduce((n,b)=>n+(g.ids.includes(b.itemId)?service?b.serviceRemaining??0:b.q:0),0);
  const target=service?g.servicePoints!:Math.max(0,g.q-(g.alreadyQueued??0)),shortage=Math.max(0,target-have);
  // One shared service basket. A worn item is not mistaken for one new full-service tool.
  const unit=service?Math.max(1,fullService(g.ids[0]??"")):1;
  needs.push({priority:priority[g.priority],ids:g.ids,shortage:Math.ceil(shortage/unit)});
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
  if(g.servicePoints!==undefined&&uint(g.servicePoints)){
   // Do not export the communal tools needed for the immediate crew shift before promised replacements actually arrive.
   const have=stock.reduce((n,b)=>n+(g.ids.includes(b.itemId)?b.serviceRemaining??0:0),0),excess=Math.max(0,have-g.servicePoints);
   const wear=batch.serviceRemaining??0;
   surplus=Math.min(surplus,wear?Number(BigInt(Math.min(wear,excess))*BigInt(batch.q)/BigInt(wear)):0);
  }else{
   const reserve=Math.max(0,g.q-(g.alreadyQueued??0)-sum(incoming,g.ids));
   surplus=Math.min(surplus,Math.max(0,sum(stock,g.ids)-reserve));
  }
 }
 return surplus;
}
function aiPort(ctx:MarketContext,id:string,o:DayOptions):Port{
 const needs=demandFor(ctx,id,o.hubs[id],o.season);
 return {...ctx.ports[id],demand:k=>Math.max(0,...needs.filter(n=>n.ids.includes(k.itemId)).map(n=>n.shortage))};
}
// Fast exact eligibility bound for the four standard aggregate hand recipes: all inputs
// are disjoint, no seasonal multiplier or machine, and each cycle consumes known whole quanta.
// B still authoritatively runs the recipe; nonstandard work uses B's full forecast.
function eligibleCrewHours(work:WorkContext,recipe:RecipeDef,amount:number,carry:number){
 // The fast branch must not spend any tool service on locked or otherwise ineligible work.
 if(recipe.era>work.era||recipe.unlock&&!work.techs.includes(recipe.unlock)||recipe.role!==work.role)return 0;
 const ids=recipe.inputs.flatMap(x=>x.ids);
 const simple=(!work.mode||work.mode==="hand")&&recipe.mode==="hand"&&!recipe.seasonal&&(!work.quality||work.quality==="normal")&&
  work.stores.length===1&&Object.keys(work.state.reservations).length===0&&recipe.inputs.every(x=>x.ids.length===1)&&
  new Set(ids).size===ids.length&&recipe.outputs.length===1&&["grain","cut","saw","make.gear.tool.field.simple","make.gear.tool.workshop.simple"].includes(recipe.id);
 if(!simple){const f=recipeForecast(work,recipe);return Math.max(0,Math.min(amount,f.laborSpent+f.carryHours-carry));}
 const store=work.stores[0],stock=work.state.owners[store]??[],cap=work.capacity??(()=>Infinity);
 const source=recipe.site?work.sourceCycles?.[recipe.site]:Infinity;if(recipe.site&&(!uint(source)||source===0))return 0;
 let cycles=source??0;
 const occupancy=new Map<string,number>(),delta=new Map<string,number>();
 const volume=(id:string,q:number)=>{const d=ITEM_REGISTRY[id];return q*d.capacityPerUnit/d.quantaPerUnit;};
 const add=(m:Map<string,number>,id:string,q:number)=>{const g=ITEM_REGISTRY[id].capacityGroup;m.set(g,(m.get(g)??0)+volume(id,q));};
 for(const b of stock)add(occupancy,b.itemId,b.q);
 for(const i of recipe.inputs){cycles=Math.min(cycles,Math.floor(stock.reduce((n,b)=>n+(i.ids.includes(b.itemId)?b.q:0),0)/i.q));add(delta,i.ids[0],-i.q);}
 for(const o of recipe.outputs)add(delta,o.itemId,o.q);
 for(const [g,d] of delta)if(d>0)cycles=Math.min(cycles,Math.max(0,Math.floor((cap(store,g)-(occupancy.get(g)??0))/d+1e-8)));
 return Math.max(0,Math.min(amount,cycles*recipe.laborHours-carry));
}
// Find the least actually staffed centihours that can finish viable work at B's real tool
// rates, not assuming every raw shift hour gives one effective hour. All trial wear is detached;
// only one authoritative B result is committed. A 50% uncovered shift may use twice the raw
// time, but no more than its staffed allocation; a faster specialist never wastes service.
function aggregateToolHours(work:WorkContext,recipe:RecipeDef,amount:number,carry:number,purpose:ToolPurpose,publicTools:ReturnType<typeof emptyInventoryV2>){
 const limit=Math.floor(amount*100);if(limit<=0||recipe.era>work.era||recipe.unlock&&!work.techs.includes(recipe.unlock))return 0;
 const probe=(service:number)=>{
  const state:ItemLedgerState={owners:{...work.state.owners},reservations:work.state.reservations};
  return {state,service,...toolWork(state,work.stores,publicTools,1,purpose,service)};
 };
 const full=probe(limit),target=eligibleCrewHours({...work,hours:full.effectiveHours},recipe,full.effectiveHours,carry);
 if(target<=0)return 0;
 const publish=(p:ReturnType<typeof probe>)=>{work.state.owners=p.state.owners;return p.effectiveHours;};
 if(full.effectiveHours<=target+1e-9)return publish(full);
 let lo=1,hi=limit,best=full;
 const guess=Math.max(1,Math.min(limit-1,Math.ceil(limit*target/full.effectiveHours-1e-8)));
 const fitted=probe(guess);
 if(fitted.effectiveHours+1e-9>=target){
  // Every centihour contributes at least half a centihour of effective work.
  if(fitted.effectiveHours-target<.005-1e-9)return publish(fitted);
  best=fitted;hi=guess;
 }else lo=guess+1;
 while(lo<hi){const mid=lo+Math.floor((hi-lo)/2),p=probe(mid);
  if(p.effectiveHours+1e-9>=target){best=p;hi=mid;}else lo=mid+1;
 }
 return publish(best.service===lo?best:probe(lo));
}
const MAX_AGGREGATE_POP=12_000;
const LOGS_PER_RESIDENT_Q=3500; // 3.5 m3 of timber per new resident's share of housing & civic growth
function settlementHash(id:string):number{
 let h=2166136261;
 for(let i=0;i<id.length;i++)h=Math.imul(h^id.charCodeAt(i),16777619)>>>0;
 return h;
}
function minOrdinalPop(inv?:InventoryV2):number{
 let max=0;
 if(inv)for(const [page,rows] of Object.entries(inv.pages)){
  const base=Number(page)*256;
  for(const slot of Object.keys(rows))max=Math.max(max,base+Number(slot));
 }
 return Math.max(14,max);
}
function produceAggregate(w:MarketWorld,id:string,h:Hub|undefined,o:DayOptions,capacity?:OwnerCapacity){
 const n=w.settlements[id];if(n.mode!=="aggregate")return w;
 const store=marketStore(id),state:ItemLedgerState={owners:{[store]:n.batches},reservations:{}};
 const sources={...h?.sourceCycles},budget=Math.min((n.population*8),h?.hours??0);let hours=Number.isFinite(budget)?Math.max(0,budget):0;
 let machine=h?.machineService??0,power=h?.power??0;
 const carry={...w.market.workCarry},publicTools=emptyInventoryV2();
 for(const job of (h?.works??[]).slice(0,12)){
  const recipe=RECIPE_BY_ID.get(job.recipeId);if(!recipe||!recipe.outputs.length||!Number.isFinite(job.hours)||job.hours<=0||hours<=0)continue;
  const key=id+"/"+recipe.id+"/normal",amount=Math.min(job.hours,hours),prev=carry[key]??0;
  const work:WorkContext={state,stores:[store],capacity,era:n.eraId,techs:h?.techs??[],role:recipe.role,season:o.season,hours:amount,mode:job.mode,
   carryHours:prev,sourceCycles:sources,machineService:machine,powerAvailable:power};
  const purpose:ToolPurpose|undefined=recipe.role==="harvest"?"field":recipe.role==="saw"||recipe.role==="smith"?"workshop":undefined;
  if(purpose)work.hours=aggregateToolHours(work,recipe,amount,prev,purpose,publicTools);
  const r=runRecipe(work,recipe);
  // A staffed work interval cannot be spent twice; carry is scoped to this work/recipe.
  hours-=amount;machine-=r.machineWear;power-=r.powerUsed;
  if(r.carryHours)carry[key]=r.carryHours;else delete carry[key];
  if(recipe.site)sources[recipe.site]=Math.max(0,(sources[recipe.site]??0)-r.cycles);
 }
 const plan=consumptionPlan(n),served=serveFood(state,[store],plan.foodQ);
 let population=n.population,eraId:EraId=n.eraId,assets=w.market.assets;
 const asset=own(w.market.assets,id);
 // Realistic urban development on a staggered 4-day cadence once past day 1:
 // prosperous, well-fed settlements spend real timber to construct housing, grow population,
 // expand plots/workshops/carts and advance eras; prolonged starvation shrinks population.
 if(asset&&o.day>=2&&((o.day+settlementHash(id)%4)%4===0)){
  const rows=state.owners[store]??[];
  const fedShare=plan.foodQ>0?served.servedQ/plan.foodQ:1;
  const foodLeft=rows.reduce((sum,b)=>sum+(plan.accepted.includes(b.itemId)?b.q:0),0);
  const foodDays=plan.foodQ>0?foodLeft/plan.foodQ:10;
  if(h?.works?.length&&fedShare>=0.99&&foodDays>=4.5&&population<MAX_AGGREGATE_POP){
   const logsTotal=rows.reduce((sum,b)=>sum+(b.itemId==="raw.logs"?b.q:0),0);
   const reserve=Math.min(logsTotal,population*50);
   const spendable=Math.max(0,logsTotal-reserve);
   const want=Math.max(1,Math.min(12,Math.round(population*0.015)));
   const built=Math.min(want,MAX_AGGREGATE_POP-population,Math.floor(spendable/LOGS_PER_RESIDENT_Q));
   if(built>0){
    const ledger=createItemLedger(state,ITEM_REGISTRY,capacity);
    let left=built*LOGS_PER_RESIDENT_Q;
    for(const b of [...(state.owners[store]??[])]){
     if(b.itemId!=="raw.logs"||!left)continue;
     const take=Math.min(b.q,left);
     if(take>0&&ledger.consume({owner:store,...b},take))left-=take;
    }
    const spent=built*LOGS_PER_RESIDENT_Q-left,added=Math.floor(spent/LOGS_PER_RESIDENT_Q);
    if(added>0){
     population+=added;
     const target=initialIndustry(population,h.role);
     const nextJoiners=Math.max(asset.joiners,target.joiners,population>=220?Math.floor((population-180)/80):0);
     const nextAsset={
      plots:Math.max(asset.plots,Math.min(target.plots,asset.plots+Math.max(1,Math.ceil(added*1.2)))),
      fieldCrew:Math.max(asset.fieldCrew,target.fieldCrew),
      joiners:nextJoiners,
      carts:Math.max(asset.carts,target.carts),
     };
     if(nextAsset.plots!==asset.plots||nextAsset.fieldCrew!==asset.fieldCrew||nextAsset.joiners!==asset.joiners||nextAsset.carts!==asset.carts){
      assets={...w.market.assets,[id]:nextAsset};
     }
     if(eraId===1&&population>=100&&o.day>=20&&nextAsset.plots>=80)eraId=2;
     else if(eraId===2&&population>=500&&o.day>=48&&nextAsset.joiners>=2)eraId=3;
    }
   }
  }else if(fedShare<0.5&&foodLeft===0){
   const floor=minOrdinalPop(n.inventory);
   if(population>floor){
    const lost=Math.max(1,Math.min(8,Math.round(population*0.01)));
    population=Math.max(floor,population-lost);
   }
  }
 }
 return {...w,settlements:{...w.settlements,[id]:{...n,population,eraId,batches:state.owners[store]??[]}},market:{...w.market,assets,workCarry:carry}};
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
   const service=g.servicePoints!==undefined&&uint(g.servicePoints),stock=(v:Batch[])=>v.reduce((n,b)=>n+(eligible.has(b.itemId)?service?b.serviceRemaining??0:b.q:0),0),q=service?g.servicePoints!:Math.max(0,g.q-(g.alreadyQueued??0));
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
 if(Object.keys(next.world.factions).length===0)return next;
 // The player's decision is a separate command. These worker-authored candidates do not embody consent.
 for(const d of [...o.diplomacy??[],...proposals].slice(0,8))next={...next,world:offerTreaty(next.world,d.terms,d)??next.world};
 for(const d of (o.disputes??[]).slice(0,4))next={...next,world:openDispute(next.world,d.town,d.claimant,d.support)??next.world};
 return {...next,world:advancePolitics(next.world,o.updateCells,pressure)};
}
