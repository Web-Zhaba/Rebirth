import { CANON_NODES, INDEPENDENT_NODES, INITIAL_RELATIONS } from "./worldCanon";
import { applyFoundingGeography, canonIdentity, canonRoster, canonicalRegion, makeWorld, validWorldIdentities, worldSummary, type WorkerSiteSurvey } from "./worldSeed";
import { commitCharter, prepareMarketWorld, tradeAccount, type MarketWorld } from "./marketDomain";
import { equipInitialMarkets } from "./worldEconomy";
import { validateMarketWorld } from "./worldMarketValidation";
import { type SaveV5Policy, parseSaveV5 } from "./saveV5";
import type { FoundRequest, LocalResourceState, SaveV5 } from "./worldTypes";
import { parseCity, isNum } from "./saveChecks";
import { parseRoads, parseZones, parseBuildings, parsePeople } from "./save";
import { savedRegion } from "./saveMigrations";
import { rec, createItemLedger, uint } from "./itemLedger";
import { ITEM_REGISTRY } from "./goods";
import { foundResourceEconomy, type ResourceTown } from "./resourceTown";
import { validResourceEconomy } from "./resourceValidation";
import { validResourceProgress } from "./resourceProgress";
import { isStyleStamp } from "./cultureStamp";
import { emptyGrowth, seedOf } from "./growth";
import { emptyRoads } from "./roads";
import { emptyZones } from "./zones";
import { displayStock, siteAccess } from "./resourceLocal";
import { storePoints } from "./storage";
import type { City, SimState, RoadHouses, Stock } from "./types";
import type { Region } from "./region";
import type { WeatherState } from "./weather";
import type { TownRead } from "./resourceRead";
import { consumptionPlan } from "./resourceNeeds";
import { dayOf } from "./time";

