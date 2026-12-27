import type { Engine } from "../../engine/engine";
import { TOWN_VERTEX_FLOATS, TownMesh, type TownMeshData } from "../../engine/scene/townMesh";
import { buildChunkedMesh } from "../../engine/scene/townChunks";
import { effectiveDrawDistanceConfig } from "../../map/graphicsSettings";
import { type Model, type XY, pointInRing } from "../../map/modelGeometry";
import { seatedModelOf } from "../../map/modelItems";
import { planRoadside, polyTouchesRoad, uncoveredRoad } from "../../map/regionalWayposts";
import { waypostModel } from "../../map/waypostModel";
import { state, frame, city } from "../../simClient";
import type { Region } from "../../sim/region";
import { ROAD_KINDS } from "../../sim/roads";
import type { RoadGraph, RoadKind } from "../../sim/types";
import { roadChains, connectedRoadNodes } from "../../map/roadChains";
import { roadJunctions } from "../../map/roadJunctions";
import { makeFrame, type Frame } from "../../world/frame";
import { distToSegment } from "../../world/landcover";
import { knownSettlementLand } from "../../world/regionalTiles";

const distance=(a:XY,b:XY)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const empty: TownMeshData={vertices:new Float32Array(0),indices:new Uint32Array(0)};
function safeChunk(data:TownMeshData,cellSize:number){
  if(data.indices.length>=3&&data.indices.length%3===0&&data.vertices.length>=TOWN_VERTEX_FLOATS){
    const out=buildChunkedMesh(data.vertices,data.indices,TOWN_VERTEX_FLOATS,cellSize);
    return {mesh:{vertices:out.vertices,indices:out.indices},chunks:out.chunks};
  }
  return {mesh:data,chunks:undefined};
}

// Worker hourly region reports can clone an unchanged road network. In that case retain the plan and meshes.
function sameNetwork(a:Region["links"],b:Region["links"]):boolean {
  if(a===b)return true;
  return !!a && !!b && a.length===b.length && a.every((l,i)=>{
    const other=b[i];
    return l.from===other.from && l.to===other.to && l.level===other.level &&
      ("source" in l?l.source:null)===("source" in other?other.source:null) &&
      l.sections.length===other.sections.length && l.sections.every((s,j)=>{
        const o=other.sections[j];
        return s.bridge===o.bridge && s.points.length===o.points.length &&
          s.points.every(([x,y],k)=>x===o.points[k][0] && y===o.points[k][1]);
      });
  });
}
// Regional 3D roads and bridges scale with the draw-distance preset; tiny roadside wayposts stay close-range.
export const REGIONAL_MODEL_MPP=24;
export const REGIONAL_ROAD_MAX_RADIUS=34_000;
const WAYPOST_MODEL_MPP=1.15;
const FINE_WATER_ZOOM=13;

// Ground radius covering the actual viewport footprint (including tilted lookahead), padded slightly so roads do not pop in at edges.
export function visibleRoadRadius(
  mpp:number,
  width?:number,
  height?:number,
  pitchDeg=0,
  fovYDeg=36.87,
  distance?:number,
  maxRadius=REGIONAL_ROAD_MAX_RADIUS,
):number {
  const halfDiag=width && height ? Math.hypot(width,height)*0.5*mpp : mpp*600;
  let reach=halfDiag;
  if(pitchDeg>0 && distance!==undefined && Number.isFinite(distance) && distance>0){
    const rad=Math.PI/180;
    const pitch=Math.min(78,pitchDeg)*rad;
    const top=Math.min(82,pitchDeg+fovYDeg*0.5)*rad;
    const eyeH=distance*Math.cos(pitch);
    const ahead=eyeH*Math.tan(top)-distance*Math.sin(pitch);
    const side=width ? width*0.5*mpp/Math.max(0.25,Math.cos(top-pitch)) : 0;
    reach=Math.max(reach,ahead,side);
  }
  return Math.max(150,Math.min(maxRadius,reach*1.15));
}

