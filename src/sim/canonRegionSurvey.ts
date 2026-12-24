import type { LngLat, WorldState } from "./worldTypes";
import { canonicalRegion, type WorkerSiteSurvey } from "./worldSeed";
import { makeFrame } from "../world/frame";
import { landAt } from "../world/landcover";
import { terrainAt } from "../world/terrain";
import { surveyMapRegion } from "../world/regionalTiles";
import { surveyMappedCandidates } from "./regionNetwork";
import { fillRegionalGaps } from "./regionTerrainLinks";
import { blockedPlayerCorridor, playerLandMask } from "./neighborCollision";
import type { Region, RegionOrigin } from "./region";
import type { SimState } from "./types";
import { distanceKm, isLngLat } from "./canon/earth";

// Independent worker evidence for the selected point. The frontend Site describes a neighbourhood.
export async function surveyFoundSite(lngLat:LngLat):Promise<WorkerSiteSurvey|null>{
  if(!isLngLat(lngLat))return null;
  try{
    const [land,t]=await Promise.all([landAt(...lngLat,true),terrainAt(...lngLat)]);
    if(t.incomplete||!Number.isFinite(t.elevation)||!Number.isFinite(t.slope))return null;
    return {lngLat:[...lngLat],dry:land!=="water",buildable:land!=="ice"&&t.slope<=25};
  }catch{return null;}
}
// V5 never calls V4 worldRegion, selectPlaces or procedural makeRegion, even on an offline first run.
export async function surveyCanonicalRegion(w:WorldState,origin:RegionOrigin,home:SimState,prior?:Region):Promise<Region>{
  const region=canonicalRegion(w,origin);
  if(!region.neighbors.length)return region;
  const ids=new Set(region.neighbors.map(n=>n.id));
  const saved=prior?.links?.filter(l=>ids.has(l.from)&&ids.has(l.to))??[];
  const result={...region,links:saved};
  try{
    const map=await surveyMapRegion(origin),{mapped,retry,budgetMs}=await surveyMappedCandidates(origin,region.neighbors,map);
    const frame=makeFrame(origin.lat,origin.lng),dem=new Map<string,Promise<Float32Array>>(),mask=playerLandMask(home);
    const links=await fillRegionalGaps(origin,region.neighbors,mapped,map,p=>terrainAt(...frame.toLngLat(...p),dem),
      (a,b,kind)=>blockedPlayerCorridor(mask,a,b,kind),true,retry,saved,budgetMs);
    return {...result,links,...(map.complete&&{networkVersion:2 as const})};
  }catch{return result;}
}
export interface RegionalAdjacency {from:string;to:string;distanceKm:number;kind:"surveyed-road"}
// Geographical travel graph only from certified physical segments. No inferred transoceanic routes.
// Existing A/B trade or diplomacy has no effect; the route engine remains the authority for a dispatch.
export function regionalAdjacency(w:WorldState,region:Region):RegionalAdjacency[]{
  return (region.links??[]).flatMap(l=>{
    if(!Object.hasOwn(w.settlements,l.from)||!Object.hasOwn(w.settlements,l.to)||l.from===l.to||!l.sections.length)return [];
    let km=0,previous=w.settlements[l.from].lngLat;for(const s of l.sections){if(s.points.length<2||!s.points.every(isLngLat)||distanceKm(previous,s.points[0])>0.0001)return [];previous=s.points[s.points.length-1];
      for(let i=1;i<s.points.length;i++)km+=distanceKm(s.points[i-1],s.points[i]);}
    return km>0&&distanceKm(previous,w.settlements[l.to].lngLat)<=0.0001?[{from:l.from,to:l.to,distanceKm:km,kind:"surveyed-road" as const}]:[];
  }).sort((a,b)=>a.from<b.from?-1:a.from>b.from?1:a.to<b.to?-1:a.to>b.to?1:0);
}