export type TownBody = Omit<SimState, "inventory" | "stock" | "stores" | "region" | "gameMinutes">;
export type ResourceTownSave = ResourceTown & {body:TownBody};
export interface ResourceTownDetail extends ResourceTownSave {revision:number}
export interface ResourceGameSave extends SaveV5 {
  sim:ResourceTownSave & {details?:Record<string,ResourceTownDetail>;regional?:Pick<Region,"links"|"networkVersion">};
  world:MarketWorld;
}
export interface DetailRuntime {town:SimState;resource:ResourceTown}
export interface ResourceRuntime {
  city:City;
  home:SimState;
  player:ResourceTown;
  world:MarketWorld;
  details:Record<string,DetailRuntime>;
  region?:Region;
  roadHouses?:RoadHouses[];
}
const roles=Object.fromEntries([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.role]));
export function initialResourceWorld():MarketWorld {
  return equipInitialMarkets(prepareMarketWorld(makeWorld(),INITIAL_RELATIONS),id=>roles[id]??"independent");
}
const zeroStock=():Stock=>({food:0,logs:0,planks:0,stone:0,dishes:0,furniture:0,clothes:0,tools:0});
function body(s:SimState):TownBody {
  const {stock:_stock,stores:_stores,inventory:_inv,region:_region,gameMinutes:_minutes,...rest}=s;
  return rest;
}
function resource(s:ResourceTownSave):ResourceTown {
  return {settlementId:s.settlementId,gameMinutes:s.gameMinutes,ledger:s.ledger,inventory:s.inventory,economy:s.economy};
}
function live(s:ResourceTownSave,now:number,region?:Region):DetailRuntime {
  const v=resource(s),town:SimState={...s.body,realTime:now,gameMinutes:s.gameMinutes,stock:zeroStock(),stores:{},...(region&&{region})};
  return {town:{...town,stock:displayStock(v,town)},resource:v};
}
function townBody(raw:unknown):raw is TownBody {
  if(!rec(raw)||!isNum(raw.realTime)||raw.realTime<=0||!uint(raw.rng)||raw.rng>0xffffffff)return false;
  const keys="realTime roads zones wildland wildlife wildlifeTaken combatAnimals wildlifeLoot wildlifeHealth wildlifeDefense wildlifePlayerStrike hunting forageUntil chronicle finds articles buildings clearings fieldPatches nextBuildingId rng incoming attraction coverage landValue summary levers progress weather gov history fp prod".split(" ");
  if(!Object.keys(raw).every(k=>["residents","households","nextPersonId","nextHouseholdId","events",...keys].includes(k)))return false;
  if(!rec(raw.roads)||!rec(raw.zones)||!rec(raw.buildings)||!rec(raw.residents)||!rec(raw.households)||!rec(raw.prod)||!rec(raw.weather)||!rec(raw.levers)||!rec(raw.finds)||!rec(raw.attraction)||!rec(raw.coverage)||!rec(raw.landValue)||!validResourceProgress(raw.progress))return false;
  if(!["clearings","fieldPatches","chronicle","articles","incoming","history","events"].every(k=>Array.isArray(raw[k])))return false;
  if(!parseRoads(raw.roads)||!parseZones(raw.zones))return false;
  const buildings=parseBuildings(raw.buildings,raw.nextBuildingId);if(!buildings)return false;
  const people=parsePeople(raw,buildings);if(!people)return false;
  for(const [id,b] of Object.entries(raw.buildings)){
    if(!rec(b)||typeof b.paid!=="boolean"||b.paid!==buildings[Number(id)]?.paid||b.level!==buildings[Number(id)]?.level)return false;
    if((b.styleId!==undefined||b.materialProfileId!==undefined)&&(!b.paid||!isStyleStamp(b)))return false;
  }
  for(const [id,h] of Object.entries(raw.households)){
    if(!rec(h)||h.home!==people.households[Number(id)]?.home)return false;
    if(h.shelter!==undefined&&(!rec(h.shelter)||!people.households[Number(id)]?.shelter))return false;
    if(rec(h.shelter)&&(h.shelter.styleId!==undefined||h.shelter.materialProfileId!==undefined)&&!isStyleStamp(h.shelter))return false;
  }
  return true;
}
function localBody(s:Readonly<Record<string,unknown>>):Record<string,unknown>|null{return rec(s.body)?s.body:null;}
function validLocal(s:Readonly<Record<string,unknown>>,w:Readonly<Record<string,unknown>>):boolean{
  const keys=["settlementId","gameMinutes","ledger","inventory","economy","body","details","regional","revision"];
  const b=s.body;
  if(Object.keys(s).some(k=>!keys.includes(k))||!townBody(b)||!rec(s.ledger)||!rec(w.settlements)||typeof s.settlementId!=="string")return false;
  const local=w.settlements[s.settlementId];if(!rec(local)||local.mode!=="localRef"||local.population!==Object.keys(b.residents).length||local.eraId!==b.progress.era||!isNum(s.gameMinutes)||!rec(s.economy))return false;
  if(s.economy.lastDay!==-1&&s.economy.lastDay!==dayOf(s.gameMinutes)||w.day!==dayOf(s.gameMinutes))return false;
  if(b.weather.site&&(b.weather.site.lng!==(local.lngLat as number[])[0]||b.weather.site.lat!==(local.lngLat as number[])[1]))return false;
  if(!validResourceEconomy(s.economy,s.ledger as unknown as ResourceTown["ledger"],s.settlementId,id=>Object.hasOwn(b.buildings,id)))return false;
  // No hidden legacy holdings in a nested regional record. Canonical identities
  // are rebuilt; only certified link geometry is retained in this payload.
  if(s.regional!==undefined){
    const r=s.regional;if(!rec(r)||Object.keys(r).some(k=>k!=="links"&&k!=="networkVersion")||r.networkVersion!==undefined&&r.networkVersion!==2)return false;
    const pos=local.lngLat as [number,number],origin={lng:pos[0],lat:pos[1],foundedAt:b.realTime};
    const canon=canonicalRegion(w as unknown as MarketWorld,origin);
    if(r.links!==undefined){const parsed=savedRegion({...canon,...r},origin);if(!parsed||!Array.isArray(r.links)||JSON.stringify(parsed.links)!==JSON.stringify(r.links))return false;}
  }
  return true;
}
export const resourceSavePolicy:SaveV5Policy={
  items:ITEM_REGISTRY,canon:canonIdentity,roster:canonRoster,
  localRef:(ref,id,s,w)=>{
    if(ref===s.settlementId&&id===s.settlementId)return true;
    return rec(s.details)&&rec(s.details[ref])&&s.details[ref].settlementId===id;
  },
  resident:(id,s)=>{const b=localBody(s);return !!b&&rec(b.residents)&&Object.hasOwn(b.residents,id);},
  owner:(id,s)=>{
    const b=localBody(s);if(!b||!rec(b.buildings)||typeof s.settlementId!=="string")return false;
    if(id===s.settlementId+"/service/estates")return true;
    const [settlement,kind,n,...rest]=id.split("/");if(rest.length||settlement!==s.settlementId||!/^\d+$/.test(n)||String(Number(n))!==n)return false;
    if(kind==="store")return storePoints(b.buildings as SimState["buildings"]).some(p=>String(p.id)===n);
    return kind==="installed"&&Object.hasOwn(b.buildings,n);
  },
  worldExtension:(w)=>validateMarketWorld(w as Record<string,unknown>)&&validWorldIdentities(w as unknown as MarketWorld),
  localExtension:validLocal,
};
function payload(t:SimState,v:ResourceTown):ResourceTownSave {
  return {...v,body:body(t)};
}
export function packResourceGame(r:ResourceRuntime):ResourceGameSave {
  const details:Record<string,ResourceTownDetail>={};
  for(const [ref,d] of Object.entries(r.details)){
    const n=r.world.settlements[d.resource.settlementId];if(!n||n.mode!=="localRef"||n.localRef!==ref)throw Error("Orphan local settlement");
    details[ref]={...payload(d.town,d.resource),revision:n.revision};
  }
  return {version:5,city:r.city,sim:{...payload(r.home,r.player),...(Object.keys(details).length&&{details}),
    ...(r.region&&{regional:{links:r.region.links,networkVersion:r.region.networkVersion}})},
    world:r.world,...(r.roadHouses?.length&&{roadHouses:r.roadHouses})};
}
export function restoreResourceGame(raw:unknown,now:number):ResourceRuntime|null {
  const parsed=parseSaveV5(raw,resourceSavePolicy) as ResourceGameSave|null;
  if(!parsed||!isNum(now)||now<=0)return null;
  const region={...canonicalRegion(parsed.world,parsed.city),...parsed.sim.regional};
  const p=live(parsed.sim,now,region),details:Record<string,DetailRuntime>={};
  for(const [ref,d] of Object.entries(parsed.sim.details??{}))details[ref]=live(d,now);
  return {city:parsed.city,home:p.town,player:p.resource,world:parsed.world,details,region,roadHouses:parsed.roadHouses};
}
export function createResourceGame(request:FoundRequest,now:number,survey:WorkerSiteSurvey|null,weather?:WeatherState):
  {ok:true;runtime:ResourceRuntime}|{ok:false;reason:string} {
  const city=parseCity({name:request?.name,lng:request?.lngLat?.[0],lat:request?.lngLat?.[1],foundedAt:now});
  if(!city)return {ok:false,reason:"bad-request"};
  const initial=initialResourceWorld(),claimed=applyFoundingGeography(initial,{...request,name:city.name,site:undefined},survey);
  if(!claimed.allowed)return {ok:false,reason:claimed.reason};
  const home:SimState={realTime:now,gameMinutes:0,roads:emptyRoads(),zones:emptyZones(),...emptyGrowth(seedOf(city.foundedAt)),...(weather&&{weather})};
  const world=commitCharter(initial,claimed.world);if(!world)return {ok:false,reason:"charter"};
  const p=foundResourceEconomy(world.playerSettlementId,home),n=world.settlements[p.settlementId];
  world.settlements={...world.settlements,[n.id]:{...n,population:Object.keys(home.residents).length}};
  const region=canonicalRegion(world,city);
  const runtime:ResourceRuntime={city,world,home:{...home,stock:displayStock(p,home),stores:{},inventory:undefined,region},player:p,region,details:{}};
  return parseSaveV5(packResourceGame(runtime),resourceSavePolicy)?{ok:true,runtime}:{ok:false,reason:"invalid-founding-state"};
}
export function resourceTownRead(r:ResourceRuntime):TownRead {
  const a=siteAccess(r.player,r.home),owners=a.stores.map(s=>s.owner),stock=createItemLedger(r.player.ledger,ITEM_REGISTRY,a.capacity).stockTotals(owners);
  const food=stock.rows.filter(b=>ITEM_REGISTRY[b.itemId].category==="food").reduce((n,b)=>n+b.q,0);
  const needs=consumptionPlan(r.world.settlements[r.player.settlementId]).foodQ;
  return {world:worldSummary(r.world),stock,treasuryMinor:r.world.money.balances[tradeAccount(r.player.settlementId)]??0,
    foodDays:needs?food/needs:null,incoming:Object.values(r.world.shipments).filter(j=>j.to===r.player.settlementId).flatMap(j=>j.cargo),era:r.home.progress.era};
}

