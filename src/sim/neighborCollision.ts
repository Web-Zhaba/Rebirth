import { makeFrame } from "../world/frame";
import type { Region } from "./region";
import { ROAD_KINDS } from "./roads";
import type { RoadGraph, RoadKind, SimState } from "./types";
import { pointInPolygon, polygonsOverlap, segmentsDistance } from "./zones";
import { L } from "../i18n";

type Pt=[number,number];
type Bounds={x:number;y:number;X:number;Y:number};
type Polygon={pts:Pt[];box:Bounds};
type Road={a:Pt;b:Pt;hw:number;box:Bounds};
type Foreign={polys:Polygon[];roads:Road[]};
const bounds=(pts:readonly Pt[],pad=0):Bounds=>{
 let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
 for(const p of pts){x=Math.min(x,p[0]);y=Math.min(y,p[1]);X=Math.max(X,p[0]);Y=Math.max(Y,p[1]);}
 return {x:x-pad,y:y-pad,X:X+pad,Y:Y+pad};
};
const overlap=(a:Bounds,b:Bounds)=>a.x<=b.X&&a.X>=b.x&&a.y<=b.Y&&a.Y>=b.y;
const cache=new WeakMap<Region,Foreign>();
const empty:Foreign={polys:[],roads:[]};
function foreign(region?:Region):Foreign {
 if(!region?.origin)return empty;
 const existing=cache.get(region);if(existing)return existing;
 const out:Foreign={polys:[],roads:[]};
 const home=makeFrame(region.origin[1],region.origin[0]);
 const road=(a:Pt,b:Pt,kind:RoadKind)=>{
  const hw=ROAD_KINDS[kind].width/2;
  out.roads.push({a,b,hw,box:bounds([a,b],hw)});
 };
 for(const n of region.neighbors){
  const scene=n.local??n.scene;
  if(!scene)continue;
  const tf=makeFrame(n.lat,n.lng),at=(p:Pt)=>home.toLocal(...tf.toLngLat(...p));
  const polys=[...Object.values(scene.buildings).map(b=>b.footprint),...(n.local?.zones.fields??[]).map(f=>f.pts)];
  for(const p of polys){if(p.length<3)continue;const pts=p.map(at);out.polys.push({pts,box:bounds(pts)});}
  for(const e of Object.values(scene.roads.edges)){
   const a=scene.roads.nodes[e.a],b=scene.roads.nodes[e.b];
   if(a&&b)road(at([a.x,a.y]),at([b.x,b.y]),e.upgrade?.kind??e.kind);
  }
 }
 for(const l of region.links??[])for(const s of l.sections){
  const pts=s.points.map(p=>home.toLocal(...p));
  for(let i=1;i<pts.length;i++)road(pts[i-1],pts[i],l.level);
 }
 cache.set(region,out);return out;
}
function roadTouches(pts:readonly Pt[],a:Pt,b:Pt,hw:number){
 if(pointInPolygon(...a,pts)||pointInPolygon(...b,pts))return true;
 for(let i=0;i<pts.length;i++)if(segmentsDistance(a,b,pts[i],pts[(i+1)%pts.length])<=hw+1e-6)return true;
 return false;
}
export const FOREIGN_BLOCK=()=>L("Нельзя занимать постройки и участки соседнего поселения","Cannot occupy the neighboring settlement's buildings or land");
// Roads can connect and cross existing roads, but cannot occupy a foreign lot or duplicate a road.
// Other construction may neither occupy its buildings/fields nor obstruct its roads.
export function foreignPolygon(region:SimState["region"],pts:readonly Pt[]):boolean{
 if(pts.length<3)return false;
 const box=bounds(pts),f=foreign(region);
 return f.polys.some(p=>overlap(box,p.box)&&polygonsOverlap(pts,p.pts)) || f.roads.some(r=>overlap(box,r.box)&&roadTouches(pts,r.a,r.b,r.hw));
}
export function foreignRoads(region:SimState["region"],g:RoadGraph,ids:readonly number[],kind?:RoadKind):boolean{
 const f=foreign(region);
 if(!f.polys.length&&!f.roads.length)return false;
 for(const id of ids){
  const e=g.edges[id];if(!e)continue;
  const a=g.nodes[e.a],b=g.nodes[e.b];if(!a||!b)continue;
  const aa:Pt=[a.x,a.y],bb:Pt=[b.x,b.y],hw=ROAD_KINDS[kind??e.kind].width/2,box=bounds([aa,bb],hw);
  if(f.polys.some(v=>overlap(box,v.box)&&roadTouches(v.pts,aa,bb,hw)) || f.roads.some(r=>overlap(box,r.box)&&parallelOverlap(aa,bb,r,hw)))return true;
 }
 return false;
}

