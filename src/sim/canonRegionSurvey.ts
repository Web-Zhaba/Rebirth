import type { LngLat, WorldState } from "./worldTypes";
import { canonicalRegion, type WorkerSiteSurvey } from "./worldSeed";
import { makeFrame } from "../world/frame";
import { landAt } from "../world/landcover";
import { terrainAt } from "../world/terrain";
import { surveyMapRegion } from "../world/regionalTiles";
import { surveyMappedCandidates } from "./regionNetwork";
import { neighborReach } from "./tradeRoutes";
import { fillRegionalGaps } from "./regionTerrainLinks";
import { blockedPlayerCorridor, playerLandMask,playerBuildPolicy } from "./neighborCollision";
import type { Region, RegionOrigin,Neighbor,RegionalLink } from "./region";
import type { SimState } from "./types";
import { distanceKm, isLngLat, normalizedLng } from "./canon/earth";
import { surveyDetailFrontier, surveyLocalCandidate } from "./canonLocalSurvey";
import { finishedStreets } from "./neighborDistrict";
import { CANON_NODES,INDEPENDENT_NODES } from "./worldCanon";
import type { MappedCandidate } from "./regionNetwork";
import { MAX_REGIONAL_COMMUNITIES, regionalCommunityId, regionalCommunityNodes, regionalCommunityTarget, stageRegionalCommunities } from "./regionalCommunities";
import { validRemovedLinks } from "./regionalRoadAccess";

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
export function needsCanonicalRoadSurvey(region:Region|undefined):boolean{
  const independent=region?.neighbors.filter(n=>regionalCommunityId(n.id))??[];
  const target=region?.origin?regionalCommunityTarget(region.origin):MAX_REGIONAL_COMMUNITIES;
  if(independent.length<target)return true;
  const reach=neighborReach(region!)(independent[0].id);
  return independent.some(n=>!reach.has(n.id));
}
export interface SurveyedDetails {
  towns: Readonly<Record<string, { town: SimState }>>;
  expansions?: Readonly<Record<string, { plan?: import("./region").NeighborExpansion; surveyedStreets: number }>>;
}
export async function surveyCanonicalRegion(w:WorldState,origin:RegionOrigin,home:SimState,prior?:Region,details?:SurveyedDetails):Promise<Region>{
  // Independent communities return even when the player starts far from any
  // canonical town. An unknown tile is not dry land. Bounded and repeatable.
  const target=regionalCommunityTarget(w.settlements[w.playerSettlementId]?.lngLat??[origin.lng,origin.lat]);
  const available=target-Object.keys(w.settlements).filter(regionalCommunityId).length;
  const verified:string[]=[];
  if(available>0){
    const candidates=regionalCommunityNodes(w).filter(c=>!Object.hasOwn(w.settlements,c.id));
    const memo=new Map<string,Promise<Float32Array>>();
    for(let i=0;i<candidates.length&&verified.length<available;i+=3){
      const sites=candidates.slice(i,i+3);
      const answers=await Promise.all(sites.map(async n=>{
        const tf=makeFrame(n.lngLat[1],n.lngLat[0]);
        try{
          const rows=await Promise.all([[0,0],[32,0],[-32,0],[0,32],[0,-32]].map(async([x,y])=>{
            const [lng,lat]=tf.toLngLat(x,y);
            const [land,t]=await Promise.all([landAt(lng,lat,true),terrainAt(lng,lat,memo)]);
            return !t.incomplete&&Number.isFinite(t.elevation)&&t.slope<=10&&land!=="water"&&land!=="ice"&&land!=="wetland";
          }));
          return rows.every(Boolean);
        }catch{return false;}
      }));
      for(let j=0;j<sites.length&&verified.length<available;j++)if(answers[j]){
        const next=stageRegionalCommunities(w,[...verified,sites[j].id]);
        if(Object.hasOwn(next.settlements,sites[j].id))verified.push(sites[j].id);
      }
    }
    w=stageRegionalCommunities(w,verified);
  }
  const region=canonicalRegion(w,origin);
  const player=w.settlements[w.playerSettlementId];
  const homeTerminal=player?.mode==="localRef"&&player.lngLat[0]===origin.lng&&player.lngLat[1]===origin.lat?player.id:undefined;
  const result:Region={...region,...(verified.length&&{communities:verified}),origin:[origin.lng,origin.lat],...(homeTerminal&&{homeTerminal})};
  if(!region.neighbors.length)return result;
  const priorGeometry=prior&&restoreCanonicalRegionGeometry(w,origin,{...prior,neighbors:undefined});
  const mask=playerLandMask(home);
  // At most two nearby candidates, stopping after the first real promotion plan.
  for(const n of result.neighbors.filter(n=>w.settlements[n.id]?.mode==="aggregate"&&w.settlements[n.id].eraId===1&&n.population>=14&&n.population<=100).slice(0,2)){
    // Historical roads/terrain may be cached, but an unsurveyed aggregate must never be treated as a local body.
    const local=await surveyLocalCandidate(n,w.settlements[n.id],result.origin!,home,playerBuildPolicy(result.origin!,n,()=>mask));
    if(local){n.local=local;break;}
  }
  // Survey street frontiers for already-promoted localRef neighbors so they can expand roads as they grow.
  if(details){
    let frontierBudget=2;
    for(const n of result.neighbors){
      if(frontierBudget<=0)break;
      const ws=w.settlements[n.id];
      if(!ws||ws.mode!=="localRef")continue;
      const detail=details.towns[ws.localRef];if(!detail)continue;
      const priorExp=details.expansions?.[ws.localRef];
      if(priorExp&&priorExp.surveyedStreets===finishedStreets(detail.town))continue;
      frontierBudget--;
      const frontier=await surveyDetailFrontier(n,detail.town,playerBuildPolicy(result.origin!,n,()=>mask));
      if(frontier){n.expansion=frontier.plan;n.surveyedTerrain=frontier.terrain;n.surveyedStreets=finishedStreets(detail.town);}
    }
  }
  const saved=priorGeometry?.links??[];
  result.links=saved;
  if(priorGeometry?.removedLinks?.length)result.removedLinks=priorGeometry.removedLinks;
  if(priorGeometry?.homeAccess)result.homeAccess=priorGeometry.homeAccess;
  // "Complete tile survey" does not mean "all communities connected".
  // A prior partial forest must be extended on reload/weekly retry, rather
  // than freezing its first successful edge forever.
  const independent=region.neighbors.filter(n=>n.id.startsWith("community.")&&w.settlements[n.id]?.ownerId===null);
  const reach=priorGeometry&&independent.length?neighborReach(priorGeometry)(independent[0].id):undefined;
  const connected=independent.length<2||independent.every(n=>reach?.has(n.id));
  if(priorGeometry?.networkVersion===2 && saved.length&&!verified.length&&connected){result.networkVersion=2;return result;}
  try{
    const map=await surveyMapRegion(origin);
    // Mapped home endpoint is a geographic pin, not a fictional second settlement or a market.
    const homeFrame=makeFrame(origin.lat,origin.lng);
    const accesses=homeTerminal?map.ways.filter(v=>!v.bridge).flatMap(v=>[v.from,v.to]).flatMap(p=>{
      const lp=homeFrame.toLocal(...p),d=Math.hypot(...lp);
      return d<=360?[{p,lp,d:distanceKm(result.origin!,p)}]:[];
    }).filter(x=>x.d<=.35):[];
    const roadNodes=Object.values(home.roads.nodes).map(n=>[n.x,n.y] as [number,number]);
    const clearAccess=(lp:[number,number])=>!blockedPlayerCorridor(mask,lp,lp,"stone");
    const roadDist=(lp:[number,number])=>roadNodes.length?Math.min(...roadNodes.map(n=>Math.hypot(n[0]-lp[0],n[1]-lp[1]))):Infinity;
    const pool=accesses.some(x=>clearAccess(x.lp))?accesses.filter(x=>clearAccess(x.lp)):accesses;
    pool.sort((a,b)=>(roadNodes.length?roadDist(a.lp)-roadDist(b.lp):0)||a.d-b.d||a.p[0]-b.p[0]||a.p[1]-b.p[1]);
    const access=result.homeAccess??pool[0]?.p;
    if(access&&homeTerminal)result.homeAccess=[...access];
    const pivot:Neighbor|undefined=homeTerminal&&access?{id:homeTerminal,name:["",""],lng:access[0],lat:access[1],population:player!.population,form:"republic"}:undefined;
    const terminals=pivot?[...region.neighbors,pivot]:region.neighbors;
    const {mapped,retry,budgetMs}=await surveyMappedCandidates(origin,terminals,map);
    const frame=makeFrame(origin.lat,origin.lng),dem=new Map<string,Promise<Float32Array>>();
    // Never create a terminal spur on the player's behalf. Existing measured routes must reach the home pin.
    const existingHomeOnly=(l:MappedCandidate)=>!homeTerminal||l.from!==homeTerminal&&l.to!==homeTerminal||
      !l.pendingGround?.some(([a,b])=>access&&(Math.hypot(...frame.toLocal(...access).map((p,i)=>p-a[i]))<.01||Math.hypot(...frame.toLocal(...access).map((p,i)=>p-b[i]))<.01));
    const links=await fillRegionalGaps(origin,region.neighbors,mapped.filter(existingHomeOnly),map,p=>terrainAt(...frame.toLngLat(...p),dem),
      (a,b,kind)=>blockedPlayerCorridor(mask,a,b,kind),true,allow=>retry(allow).filter(existingHomeOnly),saved,Math.max(10000,budgetMs+9000),true);
    const geometry=restoreCanonicalRegionGeometry(w,origin,{...result,neighbors:undefined,links,...(map.complete&&{networkVersion:2 as const})});
    if(!geometry)return result;
    return {...result,links:geometry.links,networkVersion:geometry.networkVersion};
  }catch{return result;}
}

