import type { Region } from "../sim/region";
import type { Frame } from "../world/frame";

type Pt = [number, number];
type Piece = { a: Pt; b: Pt; ids: readonly string[] };
type Box = { minX: number; minY: number; maxX: number; maxY: number; parts?: Piece[]; kids?: Box[] };
export type Junction = { x: number; y: number; ids: readonly string[] };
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
  const pos=new Map(region.neighbors.map(n=>[n.id,frame.toLocal(n.lng,n.lat)]));
  const adjacency=new Map<string,Set<string>>();
  const valid: {from:string; pieces: {a:Pt;b:Pt}[]}[]=[];
  for(const link of region.links??[]){
    const from=pos.get(link.from),to=pos.get(link.to);
    if(!from||!to||!link.sections.length)continue;
    const pieces:{a:Pt;b:Pt}[]=[];let first:Pt|undefined,last:Pt|undefined,ok=true,len=0;
    for(const section of link.sections){
      const pts=section.points.map(p=>frame.toLocal(...p));
      if(pts.length<2||(last&&distance(last,pts[0])>.1)){ok=false;break;}
      first??=pts[0];last=pts.at(-1);
      for(let i=1;i<pts.length;i++){
        const a=pts[i-1],b=pts[i],d=distance(a,b);len+=d;
        if(!section.bridge&&d>1e-6)pieces.push({a,b});
      }
    }
    if(!ok||!first||!last||!(len>0)||!((distance(first,from)<=4&&distance(last,to)<=4)||(distance(first,to)<=4&&distance(last,from)<=4)))continue;
    for(const [a,b] of [[link.from,link.to],[link.to,link.from]]){let set=adjacency.get(a);if(!set)adjacency.set(a,set=new Set());set.add(b);}
    valid.push({from:link.from,pieces});
  }
  const components=new Map<string,string[]>(),parts:Piece[]=[];
  for(const v of valid){
    let ids=components.get(v.from);
    if(!ids){const seen=new Set<string>(),q=[v.from];while(q.length){const a=q.pop()!;if(seen.has(a))continue;seen.add(a);q.push(...(adjacency.get(a)??[]));}ids=[...seen];for(const id of ids)components.set(id,ids);}
    for(const p of v.pieces)parts.push({...p,ids});
  }
  const root=index(parts);
  return (x:number,y:number,tol:number):Junction|null=>{
    let best=tol*tol, hit:Junction|null=null;
    const visit=(box:Box)=>{
      if(x+tol<box.minX||x-tol>box.maxX||y+tol<box.minY||y-tol>box.maxY)return;
      for(const {a,b,ids} of box.parts??[]){
        const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));
        const px=a[0]+t*dx,py=a[1]+t*dy,ds=(x-px)**2+(y-py)**2;
        if(ds<=best){best=ds;hit={x:px,y:py,ids};}
      }
      for(const k of box.kids??[])visit(k);
    };
    visit(root);return hit;
  };
}
