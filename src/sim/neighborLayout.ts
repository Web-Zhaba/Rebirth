import { addRoad, distToEdge, emptyRoads, ROAD_KINDS, segmentCost } from "./roads";
import type { NeighborBuildPolicy } from "./neighborCollision";
import type { Neighbor } from "./region";
import type { RoadGraph, TerrainInfo } from "./types";
import { segmentsDistance, pointInPolygon } from "./zones";
import { buildNet, snapToRoad } from "./walkNet";


export type Point = [number, number];
export type NeighborSample = (x:number,y:number)=>Promise<TerrainInfo & { elevation?:number }>;
export interface NeighborLayoutMap {
  streets: readonly {pts: readonly Point[]; bridge?: boolean; cls?:string}[];
  foundations: readonly {ring: Point[]}[];
}
export const safeNeighborTerrain = (t:TerrainInfo)=>t.land!=="water" && t.land!=="wetland" && t.land!=="ice" && Number.isFinite(t.slope) && t.slope<=10;
const distance=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const point=(p:{x:number;y:number}):Point=>[p.x,p.y];
const at=(a:Point,b:Point,t:number):Point=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];

// Road profiles are sampled at most every 4m. Even prehistory needs a
// measured grade; later construction also pays the resulting labor.
export async function neighborRoadProfile(a:Point,b:Point,sample:NeighborSample){
  const length=distance(a,b),pieces=Math.max(1,Math.ceil(length/8));
  if(length<.0001)return {complete:true};
  const sampled=await Promise.all(Array.from({length:pieces*2+1},(_,i)=>sample(...at(a,b,i/(pieces*2))).catch(()=>null)));
  if(sampled.some(s=>!s))return {complete:false};
  const ts=sampled as NonNullable<(typeof sampled)[number]>[];
  if(!ts.every(safeNeighborTerrain))return {complete:true};
  const withDem=ts.every(t=>typeof t.elevation==="number"&&Number.isFinite(t.elevation));
  if(!withDem)return {complete:false};
  const cost=segmentCost({length,land:ts.filter((_,i)=>i%2===1).map(t=>t.land),elev:ts.filter((_,i)=>i%2===0).map(t=>t.elevation!)},"dirt",undefined,true);
  if(!cost.ok||cost.labor<=0)return {complete:true};
  // A dry centreline must not pave its shoulder into a water body. Sample
  // both edges only after the centreline passed, keeping flooded searches cheap.
  const half=ROAD_KINDS.dirt.width/2,ox=-(b[1]-a[1])/length*half,oy=(b[0]-a[0])/length*half;
  const banks=await Promise.all(Array.from({length:pieces*2+1},(_,i)=>at(a,b,i/(pieces*2))).flatMap(([x,y])=>[
    sample(x+ox,y+oy).catch(()=>null),sample(x-ox,y-oy).catch(()=>null)
  ]));
  if(banks.some(t=>!t||!Number.isFinite(t.elevation)))return {complete:false};
  if(banks.some(t=>!t||!safeNeighborTerrain(t)))return {complete:true};
  return {complete:true,labor:cost.labor};
}
type Segment=[Point,Point];
const graphLength=(g:RoadGraph)=>Object.values(g.edges).reduce((sum,e)=>sum+e.length,0);
const graphTouches=(g:RoadGraph,a:Point,b:Point,tol=.005)=>Object.values(g.edges).some(e=>segmentsDistance(a,b,point(g.nodes[e.a]),point(g.nodes[e.b]))<=tol);
const alreadyOn=(g:RoadGraph,p:Point,tol=.005)=>Object.values(g.edges).some(e=>distToEdge(g,e,...p)<=tol);
const segmentDistance=(a:Point,b:Point)=>segmentsDistance(a,b,[0,0],[0,0]);
const segmentKey=([a,b]:Segment)=>[a,b].map(p=>p.map(x=>Math.round(x*100)).join(",")).sort().join(":");
const valid=(p:Point)=>p.every(Number.isFinite);
// Verify connectivity after the road graph resolves intersections and source
// seams. Geometric closeness alone must not create an isolated street.
function connected(g:RoadGraph){
  const nodes=Object.values(g.nodes);if(!nodes.length)return false;
  const seen=new Set([nodes[0].id]),pending=[nodes[0].id],adj=new Map<number,number[]>();
  for(const e of Object.values(g.edges))for(const [a,b] of [[e.a,e.b],[e.b,e.a]]){
    const row=adj.get(a)??[];row.push(b);adj.set(a,row);
  }
  while(pending.length)for(const id of adj.get(pending.pop()!)??[])if(!seen.has(id)){seen.add(id);pending.push(id);}
  return seen.size===nodes.length;
}

