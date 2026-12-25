import type {Frame} from "../world/frame";
import type {Neighbor,Region,RegionalLink} from "./region";
export type RegionalPoint=[number,number];
export const regionalDistance=(a:RegionalPoint,b:RegionalPoint)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const regionalVertexKey=(p:RegionalPoint)=>p.map(v=>Math.round(v*1000)).join(",");
export const REGIONAL_JOIN_M=4;
export const regionalSegmentKey=(a:RegionalPoint,b:RegionalPoint,level:RegionalLink["level"])=>[regionalVertexKey(a),regionalVertexKey(b)].sort().join("|")+":"+level;

// The home pin is a surveyed point on the inherited road, not a second town or an automatic feeder.
export function regionalTerminals(region:Pick<Region,"neighbors"|"homeTerminal"|"homeAccess"|"origin">):Neighbor[]{
 const terminals=[...region.neighbors];
 const p=region.homeAccess??region.origin;
 if(region.homeTerminal&&p&&!terminals.some(n=>n.id===region.homeTerminal))
  terminals.push({id:region.homeTerminal,lng:p[0],lat:p[1],name:["Ваше поселение","Your settlement"],population:0,form:"republic"});
 return terminals;
}
export interface RegionalRun {
 link:RegionalLink; from:string;to:string;sections:{bridge:boolean;points:RegionalPoint[]}[];
}
// The same verified, complete geometry is used for picking and physical routing.
// A broken partial link, unrelated graph crossing or non-finite section cannot invite a snap.
export function projectRegionalLinks(region:Pick<Region,"neighbors"|"links"|"homeTerminal"|"homeAccess"|"origin">,frame:Frame):RegionalRun[]{
 const pos=new Map(regionalTerminals(region).map(n=>[n.id,frame.toLocal(n.lng,n.lat)]));
 const out:RegionalRun[]=[];
 for(const link of region.links??[]){
  const from=pos.get(link.from),to=pos.get(link.to);
  if(!from||!to||link.from===link.to||!link.sections.length||!["path","dirt","stone"].includes(link.level))continue;
  const sections:RegionalRun["sections"]=[];let last:RegionalPoint|undefined,length=0,ok=true;
  for(const section of link.sections){
   if(section.points.length<2){ok=false;break;}
   const points=section.points.map(p=>frame.toLocal(...p));
   if(points.some(p=>!p.every(Number.isFinite))||last&&regionalDistance(last,points[0])>.1){ok=false;break;}
   if(last)points[0]=last; // same surveyed seam, not a new bridge between distinct paths
   last=points.at(-1)!;for(let i=1;i<points.length;i++)length+=regionalDistance(points[i-1],points[i]);
   sections.push({bridge:section.bridge,points});
  }
  if(!ok||!last||!(length>0))continue;
  const first=sections[0].points[0];let start=link.from,end=link.to;
  if(regionalDistance(first,from)>REGIONAL_JOIN_M||regionalDistance(last,to)>REGIONAL_JOIN_M){
   if(regionalDistance(first,to)>REGIONAL_JOIN_M||regionalDistance(last,from)>REGIONAL_JOIN_M)continue;
   [start,end]=[end,start];
  }
  out.push({link,from:start,to:end,sections});
 }
 return out;
}
