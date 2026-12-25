import type { Batch } from "./itemTypes";
import type { LngLat, WorldState } from "./worldTypes";
import type { Land } from "../world/landcover";
import { makeFrame } from "../world/frame";
import { CANON_NODES,LEGACY_CANON_NODES,INDEPENDENT_NODES,usesLegacyCityPads } from "./worldCanon";
import { distanceKm,isLngLat } from "./canon/earth";
import { segmentCost, ROAD_KINDS } from "./roads";
import type { RegionalLink } from "./region";

// A repaired historical alignment is a plan, never the existing mapped certificate.
// In particular an actual dry overpass is NOT a ground crossing just because the DEM under it is dry.
export interface DrySegmentSurvey {
  from:LngLat;to:LngLat;
  // Centres at intervals <=4m (even entries boundary, odd entries midpoint); both shoulders at every centre.
  centre:Land[];elevations:number[];shoulders:Land[];slopes:number[];
  hydro:"fine-dry"; topologicalClearance:"no-grade-separated-crossing";
}
type Ground={kind:"mapped-ground";bridge:false;points:LngLat[];wayIds:number[];hydro:"mapped-dry";topology:"exact-source"};
type River={kind:"mapped-river";bridge:true;points:LngLat[];osmWayId:number;hydroZ12:"river";hydroZ14:"river";bankProof:"both-dry";topology:"private-interior";deckMetres:number};
type Connector={kind:"mapped-connector";bridge:false;points:LngLat[];survey:DrySegmentSurvey[]};
type Generated={kind:"generated-dry";bridge:false;points:LngLat[];osmWayId:number};
export type RepairSection=Ground|River|Connector|Generated;
export interface AggregateRepairPlan {
  kind:"surveyed-aggregate-repair-v1";
  id:string;a:string;b:string;metres:number;
  link:Omit<RegionalLink,"sections"|"source">&{sections:RepairSection[]};
  repair:{osmWayId:number;level:"path";lngLat:LngLat[];origin:LngLat;laborHours:number[];materials:Batch[];survey:DrySegmentSurvey[]};
  source:{map:"OpenStreetMap";hydrology:"OpenFreeMap";dem:"Terrarium";observedAt:string;digest:string};
}
const fixed=new Map([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.lngLat]));
const legacyFixed=new Map([...LEGACY_CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.lngLat]));
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const pos=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n)&&n>0;
const uint=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0;
const keys=(o:Record<string,unknown>,fields:string[])=>Object.keys(o).every(k=>fields.includes(k))&&fields.every(k=>Object.hasOwn(o,k));
const exact=(a:LngLat,b:LngLat)=>a[0]===b[0]&&a[1]===b[1];
const close=(a:LngLat,b:LngLat)=>distanceKm(a,b)<=.0001;
const dryLand=(v:unknown):v is Land=>v==="forest"||v==="meadow"||v==="sand"||v==="rock";
const length=(pts:readonly LngLat[])=>pts.slice(1).reduce((sum,p,i)=>sum+distanceKm(pts[i],p)*1000,0);
const points=(x:unknown):x is LngLat[]=>Array.isArray(x)&&x.length>=2&&x.length<=16384&&x.every(isLngLat)&&x.slice(1).every((p,i)=>distanceKm(x[i],p)>1e-8);
const idValid=(s:unknown):s is number=>uint(s);

