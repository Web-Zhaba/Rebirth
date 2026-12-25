import {describe,it,expect} from "vitest";
import {makeFrame} from "../world/frame";
import {makeRegionalJunctions} from "../map/regionalJunction";
import {navigationRoads} from "./navigationRoads";
import {addRoad,emptyRoads,spendOnRoads,workableEdges} from "./roads";
import type {RoadGraph} from "./types";
import type {Neighbor,Region,RegionalLink} from "./region";
import {neighborReach,shipmentPath} from "./tradeRoutes";
import {buildNet,snapToRoad,spotTree,walkTo} from "./walkNet";
import {localTradeRoute} from "./worldMarketRoutes";
import {pathLength} from "./caravanTypes";

const f=makeFrame(56,37),p=(x:number,y:number)=>f.toLngLat(x,y);
const town=(id:string,x:number,y:number):Neighbor=>{const [lng,lat]=p(x,y);return {id,name:[id,id],lng,lat,population:32,form:"republic"};};
const a=town("a",100,-800),b=town("b",100,800),c=town("c",300,-800),d=town("d",300,800);
const links:RegionalLink[]=[
 {from:"a",to:"b",level:"dirt",sections:[{bridge:false,points:[p(100,-800),p(100,800)]}]},
 {from:"c",to:"d",level:"stone",sections:[{bridge:false,points:[p(300,-800),p(300,800)]}]}
];
const region:Region={origin:[37,56],neighbors:[a,b,c,d],links};
const lay=(pts:[number,number][],g=emptyRoads(),work=0):RoadGraph=>{
 const r=addRoad(g,pts,"dirt",.01,pts.slice(1).map(()=>work));if(!r.ok)throw Error(r.reason);return r.graph;
};
describe("a real regional road junction",()=>{
 it("finds the actual V5 homeAccess segment at its midpoint and endpoint; rejects bridge interiors or broken links",()=>{
  const homeRegion:Region={origin:[37,56],homeTerminal:"settlement.player.01",homeAccess:p(100,0),neighbors:[b],links:[{from:"settlement.player.01",to:"b",level:"dirt",sections:[{bridge:false,points:[p(100,0),p(100,250)]},{bridge:true,points:[p(100,250),p(100,350)]},{bridge:false,points:[p(100,350),p(100,800)]}]}]};
  const find=makeRegionalJunctions(homeRegion,f),mid=find(101,123,4),end=find(100,-1,4);
  expect(mid?.x).toBeCloseTo(100,5);expect(mid?.y).toBeCloseTo(123,5);expect(mid?.ids.slice().sort()).toEqual(["b","settlement.player.01"]);expect(end?.y).toBeCloseTo(0,5);
  expect(find(100,300,4)).toBeNull();
  expect(makeRegionalJunctions({...homeRegion,homeAccess:p(0,0)},f)(100,123,4)).toBeNull();
 });
 it("joins two previously disconnected AI components through a completed owned feeder, including physical caravan trace, demolition and reload",()=>{
  const g=lay([[100,0],[300,0]]),unfinished=lay([[100,0],[300,0]],emptyRoads(),50);
  expect(neighborReach(region)("a").has("c")).toBe(false);
  expect(neighborReach(region,unfinished)("a").has("c")).toBe(false);
  expect(neighborReach(region,g)("a").get("c")?.metres).toBeCloseTo(1800,4);
  const route=localTradeRoute(region,{roads:g,buildings:{}},{a:{regionId:"a",market:0},c:{regionId:"c",market:0}});
  const r=route("a","c");expect(r?.kind).toBe("road");
  if(r?.kind!=="road")throw Error("Missing actual road");
  expect(pathLength(r.path)).toBeCloseTo(1800,4);expect(r.path.some(([x,y])=>Math.abs(x-100)<.001&&Math.abs(y)<.001)).toBe(true);
  expect(r.path.some(([x,y])=>Math.abs(x-300)<.001&&Math.abs(y)<.001)).toBe(true);
  const load=JSON.parse(JSON.stringify(g)) as RoadGraph;
  expect(localTradeRoute(region,{roads:load,buildings:{}},{a:{regionId:"a",market:0},c:{regionId:"c",market:0}})("a","c",r)).toBe(r);
  expect(localTradeRoute(region,{roads:{...g,edges:{}},buildings:{}},{a:{regionId:"a",market:0},c:{regionId:"c",market:0}})("a","c",r)).toBeUndefined();
 });
 it("does not allow an unbuilt pin or a single endpoint at unrelated geometric crossings to join separate networks",()=>{
  const aa=town("aa",-400,100),bb=town("bb",400,100),cc=town("cc",100,-400),dd=town("dd",100,400);
  const rr:Region={origin:[37,56],neighbors:[aa,bb,cc,dd],links:[{from:"aa",to:"bb",level:"path",sections:[{bridge:false,points:[p(-400,100),p(400,100)]}]},{from:"cc",to:"dd",level:"path",sections:[{bridge:false,points:[p(100,-400),p(100,400)]}]}]};
  const g=lay([[0,0],[0,100]]);
  const unfinished=lay([[100,100],[180,180]],g,4);
  const nav=navigationRoads({roads:unfinished,region:rr});
  // No borrowed foreign road from the perpendicular, unconnected second component.
  expect(Object.values(nav.edges).some(e=>e.id>=unfinished.nextId&&Math.abs(nav.nodes[e.a].x-100)<.01&&Math.abs(nav.nodes[e.b].x-100)<.01&&Math.abs(nav.nodes[e.a].y-nav.nodes[e.b].y)>20)).toBe(false);
  expect(neighborReach(rr,unfinished)("aa").has("cc")).toBe(false);
  expect(neighborReach(rr,lay([[100,100],[180,180]]))("aa").has("cc")).toBe(false);
 });
 it("allows residents to traverse the surveyed ground route between two owned road ends and start paid construction at its reachable dry midpoint",()=>{
  const base=lay([[0,0],[100,0]]);
  const other=lay([[100,450],[0,450]],base);
  const planned=lay([[100,250],[200,250]],other,4);
  const raw=JSON.stringify(planned);
  const nav=navigationRoads({roads:planned,region}),net=buildNet(nav),x=snapToRoad(net,0,0)!,y=snapToRoad(net,0,450)!;
  const walk=walkTo(spotTree(net,x,1000),x,y,1000);
  expect(walk?.metres).toBeCloseTo(650,4);
  expect(walk?.nodes.some(n=>Math.abs(nav.nodes[n].x-100)<.001&&Math.abs(nav.nodes[n].y-250)<.001)).toBe(true);
  expect(JSON.stringify(planned)).toBe(raw);
  const order=Object.values(planned.edges).find(e=>e.labor>e.done)!;
  expect(workableEdges(planned)).not.toContain(order.id);
  expect(workableEdges(nav)).toContain(order.id);
  const spent=spendOnRoads(planned,4,undefined,Infinity,undefined,nav).roads;
  expect(spent.edges[order.id].done).toBe(4);
  expect(Object.keys(spent.edges)).toEqual(Object.keys(planned.edges));
  expect(Object.keys(spent.nodes)).toEqual(Object.keys(planned.nodes));
  const disconnected=navigationRoads({roads:lay([[100,250],[200,250]],emptyRoads(),4),region});
  expect(workableEdges(disconnected)).toEqual([]);
  const blocked=navigationRoads({roads:planned,region:{...region,links:[{...links[0],sections:[{...links[0].sections[0],bridge:true}]},links[1]]}});
  expect(workableEdges(blocked)).not.toContain(order.id);
  expect(shipmentPath(region,"a","c",{roads:emptyRoads(),buildings:{}},0,0)).toBeUndefined();
 });
});
