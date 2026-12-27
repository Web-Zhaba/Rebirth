import {validatedCheckpointTree} from "./saveGeometry";
import { CANON_NODES, INDEPENDENT_NODES, INITIAL_RELATIONS } from "./worldCanon";
import {refreshTerritory} from "./worldTerritory";
import { applyFoundingGeography, canonIdentity, canonRoster, canonicalRegion, makeWorld, makeIndependentWorld, includeIndependentCommunities, validWorldIdentities, worldSummary, type WorkerSiteSurvey } from "./worldSeed";
import { commitCharter, prepareMarketWorld, tradeAccount, householdAccount, moneySupply, type MarketWorld } from "./marketDomain";
import { equipInitialMarkets, initialAggregateEndowment } from "./worldEconomy";
import { regionalCommunityNodes, stageRegionalCommunities } from "./regionalCommunities";
import type { WorldSceneMarker } from "./region";
import { validateMarketWorld } from "./worldMarketValidation";
import { type SaveV5Policy, parseSaveV5 } from "./saveV5";
import type { FoundRequest, LocalResourceState, SaveV5 } from "./worldTypes";
import { parseCity, isNum } from "./saveChecks";
import { parseRoads, parseZones, parseBuildings, parsePeople, validFreshBodyExtras, parseFirstPerson } from "./save";
import { restoreCanonicalRegionGeometry,validAggregateCorridors,type CertifiedAggregateCorridor } from "./canonRegionSurvey";
import { verifiedMappedAggregateProof,type ApprovedMappedAggregateCorridor } from "./aggregateMappedProof";
import { rec, createItemLedger, emptyItemLedger, uint } from "./itemLedger";
import { ITEM_REGISTRY } from "./goods";
import { foundResourceEconomy, emptyResourceEconomy, type ResourceTown } from "./resourceTown";
import { validResourceEconomy } from "./resourceValidation";
import { validResourceProgress } from "./resourceProgress";
import { isStyleStamp } from "./cultureStamp";
import { emptyGrowth, seedOf } from "./growth";
import { emptyRoads } from "./roads";
import { emptyZones, regenerateCells } from "./zones";
import { decideNeighbor } from "./neighborLocal";
import { playerBuildPolicy, playerLandMask } from "./neighborCollision";
import { finishedStreets } from "./neighborDistrict";
import { DAY_MIN } from "./time";
import type { NeighborExpansion } from "./region";
import { displayStock, siteAccess } from "./resourceLocal";
import { isStore, storePoints } from "./storage";
import { savedDurability } from "./saveMigrations";
import { rebuilding } from "./maintenanceCost";
import type { City, SimState, RoadHouses, Stock } from "./types";
import type { Region } from "./region";
import type { WeatherState } from "./weather";
import type { TownRead, ResourceSummary } from "./resourceRead";
import { freeQ } from "./resourceNeeds";
import { foodPerDay } from "./people";
import { needsStats } from "./needs";
import { firmInbound } from "./shipmentLedger";
import type { Pair } from "./resourceRead";
import { dayOf } from "./time";
import { advanceMarketTick, resourceCaravanView, type ResourceCaravan } from "./resourceMarketRuntime";
import { promoteMarketTown, type DetailedMarket } from "./marketMaterialization";
import { applyResourceEvent } from "./resourceEvents";
import { step, tickMs, capGap, type Pace, BASE_TICK } from "./clock";
import { finishResourceConstruction } from "./resourceAdmin";
import { forkResourceTown } from "./resourceDraft";
import { isEraId } from "./epochDefs";
import { isFlagDesign } from "./heraldry";
import { seedStarterSettlement } from "./starterSettlement";
import type { SaveV4 } from "./types";

