import type { XY } from "../../map/modelGeometry";
import type { RoadKind,RoadGraph } from "../../sim/types";
import { segmentsDistance } from "../../sim/zones";
import { connectedRoadNodes,roadChains } from "../../map/roadChains";
import { roadJunctions } from "../../map/roadJunctions";
import type { ModelItem } from "../../map/modelItems";
import type { Foundation,Street } from "../../world/oldworld";

export interface AggregateMap {streets:readonly Street[];foundations:readonly Foundation[]}
export type UrbanStreet={a:XY;b:XY;id:string;kind:RoadKind;mapped:boolean};
export const townDistance=(a:XY,b:XY)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const townPoint=(a:XY,b:XY,t:number):XY=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
export const townHash=(id:string)=>[...id].reduce((h,c)=>Math.imul(h^c.charCodeAt(0),16777619)>>>0,2166136261);
const key=(p:XY)=>p.map(v=>Math.round(v*1000)).join(":");
const edgeKey=(a:XY,b:XY)=>[key(a),key(b)].sort().join("|");
const origin:XY=[0,0],distance=townDistance,pt=townPoint;
const GRID=64;
function projection(p:XY,a:XY,b:XY){
 const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
 const at=pt(a,b,t);return {at,t,d:distance(at,p)};
}
// Bounded spatial bucket for roads and actual footprint proximity, independent
// of the camera or the game's local road graph. No invented sim route.
export class UrbanStreetIndex{
 private readonly bins=new Map<string,Set<UrbanStreet>>();
 add(s:UrbanStreet){
  const n=Math.max(1,Math.ceil(distance(s.a,s.b)/(GRID/2)));
  for(let i=0;i<=n;i++){const p=pt(s.a,s.b,i/n),k=Math.floor(p[0]/GRID)+":"+Math.floor(p[1]/GRID),row=this.bins.get(k)??new Set();
   row.add(s);this.bins.set(k,row);}
 }
 near(p:XY,r:number){
  const out=new Set<UrbanStreet>();
  for(let x=Math.floor((p[0]-r)/GRID)-1;x<=Math.floor((p[0]+r)/GRID)+1;x++)for(let y=Math.floor((p[1]-r)/GRID)-1;y<=Math.floor((p[1]+r)/GRID)+1;y++)
   for(const s of this.bins.get(x+":"+y)??[])out.add(s);
  return [...out];
 }
 nearest(p:XY,r:number,mappedOnly=false){
  let best:(ReturnType<typeof projection>&{street:UrbanStreet})|undefined;
  for(const s of this.near(p,r)){
   if(mappedOnly&&!s.mapped)continue;
   const q=projection(p,s.a,s.b);
   if(q.d<=r&&(!best||q.d<best.d||q.d===best.d&&s.id<best.street.id))best={street:s,...q};
  }
  return best;
 }
 conflicts(a:XY,b:XY){
  const list=this.near(pt(a,b,.5),distance(a,b)/2+8);
  for(const s of list){
   const shared=[a,b].some(p=>[s.a,s.b].some(q=>distance(p,q)<.002));
   if(!shared&&segmentsDistance(a,b,s.a,s.b)<3)return true;
   if(shared){
    const p=[a,b].find(p=>[s.a,s.b].some(q=>distance(p,q)<.002))!,q=distance(p,a)<.002?b:a,r=distance(p,s.a)<.002?s.b:s.a;
    const al=distance(p,q),bl=distance(p,r);
    if(al&&bl&&((q[0]-p[0])*(r[0]-p[0])+(q[1]-p[1])*(r[1]-p[1]))/(al*bl)>.87)return true;
   }
  }
  return false;
 }
}
export const urbanGroundClear=(p:XY,street:UrbanStreetIndex,r:number)=>!street.near(p,r+5).some(s=>projection(p,s.a,s.b).d<r+3);
type Safe=(a:XY,b:XY,kind:RoadKind)=>boolean;
type Ground=(p:XY)=>number|null;
const pavement=(era:number,main:boolean):RoadKind=>era>=3&&main?"stone":era>=2?"dirt":"path";

