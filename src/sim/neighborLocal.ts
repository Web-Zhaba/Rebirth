import { NEIGHBOR_BUILD,starterBuildings,starterStaff } from "../buildings/neighborStrategy";
import { BUILDINGS, homesOf } from "./buildings";
import { step, BASE_TICK } from "./clock";
import { refreshServices } from "./coverage";
import { canPlace, emptyGrowth, placeBuilding, seedOf } from "./growth";
import { createFounders, rebalanceJobs, syncPeople, vacantHouses } from "./people";
import { startResearch, startBlocker } from "./research";
import { addRoad, emptyRoads, segmentCost } from "./roads";
import { withStock } from "./storage";
import { TECHS, lockReason } from "./tech";
import { DAY_MIN } from "./time";
import { cellCorners, emptyZones, qkey, regenerateCells } from "./zones";
import type { SimState, TerrainInfo, Site } from "./types";
import type { Neighbor, NeighborExpansion } from "./region";
type Point = [number, number];
type Sample = (x: number,y: number)=>Promise<TerrainInfo & { elevation?: number }>;
const safe=(t:TerrainInfo)=>t.land!=="water" && t.land!=="wetland" && t.land!=="ice" && t.slope<=10;
const NONE:Site={forest:0,water:0,rock:0};

function place(s:SimState,template:string,site:Site=NONE,finished=false):SimState {
  const t=BUILDINGS[template]; if(!t||lockReason(s,t.id))return s;
  for(const c of s.zones.cells){
    if(c.depth!==0||c.block||!canPlace(s,t,c.edge,c.side,c.i,site).ok)continue;
    let next=placeBuilding(s,t,c.edge,c.side,c.i,site);
    if(finished){const b=next.buildings[s.nextBuildingId]; next={...next,buildings:{...next.buildings,[b.id]:{...b,state:"active",done:b.labor,paid:true}}};}
    return next;
  }
  return s;
}

// A surveyed seed settlement. Starting buildings and technologies describe past development;
// normal construction and research rules are used for everything built afterwards.
export async function buildNeighborLocal(n:Neighbor,sample:Sample,onExpansion?:(plan:NeighborExpansion)=>void):Promise<SimState|undefined>{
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
    const roadSamples=await Promise.all(Array.from({length:steps+1},(_,i)=>sampled(end[0]*i/steps,end[1]*i/steps).catch(()=>null)));
    if(roadSamples.some(t=>!t||!safe(t)))continue;
    const r=addRoad(emptyRoads(),[[0,0],end],"dirt",1,[0]); if(!r.ok)continue;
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
      const ext:Point=[end[0]+delta[0]*96,end[1]+delta[1]*96];
      const measures=await Promise.all(Array.from({length:25},(_,i)=>sampled(end[0]+delta[0]*i*4,end[1]+delta[1]*i*4).catch(()=>null)));
      if(measures.every(t=>t&&safe(t)&&typeof t.elevation==="number"&&Number.isFinite(t.elevation))){
        const samples=measures as (TerrainInfo&{elevation:number})[];
        const cost=segmentCost({length:96,land:samples.filter((_,i)=>i%2===1).map(t=>t.land),elev:samples.filter((_,i)=>i%2===0).map(t=>t.elevation)},"dirt");
        const proposed=cost.ok&&cost.labor>0?addRoad(r.graph,[end,ext],"dirt",1,[cost.labor]):null;
        if(proposed?.ok){
          const future=regenerateCells(proposed.graph,[],terrain).filter(c=>c.block==="pending");
          for(let i=0;i<future.length;i+=16)await Promise.all(future.slice(i,i+16).map(async c=>{
            const ts=await Promise.all([[c.cx,c.cy] as Point,...cellCorners(c)].map(p=>at(p)));
            if(ts.some(t=>!t||!safe(t)))return;
            terrain[qkey(c.cx,c.cy)]=ts[0]!;
          }));
          if(regenerateCells(proposed.graph,[],terrain).some(c=>proposed.added.includes(c.edge)&&c.depth===0&&!c.block))expansion={from:end,to:ext,labor:cost.labor};
        }
      }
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
      if(add<2)return;
      const families=Object.values(f.people.households);
      let left=add;
      for(const h of families){
        if(left<2)break;
        const members=h.members.slice(0,Math.min(h.members.length,left));
        if(left-members.length===1 && members.length>2)members.pop();
        s.households[h.id+hshift]={...h,id:h.id+hshift,members:members.map(id=>id+shift)};
        for(const id of members){
          const p=f.people.residents[id];
          s.residents[id+shift]={...p,id:id+shift,household:h.id+hshift,spouse:p.spouse===null?null:p.spouse+shift,
            ...(p.mother!==undefined&&{mother:p.mother+shift}),...(p.father!==undefined&&{father:p.father+shift})};
        }
        left-=members.length;
      }
      if(left)return;
      s.nextPersonId=f.people.nextPersonId+shift;s.nextHouseholdId=f.people.nextHouseholdId+hshift;s.rng=f.rng;
    }
    // Complete prerequisites at the prehistory snapshot; no free unlocks thereafter.
    s.progress={...s.progress,techs:["carpentry","storage","crafts","trade","gardening","foraging"]};
    const trees=Object.values(terrain).filter(t=>t.land==="forest").length;
    const site:Site={...NONE,forest:trees/Math.max(1,Object.keys(terrain).length)};
    const specialty=n.economy?.specialty;
    // Basic subsistence plus differing workshops. No artificial output: each building
    // must employ residents and run through production recipes.
    for(const id of starterBuildings(specialty,site.forest,n.population))s=place(s,id,site,true);
    for(let i=0;i<Object.keys(s.households).length+2;i++)s=place(s,NEIGHBOR_BUILD.house,NONE,true);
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
    if(expansion)onExpansion?.(expansion);
    return refreshServices(rebalanceJobs(syncPeople(s)));
  }
  if(unavailable)throw new Error("Neighbor terrain survey unavailable");
}