export function attachRoadside<P>(engine:Engine,town:TownMesh,projector:(f:Frame)=>(m:Model,lamp:number)=>P,merge:(list:P[])=>TownMeshData) {
  let tf:Frame|null=null,links:Region["links"], names="",plan:ReturnType<typeof planRoadside>|undefined;
  let cache=new Map<string,P>(),lastRoad="",lastProps="",next=0,mesh:TownMesh|undefined;
  let land=new Map<string,{dry:boolean|null;retry:number}>();
  function clear(){
    if(lastRoad)mesh?.setRoads(empty); if(lastProps)mesh?.setBuildings(empty);
    lastRoad=lastProps="";cache.clear();
  }
  engine.onBeforeFrame(now=>{
    if(mesh)mesh.look=town.look;
    if(now<next)return;next=now+250;
    const s=state.peek(),r=s?.region,f=frame.peek();
    const mpp=engine.metersPerPixel();
    const cfg=effectiveDrawDistanceConfig(true);
    if(!r?.links?.length || !f || mpp>cfg.regionalRoadMpp){clear();return;}
    const homeName=r.homeTerminal?city.peek()?.name:undefined;
    const nk=[r.homeTerminal,r.homeAccess,r.origin,homeName,r.worldScenes!==undefined,r.removedLinks?.join(";"),r.neighbors.map(n=>[n.id,n.lng,n.lat,...n.name].join("|")).join("/")].join("/");
    if(f!==tf || nk!==names || !sameNetwork(r.links,links)){
      clear();tf=f;names=nk;plan=planRoadside(r,f,homeName);land=new Map();
      const [lng,lat]=f.toLngLat(0,0);mesh?.setOrigin(lat,lng);
    }
    links=r.links;
    const cx=f.toLocal(engine.state.lng,engine.state.lat);
    const radius=visibleRoadRadius(mpp,engine.width,engine.height,engine.state.pitch,engine.state.fovY,engine.state.distance,cfg.regionalRoadFar);
    const roads=plan!.nearbyRoads(...cx,radius);
    const posts=mpp<=WAYPOST_MODEL_MPP?plan!.posts.filter(p=>distance(cx,p.at)<155).sort((a,b)=>distance(cx,a.at)-distance(cx,b.at)).slice(0,6):[];
    if(!roads.length&&!posts.length){clear();return;}
    const coords=(p:XY)=>{const [lng,lat]=f.toLngLat(...p);return [lat,lng] as const;};
    const ground=(p:XY)=>engine.groundAt(...coords(p));
    const terrain=engine.terrain as Engine["terrain"] & { waterZoomAt?: (lat:number,lng:number)=>number };
    const roadWet=(p:XY)=>{
      const [lat,lng]=coords(p), w=terrain.waterAt(lat,lng);
      if(w===null || w<.5)return false;
      // Certified regional ground roads must not vanish under coarse fallback drape pixels (22–500 m river/shore bands).
      const wz=terrain.waterZoomAt?.(lat,lng);
      return wz===undefined || wz>=FINE_WATER_ZOOM;
    };
    const dry=(p:XY)=>{
      const [lat,lng]=coords(p), w=terrain.waterAt(lat,lng);
      // The terrain's CPU drape mask is a small LRU; eviction cannot turn verified terrain into "water".
      if(w!==null && w>=.34)return false;
      const key=p.join(":"), item=land.get(key);
      if(item && now<item.retry)return item.dry===true;
      if(land.size>=8192)land.clear();
      const entry={dry:null as boolean|null,retry:Infinity};land.set(key,entry);
      void knownSettlementLand(lng,lat).then(ok=>{entry.dry=ok;if(!ok)entry.retry=now+60_000;},()=>{entry.retry=now+15_000;});
      return false;
    };
    // Omit geometry already supplied by a built local street or passing over a built lot.
    // Visiting a remote gate must not stack its road and ours; a crossing with a different heading is still a crossing.
    const local:[XY,XY][]=[], localHws:number[]=[], localDecks:[XY,XY][]=[], lots:XY[][]=[];
    const localNodes:{p:XY;deg:number}[]=[];
    function collect(roads:NonNullable<typeof s>["roads"], buildings:NonNullable<typeof s>["buildings"], localFrame:Frame){
      const convert=(p:XY):XY=>localFrame===f?p:f!.toLocal(...localFrame.toLngLat(...p));
      const deg=new Map<number,number>();
      for(const e of Object.values(roads.edges)){const a=roads.nodes[e.a],b=roads.nodes[e.b];if(!a||!b||e.done<e.labor)continue;
        deg.set(e.a,(deg.get(e.a)??0)+1);deg.set(e.b,(deg.get(e.b)??0)+1);
        const p=convert([a.x,a.y]),q=convert([b.x,b.y]);
        if(distToSegment(...cx,...p,...q)<radius+90){
          if(ROAD_KINDS[e.kind].crossesWater)localDecks.push([p,q]);
          else{local.push([p,q]);localHws.push(ROAD_KINDS[e.kind].width/2);}
        }
      }
      for(const [id,d] of deg){const n=roads.nodes[id];if(!n)continue;const p=convert([n.x,n.y]);if(distance(p,cx)<radius+90)localNodes.push({p,deg:d});}
      for(const b of Object.values(buildings)){if(b.state==="planned"||!b.footprint.length)continue;
        const p=convert(b.footprint[0]);if(distance(p,cx)<radius+90)lots.push(b.footprint.map(convert));}
    }
    const snapTarget=(pt:XY,other:XY,roadHw:number):XY|null=>{
      let best:XY|null=null,bestScore=Infinity;
      for(const n of localNodes){
        const d=distance(pt,n.p);
        const maxD=n.deg===1?28:10;
        if(d<0.05||d>maxD)continue;
        if(distance(other,n.p)<=0.05)continue;
        if(lots.some(poly=>polyTouchesRoad(other,n.p,poly,Math.max(0.5,roadHw*0.5))))continue;
        const score=d+(n.deg===1?0:12);
        if(score<bestScore){bestScore=score;best=n.p;}
      }
      return best;
    };
    const collectRadius=Math.max(3500,radius+1000);
    if(distance(cx,[0,0])<collectRadius)collect(s!.roads,s!.buildings,f);
    for(const n of r.neighbors)if(n.scene && distance(cx,f.toLocal(n.lng,n.lat))<collectRadius)collect(n.scene.roads,n.scene.buildings,makeFrame(n.lat,n.lng));
    const project=projector(f), nextCache=new Map<string,P>(), rk:string[]=[],pk:string[]=[];
    // Draw connected ground strips with the same mitered chains and aprons as
    // local roads, rather than a separate, square-ended ribbon for every short chord.
    const graph:RoadGraph={nodes:{},edges:{},nextId:1},ids=new Map<string,number>(),snappedNodes=new Set<number>();
    const node=(p:XY)=>{const k=p.map(v=>Math.round(v*1000)).join(":");let id=ids.get(k);if(id===undefined){id=graph.nextId++;ids.set(k,id);graph.nodes[id]={id,x:p[0],y:p[1]};}return id;};
    const strip=(a:XY,b:XY,kind:RoadKind,snapA=false,snapB=false)=>{
      const u=node(a),v=node(b);if(u===v)return;
      if(snapA)snappedNodes.add(u);if(snapB)snappedNodes.add(v);
      const id=graph.nextId++;graph.edges[id]={id,a:u,b:v,kind,length:distance(a,b),labor:1,done:1};
    };
    const packed=(key:string,keys:string[],model:()=>Model)=>{
      let v=cache.get(key);if(!v)v=project(model(),0);nextCache.set(key,v);keys.push(key);
    };
    for(const road of [...roads].sort((a,b)=>a.key.localeCompare(b.key))){
      const line=road.line, start=line[0],end=line.at(-1)!;
      const roadHw=ROAD_KINDS[road.kind].width/2;
      const spans=road.bridge?[line]:uncoveredRoad(start,end,local,{lots,roadHw,localHws});
      // Do not discard an entire deck because a different road crosses its chord.
      // Omit it only when the complete original deck has already been modeled locally.
      if(road.bridge && line.slice(1).every((p,i)=>!uncoveredRoad(line[i],p,localDecks).length))continue;
      for(const ps of spans){
      let a=ps[0],b=ps.at(-1)!,snapA=false,snapB=false;
      if(!road.bridge){
        if(distance(a,start)>0.02){const target=snapTarget(a,b,roadHw);if(target){a=target;snapA=true;}}
        if(distance(b,end)>0.02){const target=snapTarget(b,a,roadHw);if(target){b=target;snapB=true;}}
      }
      const mid:XY=[(a[0]+b[0])/2,(a[1]+b[1])/2];
      if([a,mid,b].some(p=>ground(p)===null))continue;
      if(!road.bridge && [a,mid,b].some(roadWet))continue;
      if(!road.bridge){strip(a,b,road.kind,snapA,snapB);continue;}
      // A deck is atomic, including when a curved complete source polyline is loaded.
      const key=road.key+road.kind+":"+ps.map(p=>engine.groundZoomAt(...coords(p))).join(",");
      packed(key,pk,()=>seatedModelOf({style:"road",kind:road.kind,ring:ps,id:key,height:0,ends:[true,true],progress:1},(x,y)=>ground([x,y])??ground(mid)!));
      }
    }
    const connected=connectedRoadNodes(graph,()=>true);
    const xy=(id:number):XY=>[graph.nodes[id].x,graph.nodes[id].y];
    // At wider scales coarsen ground-road resampling and lift slightly so ribbons stay above coarse LOD terrain triangles.
    const roadStep=mpp<=1.5?2:mpp<=4?6:mpp<=9?12:24;
    const roadLift=mpp<=1.5?0:mpp<=4?0.35:mpp<=9?0.9:1.6;
    for(const chain of roadChains(graph,()=>"built")){
      const first=chain.nodes[0],last=chain.nodes.at(-1)!;
      const ps=chain.nodes.map(xy),ends:[boolean,boolean]=[connected.has(first)||snappedNodes.has(first),connected.has(last)||snappedNodes.has(last)];
      const key=["chain",chain.kind,ends,roadStep,roadLift,ps,ps.map(p=>engine.groundZoomAt(...coords(p)))].join("/");
      packed(key,rk,()=>seatedModelOf({style:"road",kind:chain.kind,ring:ps,id:key,height:0,ends,mitredBends:true,step:roadStep,progress:1},(x,y)=>(ground([x,y])??ground(ps[0])!)+roadLift));
    }
    for(const j of roadJunctions(graph,()=>true)){
      const kind=j.arms[0].kind,key=["junction",...j.p,kind,roadLift,...j.arms.flatMap(a=>[a.kind,...a.dir,a.len]),engine.groundZoomAt(...coords(j.p))].join("/");
      packed(key,rk,()=>seatedModelOf({style:"junction",kind,ring:[j.p],junction:j,id:key,height:0,progress:1},(x,y)=>(ground([x,y])??ground(j.p)!)+roadLift));
    }
    const clearAt=(p:XY)=>![...local,...localDecks].some(([a,b])=>distToSegment(...p,...a,...b)<4.4) &&
      !lots.some(poly=>pointInRing(...p,poly)||poly.some((a,i)=>distToSegment(...p,...a,...poly[(i+1)%poly.length])<2.5));
    for(const p of posts){
      const at=p.shoulders.find(p=>clearAt(p) && dry(p)); if(!at)continue;
      const g=ground(at); if(g===null)continue;
      const d=distance(at,p.at),extra:XY=[at[0]+1.65*(at[0]-p.at[0])/d,at[1]+1.65*(at[1]-p.at[1])/d];
      const eg=p.detail && clearAt(extra) && dry(extra)?ground(extra):null, detail=eg!==null && Math.abs(eg-g)<.4?eg:null;
      const text=distance(cx,at)<48, key=[p.key,at,g,detail,text].join("/");
      packed(key,pk,()=>waypostModel(p,at,g,detail,text));
    }
    if(!mesh && (rk.length||pk.length)){
      const [lng,lat]=f.toLngLat(0,0);mesh=new TownMesh(engine.device,engine.target,engine.frameU.layout,engine.hiz);mesh.setOrigin(lat,lng);engine.drawables.push(mesh);
    }
    // A turn in place must not reorder and re-upload unchanged buffers.
    rk.sort();pk.sort();const nextRoad=rk.join("|"),nextProps=pk.join("|");
    if(nextRoad!==lastRoad&&mesh){const cr=safeChunk(merge(rk.map(k=>nextCache.get(k)!)),512);mesh.setRoads(cr.mesh,cr.chunks);}
    if(nextProps!==lastProps&&mesh){const cp=safeChunk(merge(pk.map(k=>nextCache.get(k)!)),256);mesh.setBuildings(cp.mesh,cp.chunks);}
    cache=nextCache;lastRoad=nextRoad;lastProps=nextProps;
  });
}
