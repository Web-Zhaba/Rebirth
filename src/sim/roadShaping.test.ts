import {expect,it} from "vitest";
import {arcPath,type Pt} from "../map/curve";
import {connectedRoadNodes,roadChains} from "../map/roadChains";
import {roadJunctions} from "../map/roadJunctions";
import {buildRoadModel} from "../map/roadModels";
import {addRoad,emptyRoads,isBridge,snapRoadEnd,segmentCost} from "./roads";
import type {Building,RoadGraph,RoadKind,SaveV4} from "./types";
import {regenerateCells} from "./zones";
import {Handler,type Storage} from "./handler";
import type {Cmd,FromWorker} from "./protocol";
import {parseSave} from "./save";
import {buildNet,snapToRoad,spotTree,walkTo,walkMetres,polyLength} from "./walkNet";
import {marketGateRoutes,shipmentPath} from "./tradeRoutes";
import {makeFrame} from "../world/frame";
import type {Region} from "./region";

const labor=(pts:Pt[])=>pts.slice(1).map((p,i)=>Math.hypot(p[0]-pts[i][0],p[1]-pts[i][1])*.04);
function draw(g:RoadGraph,pts:Pt[],kind:RoadKind="path",shape?:"line"|"arc"){
  const r=addRoad(g,pts,kind,1,labor(pts),shape);if(!r.ok)throw Error(r.reason);
  return r;
}
const finish=(g:RoadGraph):RoadGraph=>({...g,edges:Object.fromEntries(Object.values(g.edges).map(e=>[e.id,{...e,done:e.labor}]))});
const arc=arcPath([100,0],[130,30],[100,60],"dirt");
it("keeps the curve's actual graph within 4.5cm of its circle and below 7.5deg turns",()=>{
  expect(arc.length).toBeGreaterThan(24);let maxTurn=0;
  for(let i=1;i<arc.length;i++){
    const a=arc[i-1],b=arc[i];
    const error=30-Math.hypot((a[0]+b[0])/2-100,(a[1]+b[1])/2-30);
    expect(error).toBeLessThanOrEqual(.045+1e-8);
    if(i>1){
      const p=arc[i-2],u=[a[0]-p[0],a[1]-p[1]],v=[b[0]-a[0],b[1]-a[1]];
      maxTurn=Math.max(maxTurn,Math.acos((u[0]*v[0]+u[1]*v[1])/(Math.hypot(...u)*Math.hypot(...v))));
    }
  }
  expect(maxTurn).toBeLessThanOrEqual(Math.PI/24+1e-7);
  const added=draw(emptyRoads(),arc,"dirt","arc");
  expect(added.path).toEqual(arc);
  expect(Object.values(added.graph.edges).every(e=>e.curve!==undefined)).toBe(true);
  expect(Math.abs(polyLength(added.path)-Math.PI*30)).toBeLessThan(.06);
  const mesh=buildRoadModel(added.path,"dirt",{start:true,end:true});
  // No disc at the curve stations (the negative width is a cap/joint).
  expect(mesh.facade.filter((_,i)=>i%4===2).every(w=>w>=0)).toBe(true);
  const cells=regenerateCells(added.graph,[],{});
  expect(cells.filter(c=>c.depth===0).length).toBeGreaterThan(12);
});
it("physically snaps near ribbon at any zoom, prorates split, routes through a T, and withholds cap only on real built joins",()=>{
  let g=finish(draw(emptyRoads(),[[0,0],[100,0]],"dirt").graph);
  g=finish(draw(g,[[100,52],[100,110]],"dirt").graph);
  const snap=snapRoadEnd(g,{x:103.7,y:60},"dirt",.02);
  expect(snap).toMatchObject({kind:"edge",x:100,y:60});
  const r=draw(g,arcPath([100,0],[130,30],[snap.x,snap.y],"dirt"),"dirt","arc"),f=finish(r.graph);
  const junction=roadJunctions(f,()=>true).find(j=>j.p[0]===100&&Math.abs(j.p[1]-60)<1e-7);
  expect(junction?.arms).toHaveLength(3);
  const node=Object.values(f.nodes).find(n=>n.x===100&&n.y===0)!;
  expect(connectedRoadNodes(f,e=>e.done>=e.labor).has(node.id)).toBe(true);
  expect(connectedRoadNodes(r.graph,e=>e.done>=e.labor).has(node.id)).toBe(false); // new road still planned
  const net=buildNet(f),a=snapToRoad(net,0,0)!,b=snapToRoad(net,100,110)!;
  const walk=walkTo(spotTree(net,a,Infinity),a,b,Infinity)!;
  expect(walkMetres(spotTree(net,a,Infinity),a,b)).toBeCloseTo(100+polyLength(arc)+50,4);
  expect(walk.nodes.length).toBeGreaterThan(24);
  expect(roadChains(f,()=>"built").some(ch=>ch.nodes.length>24)).toBe(true);
  const original=Object.values(g.edges).find(e=>g.nodes[e.a].y===52)!;
  const first=f.edges[original.id];expect(first.done).toBeCloseTo(first.labor);expect(first.length).toBeCloseTo(8);
  // A genuinely separate road/cap remains separate.
  expect(snapRoadEnd(g,{x:106,y:60},"dirt",.01).kind).toBe("free");
  const authoritative=draw(g,[[140,77],[103.7,77]],"dirt","line");
  expect(authoritative.path.at(-1)).toEqual([100,77]);
  expect(roadJunctions(finish(authoritative.graph),()=>true).some(j=>j.p[0]===100&&j.p[1]===77&&j.arms.length===3)).toBe(true);
});
it("does not split a bridge in mid-span, even at an internal vertex, but connects at its actual bank",()=>{
  const g=finish(draw(emptyRoads(),[[0,0],[15,0],[30,0]],"footbridge").graph);
  expect(snapRoadEnd(g,{x:15,y:1},"path",.02).kind).toBe("free");
  expect(addRoad(g,[[15,-20],[15,0]],"path",1,[1],"line").ok).toBe(false);
  expect(addRoad(g,[[15,-20],[15,20]],"path",1,[1],"line").ok).toBe(false);
  const at=snapRoadEnd(g,{x:30.4,y:1},"path",.01);
  expect(at).toMatchObject({kind:"node",x:30,y:0});
  const joined=finish(draw(g,[[at.x,at.y],[40,20]],"path","line").graph);
  expect(Object.values(joined.edges).filter(e=>isBridge(e.kind))).toHaveLength(2);
  expect(connectedRoadNodes(joined,()=>true).has((at as {node:number}).node)).toBe(true);
  expect(segmentCost({length:20,land:["meadow"],elev:[10,10],ends:["water","meadow"]},"dirt").ok).toBe(false);
});
it("round-trips the identical curve through the real worker command, save and load; stale preview is refused",async()=>{
  const now=1800000000000,city={name:"Road QA",lat:58.38,lng:26.72,foundedAt:now};
  let stored:SaveV4|undefined;const storage:Storage={get:async()=>stored,put:async(s)=>{stored=s},clear:async()=>{stored=undefined}};
  const out:FromWorker[]=[];const h=new Handler(storage,m=>out.push(m),async()=>({land:"meadow",slope:0}),async()=>50);
  await h.handle({t:"found",city,now});
  const preview=draw(stored!.sim.roads,arc,"dirt","arc");
  const cmd:Cmd={type:"addRoad",kind:"dirt",pts:arc,snapTol:1,labor:labor(arc),shape:"arc",verified:preview.path};
  await h.handle({t:"cmd",id:1,cmd:{...cmd,verified:[[0,0],[100,60]]}});
  expect(out.find(m=>m.t==="cmdResult"&&m.id===1)).toMatchObject({ok:false});
  await h.handle({t:"cmd",id:2,cmd});
  expect(out.find(m=>m.t==="cmdResult"&&m.id===2)).toMatchObject({ok:true});
  await h.handle({t:"flush"});
  const parsed=parseSave(JSON.parse(JSON.stringify(stored)),now)!;
  expect(parsed.sim.roads).toEqual(preview.graph);
  expect(parsed.sim.zones.cells.some(c=>c.edge&&parsed.sim.roads.edges[c.edge]?.curve!==undefined)).toBe(true);
});

