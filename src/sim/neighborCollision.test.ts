import { describe,it,expect } from "vitest";
import { BUILDINGS } from "./buildings";
import { canPlace,placeBuilding,previewBuilding } from "./growth";
import { addRoad,emptyRoads } from "./roads";
import { playerBuildPolicy,playerLandMask } from "./neighborCollision";
import { polygonsOverlap,regenerateCells,qkey,segmentsDistance } from "./zones";
import { Handler,type Storage } from "./handler";
import { makeFrame } from "../world/frame";
import { buildNeighborLocal } from "./neighborLocal";
import { neighborTick,startNeighborEconomy } from "./neighborEconomy";
import type { Neighbor,NeighborExpansion } from "./region";
import type { City,SaveV4 } from "./types";
import type { FromWorker,Cmd } from "./protocol";
const now=1800000000000;
const city:City={lng:37,lat:56,name:"Home",foundedAt:now};
const f=makeFrame(city.lat,city.lng);
describe("worker protects neighboring settlements",()=>{
 it("rejects a road through a real remote house, including its width, without forbidding a feeder",async()=>{
  const [lng,lat]=f.toLngLat(8100,0);
  const n:Neighbor={id:"remote",lng,lat,form:"monarchy",population:28,name:["Village","Village"]};
  n.economy=startNeighborEconomy(n,"timber");
  const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}));
  expect(local).toBeDefined();n.local=local;
  const house=Object.values(local!.buildings).find(b=>b.template==="izba")!;
  expect(house).toBeDefined();
  const tf=makeFrame(lat,lng),poly=house.footprint.map(v=>f.toLocal(...tf.toLngLat(...v)));
  const x=(Math.min(...poly.map(v=>v[0]))+Math.max(...poly.map(v=>v[0])))/2;
  const y=(Math.min(...poly.map(v=>v[1]))+Math.max(...poly.map(v=>v[1])))/2;
  const top=Math.max(...poly.map(v=>v[1]));
  let save:SaveV4|null=null;const messages:FromWorker[]=[];
  const storage:Storage={get:async()=>save,put:async v=>{save=structuredClone(v);},clear:async()=>{save=null;}};
  const regional=[100,700].map((y,i):Neighbor=>{const [lng,lat]=f.toLngLat(7700,y);return {id:`reg-${i}`,lng,lat,name:[`reg-${i}`,`reg-${i}`],population:28,form:"monarchy"};});
  const h=new Handler(storage,m=>messages.push(m),async()=>({land:"forest",slope:0}),undefined,undefined,undefined,async()=>({origin:[city.lng,city.lat],neighbors:[n,...regional],links:[{from:"reg-0",to:"reg-1",level:"path",sections:[{bridge:false,points:[f.toLngLat(7700,100),f.toLngLat(7700,700)]}]}]}));
  await h.handle({t:"found",city,now,elevation:50});await h.idle();
  let id=0;
  const send=async(cmd:Cmd)=>{const i=++id;await h.handle({t:"cmd",id:i,cmd});const r=messages.find(m=>m.t==="cmdResult"&&m.id===i);if(!r||r.t!=="cmdResult")throw Error("missing command");return r.ok;};
  const segment=(a:[number,number],b:[number,number]):Cmd=>({type:"addRoad",kind:"path",pts:[a,b],snapTol:1,labor:[1]});
  const field=await send({type:"addField",pts:[[x-15,y-15],[x+15,y-15],[x+15,y+15],[x-15,y+15]]});
  const through=await send(segment([x-15,y],[x+15,y]));
  const width=await send(segment([x-15,top+.5],[x+15,top+.5]));
  const gate=f.toLocal(lng,lat);
  const gateNode=Object.values(local!.roads.nodes).find(p=>Math.hypot(p.x,p.y)<.01)!;
  const gateEdge=Object.values(local!.roads.edges).find(e=>e.a===gateNode.id||e.b===gateNode.id)!;
  const intoTown=local!.roads.nodes[gateEdge.a===gateNode.id?gateEdge.b:gateEdge.a];
  const outside=tf.toLngLat(-24*intoTown.x/gateEdge.length,-24*intoTown.y/gateEdge.length);
  const feed=await send(segment(f.toLocal(...outside),[gate[0],gate[1]]));
  // The old road could already exist in a migrated save; new lots along that road
  // must still respect the other settlement, including the stroke planner.
  const at=(p:[number,number])=>f.toLocal(...tf.toLngLat(...p));
  const firstRoad=Object.values(local!.roads.edges)[0],r0=local!.roads.nodes[firstRoad.a],r1=local!.roads.nodes[firstRoad.b];
  const duplicateLocal=await send(segment(at([r0.x,r0.y]),at([r1.x,r1.y])));
  const duplicateRegional=await send(segment([7700,140],[7700,260]));
  const crossing=await send(segment([7680,400],[7720,400]));
  const touch=await send(segment([7680,500],[7700,500]));
  console.info("road overlap command results",{duplicateLocal,duplicateRegional,crossing,touch});
  expect({duplicateLocal,duplicateRegional,crossing,touch}).toEqual({duplicateLocal:false,duplicateRegional:false,crossing:true,touch:true});
  // Re-open a legacy fixture containing a road that used to be permitted.
  // No retroactive deletion: only subsequent construction is protected.
  const before=h["save"]!;
  // Legacy player plat that really lies alongside the foreign house.
  const occupiedEdge=Object.values(local!.roads.edges).find(e=> {
    const a=local!.roads.nodes[e.a],b=local!.roads.nodes[e.b];
    return segmentsDistance([a.x,a.y],[b.x,b.y],[house.lot.cx,house.lot.cy],[house.lot.cx,house.lot.cy])<18;
  })!;
  const oa=local!.roads.nodes[occupiedEdge.a],ob=local!.roads.nodes[occupiedEdge.b];
  const old=addRoad(before.sim.roads,[at([oa.x,oa.y]),at([ob.x,ob.y])],"path",1,[0]);
  if(!old.ok)throw Error(old.reason);
  const terrain={...before.sim.zones.terrain};
  for(const c of regenerateCells(old.graph,before.sim.zones.fields,terrain))terrain[qkey(c.cx,c.cy)]={land:"forest",slope:0};
  save={...before,sim:{...before.sim,roads:old.graph,zones:{...before.sim.zones,terrain,cells:regenerateCells(old.graph,before.sim.zones.fields,terrain)}}};
  await h.handle({t:"load",now,legacy:null});await h.idle();
  expect(Object.keys(h["save"]!.sim.roads.edges).length).toBe(Object.keys(old.graph.edges).length);
  const sim=h["save"]!.sim;
  const lot=sim.zones.cells.find(c=>c.depth===0 && !c.block && polygonsOverlap(previewBuilding(BUILDINGS.izba,c).footprint,poly));
  expect(lot).toBeDefined();
  const manual=await send({type:"placeBuilding",template:"izba",edge:lot!.edge,side:lot!.side,i:lot!.i,site:{forest:0,water:0,rock:0}});
  expect(manual).toBe(false);
  const stroke=await send({type:"placeStroke",template:"izba",spans:[{edge:lot!.edge,side:lot!.side,from:lot!.i*8,to:(lot!.i+1)*8}]});
  expect(stroke).toBe(false);
  console.info("worker results at 8.1 km",{through,width,field,feed,manual,stroke});
  expect({through,width,field,feed}).toEqual({through:false,width:false,field:false,feed:true});
 });
});

