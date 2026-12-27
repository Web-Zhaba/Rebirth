import { atOutcrop, reserveStone, rockSurvey } from "./neighborIndustry";
import {playerBuildPolicy,playerLandMask,type NeighborBuildPolicy} from './neighborCollision';
import { DEVELOPMENT_GOALS, NEIGHBOR_BUILD, canFundBuilding, canFundQuarry, preferredHouseTemplate, starterBuildings, starterStaff } from "../buildings/neighborStrategy";
import { BUILDINGS, capacityOf, homesOf } from "./buildings";
import { step, BASE_TICK } from "./clock";
import { refreshServices } from "./coverage";
import { canPlace, emptyGrowth, placeBuilding, previewBuilding, seedOf } from "./growth";
import { createFounders, freeHomes, rebalanceJobs, syncPeople, vacantHouses } from "./people";
import { startResearch, startBlocker } from "./research";
import { enqueueResourceResearch } from "./resourceCampaign";
import { eligibleConstruction, type PhysicalConstruction } from "./resourceConstruction";
import { RESOURCE_KNOWLEDGE } from "./resourceProgress";
import { physicalStyle, type LocalCulture } from "./resourceStyle";
import type { ResourceTown } from "./resourceTown";
import { addRoad } from "./roads";
import { withStock } from "./storage";
import { zeroStock } from "./goods";
import { TECHS, lockReason } from "./tech";
import {marketGateRoutes} from "./tradeRoutes";
import { DAY_MIN } from "./time";
import { CELL_SIZE, cellCorners, emptyZones, polygonsOverlap, qkey, qpoint, regenerateCells } from "./zones";
import {startWeather,type WeatherSite} from "./weather";
import type {Wildland} from "./wildland";
import type { Building, SimState, TerrainInfo, Site } from "./types";
import type { Neighbor, NeighborExpansion } from "./region";
import { foundationAnchors, neighborRoadLayouts, neighborRoadProfile, safeNeighborTerrain as safe, type NeighborLayoutMap, type FoundationAnchors } from "./neighborLayout";
type Point = [number, number];
type Sample = (x: number,y: number)=>Promise<TerrainInfo & { elevation?: number }>;

