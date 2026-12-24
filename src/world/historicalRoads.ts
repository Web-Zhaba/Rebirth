import { oldStreetKind, ROAD_KINDS } from "../sim/roads";
import { segmentDiscInterval, type Disc, type OldWorld, type Street, type XY } from "./oldworld";

const distance=(a:XY,b:XY)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const pointKey=([x,y]:XY)=>`${Math.round(x*1000)},${Math.round(y*1000)}`;
const TINY=1e-4;
const MAX_TURN=Math.PI/24;
const TILE=24;
const bucket=(x:number,y:number)=>`${Math.floor(x/TILE)},${Math.floor(y/TILE)}`;
export const lineMetres=(p:readonly XY[])=>p.slice(1).reduce((sum,q,i)=>sum+distance(p[i],q),0);

// Exact segment coverage by the union of the actually loaded excavation discs.
// Never substitute the requested (or the next larger) excavation radius.
export function withinRevealed(pts:readonly XY[],discs:readonly Disc[]):boolean{
  if(pts.length<2||!discs.length)return false;
  for(let i=1;i<pts.length;i++){
    const a=pts[i-1],b=pts[i],ivs=discs.flatMap(d=>{const q=segmentDiscInterval(a,b,d);return q?[q]:[];}).sort((p,q)=>p[0]-q[0]);
    let end=0;
    for(const [lo,hi] of ivs){if(lo>end+1e-7)return false;end=Math.max(end,hi);}
    if(end<1-1e-7)return false;
  }
  return true;
}

const inside=(d:Disc,p:XY)=>distance([d.x,d.y],p)<=d.r+1e-7;
const lerp=(a:XY,b:XY,t:number):XY=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];

// A tangent quadratic fillet. Its maximum deviation from the two surveyed
// legs is cut*sin(turn)/4; the whole control triangle must lie in a loaded
// convex excavation disc. Keep every junction and excavation boundary fixed.
function rounded(street:Street,pts:readonly XY[],pins:ReadonlySet<string>,discs:readonly Disc[]):XY[]{
  if(street.bridge||pts.length<3||!discs.length)return pts.slice();
  const out:XY[]=[pts[0]],width=ROAD_KINDS[oldStreetKind(street.cls,false)].width,deviation=Math.min(.65,width*.18);
  const push=(p:XY)=>{if(distance(out[out.length-1],p)>TINY)out.push(p);};
  for(let i=1;i<pts.length-1;i++){
    const a=pts[i-1],p=pts[i],b=pts[i+1],l=distance(a,p),r=distance(p,b);
    if(pins.has(pointKey(p))||l<TINY||r<TINY){push(p);continue;}
    const u:XY=[(p[0]-a[0])/l,(p[1]-a[1])/l],v:XY=[(b[0]-p[0])/r,(b[1]-p[1])/r];
    const angle=Math.acos(Math.max(-1,Math.min(1,u[0]*v[0]+u[1]*v[1])));
    if(angle<.035||angle>2.25){push(p);continue;} // trivial kink, or a genuine sharp switchback
    const cut=Math.min(l*.44,r*.44,6,4*deviation/Math.max(.01,Math.sin(angle)));
    if(cut<.18){push(p);continue;}
    const e:XY=[p[0]-u[0]*cut,p[1]-u[1]*cut],z:XY=[p[0]+v[0]*cut,p[1]+v[1]*cut];
    if(!discs.some(d=>inside(d,e)&&inside(d,p)&&inside(d,z))){push(p);continue;}
    // Quadratic curvature grows at the middle of a sharp fillet; oversample
    // angular change there. A 3cm sagitta bound keeps the surface smooth.
    const n=Math.min(48,Math.max(3,Math.ceil(angle/(MAX_TURN*Math.cos(angle*.5)**2)),Math.ceil(Math.sqrt(cut*2/.03))));
    push(e);
    for(let k=1;k<n;k++){const t=k/n;push(lerp(lerp(e,p,t),lerp(p,z,t),t));}
    push(z);
  }
  push(pts[pts.length-1]);
  return out;
}

interface Pin {p:XY;street:number}
const cache=new WeakMap<OldWorld,Street[]>();
// A separate derived road alignment. Raw OSM lines remain untouched for
// archaeological records, names and further excavations. Shared vertices
// and actual T endpoints must not disappear when an ordinary bend is rounded.
export function historicalRoads(world:OldWorld):Street[]{
  const cached=cache.get(world);if(cached)return cached;
  const pins=new Set<string>(),arms=new Map<string,{dirs:Set<number>;classes:Set<string>}>(),ends=new Map<string,Pin[]>();
  const input=world.streets.map(s=>({...s,pts:s.pts.filter((p,i)=>!i||distance(p,s.pts[i-1])>TINY)}));
  for(let i=0;i<input.length;i++){
    const s=input[i],pts=s.pts;if(pts.length<2)continue;
    for(let j=0;j<pts.length;j++){
      const p=pts[j],k=pointKey(p);
      let info=arms.get(k);if(!info)arms.set(k,info={dirs:new Set(),classes:new Set()});
      info.classes.add(s.cls+(s.bridge?":bridge":""));
      for(const q of [pts[j-1],pts[j+1]])if(q){
        const angle=Math.atan2(q[1]-p[1],q[0]-p[0]);
        info.dirs.add((Math.round(angle*90/Math.PI)+180)%180);
      }
      // Identical buffered tile copies have two identical arms, not a fork.
      // A third direction or a pavement/bridge change is a genuine source pin.
      if(info.dirs.size>2||info.classes.size>1)pins.add(k);
      if(j===0||j===pts.length-1){
        pins.add(k);
        const tile=bucket(...p),row=ends.get(tile),pin={p,street:i};
        if(row)row.push(pin);else ends.set(tile,[pin]);
      }
    }
  }
  const lines=input.map((s,i)=>{
    const pts:XY[]=[];
    for(let j=1;j<s.pts.length;j++){
      const a=s.pts[j-1],b=s.pts[j],dx=b[0]-a[0],dy=b[1]-a[1],l2=dx*dx+dy*dy;
      if(!pts.length)pts.push(a);
      if(l2<TINY*TINY)continue;
      // Preserve source T's when an OSM way ends on another's segment.
      // No speculative near-road joining; only a millimetre-scale source seam.
      const x0=Math.floor((Math.min(a[0],b[0])-.005)/TILE),x1=Math.floor((Math.max(a[0],b[0])+.005)/TILE),
        y0=Math.floor((Math.min(a[1],b[1])-.005)/TILE),y1=Math.floor((Math.max(a[1],b[1])+.005)/TILE);
      const hits:{t:number;p:XY}[]=[];
      if(!s.bridge&&(x1-x0+1)*(y1-y0+1)<=4096)for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(const pin of ends.get(`${x},${y}`)??[]){
        if(pin.street===i)continue;
        const p=pin.p,t=((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l2;
        if(t<=1e-6||t>=1-1e-6||distance(lerp(a,b,t),p)>.005)continue;
        hits.push({t,p});pins.add(pointKey(p));
      }
      for(const h of hits.sort((p,q)=>p.t-q.t))if(distance(pts[pts.length-1],h.p)>TINY)pts.push(h.p);
      if(distance(pts[pts.length-1],b)>TINY)pts.push(b);
    }
    return {...s,pts};
  });
  const result=lines.map(s=>({...s,pts:rounded(s,s.pts,pins,world.surveyedDiscs??[])}));
  cache.set(world,result);return result;
}
