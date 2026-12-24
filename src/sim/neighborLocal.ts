import { atOutcrop, reserveStone, rockSurvey } from "./neighborIndustry";
import {playerBuildPolicy,playerLandMask,type NeighborBuildPolicy} from './neighborCollision';
import { NEIGHBOR_BUILD,canFundQuarry,starterBuildings,starterStaff } from "../buildings/neighborStrategy";
import { BUILDINGS, homesOf } from "./buildings";
import { step, BASE_TICK } from "./clock";
import { refreshServices } from "./coverage";
import { canPlace, emptyGrowth, placeBuilding, previewBuilding, seedOf } from "./growth";
import { createFounders, rebalanceJobs, syncPeople, vacantHouses } from "./people";
import { startResearch, startBlocker } from "./research";
import { addRoad, emptyRoads, segmentCost } from "./roads";
import { withStock } from "./storage";
import { TECHS, lockReason } from "./tech";
import { DAY_MIN } from "./time";
import { cellCorners, emptyZones, qkey, regenerateCells } from "./zones";
import {startWeather,type WeatherSite} from "./weather";
import type {Wildland} from "./wildland";
import type { SimState, TerrainInfo, Site } from "./types";
import type { Neighbor, NeighborExpansion } from "./region";
type Point = [number, number];
type Sample = (x: number,y: number)=>Promise<TerrainInfo & { elevation?: number }>;
const safe=(t:TerrainInfo)=>t.land!=="water" && t.land!=="wetland" && t.land!=="ice" && t.slope<=10;
const NONE:Site={forest:0,water:0,rock:0};
export interface NeighborEnvironment {weather:WeatherSite;wildland?:Wildland;gameMinutes?:number}

// Use the same 28m circle grid as the player's site survey, at the actual lot centre.
// Unknown samples never stand in for woods or dry ground.
export async function neighborSite(cx:number,cy:number,radius:number,at:(p:Point)=>Promise<TerrainInfo|null>):Promise<Site|undefined>{
  const pts:Point[]=[];
  for(let i=-Math.floor(radius/28);i<=Math.floor(radius/28);i++)
    for(let j=-Math.floor(radius/28);j<=Math.floor(radius/28);j++)
      if(Math.hypot(i*28,j*28)<=radius)pts.push([cx+i*28,cy+j*28]);
  const lands=await Promise.all(pts.map(at));
  if(lands.some(l=>!l))return;
  return {forest:lands.filter(l=>l!.land==="forest").length/lands.length,water:lands.filter(l=>l!.land==="water").length/lands.length,rock:lands.filter(l=>l!.land==="rock"||l!.land==="sand").length/lands.length};
}
async function placeStarter(s:SimState,template:string,at:(p:Point)=>Promise<TerrainInfo|null>,policy?:NeighborBuildPolicy):Promise<SimState>{
  const t=BUILDINGS[template];
  if(!t?.needs)return place(s,template,NONE,true,policy);
  const fitting=s.zones.cells.filter(c=>c.depth===0&&!c.block&&canPlace(s,t,c.edge,c.side,c.i,{forest:1,water:1,rock:1}).ok&&!policy?.building(previewBuilding(t,c).footprint));
  // Limit candidate site surveys to a distributed, deterministic sample of the actual legal lots.
  const stride=Math.max(1,Math.floor(fitting.length/16));
  for(let k=0;k<fitting.length;k+=stride){
    const c=fitting[k],lot=previewBuilding(t,c).lot;
    const site=await neighborSite(lot.cx,lot.cy,t.reach??150,at);
    if(!site||!canPlace(s,t,c.edge,c.side,c.i,site).ok)continue;
    const next=placeBuilding(s,t,c.edge,c.side,c.i,site),b=next.buildings[s.nextBuildingId];
    return {...next,buildings:{...next.buildings,[b.id]:{...b,state:"active",done:b.labor,paid:true}}};
  }
  return s;
}