describe("reverse autonomous construction protection",()=>{
 it("keeps existing lots but blocks new houses and surveyed road expansion at player reserves",async()=>{
  const [lng,lat]=f.toLngLat(8100,0),n:Neighbor={id:"autonomous",lng,lat,form:"monarchy",population:28,name:["Village","Village"]};
  n.economy=startNeighborEconomy(n,"timber");
  let expansion:NeighborExpansion|undefined;
  const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}),p=>{expansion=p;});
  expect(local).toBeDefined();expect(expansion).toBeDefined();
  const tf=makeFrame(lat,lng),at=(p:[number,number])=>f.toLocal(...tf.toLngLat(...p));
  const reserve=at(expansion!.to),origin:[number,number]=[city.lng,city.lat];
  const field={id:1,pts:[[reserve[0]-250,reserve[1]-250],[reserve[0]+250,reserve[1]-250],[reserve[0]+250,reserve[1]+250],[reserve[0]-250,reserve[1]+250]] as [number,number][],area:250000};
  // Use one field over the candidate area to isolate reservation from access;
  // it may already overlap an older house, which must not be demolished.
  const land={roads:emptyRoads(),buildings:{},zones:{...local!.zones,fields:[field]}};
  const all={...field,pts:[at([-500,-500]),at([500,-500]),at([500,500]),at([-500,500])]};
  const masked={...land,zones:{...land.zones,fields:[all]}};
  const before=local!;
  const region={origin,neighbors:[{...n,local:before,expansion}]};
  const unblocked=neighborTick(region).neighbors[0].local!;
  const blocked=neighborTick(region,masked).neighbors[0].local!;
  expect(Object.keys(unblocked.buildings).length).toBeGreaterThan(Object.keys(before.buildings).length);
  expect(Object.keys(blocked.buildings)).toEqual(Object.keys(before.buildings));
  expect(Object.keys(blocked.roads.edges)).toEqual(Object.keys(before.roads.edges));
  expect(blocked.gameMinutes).toBe(before.gameMinutes+10);
  expect(blocked.progress.research.active?.done).toBeGreaterThan(0);
  let crowded=before;
  for(const c of crowded.zones.cells){
   if(c.depth||!canPlace(crowded,BUILDINGS.woodcutter,c.edge,c.side,c.i,{forest:1,water:0,rock:0}).ok)continue;
   const id=crowded.nextBuildingId;crowded=placeBuilding(crowded,BUILDINGS.woodcutter,c.edge,c.side,c.i,{forest:1,water:0,rock:0});
   const b=crowded.buildings[id];crowded.buildings[id]={...b,state:"active",done:b.labor,paid:true,staff:0};
  }
  const full={origin,neighbors:[{...n,local:crowded,expansion}]};
  const ok=neighborTick(full).neighbors[0].local!;
  const no=neighborTick(full,land).neighbors[0].local!;
  expect(Object.keys(ok.roads.edges).length).toBe(Object.keys(crowded.roads.edges).length+1);
  expect(Object.keys(no.roads.edges)).toEqual(Object.keys(crowded.roads.edges));
  console.info("autonomous reservation",{buildingBefore:Object.keys(unblocked.buildings).length,buildingAfter:Object.keys(blocked.buildings).length,roadsBefore:Object.keys(ok.roads.edges).length,roadsAfter:Object.keys(no.roads.edges).length});
 });
 it("blocks lots on finished and planned player roads, not a proper joining branch",()=>{
  const n={lat:city.lat,lng:city.lng};
  const road=addRoad(emptyRoads(),[[0,0],[100,0]],"path",1,[10]);if(!road.ok)throw Error(road.reason);
  const mask=playerLandMask({roads:road.graph,buildings:{},zones:{fields:[],cells:[],terrain:{},rev:0}});
  const policy=playerBuildPolicy([city.lng,city.lat],n,()=>mask);
  expect(policy.building([[10,-3],[20,-3],[20,3],[10,3]])).toBe(true);
  const parallel=addRoad(emptyRoads(),[[10,1],[80,1]],"dirt",1,[10]);
  const feeder=addRoad(emptyRoads(),[[50,100],[50,0]],"dirt",1,[10]);
  if(!parallel.ok||!feeder.ok)throw Error("road fixture invalid");
  expect(policy.roads(parallel.graph,parallel.added)).toBe(true);
  expect(policy.roads(feeder.graph,feeder.added)).toBe(false);
 });
});
describe("safe migration from aggregate settlement to actual lots",()=>{
 it("tries another street orientation around existing player development, or leaves the neighbor aggregate",async()=>{
  const [lng,lat]=f.toLngLat(8100,0),n:Neighbor={id:"legacy-aggregate",lng,lat,form:"monarchy",population:28,name:["Legacy","Legacy"]};
  n.economy=startNeighborEconomy(n,"timber");
  const tf=makeFrame(lat,lng),at=(p:[number,number])=>f.toLocal(...tf.toLngLat(...p));
  // Earlier versions allowed the player to develop around the aggregate marker.
  // Reserve land along the actual deterministic first road, not a fictional
  // east-facing street which no longer represents every village.
  const sample=async()=>({land:"forest" as const,slope:0,elevation:200});
  const prior=await buildNeighborLocal(n,sample);
  const oldEdge=Object.values(prior!.roads.edges)[0],a=prior!.roads.nodes[oldEdge.a],b=prior!.roads.nodes[oldEdge.b];
  const ux=(b.x-a.x)/oldEdge.length,uy=(b.y-a.y)/oldEdge.length;
  const localAt=(x:number,y:number)=>at([a.x+x*ux-y*uy,a.y+x*uy+y*ux]);
  const existing=addRoad(emptyRoads(),[localAt(0,8),localAt(oldEdge.length,8)],"dirt",1,[0]);if(!existing.ok)throw Error(existing.reason);
  const field={id:1,pts:[localAt(15,-30),localAt(oldEdge.length-2,-30),localAt(oldEdge.length-2,35),localAt(15,35)],area:13975};
  const land={roads:existing.graph,buildings:{},zones:{fields:[field],terrain:{},rev:0,cells:[]}};
  const policy=playerBuildPolicy([city.lng,city.lat],n,()=>playerLandMask(land));
  expect(prior).toBeDefined();
  expect(policy.roads(prior!.roads,Object.keys(prior!.roads.edges).map(Number))).toBe(true);
  expect(Object.values(prior!.buildings).some(b=>policy.building(b.footprint))).toBe(true);
  const safe=await buildNeighborLocal(n,sample,undefined,undefined,policy);
  expect(safe).toBeDefined();
  expect(policy.roads(safe!.roads,Object.keys(safe!.roads.edges).map(Number))).toBe(false);
  expect(Object.values(safe!.buildings).every(b=>!policy.building(b.footprint))).toBe(true);
  expect(Object.keys(safe!.residents)).toHaveLength(n.population);
  const blocked={...land,zones:{...land.zones,fields:[{...field,pts:[at([-15,-15]),at([15,-15]),at([15,15]),at([-15,15])],area:900}]}};
  const no=await buildNeighborLocal(n,sample,undefined,undefined,playerBuildPolicy([city.lng,city.lat],n,()=>playerLandMask(blocked)));
  expect(no).toBeUndefined();expect(n.local).toBeUndefined();expect(n.population).toBe(28);
  expect(land.zones.fields[0]).toBe(field);
  console.info("aggregate migration",{unprotectedConflict:true,protectedConflict:false,allOrientationsBlocked:!no,population:Object.keys(safe!.residents).length});
 });
});
