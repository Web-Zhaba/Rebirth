import type { Point } from "../world/regionalTiles";
import type { TerrainSample } from "../world/terrain";
import type { RegionalLink } from "./region";

type Level = RegionalLink["level"];
type Hydro = { kind: "land" } | { kind: "blocked" } | { kind: "bridge"; entry: Point; exit: Point };
export type Crossing = (a: Point, b: Point, level: Level) => Hydro;
export type Sample = (p: Point) => Promise<TerrainSample>;
export type Sections = RegionalLink["sections"]; // points stay in local metres until the caller serializes them
type Edge = { u: number; v: number; cost: number; parts?: Sections };
const dist = (a: Point,b: Point) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const mix = (a: Point,b: Point,t: number):Point => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const bounds = { path: [.30,36], dirt: [.24,31], stone: [.20,28] };
const SIDE = 5, STEP = 400, PROFILE_STEP = 65;
export const MAX_ROUTE_M = 24_000;
const LIMIT_SAMPLES = 4600, RETRIES = 12;

function append(out: Sections, bridge: boolean, points: Point[]) {
  if (dist(points[0],points.at(-1)!) < 1e-5) return;
  const last = out.at(-1);
  if (last && last.bridge === bridge) last.points.push(...points.slice(1));
  else out.push({bridge, points:[...points]});
}
async function batches<T>(items: readonly T[], f: (item:T)=>Promise<void>) {
  for (let i=0;i<items.length;i+=8) await Promise.all(items.slice(i,i+8).map(f));
}

// Repairs use the same DEM grade and side-slope limits as a generated dry road,
// but cannot become a bridge. Do not query or re-grade the existing OSM segments.
export async function buildableApproach(a:Point,b:Point,level:Level,sample:Sample,signal:AbortSignal):Promise<boolean>{
  const length=dist(a,b),steps=Math.max(1,Math.ceil(length/PROFILE_STEP)),[grade,slope]=bounds[level];
  let prev:TerrainSample|undefined;
  for(let i=0;i<=steps;i++){
    if(signal.aborted)return false;
    const p=i===0?a:i===steps?b:mix(a,b,i/steps),t=await sample(p).catch(()=>null);
    if(!t||t.incomplete||!Number.isFinite(t.elevation)||!Number.isFinite(t.slope)||t.slope>slope ||
      (prev&&Math.abs(t.elevation-prev.elevation)>grade*length/steps))return false;
    prev=t;
  }
  return true;
}