function expand(s:SimState,plan?:NeighborExpansion):SimState{
  if(!plan||Object.values(s.roads.edges).some(e=>e.done<e.labor))return s;
  const nodes=Object.values(s.roads.nodes);
  const close=(p:Point)=>nodes.some(n=>Math.hypot(n.x-p[0],n.y-p[1])<0.1);
  if(!close(plan.from)||close(plan.to))return s; // already used, or anchor no longer available
  const road=addRoad(s.roads,[plan.from,plan.to],"dirt",1,[plan.labor]);
  if(!road.ok)return s;
  const zones={...s.zones,cells:regenerateCells(road.graph,s.zones.fields,s.zones.terrain),rev:s.zones.rev+1};
  if(!zones.cells.some(c=>road.added.includes(c.edge)&&c.depth===0&&!c.block))return s;
  return {...s,roads:road.graph,zones};
}
function wanted(s:SimState,template:string,plan?:NeighborExpansion):SimState{
  const placed=place(s,template);
  return placed===s?expand(s,plan):placed;
}
function decide(s:SimState,plan?:NeighborExpansion):SimState{
  if(!s.progress.research.active){
    const people=Object.keys(s.residents).length;
    const preferred=[...(s.stock.stone<10?["stonework"]:[]),...(people>=90?["governance"]:[]),"stockkeeping","stonework","housing","guildwork","governance","fairs"];
    const available=TECHS.filter(t=>!startBlocker(s.progress,t)&&t.id!=="fishing"); // no surveyed shoreline yet
    const t=preferred.map(id=>available.find(t=>t.id===id)).find(Boolean)??available[0];
    if(t){const r=startResearch(s,t.id);if(r.ok)s=r.sim;}
  }
  if(Object.values(s.buildings).some(b=>b.state!=="active")||Object.values(s.roads.edges).some(e=>e.done<e.labor))return s;
  const people=Object.keys(s.residents).length;
  const gardens=Object.values(s.buildings).filter(b=>b.template===NEIGHBOR_BUILD.garden).length;
  if(s.stock.food<people*3&&gardens<Math.ceil(people/10)){
    const more=wanted(s,NEIGHBOR_BUILD.garden,plan);
    if(more!==s)return more;
  }
  if(!vacantHouses(s.buildings,s.households).length)return wanted(s,NEIGHBOR_BUILD.house,plan);
  if(!Object.values(s.buildings).some(b=>b.template===NEIGHBOR_BUILD.sawmill)&&s.stock.logs>0)return wanted(s,NEIGHBOR_BUILD.sawmill,plan);
  return s;
}

// Advance exactly one local game tick per home game tick. Camera position and
// wall-clock chunking cannot influence outcomes; a local region is never recursive.
export function advanceNeighborTick(s:SimState,expansion?:NeighborExpansion):SimState {
  const local=s.region?{...s,region:undefined}:s;
  return step(local.gameMinutes%DAY_MIN===0?decide(local,expansion):local);
}

// Test/benchmark helper; same rule as the live game.
export function advanceNeighborLocal(s:SimState,expansion?:NeighborExpansion):SimState {
  let next=s;
  for(let i=0;i<DAY_MIN/BASE_TICK;i++)next=advanceNeighborTick(next,expansion);
  return next;
}
