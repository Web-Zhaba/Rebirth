import type { Engine } from "../../engine/engine";
import { TownMesh, type TownMeshData } from "../../engine/scene/townMesh";
import { frozenStyleId } from "../../sim/cultureCatalog";
import { state } from "../../simClient";
import { makeFrame, type Frame } from "../../world/frame";
import { facadeDirection } from "../../buildings/facade";
import { coverOf, isFlatRoad, seatedModelOf, type ModelItem } from "../../map/modelItems";
import type { Model } from "../../map/modelGeometry";
import type { Neighbor,WorldSceneMarker } from "../../sim/region";
import { GroundSeat } from "./groundSeat";
import { connectedRoadNodes, roadChains } from "../../map/roadChains";
import { roadJunctions } from "../../map/roadJunctions";
import { biomeAtLocation } from "../../world/biomeMap";
import { type BiomeKey } from "../../world/biomeCatalog";
import { signal } from "@preact/signals";
import { aggregateTownLayout,AGGREGATE_MAX_RADIUS,type AggregateLayout } from "./aggregateTown";
import { sceneMarkers } from "./worldScenes";
import { neighborMapAt } from "../../world/neighborMap";
import type { AggregateMap } from "./aggregateStreetPlan";
import { lngLatToTile } from "../../engine/geo/mercator";
import { DRAPE_MAX_ZOOM } from "../../engine/bake/drape";

