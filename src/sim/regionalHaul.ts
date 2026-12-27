import type { Frame } from "../world/frame";
import type { Neighbor, RegionalLink } from "./region";
import { MinHeap, type Net, type Tree } from "./walkNet";
import {mappedRegionalBridgeKind,regionalBridgeKind} from "../roadStandards";
import type {RoadKind,RoadNode} from "./types";
import {ROAD_KINDS} from "./roads";
import {projectRegionalLinks,regionalTerminals,regionalVertexKey,regionalSegmentKey,REGIONAL_JOIN_M} from "./regionalGeometry";
import {regionalGroundChunks,regionalSegmentKeyLngLat,removedLinkSet} from "./regionalRoadAccess";

type XY = [number, number];
type Line = { a: XY; b: XY; u: number; v: number; len: number; factor: number; level:RegionalLink["level"] };
type Box = { x: number; y: number; X: number; Y: number; lines?: Line[]; children?: Box[] };
export type Reach = { metres: number; haulMetres: number; path?: XY[] };
type Trace = { target:string; prefix:(node:number)=>XY[]; permit?:(a:XY,b:XY,full?:boolean)=>boolean };
type Access = { node: number; off: number; at: number; line: Line };
type Edge = { to: number; len: number; work: number; terminal?:true };
export type PhysicalEdge={u:number;v:number;len:number;kind?:RoadKind;localId?:number;terminal?:true};
const d = (a: XY,b: XY) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const effort = { path: 1.6, dirt: 1, stone: 0.72 };
const join=REGIONAL_JOIN_M;
const box = (lines: Line[]): Box => {
  let x=Infinity, y=Infinity, X=-Infinity, Y=-Infinity;
  for (const {a,b} of lines) { x=Math.min(x,a[0],b[0]); y=Math.min(y,a[1],b[1]); X=Math.max(X,a[0],b[0]); Y=Math.max(Y,a[1],b[1]); }
  if(lines.length<=12) return {x,y,X,Y,lines};
  const axis = X-x>=Y-y ? 0 : 1;
  lines.sort((u,v)=>u.a[axis]+u.b[axis]-v.a[axis]-v.b[axis]);
  const m=lines.length>>1;
  return {x,y,X,Y,children:[box(lines.slice(0,m)),box(lines.slice(m))]};
};

