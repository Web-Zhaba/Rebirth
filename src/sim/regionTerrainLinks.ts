import { makeFrame } from "../world/frame";
import type { Point } from "../world/regionalTiles";
import type { Neighbor, RegionalLink, RegionOrigin } from "./region";
import { regionalLevel, type MappedCandidate } from "./regionNetwork";
import { buildableApproach, MAX_ROUTE_M, planTerrainRoad, type Crossing, type Sample } from "./terrainRoad";

type HydroSurvey={
  dry:(a:Point,b:Point)=>boolean;
  crossing?:Crossing;
  refineCrossing?:(lines:readonly (readonly Point[])[])=>Promise<Crossing>;
};

function components(links:readonly RegionalLink[]) {
  const parent=new Map<string,string>();
  function root(id:string):string {
    const p=parent.get(id);
    return p===undefined||p===id?id:root(p);
  }
  const join=(a:string,b:string)=>parent.set(root(a),root(b));
  for(const l of links)join(l.from,l.to);
  return {connected:(a:string,b:string)=>root(a)===root(b),join};
}

// A re-survey may discover a new mapped component, but lack of tiles never removes a known route,
// and newer map geometry does not move a junction, a bridge or a player's existing trade connection.
export function keepRegionalLinks(saved:RegionalLink[],mapped:RegionalLink[]) {
  const graph=components(saved),out=[...saved];
  for(const l of mapped)if(!graph.connected(l.from,l.to)){out.push(l);graph.join(l.from,l.to);}
  return out;
}

type Reserved=(a:Point,b:Point,level:RegionalLink["level"])=>boolean;
type RetryMapped=(allowed:(a:Point,b:Point)=>boolean)=>MappedCandidate[];
const MAX_APPROACHES = 256;
const legKey=(a:Point,b:Point)=>[a.join(","),b.join(",")].sort().join(":");

// Refine only the actual new spur(s) on a selected route, never its entire mapped geometry.
// No fine tiles, a lake, a river or an occupied lot => that provisional join is not a road.
async function certifyMapped(candidates:MappedCandidate[], plain:RegionalLink[], map:HydroSurvey, sample:Sample,
  reserved:Reserved, signal:AbortSignal, retry?:RetryMapped):Promise<RegionalLink[]> {
  if(candidates===plain || !map.refineCrossing)return plain;
  const denied=new Set<string>();
  const checked=new Map<string,[Point,Point]>();
  const eligible=candidates.filter(l=>{
    if(!l.pendingGround)return true;
    const add=new Map<string,[Point,Point]>();
    for(const [a,b] of l.pendingGround){
      const key=legKey(a,b);
      if(reserved(a,b,l.level)){denied.add(key);return false;}
      if(!checked.has(key))add.set(key,[a,b]);
      if(add.size+checked.size>MAX_APPROACHES)return false;
    }
    for(const [k,v] of add)checked.set(k,v);
    return true;
  });
  if(!checked.size)return plain;
  let strict:Crossing;
  try { strict=await map.refineCrossing([...checked.values()]); } catch { return plain; }
  const out:RegionalLink[]=[],proof=new Map<string,boolean>();
  async function certify(routes:MappedCandidate[]){
    for(const candidate of routes){
      if(signal.aborted)return plain;
      if(!candidate.pendingGround){out.push(candidate);continue;}
      const {pendingGround,...link}=candidate;
      let valid=true;
      for(const [a,b] of pendingGround){
        const leg=legKey(a,b),key=leg+":"+link.level;
        if(!proof.has(key)){
          if(signal.aborted)return plain;
          if(!checked.has(leg)&&checked.size>=MAX_APPROACHES){valid=false;break;}
          checked.set(leg,[a,b]);
          proof.set(key,!reserved(a,b,link.level) && strict(a,b,link.level).kind==="land" && await buildableApproach(a,b,link.level,sample,signal));
        }
        if(!proof.get(key)){denied.add(leg);valid=false;}
      }
      if(valid)out.push(link);
    }
  }
  await certify(eligible);
  // One alternate OSM path before inventing a long detour. The same detailed tiles, probe cap
  // and clock apply. Nothing is fetched for a rejected or uncovered second choice.
  if(retry && denied.size && !signal.aborted){
    const graph=components(out);
    const alt=retry((a,b)=>!denied.has(legKey(a,b))).filter(l=>!graph.connected(l.from,l.to));
    const first=out.length;
    await certify(alt);
    return keepRegionalLinks(out.slice(0,first),out.slice(first));
  }
  return out;
}