function place(s:SimState,template:string,site:Site=NONE,finished=false,policy?:NeighborBuildPolicy,admit?:(x:number,y:number)=>boolean):SimState {
  const t=BUILDINGS[template]; if(!t||lockReason(s,t.id))return s;
  for(const c of s.zones.cells){
    if(c.depth!==0||c.block||!canPlace(s,t,c.edge,c.side,c.i,site).ok)continue;
    if(admit){const lot=previewBuilding(t,c).lot;if(!admit(lot.cx,lot.cy))continue;}
    if(policy?.building(previewBuilding(t,c).footprint))continue;
    let next=placeBuilding(s,t,c.edge,c.side,c.i,site);
    if(finished){const b=next.buildings[s.nextBuildingId]; next={...next,buildings:{...next.buildings,[b.id]:{...b,state:"active",done:b.labor,paid:true}}};}
    return next;
  }
  return s;
}

// Survey only the next extension; do not mutate a live local city or rebuild its roster.
// A missing tile/elevation means retry later, not a proven impossible site.
export async function retryNeighborExpansion(local:Pick<SimState,"roads"|"zones">,sample:Sample,heading?:{from:Point;to:Point}):Promise<{plan?:NeighborExpansion;terrain:SimState["zones"]["terrain"];complete:boolean}>{
  const terrain={...local.zones.terrain};
  const roads=local.roads;
  const edge=Object.values(roads.edges).filter(e=>e.done>=e.labor).sort((a,b)=>Math.max(Math.hypot(roads.nodes[b.a].x,roads.nodes[b.a].y),Math.hypot(roads.nodes[b.b].x,roads.nodes[b.b].y))-Math.max(Math.hypot(roads.nodes[a.a].x,roads.nodes[a.a].y),Math.hypot(roads.nodes[a.b].x,roads.nodes[a.b].y)))[0];
  if(!edge)return {terrain,complete:true};
  const a=roads.nodes[edge.a],b=roads.nodes[edge.b];
  const [near,far]=Math.hypot(a.x,a.y)<Math.hypot(b.x,b.y)?[a,b]:[b,a];
  const end:Point=heading?.from??[far.x,far.y];
  const ext:Point=heading?.to??[far.x+(far.x-near.x)/edge.length*96,far.y+(far.y-near.y)/edge.length*96];
  const dx=(ext[0]-end[0])/96,dy=(ext[1]-end[1])/96;
  let complete=true;
  const cache=new Map<string,Promise<TerrainInfo & {elevation?:number}|null>>();
  function at(p:Point){
    const key=p.map(v=>v.toFixed(3)).join(",");
    let req=cache.get(key);
    if(!req){req=sample(...p).catch(()=>{complete=false;return null;});cache.set(key,req);}
    return req;
  }
  const measures=await Promise.all(Array.from({length:25},(_,i)=>at([end[0]+dx*i*4,end[1]+dy*i*4])));
  if(measures.some(t=>!t||typeof t.elevation!=="number"||!Number.isFinite(t.elevation)))return {terrain,complete:false};
  const samples=measures as (TerrainInfo&{elevation:number})[];
  if(!samples.every(safe))return {terrain,complete};
  const cost=segmentCost({length:96,land:samples.filter((_,i)=>i%2===1).map(t=>t.land),elev:samples.filter((_,i)=>i%2===0).map(t=>t.elevation)},"dirt");
  const proposed=cost.ok&&cost.labor>0?addRoad(roads,[end,ext],"dirt",1,[cost.labor]):null;
  if(!proposed?.ok)return {terrain,complete};
  const future=regenerateCells(proposed.graph,local.zones.fields,terrain).filter(c=>proposed.added.includes(c.edge)&&c.block==="pending");
  for(let i=0;i<future.length;i+=16)await Promise.all(future.slice(i,i+16).map(async c=>{
    const ts=await Promise.all([[c.cx,c.cy] as Point,...cellCorners(c)].map(p=>at(p)));
    if(ts.some(t=>!t||!safe(t)))return;
    terrain[qkey(c.cx,c.cy)]=ts[0]!;
  }));
  const plan=regenerateCells(proposed.graph,local.zones.fields,terrain).some(c=>proposed.added.includes(c.edge)&&c.depth===0&&!c.block)?{from:end,to:ext,labor:cost.labor}:undefined;
  return {terrain,complete,...(plan&&{plan})};
}

