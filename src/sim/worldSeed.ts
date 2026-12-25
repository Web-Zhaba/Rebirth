import type { Site } from "./types";
import { CANON_VERSION, WORLD_CURRENCY, type FoundRequest, type LngLat, type WorldSettlement, type WorldState, type WorldView } from "./worldTypes";
import { CANON_FACTIONS, CANON_NODES, INDEPENDENT_NODES, factionCard, type CanonNode } from "./worldCanon";
import { compareId, distanceKm, isLngLat } from "./canon/earth";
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
  return seed===CANON_SEED&&f.size===fs.length&&n.size===ns.length&&f.size===CANON_FACTIONS.length&&CANON_FACTIONS.every(c=>f.has(c.id))&&
    CANON_NODES.every(c=>n.has(c.id))&&(INDEPENDENT_NODES.every(c=>n.has(c.id))||INDEPENDENT_NODES.every(c=>!n.has(c.id)))&&n.has(PLAYER_SETTLEMENT_ID)&&ns.filter(regionalCommunityId).length<=MAX_REGIONAL_COMMUNITIES&&ns.every(id=>id===PLAYER_SETTLEMENT_ID||nodesById.has(id)||regionalCommunityId(id));
}
// Run after structural SaveV5 validation: old owners and starting eras are deliberately NOT forced on live cities.
export function validWorldIdentities(w:WorldState):boolean{
  return w.canonVersion===CANON_VERSION&&w.playerSettlementId===PLAYER_SETTLEMENT_ID&&
    canonRoster(Object.keys(w.factions),Object.keys(w.settlements),w.seed)&&CANON_FACTIONS.every(f=>{
      const s=w.factions[f.id];return !!s&&s.id===f.id&&s.canonId===f.id&&leaders.has(s.leaderId)&&s.leaderId.slice(0,-2)===f.leaderId.slice(0,-2)&&s.capitalId===f.capitalId&&s.treasuryAccountId===f.id+"/treasury";
    })&&Object.entries(w.settlements).every(([id,n])=>{
      if(id===PLAYER_SETTLEMENT_ID)return n.id===id&&n.mode==="localRef"&&cultures.has(n.cultureId)&&isLngLat(n.lngLat)&&!["water","restricted"].includes(influenceAt(n.lngLat).kind)&&[...nodesById.values()].every(c=>!Object.hasOwn(w.settlements,c.id)||distanceKm(c.lngLat,n.lngLat)>=3);
      if(regionalCommunityId(id))return id===n.id&&validRegionalCommunity(w,n);
      const c=nodesById.get(id);return !!c&&id===n.id&&c.cultureId===n.cultureId&&c.lngLat.every((a,i)=>a===n.lngLat[i]);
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
export type FoundDenial="bad-request"|"unknown-canon"|"already-founded"|"unknown-faction"|"invalid-coordinate"|"water"|"restricted"|"occupied"|"foreign-control"|"foreign-sphere"|"disputed"|"unverified-site";
export type FoundResult={allowed:false;reason:FoundDenial}|{allowed:true;settlementId:string;sponsorId:string;cultureId:string;nearestKm:number|null;accessibility:"near"|"remote"};
const no=(reason:FoundDenial):FoundResult=>({allowed:false,reason});
const validSite=(s:unknown):s is Site=>{
  if(!s||typeof s!=="object")return false;
  return ["forest","water","rock"].every(k=>{const x=(s as Record<string,unknown>)[k];return typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<=1;});
};
const nearest=(w:WorldState,p:LngLat)=>Object.values(w.settlements).map(n=>({n,km:distanceKm(p,n.lngLat)})).sort((a,b)=>a.km-b.km||compareId(a.n,b.n));
export function foundingPreview(w:WorldState,factionId:string,lngLat:LngLat):FoundResult{
  if(w.canonVersion!==CANON_VERSION||w.seed!==CANON_SEED)return no("unknown-canon");
  if(w.playerSettlementId||Object.hasOwn(w.settlements,PLAYER_SETTLEMENT_ID))return no("already-founded");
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
    (request.site!==undefined&&!validSite(request.site)))return no("bad-request");
  if(request.canonVersion!==CANON_VERSION)return no("unknown-canon");
  return validateFound(w,request.factionId,request.lngLat,survey);
}
// Pure staging: persist geography, D's funding and the local G state as one successful transaction only.
export function applyFoundingGeography(w:WorldState,r:FoundRequest,survey:WorkerSiteSurvey|null|undefined){
  const check=validateFoundRequest(w,r,survey);
  if(!check.allowed)return check;
  const {settlementId:id,cultureId,sponsorId}=check;
  const player:WorldSettlement={id,cultureId,ownerId:sponsorId,lngLat:[...r.lngLat],eraId:1,population:0,mode:"localRef",localRef:id,revision:0};
  const world:WorldState={...w,playerSettlementId:id,settlements:{...w.settlements,[id]:player},territory:{...w.territory}};
  recalculateAffectedCells(world,[id]);return {...check,world};
}

// Index immutable geographic positions once. Owner, population etc. always come from the save, never this cache.
const spatial=new Map<string,CanonNode[]>(), bin=(x:number,y:number)=>((Math.floor((x+180)/5)%72+72)%72)+":"+Math.max(0,Math.min(35,Math.floor((y+90)/5)));
for(const n of nodesById.values()){const key=bin(...n.lngLat),list=spatial.get(key)??[];list.push(n);spatial.set(key,list);}
export function canonicalRegion(w:WorldState,o:Pick<RegionOrigin,"lng"|"lat">,radiusKm=65):Region{
  const p:LngLat=[o.lng,o.lat];if(!isLngLat(p)||!Number.isFinite(radiusKm)||radiusKm<0)return {neighbors:[]};
  const radius=Math.min(250,radiusKm),dy=radius/110+0.01;
  const dx=Math.abs(p[1])+dy>=89.9?180:Math.min(180,dy/Math.cos((Math.abs(p[1])+dy)*Math.PI/180));
  const picks=new Map<string,CanonNode>();
  for(let y=Math.floor((p[1]-dy)/5)*5;y<=p[1]+dy;y+=5)for(let x=Math.floor((p[0]-dx)/5)*5;x<=p[0]+dx;x+=5)
    for(const n of spatial.get(bin(x,y))??[])if(Object.hasOwn(w.settlements,n.id))picks.set(n.id,n);
  for(const n of regionalCommunityNodes(w))if(Object.hasOwn(w.settlements,n.id))picks.set(n.id,n);
  const hits=[...picks.values()].map(n=>({n,d:distanceKm(p,n.lngLat)})).filter(({n,d})=>n.id!==w.playerSettlementId&&d<=radius)
    .sort((a,b)=>a.d-b.d||compareId(a.n,b.n)).slice(0,64);
  return {origin:[...p],neighbors:hits.map(({n})=>{
    const current=w.settlements[n.id];return {id:n.id,name:[...n.name],lng:current.lngLat[0],lat:current.lngLat[1],population:current.population,
      form:current.ownerId==="faction.gardens"?"monarchy":"republic"};
  })};
}
