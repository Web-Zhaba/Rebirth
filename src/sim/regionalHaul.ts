import type { Frame } from "../world/frame";
import type { Neighbor, RegionalLink } from "./region";
import { MinHeap, type Net, type Tree } from "./walkNet";

type XY = [number, number];
type Line = { a: XY; b: XY; u: number; v: number; len: number; factor: number };
type Box = { x: number; y: number; X: number; Y: number; lines?: Line[]; children?: Box[] };
export type Reach = { metres: number; haulMetres: number; path?: XY[] };
type Trace = { target:string; prefix:(node:number)=>XY[]; permit?:(a:XY,b:XY,full?:boolean)=>boolean };
type Access = { node: number; off: number; at: number; line: Line };
type Edge = { to: number; len: number; work: number };
const d = (a: XY,b: XY) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const effort = { path: 1.6, dirt: 1, stone: 0.72 };
const join = 4;
const box = (lines: Line[]): Box => {
  let x=Infinity, y=Infinity, X=-Infinity, Y=-Infinity;
  for (const {a,b} of lines) { x=Math.min(x,a[0],b[0]); y=Math.min(y,a[1],b[1]); X=Math.max(X,a[0],b[0]); Y=Math.max(Y,a[1],b[1]); }
  if(lines.length<=12) return {x,y,X,Y,lines};
  const axis = X-x>=Y-y ? 0 : 1;
  lines.sort((u,v)=>u.a[axis]+u.b[axis]-v.a[axis]-v.b[axis]);
  const m=lines.length>>1;
  return {x,y,X,Y,children:[box(lines.slice(0,m)),box(lines.slice(m))]};
};

// Only explicit shared vertices connect different surveyed paths. Their
// geometric crossings don't. Bridge interiors are private to the surveyed run.
export function regionalHaul(links: RegionalLink[], neighbors: Neighbor[], frame: Frame, net: Net, homeTerminal?:string,homeAccess?:XY) {
  const pos=new Map(neighbors.map(n=>[n.id,frame.toLocal(n.lng,n.lat)]));
  if(homeTerminal&&!pos.has(homeTerminal))pos.set(homeTerminal,homeAccess?frame.toLocal(...homeAccess):[0,0]);
  const adjacency:Edge[][]=[], lines:Line[]=[];
  const coordinates=new Map<string,number>(), terminals=new Map<string,number>();
  const positions:XY[]=[];
  const append=(p:XY)=>{adjacency.push([]);positions.push(p);return adjacency.length-1;};
  const node=(p:XY)=>{
    // Coordinates of a surveyed node are serialized from the same point.
    // Millimetre quantization removes projection noise, not nearby roads.
    const key=p.map(v=>Math.round(v*1000)).join(",");
    let id=coordinates.get(key);
    if(id===undefined){id=append(p);coordinates.set(key,id);}
    return id;
  };
  const connect=(u:number,v:number,len:number,factor:number)=>{
    if(u===v)return;
    const work=len*factor;
    adjacency[u].push({to:v,len,work});adjacency[v].push({to:u,len,work});
  };
  for(const id of pos.keys())terminals.set(id,append(pos.get(id)!));
  for(const link of links){
    const from=pos.get(link.from),to=pos.get(link.to);
    if(!from||!to||!link.sections.length)continue;
    let first:XY|undefined,last:XY|undefined, valid=true,length=0;
    const sections:{bridge:boolean;points:XY[]}[]=[];
    for(const section of link.sections){
      if(section.points.length<2){valid=false;break;}
      const points=section.points.map(p=>frame.toLocal(...p));
      if(last && d(last,points[0])>0.1){valid=false;break;}
      first??=points[0];last=points[points.length-1];
      for(let i=1;i<points.length;i++)length+=d(points[i-1],points[i]);
      sections.push({bridge:section.bridge,points});
    }
    if(!valid||!first||!last||!(length>0))continue;
    let start=link.from,end=link.to;
    if(d(first,from)>join || d(last,to)>join){
      if(d(first,to)>join||d(last,from)>join)continue;
      [start,end]=[end,start];
    }
    const factor=effort[link.level];
    let lastVertex:number|undefined;
    for(let s=0;s<sections.length;s++){
      const section=sections[s],points=section.points;
      const previousBridge=sections[s-1]?.bridge;
      const nextBridge=sections[s+1]?.bridge;
      const ids=points.map((p,i)=>{
        if(i===0&&lastVertex!==undefined)return lastVertex;
        // Don't expose the seam when a long bridge was divided into sections.
        if(section.bridge&&(i>0&&i<points.length-1||i===0&&previousBridge||i===points.length-1&&nextBridge))return append(p);
        return node(p);
      });
      if(s===0)connect(terminals.get(start)!,ids[0],d(points[0],pos.get(start)!),1);
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],len=d(a,b),u=ids[i-1],v=ids[i];
        if(len<=1e-6)continue;
        connect(u,v,len,factor);
        if(!section.bridge)lines.push({a,b,u,v,len,factor});
      }
      lastVertex=ids.at(-1)!;
    }
    if(lastVertex!==undefined)connect(lastVertex,terminals.get(end)!,d(last,pos.get(end)!),1);
  }
  const access:Access[]=[];
  if(lines.length){
    const index=box(lines), visited=new Set<number>();
    const gather=(node:number,x:number,y:number)=>{
      if(visited.has(node))return;visited.add(node);
      const visit=(v:Box)=>{
        if(x+join<v.x||x-join>v.X||y+join<v.y||y-join>v.Y)return;
        for(const l of v.lines??[]){
          const dx=l.b[0]-l.a[0],dy=l.b[1]-l.a[1];
          const t=Math.max(0,Math.min(1,((x-l.a[0])*dx+(y-l.a[1])*dy)/(l.len*l.len)));
          const off=Math.hypot(x-l.a[0]-t*dx,y-l.a[1]-t*dy);
          if(off<=join)access.push({node,off,at:t*l.len,line:l});
        }
        v.children?.forEach(visit);
      };
      visit(index);
    };
    for(const e of net.edges){gather(e.a,e.ax,e.ay);gather(e.b,e.bx,e.by);}
  }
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
    for(const a of access){
      const road=tree.dist.get(a.node);if(road===undefined)continue;
      const base=road+startOff+a.off,{u,v,len,factor}=a.line;
      const foot=():XY=>[a.line.a[0]+(a.line.b[0]-a.line.a[0])*a.at/len,a.line.a[1]+(a.line.b[1]-a.line.a[1])*a.at/len];
      const prefix=trace ? ()=>[...trace.prefix(a.node),foot()] : undefined;
      if(!trace?.permit || trace.permit(foot(),positions[u],true))relax(u,base+a.at,base+a.at*factor,-1,prefix);
      const rem=len-a.at;if(!trace?.permit || trace.permit(foot(),positions[v],true))relax(v,base+rem,base+rem*factor,-1,prefix);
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