export type TownBody = Omit<SimState, "inventory" | "stock" | "stores" | "region" | "gameMinutes">;
const NO_FREIGHT:readonly ResourceCaravan[]=Object.freeze([]);
export type ResourceTownSave = ResourceTown & {body:TownBody};
export interface ResourceTownDetail extends ResourceTownSave {revision:number}
export interface ResourceGameSave extends SaveV5 {
  sim:ResourceTownSave & {details?:Record<string,ResourceTownDetail>;regional?:ResourceRegionalSave};
  world:MarketWorld;
}
export type ResourceRegionalSave=Pick<Region,"origin"|"homeTerminal"|"homeAccess"|"links"|"removedLinks"|"networkVersion">&{aggregateCorridors?:readonly CertifiedAggregateCorridor[];officialMappedCorridors?:readonly ApprovedMappedAggregateCorridor[];corridorCursor?:number;lastCorridorDay?:number};
export interface DetailRuntime {town:SimState;resource:ResourceTown}
export interface DetailFrontier {plan?:NeighborExpansion;surveyedStreets:number}
export interface ResourceRuntime {
  city:City;
  home:SimState;
  player:ResourceTown;
  world:MarketWorld;
  details:Record<string,DetailRuntime>;
  detailExpansions?:Record<string,DetailFrontier>;
  region?:Region;
  aggregateCorridors?:readonly CertifiedAggregateCorridor[];
  officialMappedCorridors?:readonly ApprovedMappedAggregateCorridor[];
  corridorCursor?:number;
  lastCorridorDay?:number;
  roadHouses?:RoadHouses[];
}
const roles=Object.fromEntries([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.role]));
export function initialResourceWorld(independent=true):MarketWorld {
  return equipInitialMarkets(prepareMarketWorld(independent?makeIndependentWorld():includeIndependentCommunities(makeWorld()),independent?[]:INITIAL_RELATIONS),id=>roles[id]??"independent");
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
  const v=resource(s),town:SimState={...s.body,realTime:now,gameMinutes:s.gameMinutes,stock:zeroStock(),stores:{},...(s.body.fp&&{fp:parseFirstPerson(s.body.fp,s.body.residents)}),...(region&&{region})};
  return {town:{...town,stock:displayStock(v,town)},resource:v};
}
// These parsers are invoked only for their validity here. The actual load
// parser and every unsealed external tree still receive the complete check.
const validCheckpointRoads=validatedCheckpointTree(v=>!!parseRoads(v));
const validCheckpointZones=validatedCheckpointTree(v=>!!parseZones(v));
function townBody(raw:unknown,minute:number):raw is TownBody {
  if(!rec(raw)||!isNum(raw.realTime)||raw.realTime<=0||!uint(raw.rng)||raw.rng>0xffffffff)return false;
  const keys="realTime roads zones wildland wildlife wildlifeTaken combatAnimals wildlifeLoot wildlifeHealth wildlifeDefense wildlifePlayerStrike hunting forageUntil chronicle finds articles buildings clearings fieldPatches nextBuildingId rng incoming attraction coverage landValue summary levers progress weather gov history fp prod".split(" ");
  if(!Object.keys(raw).every(k=>["residents","households","nextPersonId","nextHouseholdId","events",...keys].includes(k)))return false;
  if(!rec(raw.roads)||!rec(raw.zones)||!rec(raw.buildings)||!rec(raw.residents)||!rec(raw.households)||!rec(raw.prod)||!rec(raw.weather)||!rec(raw.levers)||!rec(raw.finds)||!rec(raw.attraction)||!rec(raw.coverage)||!rec(raw.landValue)||!validResourceProgress(raw.progress))return false;
  if(!["clearings","fieldPatches","chronicle","articles","incoming","history","events"].every(k=>Array.isArray(raw[k])))return false;
  if(!validCheckpointRoads(raw.roads)||!validCheckpointZones(raw.zones))return false;
  const buildings=parseBuildings(raw.buildings,raw.nextBuildingId);if(!buildings)return false;
  const people=parsePeople(raw,buildings);if(!people||people.events.length!==(raw.events as unknown[]).length||!validFreshBodyExtras(raw,minute,buildings,people.residents))return false;
  for(const [id,b] of Object.entries(raw.buildings)){
    if(!rec(b)||typeof b.paid!=="boolean"||b.paid!==buildings[Number(id)]?.paid||b.level!==buildings[Number(id)]?.level)return false;
    // The original paid shell keeps its stamp after fire. paid now refers to the new repair bill.
    if((b.styleId!==undefined||b.materialProfileId!==undefined)&&(!isStyleStamp(b)||!b.paid&&!rebuilding(buildings[Number(id)])))return false;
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
  if(Object.keys(s).some(k=>!keys.includes(k))||!uint(s.gameMinutes)||s.gameMinutes%BASE_TICK!==0||!townBody(b,s.gameMinutes)||!rec(s.ledger)||!rec(w.settlements)||typeof s.settlementId!=="string")return false;
  const local=w.settlements[s.settlementId];if(!rec(local)||local.mode!=="localRef"||local.population!==Object.keys(b.residents).length||local.eraId!==b.progress.era||!isNum(s.gameMinutes)||!rec(s.economy))return false;
  if(s.economy.lastDay!==dayOf(s.gameMinutes)&&!(dayOf(s.gameMinutes)===0&&s.economy.lastDay===-1)||w.day!==dayOf(s.gameMinutes))return false;
  if(b.weather.site&&(b.weather.site.lng!==(local.lngLat as number[])[0]||b.weather.site.lat!==(local.lngLat as number[])[1]))return false;
  if(!validResourceEconomy(s.economy,s.ledger as unknown as ResourceTown["ledger"],s.settlementId,id=>Object.hasOwn(b.buildings,id)))return false;
  // No hidden legacy holdings in a nested regional record. Canonical identities
  // are rebuilt; only certified link geometry is retained in this payload.
  if(s.regional!==undefined){
    const r=s.regional;if(!rec(r)||Object.keys(r).some(k=>!["origin","links","removedLinks","networkVersion","homeTerminal","homeAccess","aggregateCorridors","officialMappedCorridors","corridorCursor","lastCorridorDay"].includes(k)))return false;
    const pos=local.lngLat as [number,number],origin={lng:pos[0],lat:pos[1],foundedAt:b.realTime},world=w as unknown as MarketWorld;
    if(!restoreCanonicalRegionGeometry(world,origin,r))return false;
    if(r.aggregateCorridors!==undefined&&!validAggregateCorridors(world,r.aggregateCorridors))return false;
    if(r.officialMappedCorridors!==undefined){
      if(!Array.isArray(r.officialMappedCorridors)||r.officialMappedCorridors.length>128||
        !r.officialMappedCorridors.every(p=>verifiedMappedAggregateProof(world,p))||
        new Set(r.officialMappedCorridors.map(p=>p.id)).size!==r.officialMappedCorridors.length)return false;
    }
    if(r.corridorCursor!==undefined&&!uint(r.corridorCursor)||r.lastCorridorDay!==undefined&&(!uint(r.lastCorridorDay)||r.lastCorridorDay>Number(w.day)))return false;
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
    if(kind==="store"){
      if(storePoints(b.buildings as SimState["buildings"]).some(p=>String(p.id)===n))return true;
      // Retain goods behind a closed store's doors. Access, capacity and stock views still use active stores only.
      const site=(b.buildings as SimState["buildings"])[Number(n)];
      return !!site&&isStore(site)&&rebuilding(site)&&savedDurability(site.durability,site)!==undefined;
    }
    return kind==="installed"&&Object.hasOwn(b.buildings,n);
  },
  worldExtension:(w,s)=>validateMarketWorld(w as Record<string,unknown>)&&validWorldIdentities(w as unknown as MarketWorld)&&(!rec(s.details)||Object.values(s.details).every(d=>rec(d)&&d.gameMinutes===s.gameMinutes)),
  localExtension:validLocal,
};
/** Only neutral saves enter the release slot. Legacy validation above is needed to verify the untouched archive before conversion. */
export const independentSavePolicy:SaveV5Policy={...resourceSavePolicy,roster:(f,n,s)=>f.length===0&&canonRoster(f,n,s),
  worldExtension:(w,s)=>resourceSavePolicy.worldExtension!(w,s)&&rec(w.market)&&["relations","treaties","disputes","lastOffer"].every(k=>rec((w.market as Record<string,unknown>)[k])&&Object.keys((w.market as Record<string,Record<string,unknown>>)[k]).length===0)};

/** Convert a detached old V5, keeping all physical town payloads and in-flight cargo. Each former treasury belongs to its capital's independent market; locked cargo fees follow that same account. Original save storage is never written here. */
export function independentCopy(raw:unknown):ResourceGameSave|null {
  const verified=parseSaveV5(raw,resourceSavePolicy) as ResourceGameSave|null;
  if(!verified)return null;
  const parsed=structuredClone(verified);
  if(!Object.keys(parsed.world.factions).length)return parseSaveV5(parsed,independentSavePolicy) as ResourceGameSave|null;
  const w=parsed.world,balances={...w.money.balances},accounts:Record<string,string>={};
  for(const f of Object.values(w.factions)){
    const from=f.treasuryAccountId,to=tradeAccount(f.capitalId),amount=balances[from];
    if(!uint(amount)||!uint(balances[to])||!uint(balances[to]+amount))return null;
    accounts[from]=to;balances[to]+=amount;delete balances[from];
  }
  const household=householdAccount(w.playerSettlementId);if(!Object.hasOwn(balances,household))balances[household]=0;
  const money={...w.money,balances};if(moneySupply(money)!==moneySupply(w.money))return null;
  const settlements=Object.fromEntries(Object.entries(w.settlements).map(([id,n])=>[id,{...n,ownerId:null}]));
  const shipments=Object.fromEntries(Object.entries(w.shipments).map(([id,j])=>[id,{...j,feeAccount:accounts[j.feeAccount]??j.feeAccount}]));
  const copy={...parsed,world:{...w,factions:{},territory:{},settlements,shipments,money,market:{...w.market,relations:{},treaties:{},disputes:{},lastOffer:{}}}};
  return parseSaveV5(copy,independentSavePolicy) as ResourceGameSave|null;
}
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
    ...((r.region||r.officialMappedCorridors?.length)&&{regional:{origin:r.region?.origin??[r.city.lng,r.city.lat],links:r.region?.links,...(r.region?.removedLinks?.length&&{removedLinks:r.region.removedLinks}),networkVersion:r.region?.networkVersion,homeAccess:r.region?.homeAccess,homeTerminal:r.region?.homeTerminal,
      aggregateCorridors:r.aggregateCorridors,...(r.officialMappedCorridors&&{officialMappedCorridors:r.officialMappedCorridors}),corridorCursor:r.corridorCursor,lastCorridorDay:r.lastCorridorDay}})},
    world:r.world,...(r.roadHouses?.length&&{roadHouses:r.roadHouses})};
}
export function restoreResourceGame(raw:unknown,now:number):ResourceRuntime|null {
  const parsed=parseSaveV5(raw,resourceSavePolicy) as ResourceGameSave|null;
  if(!parsed||!isNum(now)||now<=0)return null;
  if(Object.keys(parsed.world.factions).length)parsed.world=refreshTerritory(parsed.world) as MarketWorld;
  const region=parsed.sim.regional?restoreCanonicalRegionGeometry(parsed.world,parsed.city,parsed.sim.regional):canonicalRegion(parsed.world,parsed.city);if(!region)return null;
  const p=live(parsed.sim,now,region),details:Record<string,DetailRuntime>={};
  for(const [ref,d] of Object.entries(parsed.sim.details??{}))details[ref]=live(d,now);
  return {city:parsed.city,home:p.town,player:p.resource,world:parsed.world,details,region,aggregateCorridors:parsed.sim.regional?.aggregateCorridors,officialMappedCorridors:parsed.sim.regional?.officialMappedCorridors,corridorCursor:parsed.sim.regional?.corridorCursor,lastCorridorDay:parsed.sim.regional?.lastCorridorDay,roadHouses:parsed.roadHouses};
}
type CreatedGame={ok:true;runtime:ResourceRuntime}|{ok:false;reason:string};
export function createResourceGame(request:FoundRequest,now:number,survey:WorkerSiteSurvey|null,weather?:WeatherState):CreatedGame {
  if(typeof request?.cultureId!=="string"||request.factionId!==undefined)return {ok:false,reason:"bad-request"};
  return createGame(request,now,survey,weather,true);
}
// Historical realm fixture/replay only, not linked to the Worker founding command.
export function createLegacyResourceGame(request:FoundRequest,now:number,survey:WorkerSiteSurvey|null,weather?:WeatherState):CreatedGame {
  return createGame(request,now,survey,weather,false);
}
function createGame(request:FoundRequest,now:number,survey:WorkerSiteSurvey|null,weather:WeatherState|undefined,independent:boolean):CreatedGame {
  if(request?.flag!==undefined&&!isFlagDesign(request.flag))return {ok:false,reason:"bad-request"};
  const city=parseCity({name:request?.name,lng:request?.lngLat?.[0],lat:request?.lngLat?.[1],foundedAt:now,...(request?.flag!==undefined&&{flag:request.flag})});
  if(!city)return {ok:false,reason:"bad-request"};
  const initial=initialResourceWorld(independent),claimed=applyFoundingGeography(initial,{...request,name:city.name,site:undefined},survey);
  if(!claimed.allowed)return {ok:false,reason:claimed.reason};
  let home:SimState={realTime:now,gameMinutes:0,roads:emptyRoads(),zones:emptyZones(),...emptyGrowth(seedOf(city.foundedAt)),...(weather&&{weather})};
  if(request.starter)home=seedStarterSettlement(home,claimed.cultureId,[city.lng,city.lat]);
  const world=commitCharter(initial,claimed.world);if(!world)return {ok:false,reason:"charter"};
  const p=foundResourceEconomy(world.playerSettlementId,home),n=world.settlements[p.settlementId];
  world.settlements={...world.settlements,[n.id]:{...n,population:Object.keys(home.residents).length}};
  const region=canonicalRegion(world,city);
  const runtime:ResourceRuntime={city,world,home:{...home,stock:displayStock(p,home),stores:{},inventory:undefined,region},player:p,region,details:{}};
  return parseSaveV5(packResourceGame(runtime),resourceSavePolicy)?{ok:true,runtime}:{ok:false,reason:"invalid-founding-state"};
}
function summaryFromFood(r:ResourceRuntime,foodQ:number):Pick<ResourceSummary,"foodDays"|"treasuryMinor">{
  const needs=foodPerDay(r.home.residents,r.home.gameMinutes,r.home.levers,r.home.weather)*1000;
  return {foodDays:needs?foodQ/needs:null,treasuryMinor:r.world.money.balances[tradeAccount(r.player.settlementId)]??0};
}
/** Native resource HUD: exact communal item totals, no world markers, routes or full batch/household projection. */
export function resourceTownSummary(r:ResourceRuntime):ResourceSummary{
  const ledger=r.player.ledger,prefix=r.player.settlementId+"/store/",owners=storePoints(r.home.buildings).map(p=>prefix+p.id);let food=0;
  for(const owner of owners)for(const b of ledger.owners[owner]??[])if(ITEM_REGISTRY[b.itemId].category==="food")food+=freeQ(ledger,owner,b);
  return {...summaryFromFood(r,food),era:r.home.progress.era,stock:createItemLedger(ledger,ITEM_REGISTRY).stockTotals(owners)};
}
export function resourceTownRead(r:ResourceRuntime):TownRead {
  const a=siteAccess(r.player,r.home),owners=a.stores.map(s=>s.owner),ledger=r.player.ledger;
  const stock=createItemLedger(ledger,ITEM_REGISTRY,a.capacity).stockTotals(owners);
  const items=owners.flatMap(owner=>(ledger.owners[owner]??[]).map(b=>({owner,b})));
  const food=items.reduce((n,{owner,b})=>n+(ITEM_REGISTRY[b.itemId].category==="food"?freeQ(ledger,owner,b):0),0);
  const summary=summaryFromFood(r,food);
  const groups:{id:string;name:Pair;unit:Pair}[]=[
    {id:"food",name:["Еда","Food"],unit:["кг","kg"]},
    {id:"wood",name:["Древесина","Timber"],unit:["м³","m³"]},
    {id:"stone",name:["Камень и сырьё","Stone and bulk materials"],unit:["т","t"]},
    {id:"goods",name:["Изделия","Goods"],unit:["экв. мест","slot equivalents"]},
  ];
  const supply=groups.map(g=>({name:g.name,unit:g.unit,capacity:owners.reduce((n,o)=>n+a.capacity(o,g.id),0),
    used:Math.round(100*items.reduce((n,{b})=>{const d=ITEM_REGISTRY[b.itemId];return n+(d.capacityGroup===g.id?b.q/d.quantaPerUnit*d.capacityPerUnit:0);},0))/100}));
  const stockDetails=items.slice(0,256).map(({owner,b})=>{const id=owner.split("/").at(-1);const location:Pair=id==="0"?["Лагерь","Camp"]:[`Склад №${id}`,`Store #${id}`];return {...b,location};});
  const health=needsStats(r.home.residents,r.home.households,r.home.gameMinutes),pct=Math.round(health.work*100);
  const household:Pair=[`Сытость ${Math.round(health.avg.food)}%; тепло ${Math.round(health.avg.warmth)}%`,`Satiety ${Math.round(health.avg.food)}%; warmth ${Math.round(health.avg.warmth)}%`];
  return {world:worldSummary(r.world),stock:{...stock,truncated:stock.truncated||items.length>stockDetails.length},
    ...summary,
    incoming:firmInbound(r.world,r.player.settlementId),era:r.home.progress.era,supply,stockDetails,household,work:[`${pct}% рабочей готовности`,`${pct}% work readiness`]};
}
interface QuietRegion {settlements:ResourceRuntime["world"]["settlements"];playerId:string;lng:number;lat:number;view:Region}
const quietRegions=new WeakMap<object,QuietRegion>();
const worldSceneCache=new WeakMap<City,{key:string;rows:WorldSceneMarker[]}>();
function worldSceneProjection(r:ResourceRuntime):WorldSceneMarker[]{
 const key=Object.values(r.world.settlements).map(n=>[n.id,n.lngLat,n.population,n.eraId,n.mode].join(":")).join("|");
 const old=worldSceneCache.get(r.city);if(old?.key===key)return old.rows;
 const cards=[...CANON_NODES,...INDEPENDENT_NODES,...regionalCommunityNodes(r.world)];
 const rows:WorldSceneMarker[]=cards.flatMap(c=>{
  const n=r.world.settlements[c.id];return n?[{id:n.id,name:[...c.name],lng:n.lngLat[0],lat:n.lngLat[1],population:n.population,eraId:n.eraId,cultureId:n.cultureId,mode:n.mode}]:[];
 });
 worldSceneCache.set(r.city,{key,rows});return rows;
}
function rendererRegion(r:ResourceRuntime):Region {
  // With no local details or active freight the projection is purely a function
  // of immutable canonical rows and the surveyed geometry. A fresh object on every
  // tick would resend the same full regional geometry in snapshotDelta.
  const freightActive=Object.keys(r.world.shipments).length!==0,quiet=!freightActive&&Object.keys(r.details).length===0;
  const key=r.region??r.city,prior=quiet?quietRegions.get(key):undefined;
  if(prior&&prior.settlements===r.world.settlements&&prior.playerId===r.world.playerSettlementId&&
    prior.lng===r.city.lng&&prior.lat===r.city.lat)return prior.view;
  const canon=canonicalRegion(r.world,r.city),source=r.region??canon;
  const neighbors=canon.neighbors.map(n=>{
    const w=r.world.settlements[n.id],local=w.mode==="localRef"?r.details[w.localRef]:undefined;
    return local?{...n,local:local.town}:n;
  });
  const worldScenes=worldSceneProjection(r);
  const value:Region={...source,neighbors,worldScenes,resourceCaravans:freightActive?resourceCaravanView(r):NO_FREIGHT};
  if(quiet)quietRegions.set(key,{settlements:r.world.settlements,playerId:r.world.playerSettlementId,lng:r.city.lng,lat:r.city.lat,view:value});
  return value;
}
/** Legacy-shaped object is a transient renderer/rule view, never a storage backend. */
export function resourceGameView(r:ResourceRuntime):SaveV4 {
  return {version:4,city:r.city,sim:{...r.home,region:rendererRegion(r),stock:displayStock(r.player,r.home),stores:{},inventory:undefined},roadHouses:r.roadHouses};
}
/** Geometry enrichments and wall-clock changes retain the single authoritative local resource object. */
export function rebaseResourceView(r:ResourceRuntime,view:SaveV4):ResourceRuntime {
  return {...r,city:view.city,home:{...view.sim,stock:displayStock(r.player,view.sim),stores:{},inventory:undefined},roadHouses:view.roadHouses};
}
export function syncLocalWorld(r:ResourceRuntime):ResourceRuntime {
  let world=r.world;
  const all=[{town:r.home,resource:r.player},...Object.values(r.details)];
  for(const d of all){
    const n=world.settlements[d.resource.settlementId];if(!n||n.mode!=="localRef"||!isEraId(d.town.progress.era))throw Error("Invalid local world reference");
    const population=Object.keys(d.town.residents).length,eraId=d.town.progress.era;
    if(n.population!==population||n.eraId!==eraId)world={...world,settlements:{...world.settlements,[n.id]:{...n,population,eraId,revision:n.revision+1}}};
  }
  return world===r.world?r:{...r,world};
}
/** Clock authority: each existing local exactly 10 minutes, then D moves previous shipments and settles the calendar. */
export function advanceResourceStep(r:ResourceRuntime,realDelta:number,sleeping=false,free=false):ResourceRuntime {
  const player=forkResourceTown(r.player);let details=r.details;
  const stepped=step(r.home,sleeping,player,r.world.settlements[player.settlementId]);
  const home={...(import.meta.env.DEV&&free?finishResourceConstruction(stepped,player):stepped),realTime:r.home.realTime+realDelta};
  let mask:ReturnType<typeof playerLandMask>|undefined;
  for(const [ref,d] of Object.entries(r.details)){
    const resource=forkResourceTown(d.resource),ws=r.world.settlements[resource.settlementId];
    let ready=d.town;
    if(ready.gameMinutes%DAY_MIN===0){
      const origin=r.region?.origin??[r.city.lng,r.city.lat] as [number,number];
      const policy=ws?playerBuildPolicy(origin,{lng:ws.lngLat[0],lat:ws.lngLat[1]},()=>mask??=playerLandMask(home)):undefined;
      ready=decideNeighbor(ready,r.detailExpansions?.[ref]?.plan,policy,{resource,culture:ws});
    }
    const town={...step(ready,false,resource,ws),realTime:home.realTime};
    if(details===r.details)details={...r.details};
    details[ref]={town,resource};
  }
  const next=syncLocalWorld({...r,home,player,details}),market=advanceMarketTick(next,BASE_TICK);
  return market===next?next:{...next,...market};
}
export function advanceResourceTo(r:ResourceRuntime,now:number,pace:Pace,free=false):ResourceRuntime {
  let cur=r;const first=capGap(r.home,now);
  if(first!==r.home)cur={...r,home:first};
  if(pace.speed===0)return cur.home.realTime<now?{...cur,home:{...cur.home,realTime:now}}:cur;
  for(let ms=tickMs(cur.home.gameMinutes,pace);cur.home.realTime+ms<=now;ms=tickMs(cur.home.gameMinutes,pace))cur=advanceResourceStep(cur,ms,false,free);
  return cur;
}
/** Survey results provide geometry/roster only. Promotion transfers existing aggregate batches and bags,
 * never creating a second initial stock. If real capacity or a complete roster is absent stay aggregate. */
