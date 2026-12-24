import type { LngLat, WorldState } from "./worldTypes";
import type { RegionalLink } from "./region";
import { CANON_NODES,INDEPENDENT_NODES } from "./worldCanon";
import { distanceKm,isLngLat } from "./canon/earth";

// Historical geographic transport proof for distant aggregate towns only.
// No participant gets a local deck elevation, no rendering or constructed bridge is inferred.
export interface OfficialDeckEvidence {
  nbiId:string; inventoryYear:number; inspection:string; openStatus:"A";
  clearanceM:number; lengthM:number; widthM:number; location:LngLat;
  carries:string; crosses:string; sourceUrl:string;
}
export type AggregateMappedSection =
  {kind:"mapped-ground";bridge:false;points:LngLat[];hydro:"mapped-dry";topology:"exact-source"} |
  {kind:"mapped-connector";bridge:false;points:LngLat[];hydro:"fine-dry";terrain:"buildableApproach"} |
  {kind:"mapped-river";bridge:true;points:LngLat[];osmWayId:number;hydroZ12:"river";hydroZ14:"river";bankProof:"both-dry";topology:"private-interior";deckMetres:number} |
  {kind:"official-dry-overpass";bridge:true;points:LngLat[];osmWayId:number;osmNodeIds:number[];layer:number;hydroZ12:"land";hydroZ14:"land";
    topology:"private-interior";deckMetres:number;official:OfficialDeckEvidence};
