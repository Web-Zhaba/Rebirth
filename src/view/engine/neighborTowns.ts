import type { Engine } from "../../engine/engine";
import { TOWN_VERTEX_FLOATS, TownMesh, type TownMeshData } from "../../engine/scene/townMesh";
import { buildChunkedMesh } from "../../engine/scene/townChunks";
import { DistantTowns, type DistantTownData } from "../../engine/scene/distantTowns";
import { effectiveDrawDistanceConfig } from "../../map/graphicsSettings";
import { cultureRole } from "../../buildings/cultureRole";
import { cultureSummary, frozenStyleId, geoCultureFor, resolveStyle, type StyleRole, type StyleSite } from "../../sim/cultureCatalog";
import { isEraId, type EraId } from "../../sim/epochDefs";
import type { CultureId, LngLat } from "../../sim/worldTypes";
import { shelterRing } from "../../sim/shelters";
import { gameMinPerSec, gameNow, state } from "../../simClient";
import { makeFrame, type Frame } from "../../world/frame";
import { facadeDirection } from "../../buildings/facade";
import { coverOf, isFlatRoad, lampOf, seatedModelOf, type Emitter, type ModelItem } from "../../map/modelItems";
import type { Model, WorkSpot } from "../../map/modelGeometry";
import type { Neighbor,WorldSceneMarker } from "../../sim/region";
import { GroundSeat } from "./groundSeat";
import { connectedRoadNodes, roadChains } from "../../map/roadChains";
import { roadJunctions } from "../../map/roadJunctions";
import { biomeAtLocation } from "../../world/biomeMap";
import { type BiomeKey } from "../../world/biomeCatalog";
import { signal } from "@preact/signals";
import { aggregateConstructionState, aggregateTownLayout, AGGREGATE_MAX_RADIUS, type AggregateConstructionView, type AggregateLayout } from "./aggregateTown";
import { computeAggregateLife } from "./aggregateLife";
import { createNeighborLife, type NeighborLifeRenderer } from "./neighborLife";
import { townLight } from "./townLight";
import { bindWorkSpots } from "../workSpots";
import { sceneMarkers } from "./worldScenes";
import { neighborMapAt } from "../../world/neighborMap";
import type { AggregateMap } from "./aggregateStreetPlan";
import { lngLatToTile } from "../../engine/geo/mercator";
import { DRAPE_MAX_ZOOM } from "../../engine/bake/drape";
import { buildDistantTownData } from "./distantTownLayout";

const MAX_DISTANT_CACHE = 64;
const MAX_RESEATS_PER_TICK = 2;
let sharedDistantStats = { towns: 0, instances: 0 };
export function distantTownStats(): { towns: number; instances: number } {
  return sharedDistantStats;
}

function safeChunk(data: TownMeshData, cellSize: number) {
  if (data.indices.length >= 3 && data.indices.length % 3 === 0 && data.vertices.length >= TOWN_VERTEX_FLOATS) {
    const out = buildChunkedMesh(data.vertices, data.indices, TOWN_VERTEX_FLOATS, cellSize);
    return { mesh: { vertices: out.vertices, indices: out.indices }, chunks: out.chunks };
  }
  return { mesh: data, chunks: undefined };
}