// A single read-only physical network. Owned edges remain in the player's save;
// only their completed endpoints may split a positively surveyed ground run.
export function regionalNetwork(links:RegionalLink[],neighbors:Neighbor[],frame:Frame,net:Net,homeTerminal?:string,homeAccess?:XY,planned:readonly RoadNode[]=[],removedLinks?:readonly string[]){
  const origin=frame.toLngLat(0,0),region={links,neighbors,homeTerminal,homeAccess,origin,removedLinks:removedLinks?[...removedLinks]:undefined};
  const removed=removedLinkSet(region);
  const pos=new Map(regionalTerminals(region).map(n=>[n.id,frame.toLocal(n.lng,n.lat)]));
  const adjacency:Edge[][]=[], lines:Line[]=[],physicalEdges:PhysicalEdge[]=[];
  const coordinates=new Map<string,number>(),terminals=new Map<string,number>(),localNodes=new Map<number,number>();
  const positions:XY[]=[];
  const append=(p:XY)=>{adjacency.push([]);positions.push(p);return adjacency.length-1;};
  const node=(p:XY)=>{
    const key=regionalVertexKey(p);let id=coordinates.get(key);
    if(id===undefined){id=append(p);coordinates.set(key,id);}return id;
  };
  const connect=(u:number,v:number,len:number,factor:number,info:Pick<PhysicalEdge,"kind"|"localId"|"terminal">={})=>{
    if(u===v)return;
    const work=len*factor,terminal=info.terminal;
    adjacency[u].push({to:v,len,work,...(terminal&&{terminal})});adjacency[v].push({to:u,len,work,...(terminal&&{terminal})});
    physicalEdges.push({u,v,len,...info});
  };
  for(const id of pos.keys())terminals.set(id,append(pos.get(id)!));
  for(const run of projectRegionalLinks(region,frame)){
    const {link,sections,from:start,to:end}=run,factor=effort[link.level];
    let lastVertex:number|undefined;
    for(let s=0;s<sections.length;s++){
      const section=sections[s],points=section.points,previousBridge=sections[s-1]?.bridge,nextBridge=sections[s+1]?.bridge;
      const ids=points.map((p,i)=>{
        if(i===0&&lastVertex!==undefined)return lastVertex;
        // A bridge seam or interior can never be used as a junction with a ground road.
        if(section.bridge&&(i>0&&i<points.length-1||i===0&&previousBridge||i===points.length-1&&nextBridge))return append(p);
        return node(p);
      });
      if(s===0)connect(terminals.get(start)!,ids[0],d(points[0],pos.get(start)!),1,{terminal:true});
      const length=points.slice(1).reduce((sum,p,i)=>sum+d(points[i],p),0);
      const kind=link.source==="generated"?regionalBridgeKind(link.level):mappedRegionalBridgeKind(link.level,length);
      if(section.bridge&&removed.size){
        const rawPts=link.sections[s]?.points;
        if(rawPts&&rawPts.length>=2&&removed.has(regionalSegmentKeyLngLat(rawPts[0],rawPts.at(-1)!))){lastVertex=undefined;continue;}
      }
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],len=d(a,b),u=ids[i-1],v=ids[i];
        if(len<=1e-6)continue;
        if(section.bridge)connect(u,v,len,factor,{kind});
        else if(removed.size){
          const rawSec=link.sections[s]?.points;
          const chunks=rawSec&&rawSec[i-1]&&rawSec[i]?regionalGroundChunks(rawSec[i-1],rawSec[i],frame):[];
          if(!chunks.length||chunks.every(c=>!removed.has(c.key)))lines.push({a,b,u,v,len,factor,level:link.level});
          else{
            for(const ch of chunks)if(!removed.has(ch.key)){
              const cu=node(ch.a),cv=node(ch.b),cl=d(ch.a,ch.b);
              if(cl>1e-6)lines.push({a:ch.a,b:ch.b,u:cu,v:cv,len:cl,factor,level:link.level});
            }
          }
        }
        else lines.push({a,b,u,v,len,factor,level:link.level});
      }
      lastVertex=ids.at(-1)!;
    }
    const last=sections.at(-1)!.points.at(-1)!;
    if(lastVertex!==undefined)connect(lastVertex,terminals.get(end)!,d(last,pos.get(end)!),1,{terminal:true});
  }
  const local=(id:number,p:XY)=>{
    let n=localNodes.get(id);if(n===undefined){n=append(p);localNodes.set(id,n);}return n;
  };
  const localArms=new Map<number,{ground:boolean;bridges:number;halfWidth:number}>();
  for(const e of net.edges){
    connect(local(e.a,[e.ax,e.ay]),local(e.b,[e.bx,e.by]),e.length,1,{localId:e.id});
    const bridge=e.kind==="bridge"||e.kind==="footbridge"||e.kind==="stonebridge";
    for(const id of [e.a,e.b]){const n=localArms.get(id)??{ground:false,bridges:0,halfWidth:0};n.ground||=!bridge;n.bridges+=Number(bridge);n.halfWidth=Math.max(n.halfWidth,ROAD_KINDS[e.kind??"dirt"].width/2);localArms.set(id,n);}
  }
  const finishedLocal=new Set(localNodes.keys());
  for(const n of planned)local(n.id,[n.x,n.y]);
  const accesses=new Map<Line,Access[]>(),joinedLocal=new Set<number>();
  if(lines.length&&localNodes.size){
    const index=box(lines);
    for(const [id,n] of localNodes){
      const arms=localArms.get(id);if(arms&&!arms.ground&&arms.bridges>1)continue;
      const [x,y]=positions[n],best:{row?:Access;key?:string}={};
      const visit=(v:Box)=>{
        if(x+join<v.x||x-join>v.X||y+join<v.y||y-join>v.Y)return;
        for(const l of v.lines??[]){
          const dx=l.b[0]-l.a[0],dy=l.b[1]-l.a[1];
          const t=Math.max(0,Math.min(1,((x-l.a[0])*dx+(y-l.a[1])*dy)/(l.len*l.len)));
          const off=Math.hypot(x-l.a[0]-t*dx,y-l.a[1]-t*dy);
          // Keep the older small overlap allowance only where both physical road surfaces touch.
          // An unfinished pin must lie at the exact snap, and cannot join two independent ways.
          const allowed=finishedLocal.has(id)?Math.min(join,(arms?.halfWidth??0)+ROAD_KINDS[l.level].width/2):.05;
          if(off>allowed+1e-6)continue;
          const key=regionalSegmentKey(l.a,l.b,l.level);
          if(!best.row||off<best.row.off-1e-6||Math.abs(off-best.row.off)<=1e-6&&key<best.key!){
            best.row={node:id,off,at:t*l.len,line:l};best.key=key;
          }
        }
        v.children?.forEach(visit);
      };
      visit(index);
      if(best.row){const a=best.row,rows=accesses.get(a.line)??[];rows.push(a);accesses.set(a.line,rows);joinedLocal.add(id);}
    }
  }
  for(const l of lines){
    let u=l.u,at=0;
    for(const a of (accesses.get(l)??[]).sort((a,b)=>a.at-b.at||a.node-b.node)){
      // Mid-segment attachments split only this road, not other geometric crossings.
      const v=a.at-at<1e-6?u:l.len-a.at<1e-6?l.v:append([l.a[0]+(l.b[0]-l.a[0])*a.at/l.len,l.a[1]+(l.b[1]-l.a[1])*a.at/l.len]);
      connect(u,v,a.at-at,l.factor,{kind:l.level});
      connect(localNodes.get(a.node)!,v,a.off,1,{kind:"path"});
      u=v;at=a.at;
    }
    connect(u,l.v,l.len-at,l.factor,{kind:l.level});
  }
  return {adjacency,positions,physicalEdges,terminals,localNodes,joinedLocal,finishedLocal};
}

