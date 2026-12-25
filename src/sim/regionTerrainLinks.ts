import { makeFrame } from "../world/frame";
import type { Point } from "../world/regionalTiles";
import type { Neighbor, RegionalLink, RegionOrigin } from "./region";
import { mappedEntrance, sameMappedEntrance, regionalLevel, type MappedCandidate } from "./regionNetwork";
import { buildableApproach, MAX_ROUTE_M, planTerrainRoad, type Crossing, type Sample } from "./terrainRoad";

type HydroSurvey={
  dry:(a:Point,b:Point)=>boolean;
  crossing?:Crossing;
  refineCrossing?:(lines:readonly (readonly Point[])[])=>Promise<Crossing>;
  verifyExistingDecks?:(lines:readonly (readonly Point[])[])=>Promise<boolean[]>;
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
const deckKey=(line:readonly Point[])=>[line.map(p=>p.join(",")).join(";"),[...line].reverse().map(p=>p.join(",")).join(";")].sort()[0];

// Refine only the actual new spur(s) on a selected route, never its entire mapped geometry.
// No fine tiles, a lake, a river or an occupied lot => that provisional join is not a road.
async function certifyMapped(origin:RegionOrigin,candidates:MappedCandidate[], plain:RegionalLink[], map:HydroSurvey, sample:Sample,
  reserved:Reserved, signal:AbortSignal, retry?:RetryMapped, publish?:(links:RegionalLink[])=>void,detour=false):Promise<RegionalLink[]> {
  if(candidates===plain || !map.refineCrossing)return plain;
  const denied=new Set<string>();
  const checked=new Map<string,[Point,Point]>();
  const eligible=candidates.filter(l=>{
    if(!l.pendingGround)return true;
    const add=new Map<string,[Point,Point]>();
    for(const [a,b] of l.pendingGround){
      const key=legKey(a,b);
      if(reserved(a,b,"path")){denied.add(key);return false;}
      if(!checked.has(key))add.set(key,[a,b]);
      if(add.size+checked.size>MAX_APPROACHES)return false;
    }
    for(const [k,v] of add)checked.set(k,v);
    return true;
  });
  if(!checked.size && (!retry || !denied.size)&&!eligible.some(l=>l.pendingDecks?.length))return plain;
  let strict:Crossing;
  // A reserved first-choice spur may leave no tile requests. Still try the other mapped access.
  if(checked.size){
    try { strict=await map.refineCrossing([...checked.values()]); } catch { return plain; }
  } else strict=()=>({kind:"blocked"});
  const out:RegionalLink[]=[],proof=new Map<string,boolean>(),gateAccess=new Map<string,Point>();
  const deckProof=new Map<string,boolean>(),gatePaths=new Map<string,Point[]>();
  let detourAttempts=0;
  async function checkDecks(routes:MappedCandidate[]){
    const pending=new Map<string,Point[]>();
    for(const r of routes)for(const d of r.pendingDecks??[]){
      const key=deckKey(d);if(!deckProof.has(key)&&pending.size+deckProof.size<32)pending.set(key,d);
    }
    if(!pending.size)return;
    const values=await map.verifyExistingDecks?.([...pending.values()]).catch(()=>[])??[];
    [...pending.keys()].forEach((k,i)=>deckProof.set(k,values[i]===true));
  }
  const frame=makeFrame(origin.lat,origin.lng);
  const close=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1])<.01;
  // Only the independently surveyed terminal spur may acquire a curved dry
  // approach. All mapped road vertices and inherited bridge geometry remain exact.
  function withGatePaths(link:RegionalLink,pending:NonNullable<MappedCandidate["pendingGround"]>){
    const paths=pending.flatMap(([a,b])=>{
      const path=gatePaths.get(legKey(a,b)+":"+link.level);
      return path?[{a,b,path:close(path[0],a)?path:[...path].reverse()}]:[];
    });
    if(!paths.length)return link;
    const used=new Set<typeof paths[number]>();
    const sections=link.sections.map(s=>{
      if(s.bridge)return s;
      const points:Point[]=[s.points[0]];
      for(let i=1;i<s.points.length;i++){
        const a=frame.toLocal(...s.points[i-1]),b=frame.toLocal(...s.points[i]);
        const found=paths.find(p=>close(a,p.a)&&close(b,p.b));
        if(found){used.add(found);points.push(...found.path.slice(1,-1).map(p=>{
          const [lng,lat]=frame.toLngLat(...p);return [((lng+540)%360)-180,lat] as Point;
        }));}
        points.push(s.points[i]);
      }
      return {...s,points};
    });
    return used.size===paths.length&&sections.every(s=>s.points.length<=1024)?{...link,sections}:undefined;
  }
  // A retry must not turn a successfully surveyed gate into a new junction between unrelated
  // mapped components. The same actual OSM entrance is positive evidence of continuity.
  const entrance=(l:MappedCandidate,from:boolean)=>mappedEntrance(frame,l,from);
  const sameAccess=(l:MappedCandidate)=>{
    const a=gateAccess.get(l.from),b=gateAccess.get(l.to);
    return (!a||sameMappedEntrance(a,entrance(l,true)))&&(!b||sameMappedEntrance(b,entrance(l,false)));
  };
  const accept=(candidate:MappedCandidate,link:RegionalLink)=>{
    gateAccess.set(link.from,entrance(candidate,true));gateAccess.set(link.to,entrance(candidate,false));out.push(link);
    if(!signal.aborted)publish?.([...out]);
  };
  async function certify(routes:MappedCandidate[]){
    await checkDecks(routes);
    for(const candidate of routes){
      if(signal.aborted)return plain;
      if(!sameAccess(candidate)||candidate.pendingDecks?.some(p=>!deckProof.get(deckKey(p))))continue;
      const {pendingGround,pendingDecks:_decks,...link}=candidate;
      if(!pendingGround){accept(candidate,link);continue;}
      const levels:RegionalLink["level"][]=link.level==="stone"?["stone","dirt","path"]:link.level==="dirt"?["dirt","path"]:["path"];
      let certified=false;
      for(const level of levels){
        let valid=true;
        for(const [a,b] of pendingGround){
          const leg=legKey(a,b),key=leg+":"+level;
          if(!proof.has(key)){
            if(signal.aborted)return plain;
            if(!checked.has(leg)&&checked.size>=MAX_APPROACHES){valid=false;break;}
            checked.set(leg,[a,b]);
            proof.set(key,!reserved(a,b,level) && strict(a,b,level).kind==="land" && await buildableApproach(a,b,level,sample,signal));
            // A real OSM approach may be interrupted by a fine-mapped pond or
            // stream, while a short, completely dry detour reaches the very same
            // surveyed entrance. Try at most two such bounded local alternatives;
            // inherited long decks still require their own positive fine proof.
            const length=Math.hypot(a[0]-b[0],a[1]-b[1]);
            if(!proof.get(key)&&detour&&map.crossing&&map.refineCrossing&&length>=4&&length<=1200&&detourAttempts<2&&!signal.aborted){
              detourAttempts++;
              const runs=await planTerrainRoad(a,b,level,sample,map.crossing,map.refineCrossing,reserved,signal);
              if(runs?.length===1&&!runs[0].bridge){
                const path=runs[0].points,metres=path.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p[0]-path[i][0],p[1]-path[i][1]),0);
                if(close(path[0],a)&&close(path.at(-1)!,b)&&metres<=length*1.8+100){
                  gatePaths.set(key,path);proof.set(key,true);
                }
              }
            }
          }
          if(!proof.get(key))valid=false;
        }
        if(valid){const road=withGatePaths({...link,level},pendingGround);if(road){accept(candidate,road);certified=true;break;}}
      }
      if(!certified)for(const [a,b] of pendingGround)denied.add(legKey(a,b));
    }
  }
  await certify(eligible);
  // One alternate OSM path before inventing a long detour. Reuse detailed tiles; the same
  // shared probe cap and clock apply if a different terminal approach needs a new tile.
  if(retry && denied.size && !signal.aborted){
    const graph=components(out);
    const alt=retry((a,b)=>!denied.has(legKey(a,b))).filter(l=>!graph.connected(l.from,l.to)&&sameAccess(l));
    const first=out.length;
    // A genuinely different alternate entrance can be outside the first tile corridor.
    // Reuse cached fine tiles and refine only when that corridor did not prove the new approach.
    const extra = new Map<string,[Point,Point]>();
    for(const l of alt)for(const [a,b] of l.pendingGround??[]){
      const key=legKey(a,b);
      if(!checked.has(key)&&checked.size+extra.size<MAX_APPROACHES&&!reserved(a,b,"path")&&strict(a,b,l.level).kind!=="land")
        extra.set(key,[a,b]);
    }
    if(extra.size){
      try { strict=await map.refineCrossing([...extra.values()]); } catch { /* the previous positive proof remains valid */ }
    }
    await certify(alt);
    return keepRegionalLinks(out.slice(0,first),out.slice(first));
  }
  return out;
}