it("market and caravan paths use the actual curved graph, never a shortcut or detached lane",()=>{
  let g=finish(draw(emptyRoads(),[[0,0],[100,0]],"dirt").graph);
  g=finish(draw(g,arc,"dirt","arc").graph);
  const market:Building={id:1,template:"market",zone:"placed",lot:{cx:0,cy:4,angle:0,w:1,d:1},door:[0,0],side:1,footprint:[[-4,0],[4,0],[4,8],[-4,8]],height:2,state:"active",labor:1,done:1,paid:true,created:0,level:1,streak:0};
  const f=makeFrame(58.38,26.72),[lng,lat]=f.toLngLat(100,60);
  const region:Region={origin:[26.72,58.38],neighbors:[{id:"market-town",name:["Соседи","Neighbors"],lng,lat,form:"republic",population:28}]};
  const path=shipmentPath(region,"$home","market-town",{roads:g,buildings:{1:market}},1,0)!;
  expect(path.length).toBeGreaterThan(24);
  expect(polyLength(path)).toBeCloseTo(100+polyLength(arc),4);
  const gates=marketGateRoutes({roads:g,buildings:{1:{...market,door:[100,60]}}});
  expect(gates[0].metres).toBeCloseTo(100+polyLength(arc),4);
  const cut={...g,edges:{...g.edges}};delete cut.edges[Object.values(g.edges).find(e=>e.curve!==undefined)!.id];
  expect(shipmentPath(region,"$home","market-town",{roads:cut,buildings:{1:market}},1,0)).toBeUndefined();
});