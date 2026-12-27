import type { EraId } from "./epochDefs";
import type { Batch, ItemLedgerState, QualityId } from "./itemTypes";
import { createItemLedger, emptyItemLedger, uint } from "./itemLedger";
import { emptyInventoryV2 } from "./inventoryV2";
import { ITEM_REGISTRY } from "./goods";
import { applyResourceEvent, batchOf, creditAvailable, takeAvailable, townAccess, type TownSpace, type ResourceAccess } from "./resourceEvents";
import { serveFood, spoilFoodDay, consumptionPlan, type DemandPopulation } from "./resourceNeeds";
import { runRecipe, RECIPE_BY_ID, MIXED_FIBRE_Q, type WorkMode, type RecipeDef, type RecipeResult } from "./resourceRecipes";
import { FIELD } from "./fields";
import { BUILDINGS, FOUNDING_STOCK, allowsRecipe, isFarm, type Materials } from "./buildings";
import { lotFront } from "./people";
import type { LocalResourceState } from "./worldTypes";
import type { WeatherState } from "./weather";
import type { Building } from "./types";
import { storePoints } from "./storage";

export interface WorkplaceResourceState {recipe:string;quality:QualityId;mode:WorkMode;carryHours:number}
export interface ResourceTownEconomy {
  version:1;issue?:{day:number;used:number};work:Record<string,WorkplaceResourceState>;machineHours:Record<string,number>;power:{interval:number;remaining:number;suppliedBy:Record<string,number>};
  activity:{deliveries:number;manufactured:number;mechanized:number;generated:number;books:number;care:number;farmBoost:number};rotCarry:Record<string,number>;serviceCarry:Record<string,number>;eraStreak:{lastDay:number;days:number};lastDay:number;
}
export function emptyResourceEconomy():ResourceTownEconomy{return {version:1,work:{},machineHours:{},power:{interval:-1,remaining:0,suppliedBy:{}},activity:{deliveries:0,manufactured:0,mechanized:0,generated:0,books:0,care:0,farmBoost:0},rotCarry:{},serviceCarry:{},eraStreak:{lastDay:-1,days:0},lastDay:-1};}
export type ResourceTown=LocalResourceState&{economy:ResourceTownEconomy};
export function foundResourceEconomy(settlementId:string,town:TownSpace):ResourceTown {
  const local:ResourceTown={settlementId,gameMinutes:0,ledger:emptyItemLedger(),inventory:emptyInventoryV2(),economy:emptyResourceEconomy()};
  const a=townAccess(settlementId,local.ledger,town);
  // Same baseline portions and durable units as V4, not a conversion of anyone's previous save.
  const lots:([string,number])[]=[["food.grain",FOUNDING_STOCK.food*800],["food.preserved",FOUNDING_STOCK.food*200],
    ["raw.logs",FOUNDING_STOCK.logs*1000],["mat.planks",FOUNDING_STOCK.planks*1000],["raw.stone",FOUNDING_STOCK.stone*1000],
    ["gear.clothing.shirt",FOUNDING_STOCK.clothes],["goods.dishes",FOUNDING_STOCK.dishes],["goods.furnishings",FOUNDING_STOCK.furniture],
    ["gear.tool.field.simple",5],["gear.tool.workshop.simple",FOUNDING_STOCK.tools-5]];
  if(!applyResourceEvent(a,lots.map(([id,q])=>({kind:"credit",batch:batchOf(id,q)}))).ok)throw new Error("Founding supplies do not fit");
  return local;
}
// The saved fibre order is shared by several workplaces. Its source and season follow the plot.
export function workplaceRecipe(b:Building,r:RecipeDef):RecipeDef {
  if(isFarm(b.template)&&(r.site==="harvest"||r.id==="fibre"))
    return {...r,site:"harvest",role:"harvest",laborHours:1/FIELD.reapKgHour};
  if(r.id!=="fibre")return r;
  const crop=RECIPE_BY_ID.get(BUILDINGS[b.template]?.resourceRecipes?.[0]??"");
  return crop?{...r,seasonal:crop.seasonal,unlock:crop.unlock}:r;
}
export function workplaceAllows(b:Building,recipe:string){return b.state==="active"&&allowsRecipe(b.template,recipe);}
export function setupWork(e:ResourceTownEconomy,b:Building,recipe:string,quality:QualityId="normal",mode:WorkMode="hand"){
  if(!RECIPE_BY_ID.has(recipe)||!workplaceAllows(b,recipe))return false;
  const old=e.work[b.id];if(old?.recipe===recipe&&old.quality===quality&&old.mode===mode)return true;
  e.work[b.id]={recipe,quality,mode,carryHours:0};return true;
}
export interface WorkEvidence {era:EraId;techs:readonly string[];season:0|1|2|3;hours:number;sourceCycles?:Readonly<Record<string,number>>;interval:number}
const installedOwner=(s:ResourceTown,id:number)=>s.settlementId+"/installed/"+id;
export function installMachine(s:ResourceTown,town:TownSpace,b:Building,era:EraId){
  if(era<4||b.state!=="active"||!BUILDINGS[b.template]?.resourceRecipes?.length||Object.hasOwn(s.economy.machineHours,b.id))return false;
  const a=townAccess(s.settlementId,s.ledger,town,lotFront(b)),owner=installedOwner(s,b.id);
  const l=createItemLedger(s.ledger,ITEM_REGISTRY,(o,g)=>o===owner?10:a.capacity(o,g));
  for(const src of a.stores)if(l.transfer({owner:src.owner,itemId:"goods.factoryEquipment"},owner,1)){s.economy.machineHours[b.id]=100;return true;}return false;
}
export function wireMachine(s:ResourceTown,town:TownSpace,b:Building,era:EraId){
  if(era<5||b.state!=="active"||s.economy.machineHours[b.id]===undefined)return false;
  const owner=installedOwner(s,b.id);if(s.ledger.owners[owner]?.some(x=>x.itemId==="mat.electricalGoods"))return false;
  const a=townAccess(s.settlementId,s.ledger,town,lotFront(b)),l=createItemLedger(s.ledger,ITEM_REGISTRY,(o,g)=>o===owner?11:a.capacity(o,g));
  return a.stores.some(p=>l.transfer({owner:p.owner,itemId:"mat.electricalGoods"},owner,1));
}
export function serviceMachine(s:ResourceTown,town:TownSpace,b:Building){
  const n=s.economy.machineHours[b.id];if(n===undefined||n>=100)return false;
  const a=townAccess(s.settlementId,s.ledger,town,lotFront(b));if(!applyResourceEvent(a,[{kind:"debit",ids:["mat.machineParts"],q:1}]).ok)return false;
  s.economy.machineHours[b.id]=Math.min(100,n+60);return true;
}
export function workResourceTown(s:ResourceTown,town:TownSpace,b:Building,c:WorkEvidence):RecipeResult|null {
  const station=s.economy.work[b.id];if(!station||!workplaceAllows(b,station.recipe))return null;
  const r=workplaceRecipe(b,RECIPE_BY_ID.get(station.recipe)!);const a=townAccess(s.settlementId,s.ledger,town,lotFront(b)),power=s.economy.power;
  const generator=r.site==="generator";
  if(generator&&c.interval>power.interval){power.interval=c.interval;power.remaining=0;power.suppliedBy={};}
  const installed=!!s.ledger.owners[installedOwner(s,b.id)]?.some(x=>x.itemId==="mat.electricalGoods");
  const sourceCycles=generator?{...c.sourceCycles,generator:c.interval===power.interval?Math.max(0,Math.min(s.economy.machineHours[b.id]??0,4-(power.suppliedBy[b.id]??0))):0}:c.sourceCycles;
  const result=runRecipe({...c,sourceCycles,state:s.ledger,stores:a.stores.map(s=>s.owner),haulMetres:Object.fromEntries(a.stores.map(s=>[s.owner,s.metres])),
    capacity:a.capacity,role:r.role,carryHours:station.carryHours,quality:station.quality,mode:generator?"hand":station.mode,
    machineService:s.economy.machineHours[b.id]??0,powerAvailable:installed&&c.interval===power.interval?power.remaining:0},r);
  if(generator&&result.cycles){const made=result.cycles;power.remaining+=4*made;power.suppliedBy[b.id]=(power.suppliedBy[b.id]??0)+made;s.economy.machineHours[b.id]-=made;s.economy.activity.generated+=made;}
  if(result.cycles){s.economy.activity.deliveries++;if(result.mode==="manufacture")s.economy.activity.manufactured++;if(result.mode==="mechanical"||result.mode==="electric")s.economy.activity.mechanized++;}
  station.carryHours=result.carryHours;if(result.machineWear)s.economy.machineHours[b.id]-=result.machineWear;if(result.powerUsed)power.remaining-=result.powerUsed;return result;
}
// Field progress measures the whole crop. Only rejected grain spoils as food.
// Carry sub-gram portions between simulation ticks and manual harvesting sessions.
export function landFieldCrop(t:ResourceTown,a:ResourceAccess,b:Building|undefined,kg:number) {
  const id=b?.id??0,recipe=t.economy.work[id]?.recipe??(b?BUILDINGS[b.template].resourceRecipes?.[0]:"grain");
  const carry=t.economy.serviceCarry,key="crop/"+id;
  const mass=kg*1000+(carry[key]??0),q=Math.floor(mass+1e-8);
  carry[key]=Math.max(0,mass-q);
  let fibre=recipe==="fibre"?q:0;
  if(recipe==="grainMixed"){
    const rem="fibre/"+id,share=q*MIXED_FIBRE_Q/1000+(carry[rem]??0);
    fibre=Math.floor(share+1e-8);
    carry[rem]=Math.max(0,share-fibre);
  }
  const grain=q-fibre;
  const foodQ=grain?creditAvailable(a,batchOf("food.grain",grain)):0;
  const fibreQ=fibre?creditAvailable(a,batchOf("raw.fibre",fibre)):0;
  return {foodQ,fibreQ,rot:(grain-foodQ)/1000};
}
// Net landed kg from the real field/hunting methods, already paid for: do not schedule the generic grain/hunt recipe too.
// Successful ecology events are the only source; store carries cannot re-trigger a delivery.
export function receiveHarvest(a:ResourceAccess,kg:number,kind:"grain"|"produce"|"hunt"){
  if(!Number.isFinite(kg)||kg<=0||!uint(Math.round(kg*1000)))return {foodQ:0,hidesQ:0};
  const q=Math.round(kg*1000);if(!q)return {foodQ:0,hidesQ:0};
  const foodQ=creditAvailable(a,batchOf(kind==="hunt"?"food.meat":kind==="grain"?"food.grain":"food.produce",q));
  const hides=Math.floor(q/10);return {foodQ,hidesQ:kind==="hunt"&&hides?creditAvailable(a,batchOf("raw.hides",hides)):0};
}
export function payPhysicalMaterials(a:ResourceAccess,m:Materials,preview=false){
  if(![m.logs,m.planks,m.stone].every(n=>Number.isFinite(n)&&n>=0))return {ok:false,haulHours:0,missing:"quantity",changes:[]};
  return applyResourceEvent(a,[["raw.logs",m.logs],["mat.planks",m.planks],["raw.stone",m.stone]].map(([id,n])=>({kind:"debit",ids:[String(id)],q:Math.ceil(Number(n)*1000-1e-10)})),preview);
}
// Demand expressed as actual service/use requests, not a mandatory per-item resident levy.
export const SERVICE_INPUTS=Object.freeze({
  school:{ids:["goods.paperBooks"],q:1},care:{ids:["goods.medicalSupplies"],q:1},
  dining:{ids:["goods.dishes","goods.massHousehold"],q:1},home:{ids:["goods.furnishings","goods.massHousehold"],q:1},
  window:{ids:["mat.glass"],q:1000},civicWorks:{ids:["mat.cement","mat.brick","raw.stone"],q:100},
  machinery:{ids:["mat.machineParts"],q:1},grid:{ids:["mat.electricalGoods"],q:1},farm:{ids:["goods.farmSupplies"],q:1}
});
export function consumeService(a:ResourceAccess,type:keyof typeof SERVICE_INPUTS,count=1){
  const need=SERVICE_INPUTS[type];if(!uint(count)||!count)return false;
  return applyResourceEvent(a,[{kind:"debit",ids:need.ids,q:need.q*count}]).ok;
}
export function heatBuildings(a:ResourceAccess,requiredWoodQ:number){
  if(!uint(requiredWoodQ)||!requiredWoodQ)return 1;
  const wood=takeAvailable(a,["raw.logs"],requiredWoodQ),coal=takeAvailable(a,["raw.coal"],Math.floor((requiredWoodQ-wood)/4));
  return Math.min(1,(wood+4*coal)/requiredWoodQ);
}
export function dailyResourceTown(s:ResourceTown,town:TownSpace,d:DemandPopulation&{day:number;weather:WeatherState;heatWoodQ:number}){
  if(!uint(d.day)||d.day<=s.economy.lastDay)return null;s.economy.lastDay=d.day;
  const a=townAccess(s.settlementId,s.ledger,town);let spoiledQ=0;
  for(const p of storePoints(town.buildings)){const b=town.buildings[p.id],keeps=b&&BUILDINGS[b.template]?.keeps;
    spoiledQ+=spoilFoodDay(s.ledger,s.settlementId+"/store/"+p.id,d.weather,keeps==="cool"?"cool":keeps==="dry"?"dry":"open",s.economy.rotCarry);
  }
  const foodQ=consumptionPlan(d).foodQ,food=serveFood(s.ledger,a.stores.map(x=>x.owner),foodQ),heatShare=heatBuildings(a,d.heatWoodQ);
  return {...food,foodQ,spoiledQ,heatShare,fedShare:foodQ?food.servedQ/foodQ:1};
}
export function availableBatches(state:ItemLedgerState,owners:readonly string[]):readonly Batch[]{return [...new Set(owners)].flatMap(o=>state.owners[o]??[]);}


