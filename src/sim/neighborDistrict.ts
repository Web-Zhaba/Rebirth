import type {Neighbor,NeighborStreet} from "./region";
import type {SimState,TerrainInfo} from "./types";
import {addRoad} from "./roads";
import {playerBuildPolicy,playerLandMask,type NeighborBuildPolicy} from "./neighborCollision";
import {retryNeighborExpansion} from "./neighborLocal";
import {atOutcrop,reserveStone,rockSurvey} from "./neighborIndustry";
type Pt=[number,number];
export function finishedStreets(s:SimState){return Object.values(s.roads.edges).filter(e=>e.done>=e.labor).length;}
export function needsStreetSurvey(n:Neighbor){return !!n.local && n.surveyedStreets!==finishedStreets(n.local);}
// Deterministic bounded fan around two reachable street ends. Only proposals are sampled;
// not a single edge enters the live road graph, or becomes free, at survey time.
export async function surveyStreets(n:Neighbor,s:SimState,sample:(x:number,y:number)=>Promise<TerrainInfo & {elevation?:number}>,player?:NeighborBuildPolicy){
 const terrain={...s.zones.terrain},deg=new Map<number,number>();let complete=true;
 const edges=Object.values(s.roads.edges).filter(e=>e.done>=e.labor);
 for(const e of edges){deg.set(e.a,(deg.get(e.a)??0)+1);deg.set(e.b,(deg.get(e.b)??0)+1);}
 const tips=[...deg].filter(([,d])=>d===1).map(([id])=>s.roads.nodes[id]).sort((a,b)=>b.id-a.id);
 // A walkable town can branch, not merely grow a single longer snake. Test one
 // fresh end and a near-centre two-way junction; fall back to the other end.
 const interior=[...deg].filter(([,d])=>d===2).map(([id])=>s.roads.nodes[id]).sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y)||a.id-b.id);
 const anchors=[...(tips[0]?[tips[0]]:[]),...(interior[0]?[interior[0]]:tips[1]?[tips[1]]:[])];
 const mask=playerLandMask(s),own=playerBuildPolicy([n.lng,n.lat],n,()=>mask);
 const choices:{street:NeighborStreet;score:number}[]=[];
 const cached=new Map<string,ReturnType<typeof sample>>();
 const once=(x:number,y:number)=>{
  const k=x.toFixed(3)+":"+y.toFixed(3);let r=cached.get(k);if(!r){r=sample(x,y);cached.set(k,r);}return r;
 };
 for(const tip of anchors){
  const edge=edges.find(e=>e.a===tip.id||e.b===tip.id)!;
  const near=s.roads.nodes[edge.a===tip.id?edge.b:edge.a];
  const dx=(tip.x-near.x)/edge.length,dy=(tip.y-near.y)/edge.length;
  const turns=[[dx,dy],[-dy,dx],[dy,-dx]];
  for(const [a,b] of turns){
   const from:Pt=[tip.x,tip.y],to:Pt=[tip.x+a*96,tip.y+b*96];
   if(Math.max(Math.abs(to[0]),Math.abs(to[1]))>1800)continue;
   if(Object.values(s.roads.nodes).some(node=>Math.hypot(node.x-to[0],node.y-to[1])<10))continue;
   const candidate=addRoad(s.roads,[from,to],"dirt",1,[1]);
   if(!candidate.ok||own.roads(candidate.graph,candidate.added)||player?.roads(candidate.graph,candidate.added))continue;
   const tested=await retryNeighborExpansion(s,once,{from,to});complete&&=tested.complete;
   if(!tested.plan)continue;
   Object.assign(terrain,tested.terrain);
   const rock=atOutcrop(rockSurvey(tested.terrain),to[0],to[1]);
   // Favor low measured earthworks and compact side streets, with a large incentive
   // for opening confirmed stone under shortage. Stable order breaks exact ties.
   choices.push({street:tested.plan,score:(rock&&s.stock.stone<reserveStone(n.population)?600:0)+(deg.get(tip.id)===2?6:0)-tested.plan.labor-.03*Math.hypot(...to)});
  }
 }
 choices.sort((a,b)=>b.score-a.score);
 const [first,...rest]=choices;
 return {terrain,complete,plan:first?{...first.street,...(rest.length&&{alternatives:rest.map(c=>c.street)})}:undefined};
}