// Existing OSM routes are authoritative. Fill disconnected pairs only during generation or
// completion of an unfinished survey. Exact gates serve haul and barter.
async function fillWithinBudget(origin:RegionOrigin, neighbors:readonly Neighbor[], known:RegionalLink[], map:HydroSurvey, sample:Sample,
  reserved:(a:Point,b:Point,level:RegionalLink["level"])=>boolean, signal:AbortSignal, publish?:(links:RegionalLink[])=>void) {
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
    out.push(link);graph.join(a.n.id,b.n.id);if(!signal.aborted)publish?.([...out]);
  }
  return out;
}

// One wall-clock limit for the entire extra survey, including unavailable remote DEMs.
// V4 keeps its historical atomic fallback. V5 can persist each fully certified
// path; a later timeout must not erase already verified geometry.
export async function fillRegionalGaps(origin:RegionOrigin, neighbors:readonly Neighbor[], known:MappedCandidate[], map:HydroSurvey, sample:Sample,
  reserved:Reserved, generate=true, retry?:RetryMapped, saved:RegionalLink[]=[], budgetMs=6000, retainCompleted=false) {
  const cancel=new AbortController();
  const plain:RegionalLink[]=known.some(l=>l.pendingGround||l.pendingDecks)?known.filter(l=>!l.pendingGround&&!l.pendingDecks):known;
  let safe:RegionalLink[]=saved.length?keepRegionalLinks(saved,plain):plain;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const timeout=new Promise<RegionalLink[]>(resolve=>{
    timer=setTimeout(()=>{cancel.abort();resolve(safe);},Math.max(0,Math.min(retainCompleted?15000:6000,budgetMs)));
  });
  const survey=async()=>{
    const certified=await certifyMapped(origin,known,plain,map,sample,reserved,cancel.signal,retry,retainCompleted?links=>{
      // Do not lose an already complete mapped run just because a different
      // provisional approach was still awaiting terrain before its turn.
      if(plain.every(p=>links.some(l=>l.from===p.from&&l.to===p.to)))safe=keepRegionalLinks(saved,links);
    }:undefined,retainCompleted);
    safe=saved.length?keepRegionalLinks(saved,certified):certified;
    if(!generate||cancel.signal.aborted)return safe;
    return fillWithinBudget(origin,neighbors,safe,map,sample,reserved,cancel.signal,retainCompleted?links=>{safe=links;}:undefined);
  };
  try{return await Promise.race([survey(),timeout]);}
  finally{clearTimeout(timer);}
}