export interface NeighborBuildPolicy {
  building(footprint:Pt[]):boolean; // true means obstructed
  roads(graph:RoadGraph,ids:readonly number[]):boolean;
}
type PlayerLand=Pick<SimState,"roads"|"buildings"|"zones">;
export function playerLandMask(home:PlayerLand):Foreign {
 const polys=[...Object.values(home.buildings).map(b=>b.footprint),...home.zones.fields.map(f=>f.pts)]
   .filter(p=>p.length>=3).map(pts=>({pts,box:bounds(pts)}));
 const roads:Road[]=[];
 for(const e of Object.values(home.roads.edges)){
  const a=home.roads.nodes[e.a],b=home.roads.nodes[e.b];
  if(!a||!b)continue;
  const aa:Pt=[a.x,a.y],bb:Pt=[b.x,b.y],hw=ROAD_KINDS[e.upgrade?.kind??e.kind].width/2;
  roads.push({a:aa,b:bb,hw,box:bounds([aa,bb],hw)});
 }
 return {polys,roads};
}
// Allow a proper junction, but not a second, nearly parallel road on top of
// an existing reserved corridor. End-to-end continuation is also allowed.
function parallelOverlap(a:Pt,b:Pt,road:Road,hw:number):boolean {
 const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
 const rx=road.b[0]-road.a[0],ry=road.b[1]-road.a[1],rlen=Math.hypot(rx,ry);
 if(!len||!rlen||Math.abs(dx*ry-dy*rx)>len*rlen*.25)return false;
 const t=(p:Pt)=>((p[0]-a[0])*dx+(p[1]-a[1])*dy)/len;
 const lo=Math.min(t(road.a),t(road.b)),hi=Math.max(t(road.a),t(road.b));
 if(Math.min(len,hi)-Math.max(0,lo)<2)return false;
 return segmentsDistance(a,b,road.a,road.b)<hw+road.hw-1e-6;
}
export function blockedPlayerCorridor(f: ReturnType<typeof playerLandMask>, a:Pt, b:Pt, kind:RoadKind):boolean {
 const hw=ROAD_KINDS[kind].width/2, box=bounds([a,b],hw);
 return f.polys.some(v=>overlap(box,v.box)&&roadTouches(v.pts,a,b,hw)) || f.roads.some(r=>overlap(box,r.box)&&parallelOverlap(a,b,r,hw));
}
export function playerBuildPolicy(origin:NonNullable<Region["origin"]>,neighbor:Pick<Region["neighbors"][number],"lat"|"lng">,mask:()=>Foreign):NeighborBuildPolicy{
 const home=makeFrame(origin[1],origin[0]),local=makeFrame(neighbor.lat,neighbor.lng);
 const at=(p:Pt)=>home.toLocal(...local.toLngLat(...p));
 return {
  building(p){
   const pts=p.map(at),box=bounds(pts),f=mask();
   return f.polys.some(v=>overlap(box,v.box)&&polygonsOverlap(pts,v.pts)) || f.roads.some(r=>overlap(box,r.box)&&roadTouches(pts,r.a,r.b,r.hw));
  },
  roads(graph,ids){
   const f=mask();
   for(const id of ids){
    const e=graph.edges[id];if(!e)continue;
    const a=graph.nodes[e.a],b=graph.nodes[e.b];if(!a||!b)continue;
    const aa=at([a.x,a.y]),bb=at([b.x,b.y]),hw=ROAD_KINDS[e.kind].width/2,box=bounds([aa,bb],hw);
    if(f.polys.some(v=>overlap(box,v.box)&&roadTouches(v.pts,aa,bb,hw)) || f.roads.some(r=>overlap(box,r.box)&&parallelOverlap(aa,bb,r,hw)))return true;
   }
   return false;
  }
 };
}
