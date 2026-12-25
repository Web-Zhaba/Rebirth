import type { Engine } from "../../engine/engine";
import { TownMesh, type TownMeshData } from "../../engine/scene/townMesh";
import { type Model, type XY, pointInRing } from "../../map/modelGeometry";
import { seatedModelOf } from "../../map/modelItems";
import { planRoadside, uncoveredRoad } from "../../map/regionalWayposts";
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
export const REGIONAL_MODEL_MPP=1.15;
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
    if(!r?.links?.length || !f || engine.metersPerPixel()>REGIONAL_MODEL_MPP){clear();return;}
    const homeName=r.homeTerminal?city.peek()?.name:undefined;
    const nk=[r.homeTerminal,r.homeAccess,r.origin,homeName,r.worldScenes!==undefined,r.neighbors.map(n=>[n.id,n.lng,n.lat,...n.name].join("|")).join("/")].join("/");
    if(f!==tf || nk!==names || !sameNetwork(r.links,links)){
      clear();tf=f;names=nk;plan=planRoadside(r,f,homeName);land=new Map();
      const [lng,lat]=f.toLngLat(0,0);mesh?.setOrigin(lat,lng);
    }
    links=r.links;
    const cx=f.toLocal(engine.state.lng,engine.state.lat), radius=Math.max(150,Math.min(450,engine.metersPerPixel()*400)),roads=plan!.nearbyRoads(...cx,radius);
    const posts=plan!.posts.filter(p=>distance(cx,p.at)<155).sort((a,b)=>distance(cx,a.at)-distance(cx,b.at)).slice(0,6);
    if(!roads.length&&!posts.length){clear();return;}
    const coords=(p:XY)=>{const [lng,lat]=f.toLngLat(...p);return [lat,lng] as const;};
    const ground=(p:XY)=>engine.groundAt(...coords(p));
    const dry=(p:XY)=>{
      const [lat,lng]=coords(p), w=engine.terrain.waterAt(lat,lng);
      // The terrain's CPU drape mask is a small LRU; eviction cannot turn verified terrain into "water".
      if(w!==null && w>=.34)return false;
      const key=p.join(":"), item=land.get(key);
      if(item && now<item.retry)return item.dry===true;
      if(land.size>=2048)land.clear();
      const entry={dry:null as boolean|null,retry:Infinity};land.set(key,entry);
      void knownSettlementLand(lng,lat).then(ok=>{entry.dry=ok;if(!ok)entry.retry=now+60_000;},()=>{entry.retry=now+15_000;});
      return false;
    };
    // Omit geometry already supplied by a built local street. Visiting a remote gate must not
    // stack its road and ours; a crossing with a different heading is still a crossing.
    const local:[XY,XY][]=[], localDecks:[XY,XY][]=[], lots:XY[][]=[];
    function collect(roads:NonNullable<typeof s>["roads"], buildings:NonNullable<typeof s>["buildings"], localFrame:Frame){
      const convert=(p:XY):XY=>localFrame===f?p:f!.toLocal(...localFrame.toLngLat(...p));
      for(const e of Object.values(roads.edges)){const a=roads.nodes[e.a],b=roads.nodes[e.b];if(!a||!b||e.done<e.labor)continue;
        const p=convert([a.x,a.y]),q=convert([b.x,b.y]);if(distToSegment(...cx,...p,...q)<radius+90)(ROAD_KINDS[e.kind].crossesWater?localDecks:local).push([p,q]);}
      for(const b of Object.values(buildings)){if(b.state==="planned"||!b.footprint.length)continue;
        const p=convert(b.footprint[0]);if(distance(p,cx)<220)lots.push(b.footprint.map(convert));}
    }
    if(distance(cx,[0,0])<3500)collect(s!.roads,s!.buildings,f);
    for(const n of r.neighbors)if(n.scene && distance(cx,f.toLocal(n.lng,n.lat))<3500)collect(n.scene.roads,n.scene.buildings,makeFrame(n.lat,n.lng));
    const project=projector(f), nextCache=new Map<string,P>(), rk:string[]=[],pk:string[]=[];
    // Draw connected ground strips with the same mitered chains and aprons as
    // local roads, rather than a separate, square-ended ribbon for every short chord.
    const graph:RoadGraph={nodes:{},edges:{},nextId:1},ids=new Map<string,number>();
    const node=(p:XY)=>{const k=p.map(v=>Math.round(v*1000)).join(":");let id=ids.get(k);if(id===undefined){id=graph.nextId++;ids.set(k,id);graph.nodes[id]={id,x:p[0],y:p[1]};}return id;};
    const strip=(a:XY,b:XY,kind:RoadKind)=>{const u=node(a),v=node(b);if(u===v)return;const id=graph.nextId++;graph.edges[id]={id,a:u,b:v,kind,length:distance(a,b),labor:1,done:1};};
    const packed=(key:string,keys:string[],model:()=>Model)=>{
      let v=cache.get(key);if(!v)v=project(model(),0);nextCache.set(key,v);keys.push(key);
    };
    for(const road of [...roads].sort((a,b)=>a.key.localeCompare(b.key))){
      const line=road.line, start=line[0],end=line.at(-1)!;
      const spans=uncoveredRoad(start,end,local);
      // Do not discard an entire deck because a different road crosses its chord.
      // Omit it only when the complete original deck has already been modeled locally.
      if(road.bridge && line.slice(1).every((p,i)=>!uncoveredRoad(line[i],p,localDecks).length))continue;
      for(const ps of (road.bridge?[line]:spans)){
      const a=ps[0],b=ps.at(-1)!,mid:XY=[(a[0]+b[0])/2,(a[1]+b[1])/2];
      if([a,mid,b].some(p=>ground(p)===null))continue;
      if(!road.bridge && [a,mid,b].some(p=>{
        const w=engine.terrain.waterAt(...coords(p));return w===null?!dry(p):w>=.5;
      }))continue;
      if(!road.bridge){strip(a,b,road.kind);continue;}
      // A deck is atomic, including when a curved complete source polyline is loaded.
      const key=road.key+road.kind+":"+ps.map(p=>engine.groundZoomAt(...coords(p))).join(",");
      packed(key,pk,()=>seatedModelOf({style:"road",kind:road.kind,ring:ps,id:key,height:0,ends:[true,true],progress:1},(x,y)=>ground([x,y])??ground(mid)!));
      }
    }
    const connected=connectedRoadNodes(graph,()=>true);
    const xy=(id:number):XY=>[graph.nodes[id].x,graph.nodes[id].y];
    for(const chain of roadChains(graph,()=>"built")){
      const ps=chain.nodes.map(xy),ends:[boolean,boolean]=[connected.has(chain.nodes[0]),connected.has(chain.nodes.at(-1)!)];
      const key=["chain",chain.kind,ends,ps,ps.map(p=>engine.groundZoomAt(...coords(p)))].join("/");
      packed(key,rk,()=>seatedModelOf({style:"road",kind:chain.kind,ring:ps,id:key,height:0,ends,mitredBends:true,progress:1},(x,y)=>ground([x,y])??ground(ps[0])!));
    }
    for(const j of roadJunctions(graph,()=>true)){
      const kind=j.arms[0].kind,key=["junction",...j.p,kind,...j.arms.flatMap(a=>[a.kind,...a.dir,a.len]),engine.groundZoomAt(...coords(j.p))].join("/");
      packed(key,rk,()=>seatedModelOf({style:"junction",kind,ring:[j.p],junction:j,id:key,height:0,progress:1},(x,y)=>ground([x,y])??ground(j.p)!));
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
      const [lng,lat]=f.toLngLat(0,0);mesh=new TownMesh(engine.device,engine.target,engine.frameU.layout);mesh.setOrigin(lat,lng);engine.drawables.push(mesh);
    }
    // A turn in place must not reorder and re-upload unchanged buffers.
    rk.sort();pk.sort();const nextRoad=rk.join("|"),nextProps=pk.join("|");
    if(nextRoad!==lastRoad)mesh?.setRoads(merge(rk.map(k=>nextCache.get(k)!)));
    if(nextProps!==lastProps)mesh?.setBuildings(merge(pk.map(k=>nextCache.get(k)!)));
    cache=nextCache;lastRoad=nextRoad;lastProps=nextProps;
  });
}