const NONE:Site={forest:0,water:0,rock:0};
export interface NeighborEnvironment {weather:WeatherSite;wildland?:Wildland;gameMinutes?:number}
export interface NeighborPhysical {resource:ResourceTown;culture?:LocalCulture}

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
const centre=(fp:readonly Point[]):Point=>[fp.reduce((sum,p)=>sum+p[0],0)/fp.length,fp.reduce((sum,p)=>sum+p[1],0)/fp.length];
// A normal house may sit farther back from the street on its own surveyed
// lot. Keep its template rectangle and orientation; translate it only inside
// the cells reserved by the normal placement rule. This is reconstruction,
// never a claim that the simulated rectangle is the measured historic ring.
function oldLotFit(b:Building,anchors:FoundationAnchors,used:ReadonlySet<number>){
  const [x,y]=centre(b.footprint),{cx,cy,angle,w,d}=b.lot;
  const u=[Math.cos(angle),Math.sin(angle)],v=[-u[1],u[0]],halfW=w*CELL_SIZE/2-.25,halfD=d*CELL_SIZE/2-.25;
  const local=(p:Point)=>[(p[0]-cx)*u[0]+(p[1]-cy)*u[1],(p[0]-cx)*v[0]+(p[1]-cy)*v[1]];
  const corners=b.footprint.map(local),us=corners.map(p=>p[0]),vs=corners.map(p=>p[1]);
  const clamp=(a:number,min:number,max:number)=>Math.max(min,Math.min(max,a));
  let best:{footprint:Point[];id:number;distance:number;overlap:boolean;cost:number}|undefined;
  for(const a of anchors.nearby(x,y,36)){
    if(used.has(a.id))continue;
    const dx=a.center[0]-x,dy=a.center[1]-y;
    const su=clamp(dx*u[0]+dy*u[1],-halfW-Math.min(...us),halfW-Math.max(...us));
    const sv=clamp(dx*v[0]+dy*v[1],-halfD-Math.min(...vs),halfD-Math.max(...vs));
    const ox=su*u[0]+sv*v[0],oy=su*u[1]+sv*v[1];
    const footprint=b.footprint.map(([px,py]):Point=>[px+ox,py+oy]);
    const dist=Math.hypot(dx-ox,dy-oy),overlap=polygonsOverlap(footprint,a.ring);
    if(!overlap&&dist>18)continue;
    const cost=(overlap?0:45)+dist+Math.hypot(ox,oy)*.08;
    if(!best||cost<best.cost)best={footprint,id:a.id,distance:dist,overlap,cost};
  }
  return best;
}
function claimedFoundations(s:SimState,anchors?:FoundationAnchors){
  const used=new Set<number>();let overlap=0,distance=0;
  if(anchors)for(const b of Object.values(s.buildings).filter(b=>b.zone==="res")){
    const [x,y]=centre(b.footprint);
    const candidates=anchors.nearby(x,y,36).filter(a=>!used.has(a.id)).map(a=>({
      a,dist:Math.hypot(a.center[0]-x,a.center[1]-y),hits:polygonsOverlap(b.footprint,a.ring)
    })).sort((a,b)=>Number(b.hits)-Number(a.hits)||a.dist-b.dist||a.a.id-b.a.id);
    const best=candidates[0];
    if(best&&(best.hits||best.dist<=18)){used.add(best.a.id);if(best.hits)overlap++;distance+=best.dist;}
  }
  return {used,overlap,distance};
}
// Rank *legal* roadside lots by village geography, not object/edge order.
// A market and stores cluster at a junction, dwellings spread across its
// neighbourhood, and land-hungry work sites prefer the fringe. Historic
// housing evidence outranks those preferences where an ordinary lot fits.
function orderedLots(s:SimState,t:typeof BUILDINGS[string],anchors?:FoundationAnchors){
  const nodes=Object.values(s.roads.nodes),degree=new Map<number,number>();
  for(const e of Object.values(s.roads.edges))for(const id of [e.a,e.b])degree.set(id,(degree.get(id)??0)+1);
  const core=nodes.sort((a,b)=>(degree.get(b.id)??0)-(degree.get(a.id)??0)||Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y)||a.id-b.id)[0]??{x:0,y:0};
  const radius=Math.max(55,Math.min(140,Object.keys(s.residents).length*2));
  const houses=Object.values(s.buildings).filter(b=>b.zone==="res");
  const usesBySector=new Array<number>(8).fill(0);
  const sector=(x:number,y:number)=>Math.floor(((Math.atan2(y-core.y,x-core.x)+2*Math.PI)%(2*Math.PI))/(Math.PI/4))%8;
  for(const b of houses)usesBySector[sector(b.lot.cx,b.lot.cy)]++;
  const residential=t.zone==="res",fringe=!!t.needs||t.openGround||t.group==="materials"||t.group==="crafts";
  const {used}=claimedFoundations(s,anchors);
  return s.zones.cells.filter(c=>c.depth===0&&!c.block).map(c=>{
    const preview=previewBuilding(t,c),{lot}=preview,d=Math.hypot(lot.cx-core.x,lot.cy-core.y);
    let score=residential?Math.abs(d-radius*.60)+usesBySector[sector(lot.cx,lot.cy)]*14:
      fringe?Math.abs(d-radius*1.35):d;
    const fit=anchors&&oldLotFit(residential?preview:previewBuilding(BUILDINGS[NEIGHBOR_BUILD.house],c),anchors,used);
    // Keep service/work sites away from promising residential frontage where
    // alternatives exist. The usual legality and worker reach still win.
    if(anchors){
      if(residential)score=fit?score*.15+fit.cost*3-(fit.overlap?220:0):score+100;
      else if(fit)score+=fit.overlap?300:100;
    }
    return {c,score,footprint:residential&&fit?fit.footprint:undefined};
  }).sort((a,b)=>a.score-b.score||a.c.edge-b.c.edge||a.c.side-b.c.side||a.c.i-b.c.i);
}
async function placeStarter(s:SimState,template:string,at:(p:Point)=>Promise<TerrainInfo|null>,policy?:NeighborBuildPolicy,anchors?:FoundationAnchors):Promise<SimState>{
  const t=BUILDINGS[template];
  if(!t?.needs)return place(s,template,NONE,true,policy,undefined,anchors);
  const fitting=orderedLots(s,t,anchors).map(v=>v.c).filter(c=>canPlace(s,t,c.edge,c.side,c.i,{forest:1,water:1,rock:1}).ok&&!policy?.building(previewBuilding(t,c).footprint));
  // Limit candidate site surveys to a distributed, deterministic sample of the actual legal lots.
  const stride=Math.max(1,Math.floor(fitting.length/24));
  for(let k=0;k<fitting.length;k+=stride){
    const c=fitting[k],lot=previewBuilding(t,c).lot;
    const site=await neighborSite(lot.cx,lot.cy,t.reach??150,at);
    if(!site||!canPlace(s,t,c.edge,c.side,c.i,site).ok)continue;
    const next=placeBuilding(s,t,c.edge,c.side,c.i,site),b=next.buildings[s.nextBuildingId];
    return {...next,buildings:{...next.buildings,[b.id]:{...b,state:"active",done:b.labor,paid:true}}};
  }
  return s;
}