export function mappedTownStreets(map:AggregateMap|undefined,radius:number,era:number,safe:Safe,target:number):UrbanStreet[]{
 if(!map)return [];
 // Source features have exact vertices. Exclude motorways, tunnels (oldworld
 // already excludes tunnels) and unverified bridges. A clipped tile buffer
 // duplicate is removed without snapping two unrelated streets together.
 const edges=new Map<string,UrbanStreet>(),nodes=new Map<string,XY>();
 const get=(p:XY)=>{const k=key(p),old=nodes.get(k);if(old)return old;nodes.set(k,p);return p;};
 for(const s of map.streets){
  if(s.bridge||s.cls==="motorway"||s.cls==="trunk")continue;
  for(let i=1;i<s.pts.length;i++){
   const a=get(s.pts[i-1]),b=get(s.pts[i]),d=distance(a,b);
   if(d<.6||!Number.isFinite(d)||Math.max(Math.hypot(...a),Math.hypot(...b))>radius)continue;
   const id=edgeKey(a,b),kind=pavement(era,["primary","secondary","tertiary"].includes(s.cls));
   if(!edges.has(id))edges.set(id,{a,b,id:"osm:"+id,kind,mapped:true});
  }
 }
 const near=[...edges.values()].map(s=>({s,d:projection(origin,s.a,s.b).d})).sort((a,b)=>a.d-b.d||a.s.id.localeCompare(b.s.id)).slice(0,4200).map(x=>x.s);
 const incident=new Map<string,UrbanStreet[]>();
 for(const e of near)for(const p of [e.a,e.b]){const k=key(p),row=incident.get(k)??[];row.push(e);incident.set(k,row);}
 const visited=new Set<string>(),components:UrbanStreet[][]=[];
 for(const start of near){
  if(visited.has(start.id))continue;
  const queue=[start],component:UrbanStreet[]=[];visited.add(start.id);
  for(let cursor=0;cursor<queue.length;cursor++){
   const s=queue[cursor];component.push(s);
   for(const p of [s.a,s.b])for(const x of incident.get(key(p))??[])if(!visited.has(x.id)){visited.add(x.id);queue.push(x);}
  }
  components.push(component);
 }
 // Prefer substantial real street blocks within the local pad, not a random
 // distant highway. The entire selected component is physically connected
 // by exact OSM vertices before dynamic dry/grade checks.
 const ranked=components.map(s=>({s,metres:s.reduce((n,x)=>n+distance(x.a,x.b),0),nearest:Math.min(...s.map(x=>projection(origin,x.a,x.b).d))}))
  .filter(x=>x.nearest<radius*.8&&x.metres>=48)
  .sort((a,b)=>Math.min(b.metres,target)/(1+b.nearest/250)-Math.min(a.metres,target)/(1+a.nearest/250));
 const out:UrbanStreet[]=[];
 for(const comp of ranked.slice(0,3)){
  const allowed=new Set(comp.s.map(s=>s.id)),seen=new Set<string>();
  const root=comp.s.find(s=>safe(s.a,s.b,s.kind));if(!root)continue;
  const queue=[root];seen.add(root.id);let total=0;
  for(let i=0;i<queue.length&&total<target;i++){
   const s=queue[i];if(!safe(s.a,s.b,s.kind))continue;
   out.push(s);total+=distance(s.a,s.b);
   for(const p of [s.a,s.b])for(const x of incident.get(key(p))??[])if(allowed.has(x.id)&&!seen.has(x.id)){seen.add(x.id);queue.push(x);}
  }
  if(out.length)break;
 }
 return out;
}
/** Irregular district growth: sunflower sites are non-collinear; each branch
 * chooses an existing nearby junction and a terrain-safe, non-crossing chord.
 * Additional loops are occasional, not a rectangular or circular grid. */