// Keep real bends and exact junctions. Merge nearly collinear consecutive
// pieces only if the middle point lies on their combined source alignment.
function streetSegments(map:NeighborLayoutMap,radius:number):Segment[]{
  const out:Segment[]=[],keys=new Set<string>();
  for(const s of map.streets){
    if(s.bridge||s.cls==="motorway"||!s.pts.every(valid))continue;
    const raw=s.pts;
    const pts:Point[]=[];
    for(const p of raw){
      if(pts.length&&distance(pts.at(-1)!,p)<.01)continue;
      if(pts.length>=2){
        const a=pts.at(-2)!,b=pts.at(-1)!;
        if(distance(a,p)>=distance(a,b)&&distance(a,p)>=distance(b,p)&&segmentsDistance(a,p,b,b)<.01)pts.pop();
      }
      pts.push(p);
    }
    for(let i=1;i<pts.length;i++){
      const a=pts[i-1],b=pts[i];
      if(distance(a,b)<.01||segmentDistance(a,b)>radius||Math.max(Math.hypot(...a),Math.hypot(...b))>radius*1.35)continue;
      const key=segmentKey([a,b]);if(keys.has(key))continue;keys.add(key);
      out.push([a,b]);
    }
  }
  return out.sort((a,b)=>segmentDistance(...a)-segmentDistance(...b)||segmentKey(a).localeCompare(segmentKey(b)));
}
async function seedRoad(g:RoadGraph,seg:Segment,sample:NeighborSample,policy?:NeighborBuildPolicy,mapped=false){
  const [a,b]=seg;
  const r=addRoad(g,seg,"dirt",mapped ? .005 : 1,[0],mapped?"restore":undefined);
  if(!r.ok||!connected(r.graph)||policy?.roads(r.graph,r.added))return;
  // Validate the graph's actual endpoints after the normal road snapping.
  const tests=await Promise.all(r.added.map(id=>{const e=r.graph.edges[id];return neighborRoadProfile(point(r.graph.nodes[e.a]),point(r.graph.nodes[e.b]),sample);}));
  if(tests.some(t=>!t.labor))return;
  return r.graph;
}
// Evidence for a useful street frontage, not just for a line near the pin.
// A 16m roadside house lot can take a typical building centre 6–22m back
// from the centreline; nearby old rings outside this band count less.
// Very short bends may connect a street but cannot host that lot themselves.
function streetSupport(seg:Segment,anchors:FoundationAnchors|undefined){
  const [a,b]=seg,L=distance(a,b),out=new Map<number,number>(),slots=new Map<string,{id:number;weight:number}>();
  if(!anchors||L<16)return out;
  const dx=(b[0]-a[0])/L,dy=(b[1]-a[1])/L,n=Math.max(1,Math.ceil(L/24));
  for(let i=0;i<=n;i++)for(const anchor of anchors.nearby(...at(a,b,i/n),42)){
    const [x,y]=anchor.center,along=(x-a[0])*dx+(y-a[1])*dy,signed=(y-a[1])*dx-(x-a[0])*dy,off=Math.abs(signed);
    if(off<3||off>42||along< -12||along>L+12)continue;
    const miss=Math.hypot(along-Math.min(L-8,Math.max(8,along)),off-Math.min(22,Math.max(6,off)));
    const weight=Math.max(0,1-miss/20);
    // Several old sheds beside one short driveway still represent at most one
    // ordinary 16m house plot on that side of the street.
    const key=Math.sign(signed)+":"+Math.max(0,Math.min(Math.floor(L/16)-1,Math.floor(along/16))),slot=slots.get(key);
    if(weight>0&&(!slot||weight>slot.weight))slots.set(key,{id:anchor.id,weight});
  }
  for(const slot of slots.values())out.set(slot.id,Math.max(out.get(slot.id)??0,slot.weight));
  return out;
}
async function mappedRoads(map:NeighborLayoutMap,target:number,households:number,sample:NeighborSample,policy?:NeighborBuildPolicy,variant=0){
  const alternative=variant===1,nearest=variant===2;
  const anchors=foundationAnchors(map);
  const items=streetSegments(map,target*.85+90).slice(0,640).map(seg=>({seg,support:streetSupport(seg,anchors),adjacent:[] as number[]}));
  // Bounded one-hop lookahead lets a short bend lead into a built-up row.
  // Never connect a mapped dead end using a guessed bridge or distant shortcut.
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++)if(segmentsDistance(...items[i].seg,...items[j].seg)<=.005){
    items[i].adjacent.push(j);items[j].adjacent.push(i);
  }
  // Map labels often sit on a green or beyond an older built-up row. Bounded
  // connected lookahead avoids spending the entire street budget on the empty
  // approaches to that row; no proximity-only or disconnected shortcuts.
  const forward=items.map((_,origin)=>{
    const seen=new Set([origin]),queue=[{i:origin,length:0,depth:0}],reached:{i:number;value:number}[]=[];
    for(let k=0;k<queue.length&&reached.length<40;k++){
      const cur=queue[k];if(cur.depth>=5)continue;
      for(const i of items[cur.i].adjacent){
        if(seen.has(i))continue;seen.add(i);
        const travel=cur.length+Math.min(96,distance(...items[i].seg));
        if(travel>210)continue;
        queue.push({i,length:travel,depth:cur.depth+1});
        reached.push({i,value:1/(1+travel/80)});
        if(reached.length>=40)break;
      }
    }
    return reached;
  });
  const pending=new Set(items.map((_,i)=>i)),covered=new Set<number>();
  let graph=emptyRoads(),attempts=0;
  const weight=(s:Map<number,number>)=>[...s].reduce((sum,[id,q])=>sum+(covered.has(id)?0:q),0);
  const score=(i:number)=>{
    const {seg,support}=items[i];
    if(nearest||!anchors)return -segmentDistance(...seg);
    const near=forward[i].reduce((best,q)=>Math.max(best,weight(items[q.i].support)*q.value),0);
    return weight(support)*(alternative?65:95)+near*(alternative?80:38)-segmentDistance(...seg)*.35+Math.min(64,distance(...seg))*.08;
  };
  while(pending.size&&attempts<120){
    const populated=Object.keys(graph.edges).length>0,length=graphLength(graph);
    if(length>=target*1.2&&(nearest||!anchors||covered.size>=households)||length>=target*(alternative?1.95:1.75))break;
    const options=[...pending].filter(i=>{
      const [a,b]=items[i].seg;
      return populated?graphTouches(graph,a,b):segmentDistance(a,b)<100;
    }).map(i=>({i,score:score(i)})).sort((a,b)=>b.score-a.score||a.i-b.i);
    if(!options.length)break;
    const i=options[0].i;pending.delete(i);attempts++;
    const next=await seedRoad(graph,items[i].seg,sample,policy,true);
    if(next){
      graph=next;
      for(const [id,q] of items[i].support)if(q>=.4)covered.add(id);
    }
  }
  return graph;
}
// A place label is not necessarily on a road. Exchange still uses the real
// town gate at (0,0), so connect it with a short, positively surveyed NEW
// access road (not an OSM reconstruction). Respect actual old foundations.
function hitsFoundation(map:NeighborLayoutMap,a:Point,b:Point){
  return map.foundations.some(({ring})=>ring.length>=3&&(
    pointInPolygon(...a,ring)||pointInPolygon(...b,ring)||
    ring.some((p,i)=>segmentsDistance(a,b,p,ring[(i+1)%ring.length])<2.5)
  ));
}
async function connectGate(g:RoadGraph,map:NeighborLayoutMap,sample:NeighborSample,policy?:NeighborBuildPolicy){
  if(snapToRoad(buildNet(g),0,0)!.off<=4)return g;
  const origin:Point=[0,0],targets:Point[]=[];
  for(const e of Object.values(g.edges)){
    const a=point(g.nodes[e.a]),b=point(g.nodes[e.b]),dx=b[0]-a[0],dy=b[1]-a[1];
    const t=Math.max(0,Math.min(1,-(a[0]*dx+a[1]*dy)/(dx*dx+dy*dy)));
    for(const p of [at(a,b,t),a,b])if(distance(origin,p)<=100&&!targets.some(q=>distance(p,q)<.5))targets.push(p);
  }
  targets.sort((a,b)=>distance(origin,a)-distance(origin,b));
  for(const p of targets.slice(0,12)){
    if(hitsFoundation(map,origin,p))continue;
    // Exact graph contacts and short surveyed seams share the same graph
    // operation as a restored alignment; the road itself is new dirt access.
    const next=await seedRoad(g,[origin,p],sample,policy,true);
    if(next&&snapToRoad(buildNet(next),0,0)!.off<=4)return next;
  }
}

