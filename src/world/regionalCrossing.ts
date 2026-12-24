import { BRIDGE_SPANS, regionalBridgeKind, type BridgeKind, type RegionalRoadLevel } from "../roadStandards";
import { WATERWAY_HALF_M } from "./nature";

export { regionalBridgeKind, type BridgeKind, type RegionalRoadLevel } from "../roadStandards";
export type XY = [number, number];
export type CrossResult = { kind: "land" } | { kind: "blocked" } |
  { kind: "bridge"; entry: XY; exit: XY; model: BridgeKind };
export type CrossProbe = (a: XY, b: XY, level: RegionalRoadLevel) => CrossResult;
// The widest 5 m road still has a dry verge on each side.
export const BANK_CLEARANCE_M = 5;
export type Box = [number, number, number, number];
export type WetShape = { rings: XY[][]; polygon: boolean; river: boolean; box: Box };
type Range = [number, number];
const EPS = 1e-6;
const blocked = { kind: "blocked" } as const, land = { kind: "land" } as const;

// Only positive, non-contradictory water semantics make a bridgeable river.
// Empty class, reservoirs, canals, sea, etc. remain barriers even over a river line.
export function isBridgeableRiver(p: Record<string, unknown>, polygon: boolean): boolean {
  const values = [p.class, p.water, p.waterway, p.subclass].filter(v => typeof v === "string" && v !== "");
  const yes = polygon ? ["river", "riverbank"] : ["river", "stream"];
  return values.some(v => yes.includes(String(v))) &&
    values.every(v => yes.includes(String(v)) || v === "water" || v === "waterway");
}
export function wetShape(rings: XY[][], polygon: boolean, river: boolean): WetShape | undefined {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  if (!rings.length || rings.some(r => r.length < (polygon ? 3 : 2))) return;
  for (const r of rings) for (const [x,y] of r) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    box[0]=Math.min(box[0],x); box[1]=Math.min(box[1],y);
    box[2]=Math.max(box[2],x); box[3]=Math.max(box[3],y);
  }
  return {rings, polygon, river, box};
}
export function boxesTouch(a: Box, b: Box): boolean {
  return a[0]<=b[2] && a[2]>=b[0] && a[1]<=b[3] && a[3]>=b[1];
}
function inside(x:number,y:number,rings:XY[][]):boolean {
  let yes=false;
  for(const r of rings) for(let i=0,j=r.length-1;i<r.length;j=i++) {
    const [x0,y0]=r[j], [x1,y1]=r[i];
    if((y0>y)!==(y1>y) && x<x0+(x1-x0)*(y-y0)/(y1-y0)) yes=!yes;
  }
  return yes;
}
function merge(ranges: Range[]): Range[] {
  const out:Range[]=[];
  for(const r of ranges.sort((p,q)=>p[0]-q[0])) {
    const prev=out.at(-1);
    if(prev && r[0]<=prev[1]+EPS) prev[1]=Math.max(prev[1],r[1]); else out.push([...r]);
  }
  return out;
}

// Clip the route's finite x-axis against a segment capsule in route-aligned metres.
// This is continuous (not a chain of samples): a 1 m inlet or an unknown sliver cannot fall between probes.
function capsule(ax:number,ay:number,bx:number,by:number,r:number,len:number):Range|undefined {
  const dx=bx-ax,dy=by-ay,d=Math.hypot(dx,dy);
  let min=Infinity,max=-Infinity;
  const add=(left:number,right:number)=>{
    const l=Math.max(0,left),h=Math.min(len,right);
    if(l<=h){min=Math.min(min,l);max=Math.max(max,h);}
  };
  const disk=(x:number,y:number)=>{
    if(Math.abs(y)>r) return;
    const w=Math.sqrt(Math.max(0,r*r-y*y));add(x-w,x+w);
  };
  disk(ax,ay);disk(bx,by);
  if(d>EPS){
    const u=dx/d,v=dy/d;
    let lo=0,hi=len;
    const slab=(offset:number,slope:number,lower:number,upper:number)=>{
      if(Math.abs(slope)<1e-12){if(offset<lower||offset>upper)hi=-Infinity;return;}
      const t=(lower-offset)/slope,w=(upper-offset)/slope;
      lo=Math.max(lo,Math.min(t,w));hi=Math.min(hi,Math.max(t,w));
    };
    slab(-ax*u-ay*v,u,0,d); slab(ax*v-ay*u,-v,-r,r);
    if(lo<=hi)add(lo,hi);
  }
  return min<=max?[min,max]:undefined;
}