// Recompute, do not trust a supplied bill. All prospective new ground must have real dry centre,
// shoulders, terrain samples and separately positively surveyed grade/topology.
export function drySegmentLabor(origin:LngLat,a:LngLat,b:LngLat,raw:unknown):number|null{
  if(!object(raw)||!keys(raw,["from","to","centre","elevations","shoulders","slopes","hydro","topologicalClearance"])||
    !isLngLat(raw.from)||!isLngLat(raw.to)||!exact(raw.from,a)||!exact(raw.to,b)||
    raw.hydro!=="fine-dry"||raw.topologicalClearance!=="no-grade-separated-crossing"||
    !Array.isArray(raw.centre)||raw.centre.length<3||raw.centre.length>2049||raw.centre.length%2!==1||!raw.centre.every(dryLand)||
    !Array.isArray(raw.elevations)||raw.elevations.length!==raw.centre.length||!raw.elevations.every(Number.isFinite)||
    !Array.isArray(raw.shoulders)||raw.shoulders.length!==raw.centre.length*2||!raw.shoulders.every(dryLand)||
    !Array.isArray(raw.slopes)||raw.slopes.length!==raw.centre.length*3||raw.slopes.some(s=>typeof s!=="number"||!Number.isFinite(s)||s<0||s>36))return null;
  const frame=makeFrame(origin[1],origin[0]),p=frame.toLocal(...a),q=frame.toLocal(...b),len=Math.hypot(p[0]-q[0],p[1]-q[1]);
  if(len<=0||len>24_000||len/(raw.centre.length-1)>4.000001)return null;
  const parts=raw.centre.filter((_,i)=>i%2===1),elev=raw.elevations.filter((_,i)=>i%2===0);
  const c=segmentCost({length:len,land:parts,elev,ends:[raw.centre[0],raw.centre.at(-1)!]},"path");
  return c.ok&&c.labor>0&&c.stone===0?c.labor:null;
}
export function validRepairPlan(w:WorldState,value:unknown):value is AggregateRepairPlan{
  if(!object(value)||!keys(value,["kind","id","a","b","metres","link","repair","source"])||
    value.kind!=="surveyed-aggregate-repair-v1"||typeof value.a!=="string"||typeof value.b!=="string"||value.a>=value.b||
    !fixed.has(value.a)||!fixed.has(value.b)||!uint(value.metres)||value.metres>250000)return false;
  const a=w.settlements[value.a],b=w.settlements[value.b],pads=usesLegacyCityPads(w)?legacyFixed:fixed,p=pads.get(value.a)!,q=pads.get(value.b)!;
  if(!a||!b||!exact(a.lngLat,p)||!exact(b.lngLat,q)||distanceKm(p,q)>65)return false;
  const r=value.repair,l=value.link,s=value.source;
  if(!object(s)||!keys(s,["map","hydrology","dem","observedAt","digest"])||s.map!=="OpenStreetMap"||s.hydrology!=="OpenFreeMap"||s.dem!=="Terrarium"||
    typeof s.observedAt!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(s.observedAt)||!Number.isFinite(Date.parse(s.observedAt))||
    typeof s.digest!=="string"||!/^[a-f0-9]{64}$/.test(s.digest))return false;
  if(!object(r)||!keys(r,["osmWayId","level","lngLat","origin","laborHours","materials","survey"])||!idValid(r.osmWayId)||
     value.id!=="repair:"+value.a+":"+value.b+":"+r.osmWayId||r.level!=="path"||!points(r.lngLat)||r.lngLat.length>256||
     !isLngLat(r.origin)||!exact(r.origin,r.lngLat[0])||
     !Array.isArray(r.laborHours)||r.laborHours.length!==r.lngLat.length-1||!r.laborHours.every(pos)||
     !Array.isArray(r.materials)||r.materials.length!==0||ROAD_KINDS.path.stone!==undefined||
     !Array.isArray(r.survey)||r.survey.length!==r.laborHours.length||length(r.lngLat)>24000)return false;
  for(let i=0;i<r.laborHours.length;i++){const cost=drySegmentLabor(r.origin,r.lngLat[i],r.lngLat[i+1],r.survey[i]);if(cost===null||Math.abs(cost-r.laborHours[i])>1e-6)return false;}
  if(!object(l)||!keys(l,["from","to","level","sections"])||l.from!==value.a||l.to!==value.b||
    l.level!=="path"&&l.level!=="dirt"&&l.level!=="stone"||!Array.isArray(l.sections)||!l.sections.length||l.sections.length>512)return false;
  let previous=p,km=0,count=0,repairs=0;
  for(const [i,t] of l.sections.entries()){
    if(!object(t)||!points(t.points)||!close(previous,t.points[0])||(count+=t.points.length)>16384)return false;
    const metres=length(t.points);if(metres<=0||metres>65_000)return false;
    if(t.kind==="mapped-ground"){
      if(!keys(t,["kind","bridge","points","wayIds","hydro","topology"])||t.bridge!==false||!Array.isArray(t.wayIds)||
        t.wayIds.length!==t.points.length-1||!t.wayIds.every(idValid)||t.hydro!=="mapped-dry"||t.topology!=="exact-source")return false;
    }else if(t.kind==="mapped-river"){
      if(!keys(t,["kind","bridge","points","osmWayId","hydroZ12","hydroZ14","bankProof","topology","deckMetres"])||t.bridge!==true||!idValid(t.osmWayId)||
        t.hydroZ12!=="river"||t.hydroZ14!=="river"||t.bankProof!=="both-dry"||t.topology!=="private-interior"||
        !pos(t.deckMetres)||t.deckMetres>180||Math.abs(t.deckMetres-metres)>0.1)return false;
    }else if(t.kind==="mapped-connector"){
      if(!keys(t,["kind","bridge","points","survey"])||t.bridge!==false||(i!==0&&i!==l.sections.length-1)||metres>350||
        !Array.isArray(t.survey)||t.survey.length!==t.points.length-1)return false;
      for(let j=1;j<t.points.length;j++)if(drySegmentLabor(t.points[0],t.points[j-1],t.points[j],t.survey[j-1])===null)return false;
    }else if(t.kind==="generated-dry"){
      if(!keys(t,["kind","bridge","points","osmWayId"])||t.bridge!==false||t.osmWayId!==r.osmWayId||
        ++repairs!==1||t.points.length!==r.lngLat.length||!t.points.every((v,i)=>exact(v,(r.lngLat as LngLat[])[i])))return false;
    }else return false;
    previous=t.points[t.points.length-1];km+=metres;
  }
  return repairs===1&&close(previous,q)&&Math.ceil(km)===value.metres;
}

// Only exact reviewed, versioned real survey artifacts may become gameplay construction plans.
// Empty until a complete live corridor is independently proved; structural fixture objects do not grant trust.
export const VERIFIED_REPAIR_PLANS:readonly AggregateRepairPlan[]=Object.freeze([]);
const canonical=(v:unknown):string=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?`[${v.map(canonical).join(",")}]`:
 `{${Object.keys(v as Record<string,unknown>).sort().map(k=>JSON.stringify(k)+":"+canonical((v as Record<string,unknown>)[k])).join(",")}}`;
export function verifiedRepairPlan(w:WorldState,plan:unknown):plan is AggregateRepairPlan{
  return validRepairPlan(w,plan)&&VERIFIED_REPAIR_PLANS.some(p=>p.id===plan.id&&canonical(p)===canonical(plan));
}