// One nearby town, in its own local metric frame; never force home and all
// remote geometry into one huge DEM rectangle. No edits or simulation here.
export function neighborItems(scene:NonNullable<Neighbor["scene"]>):ModelItem[]{
  const out:ModelItem[]=[];
  for(const b of Object.values(scene.buildings)){
    if(b.state==="planned")continue;
    out.push({id:b.id,kind:b.template,style:"town",styleId:frozenStyleId(b),ring:b.footprint,front:facadeDirection(b),height:b.height,level:b.level,progress:b.state==="active"?1:Math.min(.99,b.done/Math.max(1,b.labor))});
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
export const remoteTownMask=signal<{frame:Frame;items:readonly ModelItem[]}|null>(null);
type Picked=Pick<Neighbor,"id"|"lng"|"lat"|"name"|"population">&{scene?:Neighbor["scene"];marker?:WorldSceneMarker};
export function attachNeighborTowns<P>(engine:Engine,town:TownMesh,projector:(frame:Frame)=>(model:Model,lamp:number)=>P,merge:(list:P[])=>TownMeshData):void{
 const seat=new GroundSeat(engine);
 let current="",last="",mesh:TownMesh|undefined,next=0,tf:Frame|undefined,biome:BiomeKey|undefined;
 let layout:AggregateLayout|undefined,layoutKey="",quality="",sceneRef:Neighbor["scene"]|undefined;
 let observed:AggregateMap|undefined,mapPending=false,mapVersion=0;
 type Job={key:string;items:ModelItem[];at:number;houses:P[];roads:P[];proj:ReturnType<typeof projector>};
 let job:Job|undefined;
 const debug={current:"",houses:0,roads:0,represented:0,requested:0,vertices:0,indices:0,meshMs:0,layoutMs:0,pending:false,mappedHomes:0,mappedRoadMetres:0,roadMetres:0};
 if(import.meta.env.DEV)Object.assign(window,{neighborTownStats:debug});
 const clear=()=>{
  if(current&&mesh){mesh.setBuildings(merge([]));mesh.setRoads(merge([]));}
  if(current)seat.cover([]);
  remoteTownMask.value=null;current=last=layoutKey=quality="";layout=undefined;tf=undefined;biome=undefined;sceneRef=undefined;job=undefined;observed=undefined;mapPending=false;mapVersion=0;
  Object.assign(debug,{current:"",houses:0,roads:0,represented:0,requested:0,vertices:0,indices:0,meshMs:0,layoutMs:0,pending:false,mappedHomes:0,mappedRoadMetres:0,roadMetres:0});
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
   (isFlatRoad(i)?job.roads:job.houses).push(job.proj(seatedModelOf(i,ground),0));
  }
  debug.meshMs+=performance.now()-start;
  if(job.at<job.items.length)return;
  const a=merge(job.houses),b=merge(job.roads);
  if(!mesh){mesh=new TownMesh(engine.device,engine.target,engine.frameU.layout);engine.drawables.push(mesh);}
  const [lng,lat]=tf.toLngLat(0,0);mesh.setOrigin(lat,lng);mesh.look=town.look;
  mesh.setBuildings(a);mesh.setRoads(b);
  remoteTownMask.value={frame:tf,items:job.items};seat.seated();last=job.key;
  Object.assign(debug,{vertices:(a.vertices.length+b.vertices.length)/15,indices:a.indices.length+b.indices.length,pending:false});
  job=undefined;
 }
 engine.onBeforeFrame(now=>{
  if(mesh)mesh.look=town.look;
  if(engine.metersPerPixel()>9){if(current)clear();return;}
  if(now<next){finishJob();return;}next=now+180;
  const region=state.peek()?.region,global=sceneMarkers(region),scenes=region?.neighbors??[];
  // A detailed worker scene always wins over an aggregate projection. No
  // duplicate houses, fictitious inventory or local residents are introduced.
  const picks:Picked[]=global.map(m=>({...m,marker:m,scene:scenes.find(n=>n.id===m.id)?.scene}));
  for(const n of scenes)if(n.scene&&!picks.some(p=>p.id===n.id))picks.push(n);
  const {lng,lat}=engine.state;let picked:Picked|undefined,dist=3000;
  for(const n of picks){
   if(!n.scene&&(n.marker?.mode!=="aggregate"||!n.population))continue;
   const d=Math.hypot(...makeFrame(n.lat,n.lng).toLocal(lng,lat));
   if(d<dist){dist=d;picked=n;}
  }
  if(!picked){if(current)clear();return;}
  const n=picked,key=[n.id,n.lng,n.lat,n.scene?"detail":"aggregate"].join(",");
  if(key!==current){
   clear();current=key;tf=makeFrame(n.lat,n.lng);debug.current=n.id;debug.requested=n.population;
   if(!n.scene){
    // Hold final DEM only around the currently viewed town. No data fetching
    // or GPU mesh allocation for the other 75 towns.
    seat.cover([-1,0,1].flatMap(x=>[-1,0,1].map(y=>{const [lng,lat]=tf!.toLngLat(x*AGGREGATE_MAX_RADIUS,y*AGGREGATE_MAX_RADIUS);return [lat,lng] as [number,number]})));
    void biomeAtLocation(n.lng,n.lat).then(b=>{if(current===key)biome=b?.key;}).catch(()=>{});
    mapPending=true;
    // If remote observations stall, do not hide the town indefinitely.
    // A later actual map response supersedes this bounded offline fallback.
    setTimeout(()=>{if(current===key)mapPending=false;},5000);
    const radius=Math.min(AGGREGATE_MAX_RADIUS,Math.max(340,Math.sqrt(n.population/4)*48));
    void neighborMapAt(n.lat,n.lng,n.population,radius).then(map=>{if(current===key){observed=map;mapPending=false;mapVersion++;}}).catch(()=>{if(current===key){mapPending=false;mapVersion++;}});
   }
  }
  let items:ModelItem[],geom:string;
  if(n.scene){
   const changed=sceneRef!==n.scene;
   if(changed||!layout){
    sceneRef=n.scene;items=neighborItems(n.scene);
    layout={items,homes:items.filter(i=>i.style==="town").length,roadSegments:items.filter(i=>i.style==="road").length,residentsRepresented:n.population,radius:0};
    layoutKey=JSON.stringify(items.map(i=>[i.id,i.styleId,i.kind,i.level,i.height,Math.round(i.progress*24),i.ring]));
    seat.cover(coverOf(items).map(([x,y])=>{const [lng,lat]=tf!.toLngLat(x,y);return [lat,lng] as [number,number];}));
   }
   items=layout.items;
  }else{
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
   items=layout.items;
  }
  const [cx,cy]=tf!.toLocal(lng,lat),far=engine.metersPerPixel()>1.4;
  // Cultural high-detail windows/trim only for the close neighbourhood;
  // all other actual buildings remain visible with the existing far kit.
  const bx=Math.round(cx/180),by=Math.round(cy/180);
  geom=[layoutKey,quality,far?"far":bx+":"+by].join("|");
  if(job?.key===geom){finishJob();return;}
  if(last===geom&&!seat.finer())return;
  if(items.length===0){debug.pending=false;return;}
  if(coverOf(items).some(([x,y])=>{const [lng,lat]=tf!.toLngLat(x,y);return engine.groundAt(lat,lng)===null;}))return;
  const cameraX=bx*180,cameraY=by*180;
  const lod=items.map(i=>i.styleId&&(far||Math.hypot(i.ring[0][0]-cameraX,i.ring[0][1]-cameraY)>245)?{...i,lod:"far" as const}:i);
  Object.assign(debug,{houses:layout.homes,roads:layout.roadSegments,represented:layout.residentsRepresented,meshMs:0,pending:true,mappedHomes:layout.mappedHomes??0,mappedRoadMetres:layout.mappedRoadMetres??0,roadMetres:layout.roadMetres??0});
  job={key:geom,items:lod,at:0,houses:[],roads:[],proj:projector(tf!)};
  finishJob();
 });
}