export interface ApprovedMappedAggregateCorridor {
  kind:"official-mapped-aggregate-v1"; aggregateOnly:true; open:true;
  id:string; a:string;b:string;metres:number;
  link:Omit<RegionalLink,"sections"|"source">&{sections:AggregateMappedSection[]};
  source:{map:"OpenStreetMap";hydrology:"OpenFreeMap";dem:"Terrarium";observedAt:string;rawSourceHashes:{name:string;sha256:string}[]};
}
const fixed=new Map([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.lngLat]));
const object=(o:unknown):o is Record<string,unknown>=>!!o&&typeof o==="object"&&!Array.isArray(o);
const keys=(o:Record<string,unknown>,fields:string[])=>Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k));
const exact=(a:LngLat,b:LngLat)=>a[0]===b[0]&&a[1]===b[1];
const close=(a:LngLat,b:LngLat)=>distanceKm(a,b)<=.0001;
const pos=(x:unknown):x is number=>typeof x==="number"&&Number.isFinite(x)&&x>0;
const uint=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>0;
const points=(x:unknown):x is LngLat[]=>Array.isArray(x)&&x.length>=2&&x.length<=16384&&x.every(isLngLat)&&x.slice(1).every((p,i)=>distanceKm(x[i],p)>1e-8);
const length=(pts:readonly LngLat[])=>pts.slice(1).reduce((sum,p,i)=>sum+distanceKm(pts[i],p)*1000,0);
const string=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=250&&!/[\u0000-\u001f]/u.test(v);
function validOfficial(unknown:unknown,geometry:LngLat[],deckMetres:number):unknown is OfficialDeckEvidence{
  if(!object(unknown)||!keys(unknown,["nbiId","inventoryYear","inspection","openStatus","clearanceM","lengthM","widthM","location","carries","crosses","sourceUrl"]))return false;
  const n=unknown;
  if(typeof n.nbiId!=="string"||!/^\d{1,15}$/.test(n.nbiId)||!uint(n.inventoryYear)||n.inventoryYear<1990||n.inventoryYear>2100||
     typeof n.inspection!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(n.inspection)||n.openStatus!=="A"||
     !pos(n.clearanceM)||n.clearanceM<2.5||n.clearanceM>40||!pos(n.lengthM)||n.lengthM>180||
     !pos(n.widthM)||n.widthM<1||n.widthM>80||!isLngLat(n.location)||!string(n.carries)||!string(n.crosses)||
     typeof n.sourceUrl!=="string"||!/^https:\/\/(?:[^/]+\.)?(?:dot\.gov|fhwa\.dot\.gov)\//i.test(n.sourceUrl))return false;
  // Official bridge location must coincide with the mapped bridge, not merely a bridge somewhere nearby.
  const a=geometry[0],b=geometry[geometry.length-1],loc=n.location;
  const near=distanceKm(a,loc)+distanceKm(loc,b)-distanceKm(a,b);
  return near<=.06&&Math.min(distanceKm(a,loc),distanceKm(b,loc))<=.12&&
    Math.abs(n.lengthM-deckMetres)<=Math.max(3,deckMetres*.15);
}
export function validMappedAggregateProof(w:WorldState,value:unknown):value is ApprovedMappedAggregateCorridor{
  if(!object(value)||!keys(value,["kind","aggregateOnly","open","id","a","b","metres","link","source"])||
    value.kind!=="official-mapped-aggregate-v1"||value.aggregateOnly!==true||value.open!==true||
    typeof value.a!=="string"||typeof value.b!=="string"||value.a>=value.b||!fixed.has(value.a)||!fixed.has(value.b)||
    value.id!=="mapped-aggregate:"+value.a+":"+value.b||!uint(value.metres)||value.metres>250000)return false;
  const a=w.settlements[value.a],b=w.settlements[value.b],p=fixed.get(value.a)!,q=fixed.get(value.b)!;
  if(!a||!b||!exact(a.lngLat,p)||!exact(b.lngLat,q)||distanceKm(p,q)>65)return false;
  const l=value.link,s=value.source;
  if(!object(s)||!keys(s,["map","hydrology","dem","observedAt","rawSourceHashes"])||s.map!=="OpenStreetMap"||s.hydrology!=="OpenFreeMap"||s.dem!=="Terrarium"||
    typeof s.observedAt!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(s.observedAt)||!Number.isFinite(Date.parse(s.observedAt))||
    !Array.isArray(s.rawSourceHashes)||!s.rawSourceHashes.length||s.rawSourceHashes.length>100)return false;
  const hashNames=new Set<string>();
  for(const h of s.rawSourceHashes){
    if(!object(h)||!keys(h,["name","sha256"])||!string(h.name)||hashNames.has(h.name)||typeof h.sha256!=="string"||!/^[a-f0-9]{64}$/.test(h.sha256))return false;
    hashNames.add(h.name);
  }
  if(!object(l)||!keys(l,["from","to","level","sections"])||l.from!==value.a||l.to!==value.b||
    l.level!=="path"&&l.level!=="dirt"&&l.level!=="stone"||!Array.isArray(l.sections)||!l.sections.length||l.sections.length>512)return false;
  let previous=p,metres=0,count=0,dryDecks=0;
  const deckWays=new Set<number>(),deckNodes=new Set<number>();
  for(const [i,t] of l.sections.entries()){
    if(!object(t)||!points(t.points)||!close(previous,t.points[0])||(count+=t.points.length)>16384)return false;
    const m=length(t.points);if(m<=0||m>65_000)return false;
    if(t.kind==="mapped-ground"){
      if(!keys(t,["kind","bridge","points","hydro","topology"])||t.bridge!==false||t.hydro!=="mapped-dry"||t.topology!=="exact-source")return false;
    }else if(t.kind==="mapped-connector"){
      if(!keys(t,["kind","bridge","points","hydro","terrain"])||t.bridge!==false||t.hydro!=="fine-dry"||
        t.terrain!=="buildableApproach"||(i!==0&&i!==l.sections.length-1)||m>350)return false;
    }else if(t.kind==="mapped-river"){
      if(!keys(t,["kind","bridge","points","osmWayId","hydroZ12","hydroZ14","bankProof","topology","deckMetres"])||t.bridge!==true||
        !uint(t.osmWayId)||deckWays.has(t.osmWayId)||t.hydroZ12!=="river"||t.hydroZ14!=="river"||
        t.bankProof!=="both-dry"||t.topology!=="private-interior"||!pos(t.deckMetres)||t.deckMetres>180||
        Math.abs(t.deckMetres-m)>.2)return false;
      deckWays.add(t.osmWayId);
    }else if(t.kind==="official-dry-overpass"){
      if(!keys(t,["kind","bridge","points","osmWayId","osmNodeIds","layer","hydroZ12","hydroZ14","topology","deckMetres","official"])||t.bridge!==true||
        !uint(t.osmWayId)||deckWays.has(t.osmWayId)||!uint(t.layer)||t.layer>4||t.hydroZ12!=="land"||t.hydroZ14!=="land"||
        t.topology!=="private-interior"||!pos(t.deckMetres)||t.deckMetres>180||Math.abs(t.deckMetres-m)>.2||
        !Array.isArray(t.osmNodeIds)||t.osmNodeIds.length!==t.points.length||!t.osmNodeIds.every(uint)||
        new Set(t.osmNodeIds).size!==t.osmNodeIds.length||!validOfficial(t.official,t.points,t.deckMetres))return false;
      // No private interior source vertex may reappear as a junction, even in a different section.
      for(const id of t.osmNodeIds.slice(1,-1)){if(deckNodes.has(id))return false;deckNodes.add(id);}
      deckWays.add(t.osmWayId);dryDecks++;
    }else return false;
    previous=t.points[t.points.length-1];metres+=m;
  }
  return dryDecks>0&&close(previous,q)&&Math.ceil(metres)===value.metres;
}
export const VERIFIED_MAPPED_AGGREGATE_PROOFS:readonly ApprovedMappedAggregateCorridor[]=Object.freeze([]);
const canonical=(v:unknown):string=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?`[${v.map(canonical).join(",")}]`:
 `{${Object.keys(v as Record<string,unknown>).sort().map(k=>JSON.stringify(k)+":"+canonical((v as Record<string,unknown>)[k])).join(",")}}`;
export function verifiedMappedAggregateProof(w:WorldState,value:unknown):value is ApprovedMappedAggregateCorridor{
  return validMappedAggregateProof(w,value)&&VERIFIED_MAPPED_AGGREGATE_PROOFS.some(p=>p.id===value.id&&canonical(p)===canonical(value));
}
export function availableMappedAggregateProof(w:WorldState,value:unknown):value is ApprovedMappedAggregateCorridor{
  return verifiedMappedAggregateProof(w,value)&&w.settlements[value.a].mode==="aggregate"&&w.settlements[value.b].mode==="aggregate";
}
