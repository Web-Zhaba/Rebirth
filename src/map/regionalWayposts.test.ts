import { describe, expect, it } from "vitest";
import type { Region, Neighbor, RegionalLink } from "../sim/region";
import { makeFrame } from "../world/frame";
import { planRoadside, uncoveredRoad } from "./regionalWayposts";

type Pt=[number,number];
const f=makeFrame(56,41), pos=(x:number,y:number)=>f.toLngLat(x,y);
const town=(id:string,name:[string,string],p:Pt):Neighbor=>({id,name,lng:pos(...p)[0],lat:pos(...p)[1],population:100,form:"republic"});
const a=town("west",["Серково","Serkovo"],[-5200,0]), b=town("east",["Вязники","Vyazniki"],[5200,0]), c=town("turn",["Мстёра","Mstyora"],[0,5200]);
const line=(from:Neighbor,to:Neighbor,ps:Pt[]):RegionalLink=>({from:from.id,to:to.id,level:"dirt",sections:[{bridge:false,points:ps.map(p=>pos(...p))}]});
const shared:Region={neighbors:[a,b,c],links:[line(a,b,[[-5200,0],[0,0],[5200,0]]),line(c,b,[[0,5200],[0,0],[5200,0]])]};
describe("regional signboards and near-camera roads",()=>{
 it("a shared fork has one post, one true destination per outgoing tangent and a shoulder clear of every arm",()=>{
   const p=planRoadside(shared,f), fork=p.posts.filter(p=>p.junction);
   expect(fork).toHaveLength(1);
   const item=fork[0];
   expect(item.arrows.map(a=>[a.id,a.name[0],Math.round(a.dx),Math.round(a.dy)]).sort()).toEqual([["east","Вязники",1,0],["turn","Мстёра",0,1],["west","Серково",-1,0]]);
   expect(item.shoulders.every(([x,y])=>Math.abs(y)>6 && (y<0 || Math.abs(x)>6))).toBe(true);
   const onShared=p.posts.filter(p=>p.at[0]>0 && !p.junction);
   expect(onShared.map(p=>Math.round(p.at[0]))).toEqual([1750,3500]);
   expect(new Set(p.nearbyRoads(250,0,85).map(p=>p.key)).size).toBe(p.nearbyRoads(250,0,85).length);
 });
 it("measures along bends instead of as the crow flies and handles coordinates stored backwards",()=>{
   const b=town("b",["Вязники","Vyazniki"],[2000,3000]), a=town("a",["Серково","Serkovo"],[0,0]);
   const p=planRoadside({neighbors:[a,b],links:[line(a,b,[[2000,3000],[2000,0],[0,0]])]},f);
   expect(p.posts.map(s=>s.at.map(Math.round))).toEqual([[1750,0],[2000,1500]]);
   expect(p.posts[1].arrows.find(q=>q.id==="b")!.dy).toBeCloseTo(1);
 });
 it("an un-noded overpass, broken route or missing endpoint cannot invent a junction or destination",()=>{
   const n=town("bottom",["Станки","Stanki"],[0,-3000]);
   const bad=line(b,c,[[5200,0],[0,5200]]);bad.sections.push({bridge:false,points:[pos(400,200),pos(0,0)]});
   const r:Region={neighbors:[a,b,c,n],links:[line(a,b,[[-5200,0],[5200,0]]),line(c,n,[[0,5200],[0,-3000]]),bad,{...bad,from:"unknown"}]};
   const first=planRoadside(r,f);
   expect(first.posts.every(p=>!p.junction)).toBe(true);
   expect(first.posts).toEqual(planRoadside({...r,links:r.links!.slice(0,2).reverse()},f).posts);
 });
 it("moves a chainage scheduled over a bridge onto dry land; only a verified generated bridge gets a whole deck",()=>{
   const a=town("a",["А","A"],[0,0]),b=town("b",["Б","B"],[5600,0]),l=line(a,b,[[0,0],[1730,0]]);
   l.sections.push({bridge:true,points:[pos(1730,0),pos(1750,0),pos(1770,0)]},{bridge:false,points:[pos(1770,0),pos(5600,0)]});
   const region={neighbors:[a,b],links:[l]};
   const old=planRoadside(region,f);
   expect(old.posts).toHaveLength(3);expect(old.posts.every(p=>p.at[0]<1730||p.at[0]>1770)).toBe(true);
   const offsets=old.posts.map(p=>p.at[0]); expect(offsets.every((x,i)=>x-(offsets[i-1]??0)>=1500 && x-(offsets[i-1]??0)<=2000)).toBe(true);
   expect(old.nearbyRoads(1750,0,100).some(r=>r.bridge)).toBe(false);
   Object.assign(l,{source:"generated"});const p=planRoadside(region,f);
   expect(p.nearbyRoads(1750,0,100).filter(r=>r.bridge)).toMatchObject([{kind:"bridge",line:[expect.any(Array),expect.any(Array),expect.any(Array)]}]);
   expect(p.nearbyRoads(50000,50000,150)).toHaveLength(0);
 });
});
it("keeps a long certified V5 inherited river deck visible in its middle, not as a new short-span construction",()=>{
 const a=town("a",["A","A"],[0,0]),b=town("b",["B","B"],[1800,0]),l=line(a,b,[[0,0],[400,0]]);
 l.sections.push({bridge:true,points:[pos(400,0),pos(1400,0)]},{bridge:false,points:[pos(1400,0),pos(1800,0)]});
 const region={neighbors:[a,b],links:[l],worldScenes:[]};
 const deck=planRoadside(region,f).nearbyRoads(900,0,100).filter(r=>r.bridge);
 expect(deck).toHaveLength(1);expect(deck[0].kind).toBe("stonebridge");
 expect(planRoadside({...region,worldScenes:undefined},f).nearbyRoads(900,0,100).filter(r=>r.bridge)).toEqual([]);
});
it("clips short owned road sections without hiding the two regional ends or a crossing",()=>{
  expect(uncoveredRoad([0,0],[64,0],[[[16,0],[24,0]],[[32,0],[24,0]],[[48,-6],[48,6]]])).toEqual([[[0,0],[16,0]],[[32,0],[64,0]]]);
  expect(uncoveredRoad([0,0],[64,0],[[[-2,.1],[80,.2]]])).toEqual([]);
});

