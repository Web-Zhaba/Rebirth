import { isFlagDesign } from "./heraldry";
import type { Site } from "./types";
import { CANON_VERSION, WORLD_CURRENCY, type FoundRequest, type LngLat, type WorldSettlement, type WorldState, type WorldView } from "./worldTypes";
import { CANON_FACTIONS, CANON_NODES, INDEPENDENT_NODES, factionCard, validCityPads, type CanonNode } from "./worldCanon";
import { compareId, distanceKm, isLngLat, isNearCanonLand } from "./canon/earth";
import { influenceAt, recalculateAffectedCells } from "./worldTerritory";
import type { Region, RegionOrigin } from "./region";
import { MAX_REGIONAL_COMMUNITIES, regionalCommunityId, regionalCommunityNodes, validRegionalCommunity } from "./regionalCommunities";
export const CANON_SEED=0x52425631;
export const PLAYER_SETTLEMENT_ID="settlement.player.01";
const nodesById=new Map([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n]));
const cultures=new Set(CANON_FACTIONS.map(f=>f.cultureId)), leaders=new Set(CANON_FACTIONS.flatMap(f=>Array.from({length:7},(_,i)=>"leader."+f.key+".0"+(i+1))));
export const canonIdentity=(kind:"faction"|"culture"|"leader",id:string)=>
  kind==="faction"?!!factionCard(id):kind==="culture"?cultures.has(id):leaders.has(id);