export interface NeighborStyleFallback {
  cultureId?: CultureId;
  eraId?: EraId;
  lngLat: LngLat;
  biomeKey?: BiomeKey;
  elevationM?: number;
}
function neighborFallbackStyles(fallback:NeighborStyleFallback|undefined){
  const cache=new Map<StyleRole,string|undefined>();
  if(!fallback)return (_role:StyleRole|null)=>undefined;
  const cultureId=fallback.cultureId&&cultureSummary(fallback.cultureId)?fallback.cultureId:geoCultureFor(fallback.lngLat);
  const eraId:EraId=fallback.eraId!==undefined&&isEraId(fallback.eraId)?fallback.eraId:1;
  const site:StyleSite={
    biomeKey:fallback.biomeKey??"broadleaf",
    ...(Number.isFinite(fallback.elevationM)?{elevationM:fallback.elevationM}:{}),
    localEarth:true,
    available:eraId>=3?["raw.logs","mat.planks","raw.stone","mat.brick"]:["raw.logs","mat.planks","raw.stone"],
  };
  return (role:StyleRole|null):string|undefined=>{
    if(!role)return undefined;
    if(!cache.has(role))cache.set(role,resolveStyle({cultureId,eraId,role,lngLat:fallback.lngLat,site})?.id);
    return cache.get(role);
  };
}
// One nearby town, in its own local metric frame; never force home and all
// remote geometry into one huge DEM rectangle. No edits or simulation here.
export function neighborItems(scene:NonNullable<Neighbor["scene"]>,fallback?:NeighborStyleFallback):ModelItem[]{
  const out:ModelItem[]=[];
  const styleFor=neighborFallbackStyles(fallback);
  const lamps=new Map(scene.life?.lights.map(l=>[l.id,l.kind])??[]);
  for(const b of Object.values(scene.buildings)){
    if(b.state==="planned")continue;
    const progress=b.state==="active"?1:Math.min(.99,Math.max(.04,b.done/Math.max(1,b.labor)));
    const lamp=progress>=1?lamps.get(b.id):undefined;
    const styleId=frozenStyleId(b)||styleFor(cultureRole(b.template));
    out.push({id:b.id,kind:b.template,style:"town",styleId,ring:b.footprint,front:facadeDirection(b),height:b.height,level:b.level,progress,...(b.upgrade?{upgrading:true}:{}),...(lamp?{lamp}:{})});
  }
  for(const s of scene.shelters??[]){
    const styleId=frozenStyleId(s)||styleFor("shelter");
    out.push({id:`shelter:${s.id}`,kind:s.kind,ring:shelterRing(s),progress:1,height:s.kind==="leanTo"?2.45:2.15,style:"shelter",styleId});
  }
  const g=scene.roads, built=(e:typeof g.edges[number])=>e.done>=e.labor;
  const joined=connectedRoadNodes(g,built);
  for(const ch of roadChains(g,e=>built(e)?"built":"waiting"))if(ch.state==="built"){
    const ring=ch.nodes.map(id=>[g.nodes[id].x,g.nodes[id].y] as [number,number]);
    out.push({id:"r"+ch.id,kind:ch.kind,style:"road",ring,height:0,progress:1,ends:[joined.has(ch.nodes[0]),joined.has(ch.nodes.at(-1)!)]});
  }
  for(const j of roadJunctions(g,built))out.push({id:"j"+j.node,kind:j.arms[0].kind,style:"junction",ring:[j.p],junction:j,height:0,progress:1});
  return out;
}
// The forest mask follows the *one* rendered neighbouring town, not a huge
// texture spanning our town and a remote state capital.
export const NEIGHBOR_MODEL_MPP = 14;
export const NEIGHBOR_MODEL_RADIUS = 3500;
export const remoteTownMask=signal<{frame:Frame;items:readonly ModelItem[]}|null>(null);
export const remoteTownSmoke=signal<{frame:Frame;emitters:readonly Emitter[]}|null>(null);
type Picked=Pick<Neighbor,"id"|"lng"|"lat"|"name"|"population"|"cultureId"|"eraId">&{scene?:Neighbor["scene"];marker?:WorldSceneMarker};
type ProjectedPack={smoke?:[number,number,number][];workSpots?:WorkSpot[]};
export function attachNeighborTowns<P extends ProjectedPack>(engine:Engine,town:TownMesh,projector:(frame:Frame)=>(model:Model,lamp:number)=>P,merge:(list:P[])=>TownMeshData):void{
 const seat=new GroundSeat(engine);
 let life:NeighborLifeRenderer|undefined;
 const ensureLife=()=>life??=createNeighborLife(engine);
 let current="",last="",detailedReadyId="",mesh:TownMesh|undefined,next=0,tf:Frame|undefined,biome:BiomeKey|undefined;
 let distant:DistantTowns|undefined;
 const distantCache=new Map<string,{key:string;data:DistantTownData;groundVer:number}>();
 let lastDistantUploadKey="";
 let layout:AggregateLayout|undefined,layoutKey="",quality="",sceneRef:Neighbor["scene"]|undefined,sceneStyleKey="",markerRef:WorldSceneMarker|undefined;
 let observed:AggregateMap|undefined,mapPending=false,mapVersion=0;
 let workSpots=new Map<string|number,readonly WorkSpot[]>(),workSpotsVersion=0,lifeKey="",lastSceneLife:NonNullable<Neighbor["scene"]>["life"]|undefined;
 let aggBuild:AggregateConstructionView|undefined;
 type Job={key:string;items:ModelItem[];at:number;houses:P[];roads:P[];smoke:Emitter[];spots:Map<string|number,readonly WorkSpot[]>;proj:ReturnType<typeof projector>};
 let job:Job|undefined;
 const debug={current:"",houses:0,roads:0,represented:0,requested:0,vertices:0,indices:0,meshMs:0,layoutMs:0,pending:false,mappedHomes:0,mappedRoadMetres:0,roadMetres:0};
 if(import.meta.env.DEV)Object.assign(window,{neighborTownStats:debug});
 const clear=()=>{
  if(current&&mesh){mesh.setBuildings(merge([]));mesh.setRoads(merge([]));}
  if(current)seat.cover([]);
  life?.clear();
  remoteTownMask.value=null;remoteTownSmoke.value=null;
  current=last=detailedReadyId=layoutKey=quality=lifeKey=sceneStyleKey="";layout=undefined;tf=undefined;biome=undefined;sceneRef=undefined;markerRef=undefined;aggBuild=undefined;job=undefined;observed=undefined;mapPending=false;mapVersion=0;lastSceneLife=undefined;
  workSpots=new Map();workSpotsVersion=0;
  Object.assign(debug,{current:"",houses:0,roads:0,represented:0,requested:0,vertices:0,indices:0,meshMs:0,layoutMs:0,pending:false,mappedHomes:0,mappedRoadMetres:0,roadMetres:0});
 };
 const syncLife=()=>{
  if(!mesh||!tf)return;
  if(sceneRef){
   const sl=sceneRef.life;
   const nextKey=["scene",current,workSpotsVersion].join("|");
   if(nextKey===lifeKey&&sl===lastSceneLife)return;
   lifeKey=nextKey;lastSceneLife=sl;
   if(!sl){life?.setTarget(mesh,tf,[],[]);return;}
   const numericSpots=new Map<number,readonly WorkSpot[]>();
   for(const [k,v] of workSpots)if(typeof k==="number")numericSpots.set(k,v);
   ensureLife().setTarget(mesh,tf,sl.trips,bindWorkSpots(sl.rests,numericSpots));
  }else if(layout&&markerRef){
   lastSceneLife=undefined;
   const sitesKey=aggBuild?.sitesKey??"";
   const nextKey=["agg",layoutKey,sitesKey,workSpotsVersion].join("|");
   if(nextKey===lifeKey)return;
   lifeKey=nextKey;
   const agg=computeAggregateLife(layout,markerRef,aggBuild?.active??[],workSpots);
   ensureLife().setTarget(mesh,tf,agg.trips,agg.rests);
  }
 };
 const ground=(x:number,y:number)=>{const [lng,lat]=tf!.toLngLat(x,y);return engine.groundAt(lat,lng)??0;};
 const land=(x:number,y:number)=>{
  const [lng,lat]=tf!.toLngLat(x,y),w=engine.terrain.waterAt(lat,lng),g=engine.groundAt(lat,lng);
  return w===null||w>=.25||g===null?null:g;
 };
 function finishJob(){
  if(!job||!tf)return;
  const start=performance.now();
  while(job.at<job.items.length&&performance.now()-start<5){
   const i=job.items[job.at++];
   const pack=job.proj(seatedModelOf(i,ground),i.progress>=1?lampOf(i):0);
   (isFlatRoad(i)?job.roads:job.houses).push(pack);
   if(i.progress>=1&&pack.smoke?.length)for(const [x,y,z] of pack.smoke)job.smoke.push({id:i.id,kind:i.kind,style:i.style,lamp:i.lamp,x,y,z});
   if(i.progress>=1&&pack.workSpots?.length)job.spots.set(i.id,pack.workSpots);
  }
  debug.meshMs+=performance.now()-start;
  if(job.at<job.items.length)return;
  const a=merge(job.houses),b=merge(job.roads);
  if(!mesh){mesh=new TownMesh(engine.device,engine.target,engine.frameU.layout,engine.hiz);engine.drawables.push(mesh);}
  const [lng,lat]=tf.toLngLat(0,0);mesh.setOrigin(lat,lng);
  const {light,strength,daylight}=townLight(mesh.toLocal(engine.light(engine.state).sun));
  mesh.look={sunStrength:strength,light,daylight,lamps:town.look.lamps};
  const cb=safeChunk(a,128),cr=safeChunk(b,256);
  mesh.setBuildings(cb.mesh,cb.chunks);mesh.setRoads(cr.mesh,cr.chunks);
  detailedReadyId=current.split(",")[0];
  workSpots=job.spots;workSpotsVersion++;
  remoteTownMask.value={frame:tf,items:job.items};
  remoteTownSmoke.value=job.smoke.length?{frame:tf,emitters:job.smoke}:null;
  seat.seated();last=job.key;
  Object.assign(debug,{vertices:(a.vertices.length+b.vertices.length)/15,indices:a.indices.length+b.indices.length,pending:false});
  job=undefined;
  syncLife();
 }
 engine.onBeforeFrame(now=>{
  if(mesh){
   const {light,strength,daylight}=townLight(mesh.toLocal(engine.light(engine.state).sun));
   mesh.look={sunStrength:strength,light,daylight,lamps:town.look.lamps};
  }
  if(distant)distant.setLampLevel(Math.max(...town.look.lamps));
  if(current&&mesh&&tf&&life&&engine.metersPerPixel()<=NEIGHBOR_MODEL_MPP)life.update(now,gameNow(),gameMinPerSec());
  if(now<next){finishJob();return;}next=now+180;
  const cfg=effectiveDrawDistanceConfig(true);
  const region=state.peek()?.region,global=sceneMarkers(region),scenes=region?.neighbors??[];
  // A detailed worker scene always wins over an aggregate projection. No
  // duplicate houses, fictitious inventory or local residents are introduced.
  const picks:Picked[]=global.map(m=>({...m,marker:m,scene:scenes.find(n=>n.id===m.id)?.scene}));
  for(const n of scenes)if(n.scene&&!picks.some(p=>p.id===n.id))picks.push(n);
  const {lng,lat}=engine.state;let picked:Picked|undefined,dist=NEIGHBOR_MODEL_RADIUS;
  const distantCandidates:{n:Picked;d:number}[]=[];
  for(const n of picks){
   if(!n.scene&&(n.marker?.mode!=="aggregate"||!n.population))continue;
   const d=Math.hypot(...makeFrame(n.lat,n.lng).toLocal(lng,lat));
   if(d<dist){dist=d;picked=n;}
   if(d<=cfg.distantTownFar)distantCandidates.push({n,d});
  }
  // Multi-town distant proxy & HLOD pass (zero-flicker: keeps proxy visible until detailed TownMesh finishes).
  if(engine.device&&engine.hiz){
   distantCandidates.sort((a,b)=>a.d-b.d);
   const list:DistantTownData[]=[];
   const uploadParts:string[]=[];
   const gVer=engine.terrain.groundVersion??0;
   let reseats=0;
   for(const {n,d} of distantCandidates){
    if(list.length>=cfg.maxDistantTowns)break;
    if(engine.metersPerPixel()<=NEIGHBOR_MODEL_MPP&&detailedReadyId===n.id)continue;
    const tier=d>cfg.midTownFar?"far":"mid";
    const cacheKey=[n.id,n.population,tier,n.cultureId??"",n.scene?"s":"p",cfg.distantTownFar,cfg.midTownFar].join(":");
    let entry=distantCache.get(cacheKey);
    const needReseat=!entry||(entry.groundVer!==gVer&&reseats<MAX_RESEATS_PER_TICK);
    if(needReseat){
     if(entry)reseats++;
     const tfD=makeFrame(n.lat,n.lng);
     const data=buildDistantTownData({
      id:n.id,lat:n.lat,lng:n.lng,population:n.population,
      cultureId:n.marker?.cultureId??n.cultureId,
      scene:n.scene,maxDist:cfg.distantTownFar,midTownFar:cfg.midTownFar,distanceM:d,
      sampleGround:(x,y)=>{
       const [glng,glat]=tfD.toLngLat(x,y);
       const w=engine.terrain.waterAt(glat,glng);
       if(w!==null&&w>=0.45)return null;
       return engine.groundAt(glat,glng);
      },
     });
     entry={key:cacheKey,data,groundVer:gVer};
     if(distantCache.size>=MAX_DISTANT_CACHE){
      const oldest=distantCache.keys().next().value;
      if(oldest!==undefined)distantCache.delete(oldest);
     }
     distantCache.set(cacheKey,entry);
    }else if(entry){
     distantCache.delete(cacheKey);
     distantCache.set(cacheKey,entry);
    }
    if(entry!.data.instances.length){
     list.push(entry!.data);
     uploadParts.push(`${cacheKey}@${entry!.groundVer}`);
    }
   }
   const uploadKey=uploadParts.join("|");
   if(list.length&&!distant){
    distant=new DistantTowns(engine.device,engine.target,engine.frameU.layout,engine.hiz);
    engine.drawables.push(distant);
   }
   if(distant&&uploadKey!==lastDistantUploadKey){
    lastDistantUploadKey=uploadKey;
    distant.setTowns(list);
    sharedDistantStats=distant.stats;
   }
  }
  if(engine.metersPerPixel()>NEIGHBOR_MODEL_MPP){if(current)clear();return;}
  if(!picked){if(current)clear();return;}
  const n=picked,key=[n.id,n.lng,n.lat,n.scene?"detail":"aggregate"].join(",");
   if(key!==current){
   clear();current=key;tf=makeFrame(n.lat,n.lng);debug.current=n.id;debug.requested=n.population;
   void biomeAtLocation(n.lng,n.lat).then(b=>{if(current===key)biome=b?.key;}).catch(()=>{});
   if(!n.scene){
    // Hold final DEM only around the currently viewed town. No data fetching
    // or GPU mesh allocation for the other 75 towns.
    seat.cover([-1,0,1].flatMap(x=>[-1,0,1].map(y=>{const [lng,lat]=tf!.toLngLat(x*AGGREGATE_MAX_RADIUS,y*AGGREGATE_MAX_RADIUS);return [lat,lng] as [number,number]})));
    mapPending=true;
    // If remote observations stall, do not hide the town indefinitely.
    // A later actual map response supersedes this bounded offline fallback.
    setTimeout(()=>{if(current===key)mapPending=false;},5000);
    const radius=Math.min(AGGREGATE_MAX_RADIUS,Math.max(340,Math.sqrt(n.population/4)*48));
    void neighborMapAt(n.lat,n.lng,n.population,radius).then(map=>{if(current===key){observed=map;mapPending=false;mapVersion++;}}).catch(()=>{if(current===key){mapPending=false;mapVersion++;}});
   }
  }
  let items:ModelItem[],geom:string,phase="";
  if(n.scene){
   markerRef=undefined;aggBuild=undefined;
   const lngLat:LngLat=[n.lng,n.lat];
   const rawCulture=n.marker?.cultureId??n.cultureId;
   const cultureId=rawCulture&&cultureSummary(rawCulture)?rawCulture:geoCultureFor(lngLat);
   const rawEra=n.marker?.eraId??n.eraId;
   const eraId:EraId=rawEra!==undefined&&isEraId(rawEra)?rawEra:1;
   const nextStyleKey=[cultureId,eraId,biome??""].join(":");
   const changed=sceneRef!==n.scene||sceneStyleKey!==nextStyleKey;
   if(changed||!layout){
    sceneRef=n.scene;sceneStyleKey=nextStyleKey;
    const elev=engine.groundAt(n.lat,n.lng)??undefined;
    items=neighborItems(n.scene,{cultureId,eraId,lngLat,biomeKey:biome,elevationM:elev});
    layout={items,homes:items.filter(i=>i.style==="town").length,roadSegments:items.filter(i=>i.style==="road").length,residentsRepresented:n.population,radius:0};
    layoutKey=JSON.stringify(items.map(i=>[i.id,i.styleId,i.kind,i.level,i.height,i.upgrading?1:0,i.lamp??"",Math.round(i.progress*24),i.ring]));
    seat.cover(coverOf(items).map(([x,y])=>{const [lng,lat]=tf!.toLngLat(x,y);return [lat,lng] as [number,number];}));
    syncLife();
   }
   items=layout.items;
  }else{
   sceneRef=undefined;markerRef=n.marker;
   if(!biome||mapPending||!seat.settled())return;
   // Rebuild only when the water mask under the district actually becomes
   // finer, never on every streamed tile or simulation heartbeat.
   const levels=[-1,0,1].flatMap(x=>[-1,0,1].map(y=>{
    const [lng,lat]=tf!.toLngLat(x*500,y*500),p=lngLatToTile(lng,lat,DRAPE_MAX_ZOOM);
    return engine.terrain.drape.best(DRAPE_MAX_ZOOM,Math.floor(p.x),Math.floor(p.y))?.z??0;
   }));
   if(levels[4]<13)return;
   const nextQuality=levels.join(","),id=[n.id,n.population,n.marker!.eraId,n.marker!.cultureId,biome,mapVersion].join(":");
   // Do not thrash with eviction of far pages. Finer decisive centre data
   // or a changed population/culture is enough to reconstruct once.
   const improved=quality!==nextQuality&&levels.reduce((a,b)=>a+b,0)>quality.split(",").reduce((a,b)=>a+Number(b),0);
   if(!layout||layoutKey!==id||improved){
    const t=performance.now(),elev=engine.groundAt(n.lat,n.lng)??0;
    layout=aggregateTownLayout(n.marker!,{biomeKey:biome,elevationM:elev,localEarth:true,available:["raw.logs","raw.stone",...(n.marker!.eraId>=3?["mat.brick"]:[])]},land,observed);
    debug.layoutMs=performance.now()-t;layoutKey=id;quality=nextQuality;
   }
   aggBuild=aggregateConstructionState(layout,n.id,n.population,gameNow());
   items=aggBuild.items;
   phase=aggBuild.phaseKey;
   syncLife();
  }
  const [cx,cy]=tf!.toLocal(lng,lat),far=engine.metersPerPixel()>1.4;
  // Cultural high-detail windows/trim only for the close neighbourhood;
  // all other actual buildings remain visible with the existing far kit.
  const bx=Math.round(cx/180),by=Math.round(cy/180);
  geom=[layoutKey,quality,phase,far?"far":bx+":"+by].join("|");
  if(job?.key===geom){finishJob();return;}
  if(last===geom&&!seat.finer())return;
  if(items.length===0){debug.pending=false;return;}
  if(coverOf(items).some(([x,y])=>{const [lng,lat]=tf!.toLngLat(x,y);return engine.groundAt(lat,lng)===null;}))return;
  const cameraX=bx*180,cameraY=by*180;
  const lod=items.map(i=>i.styleId&&(far||Math.hypot(i.ring[0][0]-cameraX,i.ring[0][1]-cameraY)>245)?{...i,lod:"far" as const}:i);
  Object.assign(debug,{houses:layout.homes,roads:layout.roadSegments,represented:layout.residentsRepresented,meshMs:0,pending:true,mappedHomes:layout.mappedHomes??0,mappedRoadMetres:layout.mappedRoadMetres??0,roadMetres:layout.roadMetres??0});
  job={key:geom,items:lod,at:0,houses:[],roads:[],smoke:[],spots:new Map(),proj:projector(tf!)};
  finishJob();
 });
}