// Directed corridor in the exact gate-to-gate frame, not an all-world raster.
// Its layers form a DAG: shortest paths need one deterministic pass, not an open-ended search.
// Unknown DEM / missing banks / exhausted budget never degrade to a straight connector.
export async function planTerrainRoad(start: Point, end: Point, level: Level, sample: Sample, crossing: Crossing,
  refine: (lines: readonly (readonly Point[])[])=>Promise<Crossing>,
  reserved: (a:Point,b:Point,level:Level)=>boolean = ()=>false, signal?:AbortSignal): Promise<Sections | undefined> {
  const length=dist(start,end);
  if (!Number.isFinite(length) || length < 4 || length > MAX_ROUTE_M) return;
  const [maxGrade,maxSlope]=bounds[level], nx=(start[1]-end[1])/length, ny=(end[0]-start[0])/length;
  const cols=Math.max(2,Math.ceil(length/STEP)), step=length/cols;
  const points:Point[]=[start], rows:number[][]=[[0]];
  for(let i=1;i<cols;i++){
    const c=mix(start,end,i/cols), row:number[]=[];
    for(let k=-Math.min(SIDE,i,cols-i);k<=Math.min(SIDE,i,cols-i);k++)
      row.push(points.push([c[0]+nx*k*step,c[1]+ny*k*step])-1);
    rows.push(row);
  }
  rows.push([points.push(end)-1]);
  const heights=new Map<string,Promise<TerrainSample|null>>();
  let exhausted=false;
  const at=(p:Point)=>{
    if(signal?.aborted)return Promise.resolve(null);
    const key=p[0]+":"+p[1];
    let h=heights.get(key);
    if(!h){
      if(heights.size>=LIMIT_SAMPLES){exhausted=true;return Promise.resolve(null);}
      h=sample(p).then(v=>!v.incomplete&&Number.isFinite(v.elevation)&&Number.isFinite(v.slope)?v:null).catch(()=>null);
      heights.set(key,h);
    }
    return h;
  };
  // A road must reach both gates: do not fan out over an entire corridor if either lacks a DEM.
  const gates=await Promise.all([at(start),at(end)]);
  if(signal?.aborted||gates.some(h=>!h))return;
  const nodes:(TerrainSample|null)[]=new Array(points.length);
  await batches(points.map((_,i)=>i),async i=>{nodes[i]=await at(points[i]);});
  if(signal?.aborted||!nodes[0]||!nodes.at(-1))return;
  // Absolute rise (uphill and downhill) plus convex longitudinal grade and side-slope cost.
  const effort=(len:number,h:TerrainSample,j:TerrainSample)=>{
    const dz=Math.abs(h.elevation-j.elevation), grade=dz/Math.max(1,len), side=(h.slope+j.slope)/60;
    return len*(1+18*grade*grade+.45*side*side)+4.5*dz;
  };
  async function profile(a:Point,b:Point,bridge=false):Promise<number>{
    const len=dist(a,b); if(len<1e-5)return 0;
    const steps=bridge?1:Math.ceil(len/PROFILE_STEP);
    // Only the two banks contribute to deck grade; the riverbed isn't the deck.
    let prev=await at(a), cost=0;
    for(let i=1;i<=steps;i++){
      const here=await at(i===steps?b:mix(a,b,i/steps));
      if(!prev||!here||(!bridge&&Math.max(prev.slope,here.slope)>maxSlope)||
        Math.abs(prev.elevation-here.elevation)/(len/steps)>maxGrade) return Infinity;
      cost+=effort(len/steps,prev,here); prev=here;
    }
    return cost;
  }
  async function verify(a:Point,b:Point,probe:Crossing){
    if(reserved(a,b,level))return;
    const w=probe(a,b,level);
    if(w.kind==="blocked")return;
    const parts:Sections=[];
    if(w.kind==="bridge"){append(parts,false,[a,w.entry]);append(parts,true,[w.entry,w.exit]);append(parts,false,[w.exit,b]);}
    else append(parts,false,[a,b]);
    let cost=0;
    for(const p of parts){
      const len=dist(p.points[0],p.points[1]);
      cost+=await profile(p.points[0],p.points[1],p.bridge);
      if(p.bridge)cost+=100+2*len;
    }
    return Number.isFinite(cost)?{cost,parts}:undefined;
  }
  async function search(probe:Crossing){
    const edges:Edge[]=[];
    for(let i=1;i<rows.length;i++)for(const u of rows[i-1])for(const v of rows[i]){
      const a=points[u],b=points[v],h=nodes[u],j=nodes[v],len=dist(a,b);
      if(len>step*1.415 || !h || !j || Math.max(h.slope,j.slope)>maxSlope || reserved(a,b,level))continue;
      const w=probe(a,b,level);
      if(w.kind==="blocked")continue;
      edges.push({u,v,cost:effort(len,h,j)+(w.kind==="bridge"?100+2*dist(w.entry,w.exit):0)});
    }
    let best: {cost:number; path:Edge[]}|undefined;
    for(let attempt=0;attempt<RETRIES;attempt++){
      const score=new Float64Array(points.length).fill(Infinity),prev=new Int32Array(points.length).fill(-1);
      score[0]=0;
      for(let i=0;i<edges.length;i++){
        const e=edges[i], next=score[e.u]+e.cost;
        if(next<score[e.v]-1e-8){score[e.v]=next;prev[e.v]=i;}
      }
      if(prev.at(-1)! < 0)break;
      const path:Edge[]=[];
      for(let i=points.length-1;i!==0;){const e=edges[prev[i]];path.push(e);i=e.u;}
      path.reverse();
      if(path.every(e=>e.parts))return path;
      await batches(path.filter(e=>!e.parts),async e=>{
        const result=await verify(points[e.u],points[e.v],probe);
        e.cost=result?.cost??Infinity;e.parts=result?.parts;
      });
      const cost=path.reduce((sum,e)=>sum+e.cost,0);
      if(Number.isFinite(cost)&&(!best||cost<best.cost))best={cost,path};
    }
    return best?.path;
  }
  let path=await search(crossing);
  if(signal?.aborted||exhausted||!path)return;
  // The finest waterway layer is fetched ONLY along plausible roads. If it contradicts the coarse
  // survey, look for a detour in the fine tiles; never accept an unchecked fallback.
  const rough=[start,...path.map(e=>points[e.v])];
  let strict:Crossing;
  try { strict=await refine([rough]); } catch { return; }
  const exact=Array<Awaited<ReturnType<typeof verify>>>(path.length);
  const proposed=path;
  await batches(path.map((_,i)=>i),async i=>{const e=proposed[i];exact[i]=await verify(points[e.u],points[e.v],strict);});
  if(exact.every(p=>!!p))path=path.map((e,i)=>({...e,parts:exact[i]!.parts}));
  else path=await search(strict);
  if(signal?.aborted||exhausted||!path)return;
  const runs:Sections=[];
  for(const e of path)for(const p of e.parts!)append(runs,p.bridge,p.points);
  // Trim only a small fraction of each dry corner. Preserve all river banks and exact terminal
  // positions. Both rounded chords are checked against fine hydro, lots and the actual DEM.
  for(const p of runs){
    if(p.bridge)continue;
    const line=p.points,out:Point[]=[line[0]];
    for(let i=1;i+1<line.length;i++){
      const a=line[i-1],b=line[i],c=line[i+1],ab=dist(a,b),bc=dist(b,c);
      const bend=Math.abs((b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]));
      if(ab<5||bc<5||bend<.01*ab*bc){out.push(b);continue;}
      const bite=Math.min(100,ab*.24,bc*.24),s=mix(b,a,bite/ab),t=mix(b,c,bite/bc),m=mix(mix(s,b,.5),mix(b,t,.5),.5);
      const old=(await profile(s,b))+(await profile(b,t));
      const l=await verify(s,m,strict),r=await verify(m,t,strict);
      if(l&&r&&l.parts.every(x=>!x.bridge)&&r.parts.every(x=>!x.bridge)&&l.cost+r.cost<=old*1.07)out.push(s,m,t);
      else out.push(b);
    }
    out.push(line.at(-1)!);p.points=out;
  }
  return signal?.aborted||exhausted?undefined:runs;
}
