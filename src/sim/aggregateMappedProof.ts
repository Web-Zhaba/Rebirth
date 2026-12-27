import {isSealedCheckpointTree} from "./saveGeometry";

import type { LngLat, WorldState } from "./worldTypes";
import type { RegionalLink } from "./region";
import { CANON_NODES,LEGACY_CANON_NODES,INDEPENDENT_NODES,usesLegacyCityPads } from "./worldCanon";
import { distanceKm,isLngLat } from "./canon/earth";
import lakes from "../../data/official-corridors/lakes.v1.json";

// Historical geographic transport proof for distant aggregate towns only.
// No participant gets a local deck elevation, no rendering or constructed bridge is inferred.
interface SurfaceObservation {stationM:[number,number];measurements:number;medianNAVD88M:number;q10M:number;q90M:number}
interface LidarEvidence {
  sourceUrl:string;sourceSha256:string;sourceId:string;acquisitionYear:number;fileBytes:number;
  datumHorizontal:string;datumVertical:string;metadata:string;license:string;
  observedReturnsCsvSha256:string;profileSha256:string;observations:SurfaceObservation[];claim:string;
}
export interface OfficialDeckEvidence {
  nbiId:string; inventoryYear:number; inspection:string; openStatus:"A";
  clearanceM:number; lengthM:number; widthM:number; location:LngLat;
  carries:string; crosses:string; sourceUrl:string;recordSha256:string;lidar:LidarEvidence;
  separatedOsmWayIds:number[];
}
interface SourceEdge {wayId:number;version:number;nodes:[number,number]}
interface BankObservation {point:LngLat;land:"forest"|"meadow"|"sand"|"rock";elevation:number;slope:number}
interface MappedDeck {
  bridge:true;points:LngLat[];osmWayId:number;osmWayVersion:number;osmNodeIds:number[];
  layer:number;bankProof:"both-dry";banks:BankObservation[];topology:"private-interior";deckMetres:number;surveyMetres:number;
}
export type AggregateMappedSection =
  {kind:"mapped-ground";bridge:false;points:LngLat[];hydro:"mapped-dry";hydroZ12:"land";hydroZ14:"land";topology:"exact-source";sourceEdges:SourceEdge[]} |
  {kind:"mapped-connector";bridge:false;points:LngLat[];hydro:"fine-dry";terrain:"buildableApproach";surveyMetres:number} |
  (MappedDeck&{kind:"mapped-river";hydroZ12:"river";hydroZ14:"river"}) |
  (MappedDeck&{kind:"official-dry-overpass";hydroZ12:"land";hydroZ14:"land";official:OfficialDeckEvidence});
export interface ApprovedMappedAggregateCorridor {
  kind:"official-mapped-aggregate-v1"; aggregateOnly:true; open:true;
  id:string; a:string;b:string;metres:number;
  link:Omit<RegionalLink,"sections"|"source">&{sections:AggregateMappedSection[]};
  source:{map:"OpenStreetMap";hydrology:"OpenFreeMap";dem:"Terrarium";observedAt:string;rawSourceHashes:{name:string;sha256:string}[]};
}
const fixed=new Map([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.lngLat]));
const legacyFixed=new Map([...LEGACY_CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.lngLat]));
const object=(o:unknown):o is Record<string,unknown>=>!!o&&typeof o==="object"&&!Array.isArray(o);
const keys=(o:Record<string,unknown>,fields:string[])=>Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
const exact=(a:LngLat,b:LngLat)=>a[0]===b[0]&&a[1]===b[1];
const finite=(x:unknown):x is number=>typeof x==="number"&&Number.isFinite(x);
const pos=(x:unknown):x is number=>finite(x)&&x>0;
const uint=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0;
const points=(x:unknown):x is LngLat[]=>Array.isArray(x)&&x.length>=2&&x.length<=16384&&x.every(isLngLat)&&x.slice(1).every((p,i)=>distanceKm(x[i],p)>1e-8);
const length=(pts:readonly LngLat[])=>pts.slice(1).reduce((sum,p,i)=>sum+distanceKm(pts[i],p)*1000,0);
const string=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=250&&!/[\u0000-\u001f]/u.test(v);
const digest=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const dryLand=(v:unknown)=>v==="forest"||v==="meadow"||v==="sand"||v==="rock";
const banks=(b:unknown,geometry:LngLat[])=>Array.isArray(b)&&b.length===2&&b.every((v,i)=>object(v)&&
  keys(v,["point","land","elevation","slope"])&&isLngLat(v.point)&&exact(v.point,geometry[i===0?0:geometry.length-1])&&
  dryLand(v.land)&&finite(v.elevation)&&finite(v.slope)&&v.slope>=0&&v.slope<=36);
