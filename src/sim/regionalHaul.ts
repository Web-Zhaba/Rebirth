import type { Frame } from "../world/frame";
import type { Neighbor, RegionalLink } from "./region";
import type { Net, Tree } from "./walkNet";

type XY = [number, number];
type Leg = { from: string; to: string; length: number; factor: number };
type Line = { a: XY; b: XY; len: number; prefix: number; leg: Leg };
type Box = { x: number; y: number; X: number; Y: number; lines?: Line[]; children?: Box[] };
export type Reach = { metres: number; haulMetres: number };
type Access = { node: number; off: number; at: number; leg: Leg };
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

// World survey geometry is preserved. No junction at coincident projected crossings,
// no joining the middle of a bridge, and no bypassing missing sections or endpoints.
export function regionalHaul(links: RegionalLink[], neighbors: Neighbor[], frame: Frame, net: Net) {
  const pos=new Map(neighbors.map(n=>[n.id,frame.toLocal(n.lng,n.lat)]));
  const legs: Leg[]=[], lines: Line[]=[];
  for(const link of links){
    const from=pos.get(link.from), to=pos.get(link.to);
    if(!from||!to||!link.sections.length)continue;
    const leg:Leg={from:link.from,to:link.to,length:0,factor:effort[link.level]};
    const run:Line[]=[]; let first:XY|undefined,last:XY|undefined, valid=true;
    for(const section of link.sections) {
      if(section.points.length<2){ valid=false; break; }
      const pts=section.points.map(p=>frame.toLocal(...p));
      if(last && d(last,pts[0])>0.1){valid=false;break;}
      first??=pts[0]; last=pts[pts.length-1];
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1],b=pts[i],len=d(a,b);
        if(!section.bridge && len>1e-6) run.push({a,b,len,prefix:leg.length,leg});
        leg.length+=len;
      }
    }
    if(!valid||!first||!last||!(leg.length>0))continue;
    if(d(first,from)>join || d(last,to)>join){
      if(d(first,to)>join || d(last,from)>join) continue;
      [leg.from,leg.to]=[leg.to,leg.from];
    }
    legs.push(leg); for(const line of run)lines.push(line);
  }
  const access:Access[]=[];
  if(lines.length){
    const index=box(lines), visited=new Set<number>();
    const gather=(node:number,x:number,y:number)=>{
      if(visited.has(node))return; visited.add(node);
      const nearest=new Map<Leg,Access>();
      const visit=(v:Box)=>{
        if(x+join<v.x||x-join>v.X||y+join<v.y||y-join>v.Y)return;
        for(const l of v.lines??[]){
          const dx=l.b[0]-l.a[0],dy=l.b[1]-l.a[1];
          const t=Math.max(0,Math.min(1,((x-l.a[0])*dx+(y-l.a[1])*dy)/(l.len*l.len)));
          const off=Math.hypot(x-l.a[0]-t*dx,y-l.a[1]-t*dy);
          if(off<=join && off<(nearest.get(l.leg)?.off??Infinity)) nearest.set(l.leg,{node,leg:l.leg,at:l.prefix+t*l.len,off});
        }
        v.children?.forEach(visit);
      };
      visit(index);
      for(const entry of nearest.values()) access.push(entry);
    };
    for(const e of net.edges){gather(e.a,e.ax,e.ay);gather(e.b,e.bx,e.by);}
  }
  return (tree:Tree,startOff:number,direct:Map<string,Reach>)=>{
    const best=new Map(direct);
    const relax=(id:string,m:number,h:number)=>{
      if(h >= (best.get(id)?.haulMetres??Infinity)-1e-7)return false;
      best.set(id,{metres:m,haulMetres:h});return true;
    };
    for(const a of access){
      const road=tree.dist.get(a.node); if(road===undefined)continue;
      const base=road+startOff+a.off;
      relax(a.leg.from,base+a.at,base+a.at*a.leg.factor);
      const remaining=a.leg.length-a.at;
      relax(a.leg.to,base+remaining,base+remaining*a.leg.factor);
    }
    // The survey has at most ten sites; relax only terminal-to-terminal links.
    for(let i=0;i<legs.length;i++){
      let changed=false;
      for(const l of legs){
        const a=best.get(l.from), b=best.get(l.to);
        if(a)changed=relax(l.to,a.metres+l.length,a.haulMetres+l.length*l.factor)||changed;
        if(b)changed=relax(l.from,b.metres+l.length,b.haulMetres+l.length*l.factor)||changed;
      }
      if(!changed)break;
    }
    return best;
  };
}