export function acceptResourceSurvey(r:ResourceRuntime,survey:Region):ResourceRuntime {
  // Surveyed newly founded independent villages get their finite starting kit
  // once and a zero-balance wallet. The existing monetary supply is unchanged.
  const staged=stageRegionalCommunities(r.world,survey.communities??[]);
  if(staged!==r.world){
    const settlements={...staged.settlements},assets={...staged.market.assets},balances={...staged.money.balances};
    for(const n of Object.values(settlements))if(!Object.hasOwn(r.world.settlements,n.id)&&n.mode==="aggregate"){
      const initial=initialAggregateEndowment(n,"independent");settlements[n.id]=initial.town;
      assets[n.id]=initial.asset;balances[tradeAccount(n.id)]=0;
    }
    r={...r,world:{...staged,settlements,market:{...staged.market,assets},money:{...staged.money,balances}}};
  }
  const geometry=restoreCanonicalRegionGeometry(r.world,r.city,{...survey,neighbors:undefined,...(r.region?.removedLinks?.length&&{removedLinks:r.region.removedLinks})});
  if(!geometry)throw Error("Invalid canonical survey");
  let out={...r,region:geometry};
  for(const n of survey.neighbors){
    const w=out.world.settlements[n.id];
    if(w?.mode==="localRef"&&n.surveyedStreets!==undefined&&Object.hasOwn(out.details,w.localRef)){
      const detail=out.details[w.localRef];
      const mergedTerrain=n.surveyedTerrain?{...detail.town.zones.terrain,...n.surveyedTerrain}:detail.town.zones.terrain;
      const town=n.surveyedTerrain?{...detail.town,zones:{...detail.town.zones,terrain:mergedTerrain,cells:regenerateCells(detail.town.roads,detail.town.zones.fields,mergedTerrain),rev:detail.town.zones.rev+1}}:detail.town;
      const detailExpansions={...(out.detailExpansions??{}),[w.localRef]:{plan:n.expansion,surveyedStreets:finishedStreets(town)}};
      out={...out,details:{...out.details,[w.localRef]:{...detail,town}},detailExpansions};
      continue;
    }
    const town=n.local;
    if(!w||w.mode!=="aggregate"||Object.values(out.world.shipments).some(j=>j.route.kind==="network"&&(j.from===n.id||j.to===n.id))||!town||Object.keys(out.details).length>=8||Object.keys(town.residents).length!==w.population||town.progress.era!==w.eraId)continue;
    const locals:Record<string,DetailedMarket>={};
    for(const [ref,d] of Object.entries(out.details)){
      const wn=out.world.settlements[d.resource.settlementId];if(wn.mode==="localRef")locals[ref]={...d.resource,revision:wn.revision};
    }
    const roster=Object.keys(town.residents).map(Number).sort((a,b)=>a-b);
    const stage=promoteMarketTown({world:out.world,locals},w.id,w.id,()=>true,ordinal=>roster[ordinal-1]);
    if(!stage)continue;
    const promoted=stage.locals[w.id];
    const v:ResourceTown={settlementId:w.id,gameMinutes:out.home.gameMinutes,ledger:emptyItemLedger(),inventory:promoted.inventory,economy:emptyResourceEconomy()};
    v.economy.lastDay=out.world.day;v.economy.eraStreak.lastDay=out.world.day;
    const t={...town,realTime:out.home.realTime,gameMinutes:out.home.gameMinutes,stock:zeroStock(),stores:{},inventory:undefined,region:undefined};
    const all=Object.values(promoted.ledger.owners).flat(),access=siteAccess(v,t);
    if(!applyResourceEvent(access,all.map(batch=>({kind:"credit",batch}))).ok)continue;
    // Keep detail geometry at its exact survey anchor; no V4 local stock or region.
    const d:DetailRuntime={town:{...t,stock:displayStock(v,t)},resource:v};
    const detailExpansions=n.expansion?{...(out.detailExpansions??{}),[w.id]:{plan:n.expansion,surveyedStreets:finishedStreets(t)}}:out.detailExpansions;
    out={...out,world:stage.world,details:{...out.details,[w.id]:d},...(detailExpansions&&{detailExpansions})};
  }
  return out;
}