// Only explicit shared vertices and completed owned junctions join different
// surveyed roads. No visual crossing or bridge interior is a connection.
export function regionalHaul(links:RegionalLink[],neighbors:Neighbor[],frame:Frame,net:Net,homeTerminal?:string,homeAccess?:XY){
  const {adjacency,positions,terminals,localNodes,joinedLocal}=regionalNetwork(links,neighbors,frame,net,homeTerminal,homeAccess);
  return (tree:Tree,startOff:number,direct:Map<string,Reach>,trace?:Trace)=>{
    const distance=new Float64Array(adjacency.length).fill(Infinity);
    const physical=new Float64Array(adjacency.length);
    const heap=new MinHeap();
    const prev=trace ? new Int32Array(adjacency.length).fill(-1) : null;
    const seeds=new Map<number,()=>XY[]>();
    const relax=(id:number,m:number,h:number,parent=-1,prefix?:()=>XY[])=>{
      if(h>=distance[id]-1e-7)return;
      distance[id]=h;physical[id]=m;heap.push(h,id);
      if(prev){prev[id]=parent;if(prefix)seeds.set(id,prefix);}
    };
    for(const [id,r] of direct){const node=terminals.get(id);if(node!==undefined)relax(node,r.metres,r.haulMetres,-1,trace?()=>r.path??[positions[node]]:undefined);}
    for(const id of joinedLocal){
      const road=tree.dist.get(id);if(road===undefined)continue;
      relax(localNodes.get(id)!,road+startOff,road+startOff,-1,trace?()=>trace.prefix(id):undefined);
    }
    while(heap.size){
      const [work,id]=heap.pop();if(work>distance[id])continue;
      for(const e of adjacency[id])if(!trace?.permit || trace.permit(positions[id],positions[e.to],true))relax(e.to,physical[id]+e.len,work+e.work,id);
    }
    const best=new Map(direct);
    for(const [id,node] of terminals)if(Number.isFinite(distance[node]))best.set(id,{metres:physical[node],haulMetres:distance[node]});
    const target=trace && terminals.get(trace.target);
    if(prev && trace && target!==undefined && best.has(trace.target)){
      const tail:XY[]=[];let n=target;
      while(prev[n]>=0){tail.push(positions[n]);n=prev[n];}
      best.set(trace.target,{...best.get(trace.target)!,path:[...(seeds.get(n)?.()??[]),positions[n],...tail.reverse()]});
    }
    return best;
  };
}