// A surveyed seed settlement. Starting buildings and technologies describe past development;
// normal construction and research rules are used for everything built afterwards.
export async function buildNeighborLocal(n:Neighbor,sample:Sample,onExpansion?:(plan:NeighborExpansion)=>void,environment?:NeighborEnvironment,policy?:NeighborBuildPolicy):Promise<SimState|undefined>{
  if(n.local)return n.local;
  // Do not truncate existing larger populations. A single-street village is the
  // supported slice; larger towns retain their old economy until a district layout exists.
  if(n.population<14 || n.population>100)return;
  let unavailable=false;
  const sampled:Sample=async(x,y)=>{try{return await sample(x,y);}catch(e){unavailable=true;throw e;}};
  for(const delta of [[1,0],[0,1],[-1,0],[0,-1]] as Point[]){
    const span=n.population>45?640:240;
    const steps=Math.ceil(span/8);
    const end:Point=[delta[0]*span,delta[1]*span];
    const r=addRoad(emptyRoads(),[[0,0],end],"dirt",1,[0]); if(!r.ok||policy?.roads(r.graph,r.added))continue;
    const roadSamples=await Promise.all(Array.from({length:steps+1},(_,i)=>sampled(end[0]*i/steps,end[1]*i/steps).catch(()=>null)));
    if(roadSamples.some(t=>!t||!safe(t)))continue;
    const terrain:SimState["zones"]["terrain"]={};
    const cells=regenerateCells(r.graph,[],{});
    // Validate each plot with its centre and corners, rather than inventing dry land.
    const candidates=cells.filter(c=>c.block==="pending");
    const sampledPoints=new Map<string,Promise<TerrainInfo|null>>();
    function at(p:Point){
      const key=p.map(v=>v.toFixed(3)).join(",");
      let req=sampledPoints.get(key);
      if(!req){req=sampled(...p).catch(()=>null);sampledPoints.set(key,req);}
      return req;
    }
    for(let i=0;i<candidates.length;i+=16)await Promise.all(candidates.slice(i,i+16).map(async c=>{
      const ts=await Promise.all([[c.cx,c.cy] as Point,...cellCorners(c)].map(p=>at(p)));
      if(ts.some(t=>!t||!safe(t)))return;
      terrain[qkey(c.cx,c.cy)]=ts[0]!;
    }));
    const seed=seedOf(Math.abs(Math.round(n.lat*1e5))^Math.round(n.lng*1e5));
    // The future road is not placed in the live graph. Its grade and work cost
    // are measured now while mapping data is available; no future free roads.
    let expansion:NeighborExpansion|undefined;
    if(onExpansion){
      const surveyed=await retryNeighborExpansion({roads:r.graph,zones:{...emptyZones(),terrain}},sampled);
      Object.assign(terrain,surveyed.terrain); expansion=surveyed.plan;
    }
    const zones={...emptyZones(),terrain,cells:regenerateCells(r.graph,[],terrain)};
    let s:SimState={realTime:1,gameMinutes:0,roads:r.graph,zones,...emptyGrowth(seed)};
    // Seed existing population as complete families with unique identities,
    // preserving the aggregate population exactly or declining migration.
    while(Object.keys(s.residents).length<n.population){
      const f=createFounders(s.rng,0), shift=s.nextPersonId-1, hshift=s.nextHouseholdId-1;
      const add=Math.min(n.population-Object.keys(s.residents).length,Object.keys(f.people.residents).length);
      // Keep full adult couples and then their children until the target is met.
      // An odd final adult cannot represent a family, so leave a legacy profile in that case.
      // A one-person household is legitimate (e.g. a surviving settler).
      const families=Object.values(f.people.households);
      let left=add;
      for(const h of families){
        if(left<=0)break;
        const members=h.members.slice(0,Math.min(h.members.length,left));
        // If only one slot remains, seed an adult single household, not half a marriage.
        s.households[h.id+hshift]={...h,id:h.id+hshift,members:members.map(id=>id+shift)};
        for(const id of members){
          const p=f.people.residents[id];
          s.residents[id+shift]={...p,id:id+shift,household:h.id+hshift,spouse:p.spouse===null||!members.includes(p.spouse)?null:p.spouse+shift,
            ...(p.mother!==undefined&&{mother:p.mother+shift}),...(p.father!==undefined&&{father:p.father+shift})};
        }
        left-=members.length;
      }
      if(left)return;
      s.nextPersonId=f.people.nextPersonId+shift;s.nextHouseholdId=f.people.nextHouseholdId+hshift;s.rng=f.rng;
    }
    // Complete prerequisites at the prehistory snapshot; no free unlocks thereafter.
    s.progress={...s.progress,techs:["carpentry","storage","crafts","trade","gardening","foraging"]};
    // Natural producers test their own reach, never a settlement-wide average.
    const specialty=n.economy?.specialty;
    // Basic subsistence plus differing workshops. No artificial output: each building
    // must employ residents and run through production recipes.
    for(const id of starterBuildings(specialty,1,n.population))s=await placeStarter(s,id,at,policy);
    for(let i=0;i<Object.keys(s.households).length+2;i++)s=place(s,NEIGHBOR_BUILD.house,NONE,true,policy);
    if(!Object.values(s.buildings).some(b=>BUILDINGS[b.template]?.trades)||!Object.values(s.buildings).some(b=>homesOf(b)>0))continue;
    const homes=vacantHouses(s.buildings,s.households);
    if(homes.length<Object.keys(s.households).length)continue;
    for(const h of Object.values(s.households))h.home=homes.shift()!;
    s=withStock(s,n.economy?.stock??s.stock);
    // Keep an artel and food economy available before the exchange market.
    s.levers={...s.levers,jobs:{...s.levers.jobs,food:3,trade:3,build:3}};
    for(const b of Object.values(s.buildings)){
      const staff=starterStaff(b,n.population);if(staff!==undefined)b.staff=staff;
    }
    if(environment){
      const offset=environment.gameMinutes??0;
      // Preserve resident ages and elapsed construction, but align climate/season with the home day.
      if(offset!==0){
        for(const r of Object.values(s.residents))r.born+=offset;
        for(const h of Object.values(s.households))h.arrived+=offset;
        for(const b of Object.values(s.buildings))b.created+=offset;
      }
      s={...s,gameMinutes:offset,weather:startWeather(environment.weather,offset),...(environment.wildland&&{wildland:environment.wildland})};
    }
    if(expansion)onExpansion?.(expansion);
    return refreshServices(rebalanceJobs(syncPeople(s)));
  }
  if(unavailable)throw new Error("Neighbor terrain survey unavailable");
}