it("clips a wide regional road shifted beside a starter path or crossing starter building lots",()=>{
  // Regional stone road (hw=2.5) at y=-4 runs alongside starter path (hw=1.0) at y=-6 over x=-24..24.
  const spans=uncoveredRoad([64,-4],[-64,-4],[[[-24,-6],[24,-6]]],{roadHw:2.5,localHws:[1]});
  expect(spans).toHaveLength(2);
  expect(spans[0][0][0]).toBeCloseTo(64);
  expect(spans[0][1][0]).toBeCloseTo(24);
  expect(spans[1][0][0]).toBeCloseTo(-24);
  expect(spans[1][1][0]).toBeCloseTo(-64);
  // A building lot right in the path clips only the overlap inside roadHw of its edges.
  const house:Pt[]=[[10,-2],[20,-2],[20,8],[10,8]];
  const lotSpans=uncoveredRoad([0,0],[40,0],[],{lots:[house],roadHw:2.5});
  expect(lotSpans).toHaveLength(2);
  expect(lotSpans[0][1][0]).toBeLessThanOrEqual(8);
  expect(lotSpans[1][0][0]).toBeGreaterThanOrEqual(22);
});

it("restores the complete V5 road to a player entrance, signs it with the player name, and rejects the camp centre masquerading as its gate",()=>{
 const home=town("home",["Camp","Camp"],[300,0]),remote=town("remote",["Remote","Remote"],[4000,0]);
 const l=line(home,remote,[[300,0],[1000,0],[4000,0]]);
 const r:Region={neighbors:[remote],homeTerminal:home.id,homeAccess:pos(300,0),origin:pos(0,0),worldScenes:[],links:[l]};
 const p=planRoadside(r,f,"River Town");
 expect(p.nearbyRoads(350,0,100).length).toBeGreaterThan(0);
 expect(p.posts).toHaveLength(2);
 expect(p.posts.every(post=>post.arrows.some(a=>a.id==="home"&&a.name[0]==="River Town"&&a.name[1]==="River Town"))).toBe(true);
 expect(planRoadside({...r,homeAccess:undefined},f).nearbyRoads(350,0,100)).toEqual([]);
 expect(planRoadside({...r,homeTerminal:undefined},f).posts).toEqual([]);
});

it("does not put a junction or sign on a coincident bridge-interior vertex",()=>{
 const a=town("a",["A","A"],[-1200,0]),b=town("b",["B","B"],[1200,0]),c=town("c",["C","C"],[0,-1000]),d=town("d",["D","D"],[0,1000]);
 const l=line(a,b,[[-1200,0],[-20,0]]);
 l.sections.push({bridge:true,points:[pos(-20,0),pos(0,0),pos(20,0)]},{bridge:false,points:[pos(20,0),pos(1200,0)]});
 const p=planRoadside({neighbors:[a,b,c,d],worldScenes:[],links:[l,line(c,d,[[0,-1000],[0,0],[0,1000]])]},f);
 expect(p.posts.every(x=>!x.junction)).toBe(true);
 expect(p.nearbyRoads(0,0,50).filter(x=>x.bridge)).toHaveLength(1);
});

it("finds roads across large view radii without dropping far ends of a visible corridor",()=>{
 const a=town("a",["A","A"],[-8000,0]),b=town("b",["B","B"],[8000,0]);
 const p=planRoadside({neighbors:[a,b],links:[line(a,b,[[-8000,0],[8000,0]])]},f);
 const found=p.nearbyRoads(0,0,7500);
 expect(found.length).toBeGreaterThan(200);
 expect(Math.max(...found.map(r=>Math.abs(r.line[0][0])))).toBeGreaterThan(7000);
});