export function classifySurveyedLeg(a: XY,b: XY, level: RegionalRoadLevel, shapes: Iterable<WetShape>):CrossResult {
  const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
  if(!Number.isFinite(len)||!Number.isFinite(a[0])||!Number.isFinite(a[1])||len<EPS)return blocked;
  const ux=dx/len,uy=dy/len, at=(s:number):XY=>[a[0]+s*ux,a[1]+s*uy];
  const pad=WATERWAY_HALF_M+BANK_CLEARANCE_M;
  const box:Box=[Math.min(a[0],b[0])-pad,Math.min(a[1],b[1])-pad,Math.max(a[0],b[0])+pad,Math.max(a[1],b[1])+pad];
  const wet:Range[]=[], buffer:Range[]=[];
  let transverse=false;
  for(const shape of shapes) {
    if(!boxesTouch(box,shape.box))continue;
    const {rings,polygon,river}=shape;
    const cuts=[0,len], bankCuts:number[]=[];
    for(const ring of rings)for(let i=polygon?0:1;i<ring.length;i++){
      const c=ring[(i+ring.length-1)%ring.length],d=ring[i];
      const cx=(c[0]-a[0])*ux+(c[1]-a[1])*uy,cy=(c[1]-a[1])*ux-(c[0]-a[0])*uy;
      const ex=(d[0]-a[0])*ux+(d[1]-a[1])*uy,ey=(d[1]-a[1])*ux-(d[0]-a[0])*uy;
      const halo=capsule(cx,cy,ex,ey,(polygon?0:WATERWAY_HALF_M)+BANK_CLEARANCE_M,len);
      if(!halo)continue;
      if(!river)return blocked;
      buffer.push(halo);
      if(!polygon){const w=capsule(cx,cy,ex,ey,WATERWAY_HALF_M,len);if(w)wet.push(w);}
      if((cy>0)!==(ey>0)){
        const t=-cy/(ey-cy),s=cx+t*(ex-cx);
        if(s<0||s>len)continue;
        cuts.push(s);
        if(Math.abs(ey-cy)>=0.5*Math.hypot(ex-cx,ey-cy)){
          bankCuts.push(s);
          if(!polygon && t>EPS && t<1-EPS)transverse=true;
        }
      }
    }
    if(!polygon)continue;
    cuts.sort((p,q)=>p-q);
    for(let i=1;i<cuts.length;i++){
      const l=cuts[i-1],r=cuts[i];
      if(r<=l+EPS)continue;
      const p=at((l+r)/2);
      if(!inside(...p,rings))continue;
      if(!river)return blocked;
      wet.push([l,r]);buffer.push([l,r]);
      if(bankCuts.some(v=>Math.abs(v-l)<EPS)&&bankCuts.some(v=>Math.abs(v-r)<EPS))transverse=true;
    }
  }
  if(!buffer.length)return land;
  const water=merge(wet), banks=merge(buffer), model=regionalBridgeKind(level);
  if(!transverse||water.length!==1||banks.length!==1||water[0][1]-water[0][0]>BRIDGE_SPANS[model]+EPS)return blocked;
  const [l,r]=banks[0];
  // Dry anchors on both sides; a route running alongside a bank cannot be rendered as an elongated deck.
  if(l<0.25 || r>len-0.25 || r-l>BRIDGE_SPANS[model]+4*BANK_CLEARANCE_M)return blocked;
  return {kind:"bridge",entry:at(l-0.05),exit:at(r+0.05),model};
}
