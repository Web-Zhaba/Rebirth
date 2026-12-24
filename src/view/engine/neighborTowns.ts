import type { Engine } from "../../engine/engine";
import { TownMesh, type TownMeshData } from "../../engine/scene/townMesh";
import { state } from "../../simClient";
import { makeFrame, type Frame } from "../../world/frame";
import { facadeDirection } from "../../buildings/facade";
import { coverOf, seatedModelOf, type ModelItem } from "../../map/modelItems";
import type { Model } from "../../map/modelGeometry";
import type { Neighbor } from "../../sim/region";
import { GroundSeat } from "./groundSeat";

// One nearby town, in its own local metric frame; never force home and all
// remote geometry into one huge DEM rectangle. No edits or simulation here.
export function neighborItems(scene:NonNullable<Neighbor["scene"]>):ModelItem[]{
  const out:ModelItem[]=[];
  for(const b of Object.values(scene.buildings)){
    if(b.state==="planned")continue;
    out.push({id:b.id,kind:b.template,style:"town",ring:b.footprint,front:facadeDirection(b),height:b.height,level:b.level,progress:b.state==="active"?1:Math.min(.99,b.done/Math.max(1,b.labor))});
  }
  for(const e of Object.values(scene.roads.edges)){
    const a=scene.roads.nodes[e.a],b=scene.roads.nodes[e.b];
    if(!a||!b||e.done<e.labor)continue;
    out.push({id:"r"+e.id,kind:e.kind,style:"road",ring:[[a.x,a.y],[b.x,b.y]],height:0,progress:1});
  }
  return out;
}
export function attachNeighborTowns<P>(engine:Engine, town:TownMesh, projector:(frame:Frame)=>(model:Model,lamp:number)=>P,merge:(list:P[])=>TownMeshData):void{
  const seat=new GroundSeat(engine);
  let current="", last="", mesh:TownMesh|undefined, next=0;
  const clear=()=>{if(current&&mesh){mesh.setBuildings(merge([]));mesh.setRoads(merge([]));seat.cover([]);}current=last="";};
  engine.onBeforeFrame(now=>{
    if(mesh)mesh.look=town.look;
    if(now<next)return; next=now+180;
    const region=state.peek()?.region;
    if(!region?.neighbors.some(n=>n.scene)||engine.metersPerPixel()>9){clear();return;}
    const {lng,lat}=engine.state;let picked:Neighbor|undefined, dist=2500;
    for(const n of region.neighbors){
      if(!n.scene)continue;const local=makeFrame(n.lat,n.lng).toLocal(lng,lat),d=Math.hypot(...local);
      if(d<dist){dist=d;picked=n;}
    }
    if(!picked?.scene){clear();return;}
    const n=picked,scene=picked.scene,tf=makeFrame(n.lat,n.lng);
    const key=[n.id,n.lng,n.lat].join(",");
    if(key!==current){clear();current=key;}
    const items=neighborItems(scene);
    const geom=JSON.stringify(items.map(i=>[i.id,i.kind,i.level,i.height,Math.round(i.progress*24),i.ring]));
    if(last===geom&&!seat.finer())return;
    const points=coverOf(items).map(([x,y])=>tf.toLngLat(x,y));
    seat.cover(points.map(([lng,lat])=>[lat,lng]));
    if(points.some(([lng,lat])=>engine.groundAt(lat,lng)===null))return;
    if(!mesh){mesh=new TownMesh(engine.device,engine.target,engine.frameU.layout);engine.drawables.push(mesh);}
    mesh.setOrigin(n.lat,n.lng);
    const ground=(x:number,y:number)=>{const [lng,lat]=tf.toLngLat(x,y);return engine.groundAt(lat,lng)??0;};
    const proj=projector(tf),houses:P[]=[],roads:P[]=[];
    for(const i of items)(i.style==="road"?roads:houses).push(proj(seatedModelOf(i,ground),0));
    mesh.setBuildings(merge(houses));mesh.setRoads(merge(roads));seat.seated();last=geom;
  });
}
