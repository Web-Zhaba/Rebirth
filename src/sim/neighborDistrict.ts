import type {Neighbor,NeighborStreet} from "./region";
import type {SimState,TerrainInfo} from "./types";
import {addRoad} from "./roads";
import {playerBuildPolicy,playerLandMask,type NeighborBuildPolicy} from "./neighborCollision";
import {retryNeighborExpansion} from "./neighborLocal";
import {mappedFrontiers,type NeighborLayoutMap} from "./neighborLayout";
import {atOutcrop,reserveStone,rockSurvey} from "./neighborIndustry";
import {dayOf} from "./time";
type Pt=[number,number];
export const ANCHORS_PER_SURVEY=6;
export function finishedStreets(s:SimState){return Object.values(s.roads.edges).filter(e=>e.done>=e.labor).length;}
function frontier(s:SimState){
 const incident=new Map<number,typeof s.roads.edges[number][]>();
 for(const e of Object.values(s.roads.edges))if(e.done>=e.labor)for(const id of [e.a,e.b]){const edges=incident.get(id)??[];edges.push(e);incident.set(id,edges);}
 const allNodes=Object.values(s.roads.nodes);
 const nodes=[...incident.keys()].map(id=>s.roads.nodes[id]),degree=(id:number)=>incident.get(id)?.length??0;
 const ends=nodes.filter(n=>degree(n.id)===1).sort((a,b)=>b.id-a.id);
 const inside=nodes.filter(n=>degree(n.id)>1&&degree(n.id)<4).sort((a,b)=>degree(a.id)-degree(b.id)||Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y)||a.id-b.id);
 const second=inside.find(n=>degree(n.id)===2)??ends[1];
 // Preserve the usual end/central pair, then search the other ends and junctions in stable order.
 const anchors=[...new Set([...(ends[0]?[ends[0]]:[]),...(second?[second]:[]),...ends,...inside])];
 function ray(id:number,turn:number){
  const tip=s.roads.nodes[id],e=incident.get(id)?.[0];if(!tip||!e)return;
  const near=s.roads.nodes[e.a===id?e.b:e.a],dx=(tip.x-near.x)/e.length,dy=(tip.y-near.y)/e.length;
  const [a,b]=[[dx,dy],[-dy,dx],[dy,-dx]][turn];
  const from:Pt=[tip.x,tip.y],to:Pt=[tip.x+a*96,tip.y+b*96];
  if(Math.max(Math.abs(to[0]),Math.abs(to[1]))>1800 || allNodes.some(n=>Math.hypot(n.x-to[0],n.y-to[1])<10))return;
  const r=addRoad(s.roads,[from,to],"dirt",1,[1]);return r.ok?{from,to,r}:undefined;
 }
 return {anchors,degree,ray};
}
type GateRay=NonNullable<ReturnType<ReturnType<typeof frontier>["ray"]>>;
function blockTest(n:Neighbor,s:SimState,player?:NeighborBuildPolicy){
 const mask=playerLandMask(s),own=playerBuildPolicy([n.lng,n.lat],n,()=>mask);
 return ({r}:GateRay)=>own.roads(r.graph,r.added)||!!player?.roads(r.graph,r.added);
}
export function needsStreetSurvey(n:Neighbor,player?:NeighborBuildPolicy){
 const s=n.local;if(!s)return false;
 // A purchased road is authoritative. Never replace its project while the workers are building it;
 // completion has its own topology wake. Only not-yet-started, positively surveyed corridors can go stale.
 if(n.expansion && Object.values(s.roads.edges).some(e=>e.done<e.labor))return false;
 if(n.surveyedStreets!==finishedStreets(s))return true;
 if(n.expansion){
  const nodes=Object.values(s.roads.nodes),close=(p:Pt)=>nodes.some(node=>Math.hypot(node.x-p[0],node.y-p[1])<.1);
  const blocked=blockTest(n,s,player);
  return [n.expansion,...(n.expansion.alternatives??[])].every(p=>{
   if(!close(p.from)||close(p.to))return true;
   const r=addRoad(s.roads,[p.from,p.to],"dirt",1,[p.labor]);
   return !r.ok || blocked({from:p.from,to:p.to,r});
  });
 }
 const search=n.frontierSearch;if(!search)return true; // one-time migration of older terminal negatives
 if(search.next>0)return dayOf(s.gameMinutes)>search.day;
 // A proven water-only dead end has no gates. No terrain or network call is needed to recheck geometry.
 if(!search.gates.length)return false;
 const f=frontier(s),blocked=blockTest(n,s,player);
 return search.gates.some(key=>{const ray=f.ray(Math.floor(key/3),key%3);return !!ray&&!blocked(ray);});
}
export function needsWorldStreetSurvey(n:Neighbor,origin:[number,number],home?:SimState){
 let mask:ReturnType<typeof playerLandMask>|undefined;
 return needsStreetSurvey(n,home?playerBuildPolicy(origin,n,()=>mask??=playerLandMask(home)):undefined);
}
export async function surveyStreets(n:Neighbor,s:SimState,sample:(x:number,y:number)=>Promise<TerrainInfo & {elevation?:number}>,player?:NeighborBuildPolicy,map?:NeighborLayoutMap){
 const terrain={...s.zones.terrain},f=frontier(s),blocked=blockTest(n,s,player);let complete=true;
 const previous=n.surveyedStreets===finishedStreets(s)?n.frontierSearch:undefined;
 const start=previous?.next&&previous.next<f.anchors.length?previous.next:0,limit=Math.min(start+ANCHORS_PER_SURVEY,f.anchors.length);
 const gates=new Set(start?previous?.gates:[]),choices:{street:NeighborStreet;score:number}[]=[];
 const cached=new Map<string,ReturnType<typeof sample>>();
 const once=(x:number,y:number)=>{const k=x.toFixed(3)+":"+y.toFixed(3);let r=cached.get(k);if(!r){r=sample(x,y);cached.set(k,r);}return r;};
 // Try attached source-street geometry first. Only the positively surveyed
 // subset enters the plan; a missing/blocked source way cannot substitute for
 // a usable corridor. The normal bounded frontier search remains the fallback.
 if(map?.streets.length){
  let checked=0,examined=0;const candidates=mappedFrontiers(map);
  for(const tip of f.anchors){
   const from:Pt=[tip.x,tip.y];
   for(const to of candidates(from)){
    if(checked>=ANCHORS_PER_SURVEY||examined>=ANCHORS_PER_SURVEY*3)break;
    if(Object.values(s.roads.nodes).some(node=>Math.hypot(node.x-to[0],node.y-to[1])<.1))continue;
    examined++;const r=addRoad(s.roads,[from,to],"dirt",1,[1]);if(!r.ok||blocked({from,to,r}))continue;
    checked++;
    const tested=await retryNeighborExpansion(s,once,{from,to});complete&&=tested.complete;
    if(!tested.plan)continue;
    Object.assign(terrain,tested.terrain);choices.push({street:tested.plan,score:1000-tested.plan.labor});
   }
   if(checked>=ANCHORS_PER_SURVEY||examined>=ANCHORS_PER_SURVEY*3)break;
  }
 }
 for(let i=start;i<limit;i++){
  const tip=f.anchors[i];
  for(let turn=0;turn<3;turn++){
   const ray=f.ray(tip.id,turn);if(!ray)continue;
   if(blocked(ray)){gates.add(tip.id*3+turn);continue;}
   const {from,to}=ray,tested=await retryNeighborExpansion(s,once,{from,to});complete&&=tested.complete;
   if(!tested.plan)continue;
   Object.assign(terrain,tested.terrain);const rock=atOutcrop(rockSurvey(tested.terrain),to[0],to[1]);
   choices.push({street:tested.plan,score:(rock&&s.stock.stone<reserveStone(n.population)?600:0)+(f.degree(tip.id)===2?6:0)-tested.plan.labor-.03*Math.hypot(...to)});
  }
  if(choices.length&&i>=Math.max(1,start))break;
 }
 choices.sort((a,b)=>b.score-a.score);const [first,...rest]=choices;
 return {terrain,complete,plan:first?{...first.street,...(rest.length&&{alternatives:rest.map(c=>c.street)})}:undefined,
  search:first?undefined:{next:limit<f.anchors.length?limit:0,day:dayOf(s.gameMinutes),gates:[...gates]}};
}