function tryStreet(s:SimState,plan?:NeighborExpansion,policy?:NeighborBuildPolicy):SimState{
  if(!plan||Object.values(s.roads.edges).some(e=>e.done<e.labor))return s;
  const nodes=Object.values(s.roads.nodes);
  const close=(p:Point)=>nodes.some(n=>Math.hypot(n.x-p[0],n.y-p[1])<0.1);
  if(!close(plan.from)||close(plan.to))return s; // already used, or anchor no longer available
  const road=addRoad(s.roads,[plan.from,plan.to],"dirt",1,[plan.labor]);
  if(!road.ok||policy?.roads(road.graph,road.added))return s;
  const own=playerBuildPolicy([0,0],{lng:0,lat:0},()=>playerLandMask(s));
  if(own.roads(road.graph,road.added))return s;
  const zones={...s.zones,cells:regenerateCells(road.graph,s.zones.fields,s.zones.terrain),rev:s.zones.rev+1};
  if(!zones.cells.some(c=>road.added.includes(c.edge)&&c.depth===0&&!c.block))return s;
  return {...s,roads:road.graph,zones};
}
function expand(s:SimState,plan?:NeighborExpansion,policy?:NeighborBuildPolicy):SimState{
  if(!plan)return s;
  for(const candidate of [plan,...(plan.alternatives??[])]){
    const next=tryStreet(s,candidate,policy);if(next!==s)return next;
  }
  return s;
}
function wanted(s:SimState,template:string,plan?:NeighborExpansion,policy?:NeighborBuildPolicy):SimState{
  const placed=place(s,template,NONE,false,policy);
  return placed===s?expand(s,plan,policy):placed;
}
function decide(s:SimState,plan?:NeighborExpansion,policy?:NeighborBuildPolicy):SimState{
  const people=Object.keys(s.residents).length;
  const rock=rockSurvey(s.zones.terrain), wantsStone=rock.length>0 && s.stock.stone<reserveStone(people);
  if(!s.progress.research.active){
    const preferred=[...(wantsStone?["stonework"]:[]),...(people>=90?["governance"]:[]),"stockkeeping","stonework","housing","guildwork","governance","fairs"];
    const available=TECHS.filter(t=>!startBlocker(s.progress,t)&&t.id!=="fishing"); // no surveyed shoreline yet
    const t=preferred.map(id=>available.find(t=>t.id===id)).find(Boolean)??available[0];
    if(t){const r=startResearch(s,t.id);if(r.ok)s=r.sim;}
  }
  if(Object.values(s.buildings).some(b=>b.state!=="active")||Object.values(s.roads.edges).some(e=>e.done<e.labor))return s;
  const gardens=Object.values(s.buildings).filter(b=>b.template===NEIGHBOR_BUILD.garden).length;
  if(s.stock.food<people*3&&gardens<Math.ceil(people/10)){
    const more=wanted(s,NEIGHBOR_BUILD.garden,plan,policy);
    if(more!==s)return more;
  }
  const quarry=Object.values(s.buildings).find(b=>b.template===NEIGHBOR_BUILD.quarry);
  if(wantsStone && !quarry && s.progress.techs.includes("stonework") && canFundQuarry(s.stock)){
    const planned=place(s,NEIGHBOR_BUILD.quarry,NONE,false,policy,(x,y)=>atOutcrop(rock,x,y));
    if(planned===s && plan && [plan,...(plan.alternatives??[])].some(c=>atOutcrop(rock,c.to[0],c.to[1]))){
      const extension=expand(s,plan,policy);if(extension!==s)return extension;
    }
    if(planned!==s) return rebalanceJobs({...planned,levers:{...planned.levers,jobs:{...planned.levers.jobs,materials:3}}});
  }
  // Existing shared stores accept the first deliveries. Expand only once the real camp approaches capacity.
  if(quarry && s.stock.stone>=45 && !Object.values(s.buildings).some(b=>b.template===NEIGHBOR_BUILD.stoneStore)){
    const store=wanted(s,NEIGHBOR_BUILD.stoneStore,plan,policy);if(store!==s)return store;
  }
  if(!vacantHouses(s.buildings,s.households).length)return wanted(s,NEIGHBOR_BUILD.house,plan,policy);
  if(!Object.values(s.buildings).some(b=>b.template===NEIGHBOR_BUILD.sawmill)&&s.stock.logs>0)return wanted(s,NEIGHBOR_BUILD.sawmill,plan,policy);
  return s;
}

// Advance exactly one local game tick per home game tick. Camera position and
// wall-clock chunking cannot influence outcomes; a local region is never recursive.
export function advanceNeighborTick(s:SimState,expansion?:NeighborExpansion,policy?:NeighborBuildPolicy):SimState {
  const local=s.region?{...s,region:undefined}:s;
  return step(local.gameMinutes%DAY_MIN===0?decide(local,expansion,policy):local);
}

// Test/benchmark helper; same rule as the live game.
export function advanceNeighborLocal(s:SimState,expansion?:NeighborExpansion):SimState {
  let next=s;
  for(let i=0;i<DAY_MIN/BASE_TICK;i++)next=advanceNeighborTick(next,expansion);
  return next;
}