// Geographic identity selects a full-circle bearing and a street pattern.
// Staggered junctions, asymmetric branches and a second quarter break the
// identical cross-shaped floor plan; the settlement can rotate when a
// measured coast, outcrop or existing player parcel blocks the first option.
function layoutSeed(n:Neighbor){
  let h=(Math.imul(Math.round(n.lat*1e5),0x9e3779b1)^Math.imul(Math.round(n.lng*1e5),0x85ebca77))>>>0;
  h=Math.imul(h^(h>>>16),0x7feb352d);h=Math.imul(h^(h>>>15),0x846ca68b);
  return (h^(h>>>16))>>>0;
}
function proceduralStreets(n:Neighbor,bearing:number,compact=false):Segment[]{
  const large=n.population>45,hash=layoutSeed(n),pattern=hash%3;
  const jitter=(k:number)=>(((hash>>>(k%24))&255)/255-.5);
  const a=bearing+hash/2**32*Math.PI*2;
  const scale=compact ? .84 : 1;
  const dir=(p:Point,theta:number,len:number):Point=>[p[0]+Math.cos(theta)*len*scale,p[1]+Math.sin(theta)*len*scale];
  const stem:Point=[0,0],first=dir(stem,a,(large?98:62)*(1+jitter(3)*.22));
  const theta=a+(.17+jitter(8)*.45)*(pattern===1?-1:1);
  const second=dir(first,theta,(large?106:57)*(1+jitter(12)*.27));
  const outer=dir(second,theta+(.16+jitter(6)*.44)*(pattern===2?-1:1),(large?104:62)*(1+jitter(18)*.22));
  const sign=hash&8?1:-1;
  const turn1=a+sign*(pattern===1 ? .32 : pattern===2 ? .62 : .47)*Math.PI+jitter(13)*.32;
  const turn2=theta-sign*(pattern===1 ? .69 : pattern===2 ? .39 : .49)*Math.PI+jitter(17)*.32;
  const lane1=dir(first,turn1,(large?116:72)*(1+jitter(5)*.24));
  const lane2=dir(second,turn2,(large?118:65)*(1+jitter(15)*.24));
  const streets:Segment[]=[[stem,first],[first,second],[second,outer],[first,lane1],[second,lane2]];
  if(n.population>38){
    const extension=dir(lane1,a+(pattern===1?sign*.23:pattern===2?sign*.67:0)*Math.PI+jitter(4)*.36,large?104:52);
    streets.push([lane1,extension]);
  }
  if(large){
    const back=dir(lane2,theta+Math.PI*(pattern===2?1:1+sign*.17)+jitter(19)*.36,94);
    streets.push([lane2,back]);
  }
  return streets;
}
const hasBranch=(g:RoadGraph)=>{
  const degree=new Map<number,number>();for(const e of Object.values(g.edges))for(const id of [e.a,e.b])degree.set(id,(degree.get(id)??0)+1);
  return [...degree.values()].some(d=>d>=3);
};
async function extendMapped(g:RoadGraph,target:number,sample:NeighborSample,map:NeighborLayoutMap,policy?:NeighborBuildPolicy){
  let graph=g;
  const nodes=Object.values(g.nodes).sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y)||a.id-b.id).slice(0,8);
  for(const node of nodes){
    if(graphLength(graph)>=target&&hasBranch(graph))break;
    const incident=Object.values(g.edges).find(e=>e.a===node.id||e.b===node.id);if(!incident)continue;
    const other=g.nodes[incident.a===node.id?incident.b:incident.a],angle=Math.atan2(node.y-other.y,node.x-other.x);
    for(const turn of [Math.PI/2,-Math.PI/2]){
      const len=Math.min(128,Math.max(64,target-graphLength(graph)));
      const to:Point=[node.x+Math.cos(angle+turn)*len,node.y+Math.sin(angle+turn)*len];
      if(alreadyOn(graph,to,4)||hitsFoundation(map,point(node),to))continue;
      const next=await seedRoad(graph,[point(node),to],sample,policy);
      if(next)graph=next;
      if(graphLength(graph)>=target&&hasBranch(graph))break;
    }
  }
  return graph;
}
export async function* neighborRoadLayouts(n:Neighbor,sample:NeighborSample,policy?:NeighborBuildPolicy,map?:NeighborLayoutMap){
  const target=n.population>45?640:240;
  if(map&&map.streets.length){
    const alternatives=map.foundations.length>=4?[0,1,2]:[0];
    const seen=new Set<string>();
    for(const variant of alternatives){
      const observed=await mappedRoads(map,target,Math.ceil(n.population/3),sample,policy,variant);
      const graph=Object.keys(observed.edges).length?await connectGate(observed,map,sample,policy):undefined;
      if(!graph)continue;
      const key=Object.values(graph.edges).map(e=>segmentKey([point(graph.nodes[e.a]),point(graph.nodes[e.b])])).sort().join(";");
      if(seen.has(key))continue;seen.add(key);
      // A real street village may genuinely follow a single road. Preserve an
      // adequate mapped network first instead of drawing a fictional grid.
      if(graphLength(graph)>=target*.75&&(hasBranch(graph)||map.foundations.length>0))yield {graph,mapped:true,source:true,sourceShare:graphLength(observed)/graphLength(graph)};
      const extended=await extendMapped(graph,Math.max(target,graphLength(graph)+96),sample,map,policy);
      if(extended!==graph&&hasBranch(extended))yield {graph:extended,mapped:true,source:true,sourceShare:graphLength(observed)/graphLength(extended)};
    }
  }
  for(const compact of [false,true])for(const direction of [0,Math.PI/2,Math.PI,Math.PI*1.5]){
    const streets=proceduralStreets(n,direction,compact);
    let graph=emptyRoads();
    for(const [i,seg] of streets.entries()){
      if(i>0&&!Object.keys(graph.edges).length)break;
      if(i>0&&!alreadyOn(graph,seg[0]))continue;
      const next=await seedRoad(graph,seg,sample,policy);
      if(next)graph=next;
    }
    // Never seed a straight ribbon because a coast or slope blocked the fork.
    if(hasBranch(graph)&&graphLength(graph)>=target*.75)yield {graph,mapped:!!map?.foundations.length,source:false,sourceShare:0};
  }
}

