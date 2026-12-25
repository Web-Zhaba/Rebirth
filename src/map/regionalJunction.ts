import type { Region } from "../sim/region";
import type { Frame } from "../world/frame";
import {projectRegionalLinks,regionalVertexKey,regionalSegmentKey} from "../sim/regionalGeometry";
import type {RegionalLink} from "../sim/region";

type Pt = [number, number];
type Piece = { a: Pt; b: Pt; ids: readonly string[]; level:RegionalLink["level"] };
type Box = { minX: number; minY: number; maxX: number; maxY: number; parts?: Piece[]; kids?: Box[] };
export type Junction = { x: number; y: number; ids: readonly string[]; level:RegionalLink["level"] };
const distance = (a: Pt,b: Pt) => Math.hypot(a[0]-b[0],a[1]-b[1]);
function index(parts: Piece[]): Box {
  const b: Box = {minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
  for(const {a,b:c} of parts){
    b.minX=Math.min(b.minX,a[0],c[0]); b.minY=Math.min(b.minY,a[1],c[1]);
    b.maxX=Math.max(b.maxX,a[0],c[0]); b.maxY=Math.max(b.maxY,a[1],c[1]);
  }
  if(parts.length<=16)b.parts=parts;
  else{
    const axis=b.maxX-b.minX>b.maxY-b.minY?0:1;
    parts.sort((p,q)=>p.a[axis]+p.b[axis]-q.a[axis]-q.b[axis]);
    const mid=parts.length>>1;b.kids=[index(parts.slice(0,mid)),index(parts.slice(mid))];
  }
  return b;
}
// Same endpoint and section continuity requirements as regionalHaul. The
// preview estimates partners on this regional component, not player connectivity.
export function makeRegionalJunctions(region: Region, frame: Frame){
  const runs=projectRegionalLinks(region,frame),parent=new Map<string,string>(),vertices=new Map<string,string>();
  const rootOf=(id:string):string=>{const p=parent.get(id);if(!p||p===id)return id;const root=rootOf(p);parent.set(id,root);return root;};
  const join=(a:string,b:string)=>parent.set(rootOf(a),rootOf(b));
  const pending:{a:Pt;b:Pt;from:string;level:RegionalLink["level"]}[]=[];
  for(const r of runs){
    join(r.from,r.to);
    for(let i=0;i<r.sections.length;i++){
      const section=r.sections[i],ps=section.points;
      const exposed=(j:number)=>!section.bridge||j===0&&!r.sections[i-1]?.bridge||j===ps.length-1&&!r.sections[i+1]?.bridge;
      for(let j=0;j<ps.length;j++)if(exposed(j)){
        const key=regionalVertexKey(ps[j]),old=vertices.get(key);if(old)join(r.from,old);else vertices.set(key,r.from);
      }
      if(!section.bridge)for(let j=1;j<ps.length;j++)if(distance(ps[j-1],ps[j])>1e-6)pending.push({a:ps[j-1],b:ps[j],from:r.from,level:r.link.level});
    }
  }
  const components=new Map<string,string[]>();
  for(const id of new Set(runs.flatMap(r=>[r.from,r.to]))){const key=rootOf(id),ids=components.get(key)??[];ids.push(id);components.set(key,ids);}
  const parts:Piece[]=pending.map(({a,b,from,level})=>({a,b,ids:components.get(rootOf(from))!,level}));
  const root=index(parts);
  return (x:number,y:number,tol:number):Junction|null=>{
    let best=tol*tol, bestKey="",hit:Junction|null=null;
    const visit=(box:Box)=>{
      if(x+tol<box.minX||x-tol>box.maxX||y+tol<box.minY||y-tol>box.maxY)return;
      for(const {a,b,ids,level} of box.parts??[]){
        const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));
        const px=a[0]+t*dx,py=a[1]+t*dy,ds=(x-px)**2+(y-py)**2;
        const key=regionalSegmentKey(a,b,level);
        if(ds<=best&&(!hit||ds<best-1e-8||key<bestKey)){best=ds;bestKey=key;hit={x:px,y:py,ids,level};}
      }
      for(const k of box.kids??[])visit(k);
    };
    visit(root);return hit;
  };
}