function validLidar(v:unknown,deckMetres:number):v is LidarEvidence{
  if(!object(v)||!keys(v,["sourceUrl","sourceSha256","sourceId","acquisitionYear","fileBytes","datumHorizontal","datumVertical","metadata","license",
    "observedReturnsCsvSha256","profileSha256","observations","claim"])||
    typeof v.sourceUrl!=="string"||!/^https:\/\/(?:[^/]+\.)?usgs\.gov\//i.test(v.sourceUrl)||!digest(v.sourceSha256)||
    !string(v.sourceId)||!uint(v.acquisitionYear)||v.acquisitionYear<1990||v.acquisitionYear>2100||!uint(v.fileBytes)||
    !string(v.datumHorizontal)||!string(v.datumVertical)||!v.datumVertical.includes("NAVD88")||
    typeof v.metadata!=="string"||!/^https:\/\/(?:[^/]+\.)?noaa\.gov\//i.test(v.metadata)||
    !string(v.license)||!digest(v.observedReturnsCsvSha256)||!digest(v.profileSha256)||!string(v.claim)||
    !Array.isArray(v.observations)||!v.observations.length||v.observations.length>100)return false;
  let previous=0;
  for(const o of v.observations){
    if(!object(o)||!keys(o,["stationM","measurements","medianNAVD88M","q10M","q90M"])||
      !Array.isArray(o.stationM)||o.stationM.length!==2||o.stationM[0]!==previous||!finite(o.stationM[1])||
      o.stationM[1]<=previous||o.stationM[1]-previous>2.00001||!uint(o.measurements)||
      !finite(o.medianNAVD88M)||!finite(o.q10M)||!finite(o.q90M)||o.q10M>o.medianNAVD88M||o.medianNAVD88M>o.q90M)return false;
    previous=o.stationM[1];
  }
  return Math.abs(previous-deckMetres)<=2.5;
}
function validOfficial(unknown:unknown,geometry:LngLat[],deckMetres:number):unknown is OfficialDeckEvidence{
  if(!object(unknown)||!keys(unknown,["nbiId","inventoryYear","inspection","openStatus","clearanceM","lengthM","widthM","location","carries","crosses",
    "sourceUrl","recordSha256","lidar","separatedOsmWayIds"]))return false;
  const n=unknown;
  if(typeof n.nbiId!=="string"||!/^\d{1,15}$/.test(n.nbiId)||!uint(n.inventoryYear)||n.inventoryYear<1990||n.inventoryYear>2100||
     typeof n.inspection!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(n.inspection)||n.openStatus!=="A"||
     !pos(n.clearanceM)||n.clearanceM<2.5||n.clearanceM>40||!pos(n.lengthM)||n.lengthM>180||
     !pos(n.widthM)||n.widthM<1||n.widthM>80||!isLngLat(n.location)||!string(n.carries)||!string(n.crosses)||
     typeof n.sourceUrl!=="string"||!(/^https:\/\/(?:[^/]+\.)?(?:dot\.gov|fhwa\.dot\.gov)\//i.test(n.sourceUrl)||
      n.sourceUrl==="https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/NTAD_National_Bridge_Inventory/FeatureServer/0")||
     !digest(n.recordSha256)||!validLidar(n.lidar,deckMetres)||!Array.isArray(n.separatedOsmWayIds)||!n.separatedOsmWayIds.length||
     n.separatedOsmWayIds.length>16||!n.separatedOsmWayIds.every(uint)||new Set(n.separatedOsmWayIds).size!==n.separatedOsmWayIds.length)return false;
  // Official bridge location must coincide with the mapped bridge, not merely a bridge somewhere nearby.
  const a=geometry[0],b=geometry[geometry.length-1],loc=n.location;
  const near=distanceKm(a,loc)+distanceKm(loc,b)-distanceKm(a,b);
  return near<=.06&&Math.min(distanceKm(a,loc),distanceKm(b,loc))<=.12&&
    Math.abs(n.lengthM-deckMetres)<=Math.max(3,deckMetres*.15);
}
const deckFields=["kind","bridge","points","osmWayId","osmWayVersion","osmNodeIds","layer","hydroZ12","hydroZ14","bankProof","banks",
  "topology","deckMetres","surveyMetres"];