function place(s:SimState,template:string,site:Site=NONE,finished=false,policy?:NeighborBuildPolicy,admit?:(x:number,y:number)=>boolean,anchors?:FoundationAnchors,physical?:PhysicalConstruction):SimState {
  const t=BUILDINGS[template]; if(!t||lockReason(s,t.id))return s;
  for(const {c} of orderedLots(s,t,anchors)){
    if(c.depth!==0||c.block||!canPlace(s,t,c.edge,c.side,c.i,site).ok)continue;
    const preview=previewBuilding(t,c);
    if(admit&&!admit(preview.lot.cx,preview.lot.cy))continue;
    if(policy?.building(preview.footprint))continue;
    if(physical&&!eligibleConstruction(physical,preview))continue;
    let next=placeBuilding(s,t,c.edge,c.side,c.i,site);
    if(finished){const b=next.buildings[s.nextBuildingId]; next={...next,buildings:{...next.buildings,[b.id]:{...b,state:"active",done:b.labor,paid:true}}};}
    return next;
  }
  return s;
}

// A shifted historic-inspired house has a new physical surface within its
// already surveyed lot. Check that surface too, rather than assuming a narrow
// wet feature between the lot's original sample points is absent.
async function placeMappedHouse(s:SimState,at:(p:Point)=>Promise<TerrainInfo|null>,anchors:FoundationAnchors,policy?:NeighborBuildPolicy):Promise<SimState>{
  const t=BUILDINGS[NEIGHBOR_BUILD.house];
  for(const {c,footprint:shifted} of orderedLots(s,t,anchors)){
    if(!canPlace(s,t,c.edge,c.side,c.i,NONE).ok)continue;
    const footprint=shifted??previewBuilding(t,c).footprint;
    if(policy?.building(footprint))continue;
    if(shifted){
      const samples=[centre(footprint),...footprint.flatMap((p,i)=>{
        const q=footprint[(i+1)%footprint.length],count=Math.max(1,Math.ceil(Math.hypot(p[0]-q[0],p[1]-q[1])/4));
        return Array.from({length:count},(_,j):Point=>[p[0]+(q[0]-p[0])*j/count,p[1]+(q[1]-p[1])*j/count]);
      })];
      const measured=await Promise.all(samples.map(at));
      if(measured.some(m=>!m||!safe(m)))continue;
    }
    const next=placeBuilding(s,t,c.edge,c.side,c.i,NONE),b=next.buildings[s.nextBuildingId];
    return {...next,buildings:{...next.buildings,[b.id]:{...b,footprint,state:"active",done:b.labor,paid:true}}};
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

  let complete=true;
  const cache=new Map<string,Promise<TerrainInfo & {elevation?:number}|null>>();
  function at(p:Point){
    const key=p.map(v=>v.toFixed(3)).join(",");
    let req=cache.get(key);
    if(!req){req=sample(...p).then(t=>{if(!Number.isFinite(t.elevation)||!Number.isFinite(t.slope)){complete=false;return null;}return t;}).catch(()=>{complete=false;return null;});cache.set(key,req);}
    return req;
  }
  // Survey what the authoritative road graph actually draws after snapping
  // and physical junction splitting, not the pre-snap suggestion.
  const preview=addRoad(roads,[end,ext],"dirt",1,[1]);
  if(!preview.ok)return {terrain,complete};
  const profiles=await Promise.all(preview.added.map(id=>{
    const e=preview.graph.edges[id],a=preview.graph.nodes[e.a],b=preview.graph.nodes[e.b];
    return neighborRoadProfile([a.x,a.y],[b.x,b.y],sample);
  }));
  complete&&=profiles.every(t=>t.complete);
  if(profiles.some(t=>!t.labor))return {terrain,complete};
  const labor=profiles.reduce((sum,t)=>sum+t.labor!,0);
  const proposed=addRoad(roads,[end,ext],"dirt",1,[labor]);
  if(!proposed.ok)return {terrain,complete};
  const future=regenerateCells(proposed.graph,local.zones.fields,terrain).filter(c=>proposed.added.includes(c.edge)&&c.block==="pending");
  for(let i=0;i<future.length;i+=16)await Promise.all(future.slice(i,i+16).map(async c=>{
    const ts=await Promise.all([[c.cx,c.cy] as Point,...cellCorners(c)].map(p=>at(p)));
    if(ts.some(t=>!t||!safe(t)))return;
    terrain[qkey(c.cx,c.cy)]=ts[0]!;
  }));
  const plan=regenerateCells(proposed.graph,local.zones.fields,terrain).some(c=>proposed.added.includes(c.edge)&&c.depth===0&&!c.block)?{from:end,to:ext,labor}:undefined;
  return {terrain,complete,...(plan&&{plan})};
}

// A surveyed seed settlement. Starting buildings and technologies describe past development;
// normal construction and research rules are used for everything built afterwards.
export async function buildNeighborLocal(n:Neighbor,sample:Sample,onExpansion?:(plan:NeighborExpansion)=>void,environment?:NeighborEnvironment,policy?:NeighborBuildPolicy,map?:NeighborLayoutMap,geometry?:{additionalStores:readonly string[];cancelled:()=>boolean}):Promise<SimState|undefined>{
  if(n.local)return n.local;
  // Do not truncate larger aggregate populations or relocate a live saved town.
  if(n.population<14 || n.population>100)return;
  let unavailable=false;
  const sampled:Sample=async(x,y)=>{try{const t=await sample(x,y);if(!Number.isFinite(t.elevation)||!Number.isFinite(t.slope))throw new Error("Missing neighbor DEM");return t;}catch(e){unavailable=true;throw e;}};
  // Cache exact samples across failed layouts without confusing different rotated
  // corners that happen to land in the same quantized terrain square.
  const cached=new Map<string,ReturnType<Sample>>();
  const once:Sample=(x,y)=>{
    const key=x.toFixed(3)+":"+y.toFixed(3);
    let req=cached.get(key);if(!req){req=sampled(x,y);cached.set(key,req);}
    return req;
  };
  let bestMapped:{s:SimState;expansion?:NeighborExpansion;score:number}|undefined;
  for await(const r of neighborRoadLayouts(n,once,policy,map)){
    if(geometry?.cancelled())return;
    if(!r.source&&bestMapped)break;
    const anchors=r.mapped?foundationAnchors(map):undefined;
    const terrain:SimState["zones"]["terrain"]={};
    const cells=regenerateCells(r.graph,[],{});
    // Validate each plot with its centre and corners, rather than inventing dry land.
    const candidates=cells.filter(c=>c.block==="pending");
    const sampledPoints=new Map<string,Promise<TerrainInfo|null>>();
    function at(p:Point){
      const key=p.map(v=>v.toFixed(3)).join(",");
      let req=sampledPoints.get(key);
      if(!req){req=once(...p).catch(()=>null);sampledPoints.set(key,req);}
      return req;
    }
    const rejected=new Set<string>();
    for(let i=0;i<candidates.length;i+=16)await Promise.all(candidates.slice(i,i+16).map(async c=>{
      const ts=await Promise.all([[c.cx,c.cy] as Point,...cellCorners(c)].map(p=>at(p)));
      if(ts.some(t=>!t||!safe(t))){rejected.add(qkey(c.cx,c.cy));return;}
      terrain[qkey(c.cx,c.cy)]=ts[0]!;
    }));
    for(const key of rejected)delete terrain[key];
    const seed=seedOf(Math.abs(Math.round(n.lat*1e5))^Math.round(n.lng*1e5));
    // The future road is not placed in the live graph. Its grade and work cost
    // are measured now while mapping data is available; no future free roads.
    let expansion:NeighborExpansion|undefined;
    if(onExpansion){
      const surveyed=await retryNeighborExpansion({roads:r.graph,zones:{...emptyZones(),terrain}},once);
      Object.assign(terrain,surveyed.terrain); expansion=surveyed.plan;
    }
    const zones={...emptyZones(),terrain,cells:regenerateCells(r.graph,[],terrain)};
    let s:SimState={realTime:1,gameMinutes:0,roads:r.graph,zones,...emptyGrowth(seed)};
    if(geometry)s={...s,stock:zeroStock(),stores:{}};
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
    for(const id of [...(geometry?.additionalStores??[]),...starterBuildings(specialty,1,n.population)])s=await placeStarter(s,id,at,policy,anchors);
    for(let i=0;i<Object.keys(s.households).length+2;i++)s=anchors?await placeMappedHouse(s,at,anchors,policy):place(s,NEIGHBOR_BUILD.house,NONE,true,policy);
    if(!Object.values(s.buildings).some(b=>BUILDINGS[b.template]?.trades)||!Object.values(s.buildings).some(b=>homesOf(b)>0))continue;
    const homes=vacantHouses(s.buildings,s.households);
    if(homes.length<Object.keys(s.households).length)continue;
    for(const h of Object.values(s.households))h.home=homes.shift()!;
    if(geometry){
      if(geometry.cancelled()||geometry.additionalStores.some(id=>!Object.values(s.buildings).some(b=>b.template===id&&b.state==="active")))continue;
      // Survey previews carry only empty compatibility fields. G will promote actual batches once.
    }else s=withStock(s,n.economy?.stock??s.stock);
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
    if(!marketGateRoutes(s).length)continue;
    const finished=refreshServices(rebalanceJobs(syncPeople(s)));
    if(r.source&&anchors){
      const quality=claimedFoundations(finished,anchors),houses=Object.values(finished.buildings).filter(b=>b.zone==="res").length;
      const score=quality.overlap*100+r.sourceShare*houses*100+quality.used.size*2-quality.distance*.05;
      if(!bestMapped||score>bestMapped.score)bestMapped={s:finished,expansion,score};
      if(r.sourceShare<.65||quality.overlap<Math.min(map!.foundations.length,Math.ceil(houses*.65)))continue;
    }
    if(expansion)onExpansion?.(expansion);
    return finished;
  }
  if(bestMapped){if(bestMapped.expansion)onExpansion?.(bestMapped.expansion);return bestMapped.s;}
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
function surveyedSite(terrain:SimState["zones"]["terrain"],cx:number,cy:number,reach:number):Site|undefined{
  let total=0,forest=0,water=0,rock=0;
  const r2=reach*reach;
  for(const [k,t] of Object.entries(terrain)){
    const [x,y]=qpoint(k);
    const dx=x-cx,dy=y-cy;
    if(dx*dx+dy*dy>r2)continue;
    total++;
    if(t.land==="forest")forest++;
    else if(t.land==="water")water++;
    else if(t.land==="rock"||t.land==="sand")rock++;
  }
  if(total<8)return;
  return {forest:forest/total,water:water/total,rock:rock/total};
}
function placeNatural(s:SimState,template:string,policy?:NeighborBuildPolicy,physical?:PhysicalConstruction):SimState {
  const t=BUILDINGS[template];if(!t||lockReason(s,t.id))return s;
  const reach=t.reach??150;
  for(const {c} of orderedLots(s,t)){
    if(c.depth!==0||c.block)continue;
    const preview=previewBuilding(t,c);
    if(policy?.building(preview.footprint))continue;
    const site=surveyedSite(s.zones.terrain,preview.lot.cx,preview.lot.cy,reach);
    if(!site||!canPlace(s,t,c.edge,c.side,c.i,site).ok)continue;
    if(physical&&!eligibleConstruction(physical,preview))continue;
    return placeBuilding(s,t,c.edge,c.side,c.i,site);
  }
  return s;
}
function wanted(s:SimState,template:string,plan?:NeighborExpansion,policy?:NeighborBuildPolicy,physical?:PhysicalConstruction,allowExpand=true):SimState{
  const placed=place(s,template,NONE,false,policy,undefined,undefined,physical);
  return placed===s&&allowExpand?expand(s,plan,policy):placed;
}
function balanceWorkforce(s:SimState,people:number,wantsStone:boolean):SimState{
  const list=Object.values(s.buildings);
  const hasServices=list.some(b=>b.state==="active"&&(BUILDINGS[b.template]?.service||BUILDINGS[b.template]?.seat));
  const foodNeed=s.stock.food<people*7?3:2;
  const matNeed=s.stock.logs<24||s.stock.planks<8||wantsStone?3:2;
  const craftNeed=s.stock.clothes<people*0.35||s.stock.tools<Math.max(4,people*0.12)?3:2;
  const serviceNeed=hasServices?2:1;
  const cur=s.levers.jobs;
  let next=s;
  if(cur.food!==foodNeed||cur.materials!==matNeed||cur.crafts!==craftNeed||cur.services!==serviceNeed||cur.trade!==3||cur.build!==3){
    next={...next,levers:{...next.levers,jobs:{...cur,food:foodNeed,materials:matNeed,crafts:craftNeed,services:serviceNeed,trade:3,build:3}}};
  }
  // Raise starter staffing caps smoothly as the settlement grows so larger villages actually staff farms, markets and woodsmen.
  let buildings=next.buildings;
  for(const b of Object.values(next.buildings)){
    if(b.staff===undefined)continue;
    const desired=starterStaff(b,people);
    if(desired!==undefined&&desired>b.staff){
      if(buildings===next.buildings)buildings={...next.buildings};
      buildings[b.id]={...b,staff:desired};
    }
  }
  if(buildings!==next.buildings)next={...next,buildings};
  return next!==s?rebalanceJobs(next):s;
}
function buildPhysicalPort(s:SimState,phys?:NeighborPhysical):PhysicalConstruction|undefined{
  if(!phys)return;
  return {resources:phys.resource,town:s,...(phys.culture&&s.weather.site?.biome?physicalStyle(phys.resource,s,phys.culture):{})};
}
function pickResearch(s:SimState,people:number,wantsStone:boolean,v5:boolean):SimState{
  if(s.progress.research.active)return s;
  const preferred=[
    ...(wantsStone?["stonework"]:[]),
    ...(people>=65?["governance"]:[]),
    "stockkeeping","stonework","housing","faith","healing","orchards","guildwork","governance","joinery","fairs","threefield",
    "cellars","letters","fireBrigade","paving","beekeeping","districts","traderoutes","townCraft","engineering","electrification",
  ];
  if(v5){
    const available=RESOURCE_KNOWLEDGE.filter(k=>k.era<=s.progress.era&&!s.progress.techs.includes(k.id)&&!s.progress.research.queue.includes(k.id)&&k.requires.every(r=>s.progress.techs.includes(r))&&k.id!=="fishing");
    const chosen=preferred.map(id=>available.find(k=>k.id===id)).find(Boolean)??available[0];
    if(chosen)return enqueueResourceResearch(s,chosen.id)??s;
    return s;
  }
  const available=TECHS.filter(t=>!startBlocker(s.progress,t)&&t.id!=="fishing"); // no surveyed shoreline yet
  const t=preferred.map(id=>available.find(t=>t.id===id)).find(Boolean)??available[0];
  if(t){const r=startResearch(s,t.id);if(r.ok)return r.sim;}
  return s;
}
export function decideNeighbor(s:SimState,plan?:NeighborExpansion,policy?:NeighborBuildPolicy,phys?:NeighborPhysical):SimState{
  const people=Object.keys(s.residents).length;
  const rock=rockSurvey(s.zones.terrain), wantsStone=rock.length>0 && s.stock.stone<reserveStone(people);
  s=pickResearch(s,people,wantsStone,!!phys);
  s=balanceWorkforce(s,people,wantsStone);
  // In physical V5 mode, clear a planned site that stayed completely unpaid for 12+ days so a disrupted supply never deadlocks development.
  if(phys){
    const stalled=Object.values(s.buildings).find(b=>b.state==="planned"&&!b.paid&&s.gameMinutes-b.created>12*DAY_MIN);
    if(stalled){
      const buildings={...s.buildings};delete buildings[stalled.id];
      s={...s,buildings};
    }
  }
  if(Object.values(s.buildings).some(b=>b.state!=="active")||Object.values(s.roads.edges).some(e=>e.done<e.labor))return s;
  const port=buildPhysicalPort(s,phys);
  const count=(template:string)=>Object.values(s.buildings).filter(b=>b.template===template).length;
  const has=(template:string)=>count(template)>0;
  const gardens=count(NEIGHBOR_BUILD.garden);
  if(s.stock.food<people*3&&gardens<Math.ceil(people/10)){
    const more=wanted(s,NEIGHBOR_BUILD.garden,plan,policy,port);
    if(more!==s)return more;
  }
  const quarry=Object.values(s.buildings).find(b=>b.template===NEIGHBOR_BUILD.quarry);
  if(wantsStone && !quarry && s.progress.techs.includes("stonework") && (port?true:canFundQuarry(s.stock))){
    const planned=place(s,NEIGHBOR_BUILD.quarry,NONE,false,policy,(x,y)=>atOutcrop(rock,x,y),undefined,port);
    if(planned===s && plan && [plan,...(plan.alternatives??[])].some(c=>atOutcrop(rock,c.to[0],c.to[1]))){
      const extension=expand(s,plan,policy);if(extension!==s)return extension;
    }
    if(planned!==s) return rebalanceJobs({...planned,levers:{...planned.levers,jobs:{...planned.levers.jobs,materials:3}}});
  }
  // Existing shared stores accept the first deliveries. Expand only once the real camp approaches capacity.
  if(quarry && s.stock.stone>=45 && !has(NEIGHBOR_BUILD.stoneStore)){
    const store=wanted(s,NEIGHBOR_BUILD.stoneStore,plan,policy,port);if(store!==s)return store;
  }
  const buildHouse=(allowExpand:boolean)=>{
    const pref=preferredHouseTemplate(people,s.stock);
    if(pref!==NEIGHBOR_BUILD.house){
      const large=place(s,pref,NONE,false,policy,undefined,undefined,port);
      if(large!==s)return large;
    }
    return wanted(s,NEIGHBOR_BUILD.house,plan,policy,port,allowExpand);
  };
  if(!vacantHouses(s.buildings,s.households).length){
    const built=buildHouse(true);if(built!==s)return built;
  }
  if(!has(NEIGHBOR_BUILD.sawmill)&&s.stock.logs>0){
    const saw=wanted(s,NEIGHBOR_BUILD.sawmill,plan,policy,port);if(saw!==s)return saw;
  }
  // Proactive housing: start the next house once incoming settlers claim the last vacant home,
  // or keep a small buffer in prosperous growing towns so families and newlyweds move in smoothly.
  const free=freeHomes(s.buildings,s.households,s.incoming,s.weather.fire).length;
  if((free===0&&s.stock.food>=people*4&&s.stock.logs>=18)||(people>=28&&free<2&&s.stock.food>=people*8&&s.stock.logs>=38&&s.stock.planks>=4)){
    const built=buildHouse(free===0);if(built!==s)return built;
  }
  // Timber supply: replace/scale woodcutters when surveyed forest is within reach and logs dip.
  const woodcutters=count(NEIGHBOR_BUILD.woodcutter);
  if(woodcutters<Math.max(1,Math.floor(people/50))&&(woodcutters===0||s.stock.logs<26)){
    const cut=placeNatural(s,NEIGHBOR_BUILD.woodcutter,policy,port);
    if(cut!==s)return cut;
  }
  // Expand physical storage when stores approach capacity.
  const reserveLogs={logs:10};
  const foodCap=capacityOf(s.buildings,"food");
  if(foodCap>0&&s.stock.food>foodCap*0.84){
    const foodStore=!lockReason(s,NEIGHBOR_BUILD.cellar)?NEIGHBOR_BUILD.cellar:NEIGHBOR_BUILD.barn;
    if(port||canFundBuilding(s.stock,foodStore,reserveLogs)){
      const built=wanted(s,foodStore,plan,policy,port,false);if(built!==s)return built;
    }
  }
  const woodCap=capacityOf(s.buildings,"wood");
  if(woodCap>0&&s.stock.logs+s.stock.planks>woodCap*0.84&&(port||canFundBuilding(s.stock,NEIGHBOR_BUILD.logyard,reserveLogs))){
    const built=wanted(s,NEIGHBOR_BUILD.logyard,plan,policy,port,false);if(built!==s)return built;
  }
  const goodsCap=capacityOf(s.buildings,"goods");
  const goodsTotal=s.stock.clothes+s.stock.dishes+s.stock.furniture+s.stock.tools;
  if(goodsCap>0&&goodsTotal>goodsCap*0.84&&(port||canFundBuilding(s.stock,NEIGHBOR_BUILD.warehouse,reserveLogs))){
    const built=wanted(s,NEIGHBOR_BUILD.warehouse,plan,policy,port,false);if(built!==s)return built;
  }
  // Realistic town development: workshops, trade shops, tavern, chapel, infirmary, town hall, school, fire depot.
  if(s.stock.food>=people*4&&(!wantsStone||!!quarry)){
    for(const goal of DEVELOPMENT_GOALS){
      if(people<goal.minPop||count(goal.template)>=goal.maxCount(people)||lockReason(s,goal.template))continue;
      if(!port&&!canFundBuilding(s.stock,goal.template,{logs:12,...goal.reserve}))continue;
      if(port&&s.stock.logs<18)continue;
      const built=wanted(s,goal.template,plan,policy,port,free>0);
      if(built!==s)return built;
    }
  }
  // Keep food production ahead of population growth before famine sets in.
  if(s.stock.food<people*5.5&&gardens<Math.ceil(people/13)&&(port||canFundBuilding(s.stock,NEIGHBOR_BUILD.garden))){
    const more=wanted(s,NEIGHBOR_BUILD.garden,plan,policy,port,false);if(more!==s)return more;
  }
  return s;
}

// Advance exactly one local game tick per home game tick. Camera position and
// wall-clock chunking cannot influence outcomes; a local region is never recursive.
export function advanceNeighborTick(s:SimState,expansion?:NeighborExpansion,policy?:NeighborBuildPolicy):SimState {
  const local=s.region?{...s,region:undefined}:s;
  return step(local.gameMinutes%DAY_MIN===0?decideNeighbor(local,expansion,policy):local);
}

// Test/benchmark helper; same rule as the live game.
export function advanceNeighborLocal(s:SimState,expansion?:NeighborExpansion):SimState {
  let next=s;
  for(let i=0;i<DAY_MIN/BASE_TICK;i++)next=advanceNeighborTick(next,expansion);
  return next;
}