export function canonRoster(fs:readonly string[],ns:readonly string[],seed:number){
  const f=new Set(fs),n=new Set(ns);
  return seed===CANON_SEED&&f.size===fs.length&&n.size===ns.length&&(f.size===0||f.size===CANON_FACTIONS.length&&CANON_FACTIONS.every(c=>f.has(c.id)))&&
    CANON_NODES.every(c=>n.has(c.id))&&(INDEPENDENT_NODES.every(c=>n.has(c.id))||INDEPENDENT_NODES.every(c=>!n.has(c.id)))&&n.has(PLAYER_SETTLEMENT_ID)&&ns.filter(regionalCommunityId).length<=MAX_REGIONAL_COMMUNITIES&&ns.every(id=>id===PLAYER_SETTLEMENT_ID||nodesById.has(id)||regionalCommunityId(id));
}
// Run after structural SaveV5 validation: old owners and starting eras are deliberately NOT forced on live cities.
export function validWorldIdentities(w:WorldState):boolean{
  return w.canonVersion===CANON_VERSION&&w.playerSettlementId===PLAYER_SETTLEMENT_ID&&
    canonRoster(Object.keys(w.factions),Object.keys(w.settlements),w.seed)&&validCityPads(w)&&(Object.keys(w.factions).length===0?Object.keys(w.territory).length===0&&Object.values(w.settlements).every(n=>n.ownerId===null):CANON_FACTIONS.every(f=>{
      const s=w.factions[f.id];return !!s&&s.id===f.id&&s.canonId===f.id&&leaders.has(s.leaderId)&&s.leaderId.slice(0,-2)===f.leaderId.slice(0,-2)&&s.capitalId===f.capitalId&&s.treasuryAccountId===f.id+"/treasury";
    }))&&Object.entries(w.settlements).every(([id,n])=>{
      if(id===PLAYER_SETTLEMENT_ID)return n.id===id&&n.mode==="localRef"&&cultures.has(n.cultureId)&&isLngLat(n.lngLat)&&(Object.keys(w.factions).length? !["water","restricted"].includes(influenceAt(n.lngLat).kind): isNearCanonLand(n.lngLat)&&Math.abs(n.lngLat[1])<85)&&Object.values(w.settlements).every(c=>c.id===id||distanceKm(c.lngLat,n.lngLat)>=3);
      if(regionalCommunityId(id))return id===n.id&&validRegionalCommunity(w,n);
      const c=nodesById.get(id);return !!c&&id===n.id&&c.cultureId===n.cultureId&&(c.role!=="independent"||c.lngLat.every((a,i)=>a===n.lngLat[i]));
    });
}
function aggregate(n:CanonNode):WorldSettlement{
  const {id,ownerId,cultureId,eraId,population}=n;
  return {id,ownerId,cultureId,eraId,population,lngLat:[...n.lngLat],mode:"aggregate",batches:[]};
}
export function makeWorld(seed=CANON_SEED,canonVersion:typeof CANON_VERSION=CANON_VERSION):WorldState{
  if(seed!==CANON_SEED||canonVersion!==CANON_VERSION)throw new RangeError("Unknown canon seed/version");
  const w:WorldState={canonVersion,seed,playerSettlementId:"",factions:{},settlements:{},territory:{},
    money:{currency:WORLD_CURRENCY,balances:{},escrow:{}},shipments:{},day:0};
  for(const f of CANON_FACTIONS)w.factions[f.id]={id:f.id,canonId:f.id,leaderId:f.leaderId,capitalId:f.capitalId,treasuryAccountId:f.id+"/treasury",institutions:[],doctrine:{}};
  for(const n of CANON_NODES)w.settlements[n.id]=aggregate(n);
  recalculateAffectedCells(w,Object.keys(w.settlements));return w;
}
export function makeIndependentWorld():WorldState{
  const w:WorldState={canonVersion:CANON_VERSION,seed:CANON_SEED,playerSettlementId:"",factions:{},settlements:{},territory:{},money:{currency:WORLD_CURRENCY,balances:{},escrow:{}},shipments:{},day:0};
  for(const n of CANON_NODES)w.settlements[n.id]={...aggregate(n),ownerId:null};
  return includeIndependentCommunities(w);
}
export function includeIndependentCommunities(w:WorldState):WorldState{
  const settlements={...w.settlements};
  for(const n of INDEPENDENT_NODES)if(!Object.hasOwn(settlements,n.id))settlements[n.id]=aggregate(n);
  return {...w,settlements:Object.fromEntries(Object.values(settlements).sort(compareId).map(n=>[n.id,n]))};
}
export function worldSummary(w:WorldState=makeWorld()):WorldView{
  return {canonVersion:w.canonVersion,day:w.day,playerSettlementId:w.playerSettlementId||null,
    markers:Object.values(w.settlements).sort(compareId).map(({id,ownerId,cultureId,eraId,population,lngLat})=>({id,ownerId,cultureId,eraId,population,lngLat:[...lngLat]}))};
}
export interface WorkerSiteSurvey {lngLat:LngLat;dry:boolean;buildable?:boolean}
export type FoundDenial="bad-request"|"unknown-canon"|"already-founded"|"unknown-faction"|"unknown-culture"|"invalid-coordinate"|"water"|"restricted"|"occupied"|"foreign-control"|"foreign-sphere"|"disputed"|"unverified-site";
export type FoundResult={allowed:false;reason:FoundDenial}|{allowed:true;settlementId:string;sponsorId:string|null;cultureId:string;nearestKm:number|null;accessibility:"near"|"remote"};
const no=(reason:FoundDenial):FoundResult=>({allowed:false,reason});
const validSite=(s:unknown):s is Site=>{
  if(!s||typeof s!=="object")return false;
  return ["forest","water","rock"].every(k=>{const x=(s as Record<string,unknown>)[k];return typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=1;});
};
const nearest=(w:WorldState,p:LngLat)=>Object.values(w.settlements).map(n=>({n,km:distanceKm(p,n.lngLat)})).sort((a,b)=>a.km-b.km||compareId(a.n,b.n));
export function foundingPreview(w:WorldState,factionId:string,lngLat:LngLat):FoundResult{
  if(w.canonVersion!==CANON_VERSION||w.seed!==CANON_SEED)return no("unknown-canon");
  if(w.playerSettlementId||Object.hasOwn(w.settlements,PLAYER_SETTLEMENT_ID))return no("already-founded");
  if(Object.keys(w.factions).length===0){
    if(!cultures.has(factionId))return no("unknown-culture");
    if(!isLngLat(lngLat))return no("invalid-coordinate");
    if(!isNearCanonLand(lngLat))return no("water");
    if(Math.abs(lngLat[1])>=85)return no("restricted");
    const nearestKm=nearest(w,lngLat)[0]?.km??null;
    if(nearestKm!==null&&nearestKm<3)return no("occupied");
    return {allowed:true,settlementId:PLAYER_SETTLEMENT_ID,sponsorId:null,cultureId:factionId,nearestKm,accessibility:nearestKm!==null&&nearestKm<=65?"near":"remote"};
  }
  const f=factionCard(factionId);if(!f||!Object.hasOwn(w.factions,f.id))return no("unknown-faction");
  if(!isLngLat(lngLat))return no("invalid-coordinate");
  const c=influenceAt(lngLat,w);
  if(c.kind==="water")return no("water");if(c.kind==="restricted")return no("restricted");
  const near=nearest(w,lngLat)[0], nearestKm=near?.km??null;
  if(nearestKm!==null&&nearestKm<3)return no("occupied");
  if(c.ownerId!==null)return no(c.ownerId===factionId?"occupied":"foreign-control");
  if(c.contested)return no("disputed");
  if(c.sphereId!==null&&c.sphereId!==factionId)return no("foreign-sphere");
  return {allowed:true,settlementId:PLAYER_SETTLEMENT_ID,sponsorId:f.id,cultureId:f.cultureId,nearestKm,accessibility:nearestKm!==null&&nearestKm<=65?"near":"remote"};
}
export function validateFound(w:WorldState,factionId:string,p:LngLat,survey:WorkerSiteSurvey|null|undefined,mode:"preview"|"commit"="commit"):FoundResult{
  const result=foundingPreview(w,factionId,p);
  if(!result.allowed||mode==="preview")return result;
  if(!survey||!isLngLat(survey.lngLat)||survey.lngLat[0]!==p[0]||survey.lngLat[1]!==p[1]||typeof survey.dry!=="boolean")return no("unverified-site");
  return !survey.dry?no("water"):survey.buildable===false?no("restricted"):result;
}
export function validateFoundRequest(w:WorldState,request:FoundRequest,survey:WorkerSiteSurvey|null|undefined):FoundResult{
  if(!request||typeof request!=="object"||typeof request.name!=="string"||!request.name.trim()||[...request.name].length>80||
    /[\u0000-\u001f\u007f]/u.test(request.name)||typeof request.clientNonce!=="string"||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/.test(request.clientNonce)||
    (request.site!==undefined&&!validSite(request.site))||
    (request.flag!==undefined&&!isFlagDesign(request.flag))||
    (request.starter!==undefined&&typeof request.starter!=="boolean"))return no("bad-request");
  if(request.canonVersion!==CANON_VERSION)return no("unknown-canon");
  return validateFound(w,(Object.keys(w.factions).length?request.factionId:request.cultureId)??"",request.lngLat,survey);
}
// Pure staging: persist geography, D's funding and the local G state as one successful transaction only.
export function applyFoundingGeography(w:WorldState,r:FoundRequest,survey:WorkerSiteSurvey|null|undefined){
  const check=validateFoundRequest(w,r,survey);
  if(!check.allowed)return check;
  const {settlementId:id,cultureId,sponsorId}=check;
  const player:WorldSettlement={id,cultureId,ownerId:sponsorId,lngLat:[...r.lngLat],eraId:1,population:0,mode:"localRef",localRef:id,revision:0};
  const world:WorldState={...w,playerSettlementId:id,settlements:{...w.settlements,[id]:player},territory:{...w.territory}};
  if(sponsorId)recalculateAffectedCells(world,[id]);return {...check,world};
}

// A small fixed roster (76 canonical records) is resolved against saved positions,
// not today's anchors; old saves still query and survey their historical roads.
export function canonicalRegion(w:WorldState,o:Pick<RegionOrigin,"lng"|"lat">,radiusKm=65):Region{
  const p:LngLat=[o.lng,o.lat];if(!isLngLat(p)||!Number.isFinite(radiusKm)||radiusKm<0)return {neighbors:[]};
  const radius=Math.min(250,radiusKm),cards=[...nodesById.values(),...regionalCommunityNodes(w)];
  const hits=cards.flatMap(n=>{
    const current=w.settlements[n.id];if(!current||n.id===w.playerSettlementId)return [];
    const d=distanceKm(p,current.lngLat);return d<=radius?[{n,d}]:[];
  }).sort((a,b)=>a.d-b.d||compareId(a.n,b.n)).slice(0,64);
  return {origin:[...p],neighbors:hits.map(({n})=>{
    const current=w.settlements[n.id];return {id:n.id,name:[...n.name],lng:current.lngLat[0],lat:current.lngLat[1],population:current.population,
      form:current.ownerId==="faction.gardens"?"monarchy":"republic",cultureId:current.cultureId,eraId:current.eraId};
  })};
}