export function validMappedAggregateProof(w:WorldState,value:unknown):value is ApprovedMappedAggregateCorridor{
  if(!object(value)||!keys(value,["kind","aggregateOnly","open","id","a","b","metres","link","source"])||
    value.kind!=="official-mapped-aggregate-v1"||value.aggregateOnly!==true||value.open!==true||
    typeof value.a!=="string"||typeof value.b!=="string"||value.a>=value.b||!fixed.has(value.a)||!fixed.has(value.b)||
    value.id!=="mapped-aggregate:"+value.a+":"+value.b||!uint(value.metres)||value.metres>250000)return false;
  const a=w.settlements[value.a],b=w.settlements[value.b],pads=usesLegacyCityPads(w)?legacyFixed:fixed,p=pads.get(value.a)!,q=pads.get(value.b)!;
  if(!a||!b||!exact(a.lngLat,p)||!exact(b.lngLat,q)||distanceKm(p,q)>65)return false;
  const l=value.link,s=value.source;
  if(!object(s)||!keys(s,["map","hydrology","dem","observedAt","rawSourceHashes"])||s.map!=="OpenStreetMap"||s.hydrology!=="OpenFreeMap"||s.dem!=="Terrarium"||
    typeof s.observedAt!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(s.observedAt)||!Number.isFinite(Date.parse(s.observedAt))||
    !Array.isArray(s.rawSourceHashes)||!s.rawSourceHashes.length||s.rawSourceHashes.length>100)return false;
  const hashNames=new Set<string>();
  for(const h of s.rawSourceHashes){
    if(!object(h)||!keys(h,["name","sha256"])||!string(h.name)||hashNames.has(h.name)||!digest(h.sha256))return false;
    hashNames.add(h.name);
  }
  if(!object(l)||!keys(l,["from","to","level","sections"])||l.from!==value.a||l.to!==value.b||
    l.level!=="path"&&l.level!=="dirt"&&l.level!=="stone"||!Array.isArray(l.sections)||!l.sections.length||l.sections.length>512)return false;
  let previous=p,metres=0,count=0,dryDecks=0,previousNode:number|undefined;
  const deckWays=new Set<number>(),groundWays=new Set<number>(),visitedNodes=new Set<number>();
  // Validate source-node continuity of the supplied ordered path, rather than a coincident XY crossing.
  // Source authenticity (including all surrounding original ways) is verified by offline audit and exact registry equality.
  const appendNodes=(ids:unknown,n:number):boolean=>{
    if(!Array.isArray(ids)||ids.length!==n||!ids.every(uint)||previousNode!==undefined&&ids[0]!==previousNode)return false;
    for(const id of previousNode===undefined?ids:ids.slice(1)){
      if(visitedNodes.has(id))return false;
      visitedNodes.add(id);
    }
    previousNode=ids[ids.length-1];
    return true;
  };
  for(const [i,t] of l.sections.entries()){
    if(!object(t)||!points(t.points)||!exact(previous,t.points[0])||(count+=t.points.length)>16384)return false;
    const m=length(t.points);if(m<=0||m>65_000)return false;
    if(t.kind==="mapped-ground"){
      if(!keys(t,["kind","bridge","points","hydro","hydroZ12","hydroZ14","topology","sourceEdges"])||t.bridge!==false||t.hydro!=="mapped-dry"||
        t.hydroZ12!=="land"||t.hydroZ14!=="land"||t.topology!=="exact-source"||!Array.isArray(t.sourceEdges)||t.sourceEdges.length!==t.points.length-1)return false;
      for(const edge of t.sourceEdges){
        if(!object(edge)||!keys(edge,["wayId","version","nodes"])||!uint(edge.wayId)||!uint(edge.version)||
          deckWays.has(edge.wayId)||!appendNodes(edge.nodes,2))return false;
        groundWays.add(edge.wayId);
      }
    }else if(t.kind==="mapped-connector"){
      if(!keys(t,["kind","bridge","points","hydro","terrain","surveyMetres"])||t.bridge!==false||t.hydro!=="fine-dry"||
        t.terrain!=="buildableApproach"||(i!==0&&i!==l.sections.length-1)||m>350||!pos(t.surveyMetres)||t.surveyMetres>350)return false;
    }else if(t.kind==="mapped-river"||t.kind==="official-dry-overpass"){
      const dry=t.kind==="official-dry-overpass",hydro=dry?"land":"river";
      if(!keys(t,dry?[...deckFields,"official"]:deckFields)||t.bridge!==true||!uint(t.osmWayId)||!uint(t.osmWayVersion)||
        deckWays.has(t.osmWayId)||groundWays.has(t.osmWayId)||!uint(t.layer)||t.layer>4||t.hydroZ12!==hydro||t.hydroZ14!==hydro||
        t.bankProof!=="both-dry"||!banks(t.banks,t.points)||t.topology!=="private-interior"||!pos(t.deckMetres)||t.deckMetres>180||
        !pos(t.surveyMetres)||t.surveyMetres>180||Math.abs(t.deckMetres-m)>.2||!appendNodes(t.osmNodeIds,t.points.length))return false;
      if(dry){
        if(!validOfficial(t.official,t.points,t.deckMetres)||t.official.separatedOsmWayIds.includes(t.osmWayId))return false;
        dryDecks++;
      }
      deckWays.add(t.osmWayId);
    }else return false;
    previous=t.points[t.points.length-1];metres+=m;
  }
  return dryDecks>0&&exact(previous,q)&&Math.ceil(metres)===value.metres;
}
function freeze<T>(value:T):T{
  if(value&&typeof value==="object"&&!Object.isFrozen(value)){
    for(const child of Object.values(value))freeze(child);
    Object.freeze(value);
  }
  return value;
}
// This separately licensed data record passed original OSM topology, two-zoom hydrology,
// dry terminal/bank measurements, NBI and LiDAR source audit. Shape validation is NOT survey certification.
export const VERIFIED_MAPPED_AGGREGATE_PROOFS:readonly ApprovedMappedAggregateCorridor[]=freeze([lakes as unknown as ApprovedMappedAggregateCorridor]);
// Compare with the immutable licensed record directly. Sorting and serializing its
// thousands of coordinates and source-edge objects for every checkpoint is wasteful.
// Shape and world/anchor checks still run first; property order is immaterial.
function sameProof(a:unknown,b:unknown):boolean {
  if(a===b)return true;
  if(a===null||b===null||typeof a!=="object"||typeof b!=="object")return false;
  if(Array.isArray(a)||Array.isArray(b)){
    if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(!sameProof(a[i],b[i]))return false;
    return true;
  }
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>;
  const names=Object.keys(left);
  if(names.length!==Object.keys(right).length)return false;
  for(const name of names)if(!Object.hasOwn(right,name)||!sameProof(left[name],right[name]))return false;
  return true;
}
const validatedProofs=new WeakMap<object,number>();
export function verifiedMappedAggregateProof(w:WorldState,value:unknown):value is ApprovedMappedAggregateCorridor{
  const immutable=isSealedCheckpointTree(value);
  // Cached geometry is applicable only to the same canonical coordinates.
  // An old-pad migration, removed endpoint or moved anchor must be rechecked.
  if(immutable&&object(value)&&typeof value.a==="string"&&typeof value.b==="string"){
    const legacy=usesLegacyCityPads(w),bit=legacy?1:2,pads=legacy?legacyFixed:fixed,p=pads.get(value.a),q=pads.get(value.b);
    if(p&&q&&((validatedProofs.get(value)??0)&bit)){
      const a=w.settlements[value.a],b=w.settlements[value.b];
      return !!a&&!!b&&exact(a.lngLat,p)&&exact(b.lngLat,q);
    }
  }
  const ok=validMappedAggregateProof(w,value)&&VERIFIED_MAPPED_AGGREGATE_PROOFS.some(p=>p.id===value.id&&sameProof(p,value));
  if(ok&&immutable)validatedProofs.set(value,(validatedProofs.get(value)??0)|(usesLegacyCityPads(w)?1:2));
  return ok;
}
export function availableMappedAggregateProof(w:WorldState,value:unknown):value is ApprovedMappedAggregateCorridor{
  return verifiedMappedAggregateProof(w,value)&&w.settlements[value.a].mode==="aggregate"&&w.settlements[value.b].mode==="aggregate";
}