const object=(n:unknown):n is Record<string,unknown>=>!!n&&typeof n==="object"&&!Array.isArray(n);
function samePoint(a:LngLat,b:LngLat){return distanceKm(a,b)<=.0001;}
// Save only the surveyed graph. Identity/projection comes from canon, never a saved V4 neighbor's stock.
// Structural verification does not recreate a road or elevate an unknown OSM response into proof.
export function restoreCanonicalRegionGeometry(w:WorldState,origin:Pick<RegionOrigin,"lng"|"lat">,raw:unknown):Region|null{
  const fresh=canonicalRegion(w,origin);
  if(!object(raw)||!isLngLat(raw.origin)||raw.origin[0]!==origin.lng||raw.origin[1]!==origin.lat||
     raw.networkVersion!==undefined&&raw.networkVersion!==2)return null;
  const ids=new Map<string,LngLat>(fresh.neighbors.map(n=>[n.id,[n.lng,n.lat]]));
  if(raw.homeTerminal!==undefined){
    const home=w.settlements[w.playerSettlementId];
    if(raw.homeTerminal!==w.playerSettlementId||home?.mode!=="localRef"||home.lngLat[0]!==origin.lng||home.lngLat[1]!==origin.lat)return null;
    const access=raw.homeAccess??home.lngLat;
    if(!isLngLat(access)||distanceKm(home.lngLat,access)>.35)return null;
    ids.set(w.playerSettlementId,access);
    fresh.homeTerminal=w.playerSettlementId;
    if(raw.homeAccess!==undefined)fresh.homeAccess=[...access];
  }
  if(raw.homeAccess!==undefined&&raw.homeTerminal===undefined)return null;
  if(raw.neighbors!==undefined){
    if(!Array.isArray(raw.neighbors)||raw.neighbors.length!==fresh.neighbors.length)return null;
    const seen=new Set<string>();
    for(const n of raw.neighbors){
      if(!object(n)||typeof n.id!=="string"||seen.has(n.id)||n.id===fresh.homeTerminal||"economy" in n||"stock" in n||"stores" in n||"ordinalInventory" in n||"local" in n||"scene" in n)return null;
      const p=ids.get(n.id);if(!p||n.lng!==p[0]||n.lat!==p[1])return null;seen.add(n.id);
    }
  }
  fresh.origin=[origin.lng,origin.lat];
  if(raw.links===undefined)return fresh;
  if(!Array.isArray(raw.links)||raw.links.length>256)return null;
  const links:RegionalLink[]=[],pairs=new Set<string>();
  let total=0;
  for(const l of raw.links){
    if(!object(l)||typeof l.from!=="string"||typeof l.to!=="string"||l.from===l.to||!ids.has(l.from)||!ids.has(l.to)||
       l.level!=="path"&&l.level!=="dirt"&&l.level!=="stone"||l.source!==undefined&&l.source!=="generated"||
       l.source==="generated"&&(l.from===fresh.homeTerminal||l.to===fresh.homeTerminal)||"pendingGround" in l||"pendingDecks" in l||
       !Array.isArray(l.sections)||!l.sections.length||l.sections.length>512)return null;
    const key=[l.from,l.to].sort().join("|");if(pairs.has(key))return null;pairs.add(key);
    const sections:RegionalLink["sections"]=[];
    let cursor=ids.get(l.from)!,km=0;
    for(const sec of l.sections){
      if(!object(sec)||typeof sec.bridge!=="boolean"||!Array.isArray(sec.points)||sec.points.length<2||sec.points.length>1024||
        !sec.points.every(isLngLat)||(total+=sec.points.length)>128_000)return null;
      if(!samePoint(cursor,sec.points[0]))return null;
      for(let i=1;i<sec.points.length;i++){const len=distanceKm(sec.points[i-1],sec.points[i]);if(len>65)return null;km+=len;}
      cursor=sec.points.at(-1)!;
      sections.push({bridge:sec.bridge,points:sec.points.map(p=>[p[0],p[1]])});
    }
    if(!samePoint(cursor,ids.get(l.to)!)||km<=0||km>250)return null;
    links.push({from:l.from,to:l.to,level:l.level,sections,...(l.source==="generated"&&{source:"generated" as const})});
  }
  if(raw.removedLinks!==undefined&&!validRemovedLinks(raw.removedLinks))return null;
  const removedLinks=raw.removedLinks&&raw.removedLinks.length?[...raw.removedLinks]:undefined;
  return {...fresh,links,...(removedLinks&&{removedLinks}),...(raw.networkVersion===2&&{networkVersion:2 as const})};
}
export interface RegionalAdjacency {from:string;to:string;distanceKm:number;kind:"surveyed-road"}
// Geographical travel graph only from certified physical segments. No inferred transoceanic routes.
// Existing A/B trade or diplomacy has no effect; the route engine remains the authority for a dispatch.
export function regionalAdjacency(w:WorldState,region:Region):RegionalAdjacency[]{
  return (region.links??[]).flatMap(l=>{
    if(!Object.hasOwn(w.settlements,l.from)||!Object.hasOwn(w.settlements,l.to)||l.from===l.to||!l.sections.length)return [];
    const endpoint=(id:string)=>id===region.homeTerminal&&region.homeAccess?region.homeAccess:w.settlements[id].lngLat;
    let km=0,previous=endpoint(l.from);for(const s of l.sections){if(s.points.length<2||!s.points.every(isLngLat)||distanceKm(previous,s.points[0])>0.0001)return [];previous=s.points[s.points.length-1];
      for(let i=1;i<s.points.length;i++)km+=distanceKm(s.points[i-1],s.points[i]);}
    return km>0&&distanceKm(previous,endpoint(l.to))<=0.0001?[{from:l.from,to:l.to,distanceKm:km,kind:"surveyed-road" as const}]:[];
  }).sort((a,b)=>a.from<b.from?-1:a.from>b.from?1:a.to<b.to?-1:a.to>b.to?1:0);
}
export interface CorridorCandidate {a:string;b:string;km:number;id:string}
const fixedNodes=new Map([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n]));
export function canonicalCorridorCandidates(w:WorldState):CorridorCandidate[]{
  const towns=Object.values(w.settlements).filter(t=>t.mode==="aggregate"&&fixedNodes.has(t.id)).sort((a,b)=>a.id<b.id?-1:1);
  return towns.flatMap((a,i)=>towns.slice(i+1).flatMap(b=>{
    const km=distanceKm(a.lngLat,b.lngLat);
    return km>0&&km<=65?[{a:a.id,b:b.id,km,id:"corridor:"+a.id+":"+b.id}]:[];
  })).sort((a,b)=>a.km-b.km||(a.id<b.id?-1:1));
}
export interface CertifiedCorridor extends CorridorCandidate {metres:number;open:true;link:RegionalLink}
// One deliberately bounded request. A caller may rotate candidates weekly. No globe-wide fetch and no straight ocean edges.
const pending=new Map<string,Promise<CertifiedCorridor|undefined>>();
export function surveyAggregateCorridor(w:WorldState,a:string,b:string):Promise<CertifiedCorridor|undefined>{
  const candidate=canonicalCorridorCandidates(w).find(c=>c.a===a&&c.b===b||c.a===b&&c.b===a);
  if(!candidate)return Promise.resolve(undefined);
  const routeKey=candidate.id+":"+w.settlements[candidate.a].lngLat.join(":")+":"+w.settlements[candidate.b].lngLat.join(":");
  const old=pending.get(routeKey);if(old)return old;
  if(pending.size>=2)return Promise.resolve(undefined);
  const task=async():Promise<CertifiedCorridor|undefined>=>{
    const wa=w.settlements[candidate.a],wb=w.settlements[candidate.b],p=wa.lngLat,q=wb.lngLat;
    const midpoint:RegionOrigin={lng:normalizedLng(p[0]+normalizedLng(q[0]-p[0])/2),lat:(p[1]+q[1])/2,foundedAt:0};
    const neighbors=[wa,wb].map(v=>({id:v.id,name:[...fixedNodes.get(v.id)!.name] as [string,string],lng:v.lngLat[0],lat:v.lngLat[1],population:v.population,form:"republic" as const}));
    try{
      const map=await surveyMapRegion(midpoint),{mapped,retry,budgetMs}=await surveyMappedCandidates(midpoint,neighbors,map),frame=makeFrame(midpoint.lat,midpoint.lng);
      const dem=new Map<string,Promise<Float32Array>>();
      // A known route may have a short positively surveyed gate spur, but no invented intercontinental or global roads.
      const links=await fillRegionalGaps(midpoint,neighbors,mapped,map,p=>terrainAt(...frame.toLngLat(...p),dem),()=>false,false,retry,[],budgetMs);
      for(const link of links){
        const matched=regionalAdjacency(w,{neighbors,links:[link]})[0];
        if(matched&&[matched.from,matched.to].includes(candidate.a)&&[matched.from,matched.to].includes(candidate.b))
          {const result:CertifiedAggregateCorridor={...candidate,metres:Math.ceil(matched.distanceKm*1000),open:true,link};if(validAggregateCorridor(w,result))return result;}
      }
    }catch{/* No edge. Retry when observations are available. */}
  };
  const request=task().finally(()=>pending.delete(routeKey));pending.set(routeKey,request);return request;
}
export type CertifiedAggregateCorridor=CertifiedCorridor;
// Geometry only, suited to an independently validated WorldState. It checks every segment and the
// exact derived price distance. A sealed saved corridor is historical survey evidence, not a new tile fetch.
export function validAggregateCorridor(w:WorldState,value:unknown):value is CertifiedAggregateCorridor{
  if(!object(value)||typeof value.a!=="string"||typeof value.b!=="string"||value.a>=value.b||!fixedNodes.has(value.a)||!fixedNodes.has(value.b)||
     value.id!=="corridor:"+value.a+":"+value.b||value.open!==true||!Number.isSafeInteger(value.metres)||typeof value.km!=="number")return false;
  const a=w.settlements[value.a],b=w.settlements[value.b],l=value.link;
  if(!a||!b||!object(l)||l.source!==undefined||"pendingGround" in l||"pendingDecks" in l||typeof l.from!=="string"||typeof l.to!=="string"||l.from===l.to||
    ![l.from,l.to].includes(value.a)||![l.from,l.to].includes(value.b)||l.level!=="path"&&l.level!=="dirt"&&l.level!=="stone"||
    !Array.isArray(l.sections)||!l.sections.length||l.sections.length>512)return false;
  const chord=distanceKm(a.lngLat,b.lngLat);if(chord<=0||chord>65||Math.abs(chord-value.km)>1e-8)return false;
  let previous=w.settlements[l.from].lngLat,total=0,km=0;
  for(const s of l.sections){
    if(!object(s)||typeof s.bridge!=="boolean"||!Array.isArray(s.points)||s.points.length<2||s.points.length>1024||
      (total+=s.points.length)>16384||!s.points.every(isLngLat)||!samePoint(previous,s.points[0]))return false;
    for(let i=1;i<s.points.length;i++){const m=distanceKm(s.points[i-1],s.points[i]);if(m>65)return false;km+=m;}
    previous=s.points.at(-1)!;
  }
  return samePoint(previous,w.settlements[l.to].lngLat)&&km>0&&km<=250&&Math.ceil(km*1000)===value.metres;
}
export function validAggregateCorridors(w:WorldState,raw:unknown):raw is readonly CertifiedAggregateCorridor[]{
  if(!Array.isArray(raw)||raw.length>128)return false;
  const seen=new Set<string>();
  for(const c of raw){if(!validAggregateCorridor(w,c)||seen.has(c.id))return false;seen.add(c.id);}
  return true;
}