export function organicTownStreets(id:string,era:number,radius:number,target:number,seedStreets:UrbanStreet[],ground:Ground,safe:Safe):UrbanStreet[]{
 const out=[...seedStreets],index=new UrbanStreetIndex(),nodes=new Map<string,XY>();
 const addNode=(p:XY)=>nodes.set(key(p),p);
 let length=0;
 for(const s of out){index.add(s);addNode(s.a);addNode(s.b);length+=distance(s.a,s.b);}
 // A connected extension starts from an established real street node. On
 // undeveloped ground use a dry seed close to the canonical settlement pad.
 if(!nodes.size){
  const start=[origin,[60,0],[-60,0],[0,60],[0,-60],[60,60],[-60,-60]].find(p=>ground(p as XY)!==null) as XY|undefined;
  if(!start)return out;addNode(start);
 }
 const seed=townHash(id),angle=seed/2**32*Math.PI*2;
 const center=[...nodes.values()].sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))[0];
 const maxSites=Math.min(1450,Math.ceil((radius/54)**2));
 const positions:XY[]=[];
 for(let i=1;i<=maxSites;i++){
  const h=townHash(id+":"+i),r=54*Math.sqrt(i)+(h%21)-10,a=angle+i*2.399963229728653+(h%41-20)*.012;
  const p:XY=[center[0]+r*Math.cos(a),center[1]+r*Math.sin(a)];
  if(Math.hypot(...p)<=radius)positions.push(p);
 }
 const bins=new Map<string,XY[]>(),nodeCell=(p:XY)=>Math.floor(p[0]/90)+":"+Math.floor(p[1]/90);
 function add(p:XY){if(nodes.has(key(p)))return;addNode(p);const k=nodeCell(p),row=bins.get(k)??[];row.push(p);bins.set(k,row);}
 for(const p of nodes.values()){const k=nodeCell(p),row=bins.get(k)??[];row.push(p);bins.set(k,row);}
 function nearby(p:XY){
  const candidates:XY[]=[];
  for(let x=Math.floor(p[0]/90)-2;x<=Math.floor(p[0]/90)+2;x++)for(let y=Math.floor(p[1]/90)-2;y<=Math.floor(p[1]/90)+2;y++)
   candidates.push(...bins.get(x+":"+y)??[]);
  return candidates.map(q=>({q,d:distance(q,p)})).filter(x=>x.d>=24&&x.d<=155).sort((a,b)=>a.d-b.d||key(a.q).localeCompare(key(b.q)));
 }
 function connect(a:XY,b:XY){
  const k=pavement(era,townHash(edgeKey(a,b)+seed)%5===0);
  if(index.conflicts(a,b)||!safe(a,b,k))return false;
  const s:UrbanStreet={a,b,id:"new:"+edgeKey(a,b),kind:k,mapped:false};
  out.push(s);index.add(s);length+=distance(a,b);return true;
 }
 for(let i=0;i<positions.length&&length<target;i++){
  const p=positions[i];if(ground(p)===null||index.nearest(p,26))continue;
  const options=nearby(p).slice(0,8),parent=options.find(({q})=>connect(q,p));
  if(!parent)continue;add(p);
  if(townHash(id+":loop:"+i)%3===0)options.filter(x=>x!==parent).find(({q})=>connect(q,p));
 }
 return out;
}
export function urbanRoadItems(streets:readonly UrbanStreet[]):ModelItem[]{
 const graph:RoadGraph={nodes:{},edges:{},nextId:1},ids=new Map<string,number>();
 const node=(p:XY)=>{const k=key(p),old=ids.get(k);if(old)return old;const id=graph.nextId++;graph.nodes[id]={id,x:p[0],y:p[1]};ids.set(k,id);return id;};
 for(const s of streets){const a=node(s.a),b=node(s.b);if(a===b)continue;const id=graph.nextId++;graph.edges[id]={id,a,b,kind:s.kind,length:distance(s.a,s.b),labor:1,done:1};}
 const connected=connectedRoadNodes(graph,()=>true),out:ModelItem[]=roadChains(graph,()=>"built").map(ch=>({
  id:"r"+ch.id,kind:ch.kind,style:"road",ring:ch.nodes.map(id=>[graph.nodes[id].x,graph.nodes[id].y]),height:0,progress:1,ends:[connected.has(ch.nodes[0]),connected.has(ch.nodes.at(-1)!)]}));
 for(const j of roadJunctions(graph,()=>true))out.push({id:"j"+j.node,kind:j.arms[0].kind,style:"junction",ring:[j.p],junction:j,height:0,progress:1});
 return out;
}