/** Pre-demolition hook. No silent loss, magic repair or ghost owner: if destination capacity/active reservations
 * block evacuation the caller must keep the site and let the player clear the obstruction. */
export function evacuateResourceSite(s:ResourceTown,town:TownSpace,b:Building){
  const access=townAccess(s.settlementId,s.ledger,town,lotFront(b)),store=s.settlementId+"/store/"+b.id,machine=installedOwner(s,b.id);
  const stores=access.stores.filter(x=>x.owner!==store),ids=new Set([...stores.map(x=>x.owner),store,machine]);
  const state:ItemLedgerState={owners:{},reservations:s.ledger.reservations};
  for(const id of ids)if(s.ledger.owners[id])state.owners[id]=s.ledger.owners[id];
  const l=createItemLedger(state,ITEM_REGISTRY),credits:Batch[]=[];
  for(const source of [store,machine])for(const batch of l.read(source)){
    if(!l.consume({owner:source,...batch},batch.q))return false;
    if(source===machine&&batch.itemId==="goods.factoryEquipment"){
      // Installation is dismantled. Salvage at most two of the three original parts; no new machine lifecycle.
      const q=Math.floor(2*Math.min(100,s.economy.machineHours[b.id]??0)/100);if(q)credits.push(batchOf("mat.machineParts",q));
    }else credits.push(batch);
  }
  if(!applyResourceEvent({...access,state,stores},credits.map(batch=>({kind:"credit",batch}))).ok)return false;
  for(const id of ids){if(state.owners[id]?.length)s.ledger.owners[id]=state.owners[id];else delete s.ledger.owners[id];}
  delete s.economy.machineHours[b.id];delete s.economy.work[b.id];
  const power=s.economy.power,n=power.suppliedBy[b.id]??0;
  if(n){power.remaining=Math.max(0,power.remaining-4*n);delete power.suppliedBy[b.id];}
  delete s.economy.serviceCarry["tools/"+b.id];for(const k of Object.keys(s.economy.rotCarry))if(k.startsWith(store+"/"))delete s.economy.rotCarry[k];
  return true;
}