// Existing OSM routes are authoritative. Only fill otherwise disconnected pairs and only on a
// new regional survey. Gates stay in the neighbour coordinates, so haul and barter use these exact paths.
async function fillWithinBudget(origin:RegionOrigin, neighbors:readonly Neighbor[], known:RegionalLink[], map:HydroSurvey, sample:Sample,
  reserved:(a:Point,b:Point,level:RegionalLink["level"])=>boolean, signal:AbortSignal) {
  if(!map.crossing||!map.refineCrossing)return known;
  const frame=makeFrame(origin.lat,origin.lng),graph=components(known);
  const pts=neighbors.map(n=>({n,at:frame.toLocal(n.lng,n.lat)})).sort((a,b)=>a.n.id<b.n.id?-1:a.n.id>b.n.id?1:0);
  const pairs=pts.flatMap((a,i)=>pts.slice(i+1).map(b=>({a,b,d:Math.hypot(a.at[0]-b.at[0],a.at[1]-b.at[1])})))
    .filter(x=>x.d<=MAX_ROUTE_M).sort((a,b)=>a.d-b.d); // stable tie order by id
  const out=[...known];let attempts=0;
  for(const {a,b} of pairs){
    if(signal.aborted)return known;
    if(graph.connected(a.n.id,b.n.id))continue;
    if(++attempts>6)break;
    const level=regionalLevel(a.n.population,b.n.population);
    const runs=await planTerrainRoad(a.at,b.at,level,sample,map.crossing,map.refineCrossing,reserved,signal);
    if(!runs)continue;
    const sections=runs.map(s=>({bridge:s.bridge,points:s.points.map(p=>{
      const [lng,lat]=frame.toLngLat(...p);
      return [((lng+540)%360)-180,lat] as Point;
    })}));
    sections[0].points[0]=[a.n.lng,a.n.lat];sections.at(-1)!.points[sections.at(-1)!.points.length-1]=[b.n.lng,b.n.lat];
    const link={from:a.n.id,to:b.n.id,level,source:"generated" as const,sections};
    out.push(link);graph.join(a.n.id,b.n.id);
  }
  return out;
}

// One wall-clock limit for the entire extra survey, including unavailable remote DEMs.
// Keep mapped roads only on timeout rather than saving a timing-dependent prefix of the network.
export async function fillRegionalGaps(origin:RegionOrigin, neighbors:readonly Neighbor[], known:MappedCandidate[], map:HydroSurvey, sample:Sample,
  reserved:Reserved, generate=true, retry?:RetryMapped) {
  const cancel=new AbortController();
  let safe:RegionalLink[]=known.some(l=>l.pendingGround)?known.filter(l=>!l.pendingGround):known;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<RegionalLink[]>(resolve=>{
    timer=setTimeout(()=>{cancel.abort();resolve(safe);},6000);
  });
  const survey=async()=>{
    safe=await certifyMapped(known,safe,map,sample,reserved,cancel.signal,retry);
    if(!generate||cancel.signal.aborted)return safe;
    return fillWithinBudget(origin,neighbors,safe,map,sample,reserved,cancel.signal);
  };
  try{return await Promise.race([survey(),timeout]);}
  finally{clearTimeout(timer);}
}
