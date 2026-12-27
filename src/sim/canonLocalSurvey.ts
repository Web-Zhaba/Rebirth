import type { LngLat, WorldSettlement } from "./worldTypes";
import type { Neighbor, NeighborExpansion } from "./region";
import type { SimState } from "./types";
import { BUILDINGS,homesOf,storeRoom } from "./buildings";
import { buildNeighborLocal } from "./neighborLocal";
import { surveyStreets } from "./neighborDistrict";
import { safeNeighborTerrain,type NeighborLayoutMap,type NeighborSample } from "./neighborLayout";
import type { NeighborBuildPolicy } from "./neighborCollision";
import { availablePartnerMarkets } from "./trade";
import { lotFront } from "./people";
import { buildNet,snapToRoad } from "./walkNet";
import { makeFrame } from "../world/frame";
import { landAt,forestGrid } from "../world/landcover";
import { terrainAt } from "../world/terrain";
import { biomeAtLocation } from "../world/biomeMap";
import { neighborMapAt } from "../world/neighborMap";
import { makeWildland,WILD_SIDE,WILD_STEP } from "./wildland";
import type { NeighborEnvironment } from "./neighborLocal";

const LIMIT=100;
const additionalStores=Object.values(BUILDINGS).filter(b=>b.store?.wood||b.store?.stone).map(b=>b.id).sort();
type Point=[number,number];
export interface LocalSurveyInputs {
  sample:NeighborSample;
  environment:NeighborEnvironment;
  map?:NeighborLayoutMap;
  policy?:NeighborBuildPolicy;
  cancelled?:()=>boolean;
}
function lattice(p:Point,q:Point,step:number){
  const pieces=Math.max(1,Math.ceil(Math.hypot(q[0]-p[0],q[1]-p[1])/step));
  return Array.from({length:pieces+1},(_,i)=>{
    const t=i/pieces;return [p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t] as Point;
  });
}
function footprintSamples(fp:Point[]):Point[]{
  const a=fp[0],b=fp[1],d=fp[3];
  if(fp.length!==4||!fp.flat().every(Number.isFinite))return [];
  // The actual rectangular building footprint, not only its larger lot corners.
  const top=lattice(a,b,4),bottom=lattice(d,fp[2],4);
  return top.flatMap((p,i)=>lattice(p,bottom[i],4));
}
// Headless and browser share exactly this check; missing samples decline the promotion.
// Every returned candidate is scratch geometry, never a V5 resource owner or a ticked V4 town.
export async function planCanonicalLocal(n:Neighbor,town:WorldSettlement,inputs:LocalSurveyInputs):Promise<SimState|undefined>{
  if(town.mode!=="aggregate"||town.id!==n.id||n.population!==town.population||n.population<14||n.population>LIMIT||
     town.eraId!==1||n.lng!==town.lngLat[0]||n.lat!==town.lngLat[1])return;
  const isCancelled=inputs.cancelled??(()=>false),seen=new Map<string,ReturnType<NeighborSample>>();
  const sample:NeighborSample=(x,y)=>{
    if(isCancelled()||Math.hypot(x,y)>1200)return Promise.reject(Error("Survey budget"));
    const k=x.toFixed(3)+":"+y.toFixed(3),cached=seen.get(k);if(cached)return cached;
    if(seen.size>=24_000)return Promise.reject(Error("Survey sample cap"));
    const r=inputs.sample(x,y).then(t=>{if(!Number.isFinite(t.elevation)||!Number.isFinite(t.slope))throw Error("Incomplete local evidence");return t;});
    seen.set(k,r);return r;
  };
  try{
    const local=await buildNeighborLocal({...n,economy:undefined,local:undefined},sample,undefined,inputs.environment,inputs.policy,inputs.map,
      {additionalStores,cancelled:isCancelled});
    if(!local||isCancelled()||Object.keys(local.residents).length!==n.population||local.region||Object.values(local.stock).some(q=>q!==0)||
      Object.values(local.stores).some(s=>Object.values(s).some(q=>q!==0)))return;
    if(Object.values(local.households).some(h=>h.home===null||!local.buildings[h.home]||homesOf(local.buildings[h.home])===0))return;
    if((["food","wood","stone","goods"] as const).some(g=>Object.values(local.buildings).reduce((a,b)=>a+(storeRoom(b)[g]??0),0)<=0))return;
    const net=buildNet(local.roads),markets=availablePartnerMarkets(local);
    if(!markets.length||!net.edges.length)return;
    const access:Point[]=[];
    for(const b of Object.values(local.buildings)){
      if(b.state!=="active"||!b.footprint.length)return;
      const pts=footprintSamples(b.footprint);
      if(!pts.length)return;
      access.push(...pts);
    }
    const gate=snapToRoad(net,0,0);if(!gate)return;
    access.push(...lattice([0,0],gate.at,2));
    for(const p of markets){
      const door=lotFront(local.buildings[p.market]),snap=snapToRoad(net,...door);
      if(!snap)return;
      access.push(...lattice(door,snap.at,2));
    }
    for(let i=0;i<access.length;i+=48){
      if(isCancelled())return;
      const rows=await Promise.all(access.slice(i,i+48).map(p=>sample(...p)));
      if(rows.some(t=>!safeNeighborTerrain(t)))return;
    }
    return local;
  }catch{return;}
}
// Actual map and terrain adapter. Offline returns aggregate instead of claiming fabricated dry ground.
// Exact point sampling uses worker landAt strict + complete DEM. A timeout is a retry, not a negative land proof.
export async function surveyLocalCandidate(n:Neighbor,town:WorldSettlement,origin:LngLat,home:SimState,policy:NeighborBuildPolicy,
  deadlineMs=18_000):Promise<SimState|undefined>{
  if(n.population<14||n.population>LIMIT||town.mode!=="aggregate"||town.eraId!==1)return;
  let cancelled=false,timer:ReturnType<typeof setTimeout>;
  const frame=makeFrame(n.lat,n.lng),memo=new Map<string,Promise<Float32Array>>();
  const sample:NeighborSample=async(x,y)=>{
    const [lng,lat]=frame.toLngLat(x,y);
    const [land,t]=await Promise.all([landAt(lng,lat,true),terrainAt(lng,lat,memo)]);
    if(t.incomplete)throw Error("Incomplete DEM");
    return {land,slope:t.slope,elevation:t.elevation};
  };
  const task=async()=>{
    try{
      const [t,biome,map]=await Promise.all([sample(0,0),biomeAtLocation(n.lng,n.lat),neighborMapAt(n.lat,n.lng,n.population)]);
      if(cancelled||!safeNeighborTerrain(t))return;
      // Habitat proof also fails closed; omit unavailable wildland rather than minting forage.
      const wildland=await forestGrid(frame,WILD_SIDE,WILD_STEP,true,true).then(c=>makeWildland(c,true)).catch(()=>undefined);
      if(cancelled)return;
      const seed=[...n.id].reduce((h,c)=>Math.imul(h^c.charCodeAt(0),16777619)>>>0,2166136261);
      return await planCanonicalLocal(n,town,{sample,map,policy,cancelled:()=>cancelled,
        environment:{wildland,weather:{lng:n.lng,lat:n.lat,elev:t.elevation!,seed,phase:n.lat<0?.5:0,biome:biome.key},gameMinutes:home.gameMinutes}});
    }catch{return;}
  };
  const timeout=new Promise<undefined>(resolve=>{timer=setTimeout(()=>{cancelled=true;resolve(undefined);},deadlineMs);});
  try{return await Promise.race([task(),timeout]);}finally{clearTimeout(timer!);}
}
// Survey the next buildable street continuation for an already promoted V5 localRef town.
// Bounded timeout and strict dry/DEM checks; returns undefined on offline/missing tiles.
export async function surveyDetailFrontier(n:Neighbor,town:SimState,policy:NeighborBuildPolicy,deadlineMs=8_000):Promise<{plan?:NeighborExpansion;terrain:SimState["zones"]["terrain"]} | undefined>{
  let cancelled=false,timer:ReturnType<typeof setTimeout>;
  const frame=makeFrame(n.lat,n.lng),memo=new Map<string,Promise<Float32Array>>();
  const sample:NeighborSample=async(x,y)=>{
    if(cancelled||Math.hypot(x,y)>1800)throw Error("Frontier budget");
    const [lng,lat]=frame.toLngLat(x,y);
    const [land,t]=await Promise.all([landAt(lng,lat,true),terrainAt(lng,lat,memo)]);
    if(t.incomplete||!Number.isFinite(t.elevation)||!Number.isFinite(t.slope))throw Error("Incomplete DEM");
    return {land,slope:t.slope,elevation:t.elevation};
  };
  const task=async()=>{
    try{
      const radius=Object.values(town.roads.nodes).reduce((r,p)=>Math.max(r,Math.hypot(p.x,p.y)),0);
      const map=await neighborMapAt(n.lat,n.lng,n.population,radius).catch(()=>undefined);
      if(cancelled)return;
      const out=await surveyStreets(n,town,sample,policy,map);
      if(cancelled||!out.complete)return;
      return {plan:out.plan,terrain:out.terrain};
    }catch{return;}
  };
  const timeout=new Promise<undefined>(resolve=>{timer=setTimeout(()=>{cancelled=true;resolve(undefined);},deadlineMs);});
  try{return await Promise.race([task(),timeout]);}finally{clearTimeout(timer!);}
}
