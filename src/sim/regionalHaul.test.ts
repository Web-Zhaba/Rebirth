import { describe, it, expect } from "vitest";
import { makeFrame } from "../world/frame";
import { zeroStock } from "./goods";
import { startNeighborEconomy } from "./neighborEconomy";
import { addRoad, emptyRoads } from "./roads";
import type { Neighbor, RegionalLink, Region } from "./region";
import { landTradeRoutes } from "./tradeRoutes";
import { tradeDay } from "./trade";
import type { Building, RoadGraph } from "./types";
const f=makeFrame(56,37);
const p=(x:number,y:number):[number,number]=>f.toLngLat(x,y);
const town=(id:string,x:number,y:number):Neighbor=>{
  const [lng,lat]=p(x,y);
  const n:Neighbor={id,lng,lat,name:[id,id],form:"republic",population:80};
  n.economy=startNeighborEconomy(n,"farm");return n;
};
const neighbors=[town("a",100,-800),town("b",100,800),town("c",100,2000)];
const links:RegionalLink[]=[
 {from:"a",to:"b",level:"path",sections:[{bridge:false,points:[p(100,-800),p(100,800)]}]},
 {from:"b",to:"c",level:"stone",sections:[{bridge:false,points:[p(100,800),p(100,2000)]}]}
];
const region:Region={origin:[37,56],neighbors,links};
const market={id:1,template:"market",state:"active",lot:{cx:16,cy:12,angle:0,w:1,d:1},door:[16,3],side:1} as Building;
const road=(x:number,work=0,base:RoadGraph=emptyRoads(),start=0)=>{
 const r=addRoad(base,[[start,0],[x,0]],"dirt",1,[work]);
 if(!r.ok)throw Error(r.reason);return r.graph;
};
const routes=(roads:RoadGraph,rr=region)=>landTradeRoutes({roads,region:rr,buildings:{1:market}});
describe("completed feeders to existing regional roads",()=>{
 it("a single junction gives real warehouse trade with a partner two segments away",()=>{
   const r=routes(road(100));
   expect([...r.keys()].sort()).toEqual(["a","b","c"]);
   const toC=r.get("c")![0]; expect(toC.metres).toBeCloseTo(2087);
   expect(toC.haulMetres).toBeCloseTo(87+800*1.6+1200*.72);
   const deal=tradeDay({...zeroStock(),logs:200},region,[{partnerId:"c",give:"logs",get:"food",keep:0}],r,new Map([[1,2]]),{food:500,wood:500,goods:500,stone:500});
   expect(deal?.swaps[0].got).toBeGreaterThan(0);
   expect(neighbors[2].economy!.stock.food-deal!.region.neighbors[2].economy!.stock.food).toBeCloseTo(deal!.swaps[0].got);
 });
 it("excludes unfinished, disconnected, bridge-middle and near-miss feeders",()=>{
   for (const graph of [road(100,1),road(100,0,road(30),65),road(95)])expect(routes(graph).size).toBe(0);
   const bridge={...links[0],sections:[{...links[0].sections[0],bridge:true}]};
   expect(routes(road(100),{...region,links:[bridge,links[1]]}).size).toBe(0);
 });
 it("only loses the broken branch and refuses a data gap",()=>{
   expect([...routes(road(100),{...region,links:[links[0]]}).keys()].sort()).toEqual(["a","b"]);
   const broken={...links[0],sections:[{bridge:false,points:[p(100,-800),p(100,-300)]},{bridge:false,points:[p(100,0),p(100,800)]}]};
   expect(routes(road(100),{...region,links:[broken]}).size).toBe(0);
 });
 it("stone and trail keep the physical distance but do not have the same worker cost",()=>{
   const g=road(100);const trail=routes(g).get("b")![0];
   const stone=routes(g,{...region,links:[{...links[0],level:"stone"}]}).get("b")![0];
   expect(stone.metres).toBeCloseTo(trail.metres);
   expect(stone.haulMetres!).toBeLessThan(trail.haulMetres!);
 });
});