// Mapped growth follows only a source segment touching the existing node, in
// its real direction. Limit the length so frontier surveys remain bounded.
// Index once per immutable map snapshot; querying a frontier vertex only
// visits nearby source segments, not the whole village's 2km survey.
const frontierIndex=new WeakMap<NeighborLayoutMap,(from:Point)=>Point[]>();
export function mappedFrontiers(map:NeighborLayoutMap){
  const found=frontierIndex.get(map);if(found)return found;
  const size=64,key=(x:number,y:number)=>Math.floor(x/size)+":"+Math.floor(y/size),bins=new Map<string,Set<Segment>>();
  for(const seg of streetSegments(map,2000)){
    const [a,b]=seg,n=Math.max(1,Math.ceil(distance(a,b)/size));
    for(let i=0;i<=n;i++){
      const p=at(a,b,i/n);
      // Neighbor buckets cover every point between consecutive samples.
      for(const dx of [-size,0,size])for(const dy of [-size,0,size]){
        const k=key(p[0]+dx,p[1]+dy),bucket=bins.get(k)??new Set<Segment>();bucket.add(seg);bins.set(k,bucket);
      }
    }
  }
  const query=(from:Point)=>{
    const out:Point[]=[];
    for(const [a,b] of bins.get(key(...from))??[]){
      if(segmentsDistance(a,b,from,from)>.005)continue;
      for(const p of [a,b]){
        const d=distance(from,p);if(d<8)continue;
        const tip=at(from,p,Math.min(1,128/d));
        if(!out.some(q=>distance(q,tip)<.1))out.push(tip);
      }
    }
    return out.sort((a,b)=>distance(from,b)-distance(from,a)).slice(0,3);
  };
  frontierIndex.set(map,query);return query;
}
// A mapped foundation is evidence for *where* to rebuild, not an instruction
// to copy an exact historical polygon or claim a simulated house is measured.
export interface FoundationAnchor {id:number;center:Point;ring:Point[]}
export interface FoundationAnchors {nearby(x:number,y:number,reach:number):FoundationAnchor[]}
const evidenceCache=new WeakMap<NeighborLayoutMap,FoundationAnchors>();
export function foundationAnchors(map?:NeighborLayoutMap):FoundationAnchors|undefined{
  if(!map?.foundations.length)return;
  const existing=evidenceCache.get(map);if(existing)return existing;
  const size=32,key=(x:number,y:number)=>Math.floor(x/size)+":"+Math.floor(y/size);
  const bins=new Map<string,FoundationAnchor[]>();
  for(const [id,{ring}] of map.foundations.entries()){
    if(ring.length<3||!ring.every(valid))continue;
    let area=0,cx=0,cy=0;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const a=ring[j],b=ring[i],f=a[0]*b[1]-b[0]*a[1];
      area+=f;cx+=(a[0]+b[0])*f;cy+=(a[1]+b[1])*f;
    }
    if(Math.abs(area)<1e-8)continue;
    const p:Point=[cx/(3*area),cy/(3*area)];
    if(!pointInPolygon(...p,ring))continue; // a concave perimeter does not justify a centre outside it
    const bucket=key(...p),row=bins.get(bucket)??[];row.push({id,center:p,ring});bins.set(bucket,row);
  }
  const evidence={nearby(x:number,y:number,reach:number){
    const found:FoundationAnchor[]=[];
    for(let bx=Math.floor((x-reach)/size);bx<=Math.floor((x+reach)/size);bx++)
      for(let by=Math.floor((y-reach)/size);by<=Math.floor((y+reach)/size);by++)
        for(const a of bins.get(bx+":"+by)??[])if(distance([x,y],a.center)<=reach)found.push(a);
    return found;
  }};
  evidenceCache.set(map,evidence);return evidence;
}
