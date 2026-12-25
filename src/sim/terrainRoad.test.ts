import {describe,it,expect,vi} from "vitest";
import {makeFrame} from "../world/frame";
import type {Point} from "../world/regionalTiles";
import {fillRegionalGaps,keepRegionalLinks} from "./regionTerrainLinks";
import type {Neighbor,RegionalLink} from "./region";
import {planTerrainRoad,type Crossing,type Sample} from "./terrainRoad";
import {neighborReach} from "./tradeRoutes";
import {savedRegion} from "./saveMigrations";

const land:Crossing=()=>({kind:"land"}),flat:Sample=async()=>({elevation:10,slope:0});
const wet=(x0:number,x1:number,y0:number,y1:number):Crossing=>(a,b)=>{
 // Segment vs a closed axis-aligned rectangle; tangency is not evidence of a dry bank.
 let lo=0,hi=1;
 for(const [k,min,max] of [[0,x0,x1],[1,y0,y1]]){
  const dx=b[k]-a[k];
  if(!dx){if(a[k]<min||a[k]>max)return {kind:"land"};continue;}
  const t=(min-a[k])/dx,u=(max-a[k])/dx;
  lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u));
 }
 return {kind:lo<=hi?"blocked":"land"};
};
const distance=(p:Point,q:Point)=>Math.hypot(p[0]-q[0],p[1]-q[1]);
const start:Point=[0,0],end:Point=[8000,0];
const ridge=(x:number,y:number)=>350*Math.exp(-((x-4000)**2)/640000)*Math.max(0,1-Math.max(0,y)/1500);
const hill:Sample=async([x,y])=>({elevation:ridge(x,y),slope:Math.atan(Math.hypot((ridge(x+1,y)-ridge(x-1,y))/2,(ridge(x,y+1)-ridge(x,y-1))/2))*180/Math.PI});
describe("new regional terrain corridors",()=>{
 it("takes the gentler pass rather than a shorter climb; repeats with the exact same geometry",async()=>{
  let requests=0;
  const s:Sample=async p=>{requests++;return hill(p);};
  const out=await planTerrainRoad(start,end,"dirt",s,land,async()=>land);
  expect(out).toBeDefined();const pts=out![0].points;
  expect(pts[0]).toEqual(start);expect(pts.at(-1)).toEqual(end);
  expect(Math.max(...pts.map(p=>p[1]))).toBeGreaterThan(900);
  expect(Math.max(...pts.map(p=>ridge(...p)))).toBeLessThan(160);
  expect(pts.reduce((sum,p,i)=>i?sum+distance(p,pts[i-1]):sum,0)).toBeLessThan(10000);
  expect(requests).toBeLessThanOrEqual(4600);expect(await planTerrainRoad(start,end,"dirt",hill,land,async()=>land)).toEqual(out);
 });
 it("fine water invalidates a tempting shortcut; even rounded curves stay outside the lake",async()=>{
  const lake=wet(2800,4700,-650,650);
  const runs=await planTerrainRoad(start,end,"path",flat,land,async()=>lake);
  expect(runs).toHaveLength(1);
  expect(runs![0].points.some(p=>Math.abs(p[1])>=800)).toBe(true);
  for(const s of runs!)for(let i=1;i<s.points.length;i++)expect(lake(s.points[i-1],s.points[i],"path").kind).toBe("land");
  expect(await planTerrainRoad(start,end,"path",flat,land,async()=>wet(2800,4700,-100000,100000))).toBeUndefined();
 });
 it("splits bridge sections exactly at verified banks; never uses a lost fine tile",async()=>{
  const river:Crossing=(a,b)=>{
   const x=3850;
   if((a[0]-x)*(b[0]-x)>=0)return {kind:"land"};
   const at=(u:number):Point=>[u,a[1]+(b[1]-a[1])*(u-a[0])/(b[0]-a[0])];
   return {kind:"bridge",entry:at(x-10),exit:at(x+10)};
  };
  const out=await planTerrainRoad(start,end,"stone",flat,land,async()=>river);
  expect(out!.map(s=>s.bridge)).toEqual([false,true,false]);
  expect(out![1].points).toEqual([[3840,0],[3860,0]]);
  expect(out![0].points.at(-1)).toEqual(out![1].points[0]);expect(out![1].points.at(-1)).toEqual(out![2].points[0]);
  expect(await planTerrainRoad(start,end,"dirt",flat,land,async()=>{throw Error("tile missing");})).toBeUndefined();
 });
 it("skips missing DEM, over-budget lengths and obstructed player lots",async()=>{
  expect(await planTerrainRoad(start,end,"dirt",async()=>{throw Error("DEM missing")},land,async()=>land)).toBeUndefined();
  expect(await planTerrainRoad(start,[25000,0],"dirt",()=>{throw Error("not called")},land,async()=>land)).toBeUndefined();
  const field=wet(2400,4800,-800,500);
  const runs=await planTerrainRoad(start,end,"stone",flat,land,async()=>land,(a,b,l)=>field(a,b,l).kind==="blocked");
  expect(runs).toBeDefined();for(const s of runs!)for(let i=1;i<s.points.length;i++)expect(field(s.points[i-1],s.points[i],"stone").kind).toBe("land");
 });
 it("drops the entire extra survey on timeout, and starts no more queued work after a slow DEM returns",async()=>{
  vi.useFakeTimers();
  try{
   const origin={lng:0,lat:0,foundedAt:1},f=makeFrame(0,0);
   const ns:Neighbor[]=[5,14].map(i=>({id:String(i),name:["T","T"],lng:f.toLngLat(i*1000,0)[0],lat:0,population:300,form:"monarchy"}));
   let resolve!:()=>void,count=0;
   const pending=new Promise<void>(r=>{resolve=r;});
   const known:RegionalLink[]=[];
   const result=fillRegionalGaps(origin,ns,known,{dry:()=>true,crossing:land,refineCrossing:async()=>land},async()=>{count++;await pending;return {elevation:10,slope:0};},()=>false);
   await vi.advanceTimersByTimeAsync(6100);expect(await result).toBe(known);expect(count).toBe(2);
   resolve();await vi.runAllTimersAsync();expect(count).toBe(2);
  }finally{vi.useRealTimers();}
 });
 it("V5 retains all immediately certified mapped links during a slow approach",async()=>{
  vi.useFakeTimers();
  try{
   const origin={lng:0,lat:0,foundedAt:1},f=makeFrame(0,0);
   const ns:Neighbor[]=[1,2,3,4,5,6].map(i=>({id:String(i),name:["T","T"],lng:f.toLngLat(i*1000,0)[0],lat:0,population:300,form:"monarchy"}));
   const link=(i:number,j:number):RegionalLink=>({from:String(i),to:String(j),level:"path",sections:[{bridge:false,points:[f.toLngLat(i*1000,0),f.toLngLat(j*1000,0)]}]});
   const first=link(1,2),last=link(5,6),wait=link(3,4);
   let resolve!:()=>void;
   const pending=new Promise<void>(r=>{resolve=r;});
   const result=fillRegionalGaps(origin,ns,[first,{...wait,pendingGround:[[[3000,0],[3100,0]]]},last],
    {dry:()=>true,crossing:land,refineCrossing:async()=>land},async()=>{await pending;return {elevation:10,slope:0};},()=>false,false,undefined,[],10000,true);
   await vi.advanceTimersByTimeAsync(10100);
   expect(await result).toEqual([first,last]);
   resolve();await vi.runAllTimersAsync();
  }finally{vi.useRealTimers();}
 });
 it("V5 keeps its certified first complete road when the next survey times out",async()=>{
  vi.useFakeTimers();
  try{
   const origin={lng:0,lat:0,foundedAt:1},f=makeFrame(0,0);
   const ns:Neighbor[]=[5,10,19].map(i=>({id:String(i),name:["T","T"],lng:f.toLngLat(i*1000,0)[0],lat:0,population:300,form:"monarchy"}));
   let resolve!:()=>void;
   const pending=new Promise<void>(r=>{resolve=r;});
   const known:RegionalLink[]=[];
   const result=fillRegionalGaps(origin,ns,known,{dry:()=>true,crossing:land,refineCrossing:async()=>land},async p=>{
    if(p[0]>16000)await pending;
    return {elevation:10,slope:0};
   },()=>false,true,undefined,[],10000,true);
   await vi.advanceTimersByTimeAsync(10100);
   const roads=await result;
   expect(roads).toHaveLength(1);
   expect(roads[0]).toMatchObject({from:"10",to:"5",source:"generated"});
   const region={neighbors:ns,origin:[0,0] as [number,number],links:roads};
   expect(neighborReach(region)("5").has("10")).toBe(true);
   expect(neighborReach(region)("5").has("19")).toBe(false);
   resolve();await vi.runAllTimersAsync();expect(roads).toHaveLength(1);
  }finally{vi.useRealTimers();}
 });
 it("preserves mapped and saved links, produces working trade geometry between exact gates across the date line",async()=>{
  const origin={lng:179.98,lat:53,foundedAt:1},f=makeFrame(origin.lat,origin.lng);
  const site=(id:string,q:Point):Neighbor=>{const [lon,lat]=f.toLngLat(...q);return {id,name:[id,id],lng:((lon+540)%360)-180,lat,population:240,form:"republic"};};
  const a=site("a",[-7000,0]),b=site("b",start),c=site("c",end);
  const ab:RegionalLink={from:"a",to:"b",level:"path",sections:[{bridge:false,points:[[a.lng,a.lat],[b.lng,b.lat]]}]};
  const data={dry:()=>true,crossing:land,refineCrossing:async()=>land};
  const result=await fillRegionalGaps(origin,[a,c,b],[ab],data,flat,()=>false);
  expect(result).toHaveLength(2); expect(result[0]).toBe(ab);expect(result[1]).toMatchObject({from:"b",to:"c",level:"stone",source:"generated"});
  const parsed=savedRegion({neighbors:[a,b,c],origin:[origin.lng,origin.lat],links:result},origin)!;
  expect(neighborReach(parsed)("a").get("c")!.metres).toBeCloseTo(15000,3);
  const again=await fillRegionalGaps(origin,[c,a,b],result,data,()=>{throw Error("no probes for established links")},()=>true);
  expect(again).toEqual(result);
  expect(keepRegionalLinks(result,[{...ab,level:"stone"}])).toEqual(result);
 });
});
