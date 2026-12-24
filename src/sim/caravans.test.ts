// @ts-expect-error Optional Node-only evidence; never bundled or used by the game.
import {mkdirSync,writeFileSync} from "node:fs";
declare const process:{env:Record<string,string|undefined>};
import {beforeAll,describe,expect,it} from "vitest";
import geo from "../../dev/caravan-canada.json";
import {makeFrame} from "../world/frame";
import {advanceCaravans,dispatchDay,recallCaravan} from "./caravans";
import {caravanProgress,CARAVAN_SPEED,HOME,pathLength,readCaravans,type Caravan} from "./caravanTypes";
import {STOCK_KEYS} from "./goods";
import {buildNeighborLocal} from "./neighborLocal";
import {startNeighborEconomy, type Specialty} from "./neighborEconomy";
import type {Neighbor,Region} from "./region";
import {regionView} from "./regionView";
import {savedRegion} from "./saveMigrations";
import {Ledger,withStock} from "./storage";
import type {SimState} from "./types";
import {makeWildland,WILD_SIDE} from "./wildland";
import {applyCmd} from "./commands";
import {Handler} from "./handler";
import type {SaveV4} from "./types";
import {pinnedCorridor,sameAlignment} from "./caravanCorridor";
import {marketGateRoutes,shipmentPath} from "./tradeRoutes";
import {clearNeighborBarter} from "./neighborBarter";

const DAY=1080;
let r:Region, home:SimState;
beforeAll(async()=>{
  const geometry=geo as unknown as Region;
  const neighbors=await Promise.all(geometry.neighbors.map(async(site,i)=>{
    const n={...site,population:28}; // controlled stocks and crews on the original gate coordinates
    const economy=startNeighborEconomy(n,(["farm","timber","crafts"] as Specialty[])[i]);
    const local=(await buildNeighborLocal({...n,economy},async()=>({land:"forest",slope:0,elevation:200}),undefined,{
      gameMinutes:DAY,weather:{lng:n.lng,lat:n.lat,elev:200,biome:"broadleaf",seed:8590,phase:0},
      wildland:makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true)}))!;
    return {...n,local,economy:{...economy,stock:local.stock}} satisfies Neighbor;
  }));
  r={...geometry,neighbors};home={...neighbors[1].local,gameMinutes:DAY};
});
function book(s:SimState,region:Region):SimState{const l=new Ledger(s);const rr=dispatchDay(s,region,l);return {...s,stock:l.stock,stores:l.stores,region:rr};}
const totals=(s:SimState)=>STOCK_KEYS.map(g=>s.stock[g]+s.region!.neighbors.reduce((sum,n)=>sum+n.economy!.stock[g],0)+
  (s.region!.caravans??[]).reduce((sum,c)=>sum+(c.get===g?c.got:c.give===g?c.gave:0),0));
const equal=(a:number[],b:number[])=>a.forEach((v,i)=>expect(v).toBeCloseTo(b[i],7));
const step=(s:SimState,now:number)=>advanceCaravans({...s,gameMinutes:now},s.gameMinutes);
const player=()=>{
  const n=r.neighbors[0], land=r.links![1].sections.find(s=>!s.bridge&&s.points.length>2)!;
  const origin=land.points[Math.floor(land.points.length/2)]; // isolated QA player founded at a surveyed dry road vertex
  return book({...home,levers:{...home.levers,trade:[{partnerId:n.id,give:"logs",get:"food",keep:0}]}},{...r,origin});
};
describe("physical two-way shipments across the surveyed Canadian network",()=>{
 it("takes both actual lots, follows the real bridge, does not mint or credit on departure, then settles once",()=>{
    const s=book(home,r),c=s.region!.caravans![0];
    expect(c.from).not.toBe(HOME);expect(s.region!.barter!.receipts).toHaveLength(0);
    equal(totals(s),totals({...home,region:r}));
    const index=r.neighbors.findIndex(n=>n.id===c.from),old=r.neighbors[index],after=s.region!.neighbors[index];
    expect(after.local!.stock[c.get]).toBeLessThanOrEqual(old.local!.stock[c.get]);
    expect(after.local!.stock[c.give]).toBeLessThanOrEqual(old.local!.stock[c.give]-c.gave+1e-8);
    const frame=makeFrame(r.origin![1],r.origin![0]);
    const bridges=r.links!.flatMap(l=>l.sections.filter(q=>q.bridge));
    expect(bridges).toHaveLength(2);
    expect(s.region!.caravans!.some(job=>bridges.some(q=>q.points.every(p=>job.path.some(v=>{
      const xy=frame.toLocal(...p);return Math.hypot(v[0]-xy[0],v[1]-xy[1])<.001;
    }))))).toBe(true);
    const end=step(s,DAY+1000);
    expect(end.region!.caravans).toBeUndefined();expect(end.region!.caravanLog!.every(e=>!e.returned)).toBe(true);
    equal(totals(end),totals(s));expect(step(end,DAY+2000).region).toBe(end.region);
 });
 it("saves exact travel progress, parks at the broken road and resumes without advancing during the closure",()=>{
    let s=book(home,r);
    const c=s.region!.caravans![0];s=step(s,DAY+30);
    expect(caravanProgress(c,s.gameMinutes)).toBeGreaterThan(0);
    const restored={...s,region:savedRegion(JSON.parse(JSON.stringify(s.region)))!};
    expect(restored.region.caravans).toEqual(s.region!.caravans);
    expect(step(restored,DAY+1000).region?.caravanLog).toEqual(step(s,DAY+1000).region?.caravanLog);
    let stopped=step({...restored,region:{...restored.region,links:[]}},DAY+40);
    expect(stopped.region!.caravans!.every(j=>j.status==="blocked")).toBe(true);
    const t=caravanProgress(stopped.region!.caravans![0],stopped.gameMinutes);stopped=step(stopped,DAY+300);
    expect(caravanProgress(stopped.region!.caravans![0],stopped.gameMinutes)).toBe(t);
    const resumed=step({...stopped,region:{...stopped.region!,links:r.links}},DAY+310);
    expect(resumed.region!.caravans![0].status).toBe("outbound");
    equal(totals(step(resumed,DAY+1600)),totals(s));
 });
 it("exposes player cargo on the same road, rejects a second withdrawal and recall of foreign shipments",()=>{
    const s=player(),jobs=s.region!.caravans!,c=jobs.find(j=>j.from===HOME)!;expect(c).toBeDefined();
    if(process.env.REBIRTH_CARAVAN_EVIDENCE==="1"){
      mkdirSync("evidence",{recursive:true});
      const now=1800000000000, origin=s.region!.origin!,arrivals=step(s,DAY+2000);
      writeFileSync("evidence/caravan-player-canada.json",JSON.stringify({version:4,city:{name:"Caravan QA",lng:origin[0],lat:origin[1],foundedAt:now},sim:{...s,realTime:now}}));
      writeFileSync("evidence/caravan-canada-result.json",JSON.stringify({source:"30-series QA Canadian road survey; seeded stocks and crews",origin,minute:DAY,
        links:r.links?.map(l=>({from:l.from,to:l.to,bridges:l.sections.filter(s=>s.bridge).length})),
        departures:jobs.map(({path,...j})=>({...j,vertices:path.length})),arrivals:arrivals.region?.caravanLog,
        baseline:totals({...home,region:r}),inTransit:totals(s),onArrival:totals(arrivals)},null,2));
    }
    expect(s.stock[c.give]).toBeCloseTo(home.stock[c.give]-c.gave);expect(s.stock[c.get]).toBeCloseTo(home.stock[c.get]);
    expect(book(s,s.region!).region).toBe(s.region);
    const next=step(s,DAY+0.25),p=caravanProgress(c,next.gameMinutes);
    const v=applyCmd(next,{type:"recallCaravan",id:c.id},undefined);expect(v.ok).toBe(true);
    if(!v.ok)return;
    const recalled=v.sim.region!.caravans!.find(j=>j.id===c.id)!;
    expect(caravanProgress(recalled,next.gameMinutes)).toBeCloseTo(p);
    expect(recallCaravan(v.sim,c.id)).toBeUndefined();
    expect(recallCaravan(next,jobs.find(j=>j.from!==HOME)!.id)).toBeUndefined();
    const returned=step(v.sim,DAY+2000);expect(returned.stock).toEqual(home.stock);
    expect(returned.region!.caravanLog!.find(e=>e.id===c.id)?.returned).toBe(true);
    const delivered=step(s,DAY+2000);
    expect(delivered.stock[c.get]).toBeCloseTo(home.stock[c.get]+c.got);
    expect(delivered.stock[c.give]).toBeCloseTo(home.stock[c.give]-c.gave);
    expect(regionView(next.region!,next.gameMinutes).caravans).toBe(next.region!.caravans);
    expect(regionView(v.sim.region!,next.gameMinutes).caravans).toBe(v.sim.region!.caravans);
 });
 it("preserves paused game time, changes speed and restarts the actual worker from its in-flight save without a double delivery",async()=>{
    const now=1800000000000, booked=book(home,r), city={name:"Caravan QA",lng:r.origin![0],lat:r.origin![1],foundedAt:now};
    let stored:SaveV4={version:4,city,sim:{...booked,realTime:now}};
    const make=()=>new Handler({get:async()=>structuredClone(stored),put:async v=>{stored=structuredClone(v)},clear:async()=>{}},()=>{},async()=>({land:"forest",slope:0,elevation:200}),async()=>200);
    const h=make();await h.handle({t:"load",now,legacy:null});await h.handle({t:"speed",speed:4,now});
    for(let ms=250;ms<=1000;ms+=250)h.tick(now+ms);
    await h.handle({t:"speed",speed:0,now:now+1000});await h.handle({t:"flush"});await h.idle();
    const checkpoint=structuredClone(stored), c=stored.sim.region!.caravans![0];
    const frac=caravanProgress(c,stored.sim.gameMinutes);expect(frac).toBeGreaterThan(0);expect(frac).toBeLessThan(1);
    h.tick(now+31000);await h.handle({t:"flush"});await h.idle();expect(stored.sim.gameMinutes).toBe(checkpoint.sim.gameMinutes);
    const run=async(speed:1|4)=>{
      stored=structuredClone(checkpoint);const replay=make(),base=checkpoint.sim.realTime;
      await replay.handle({t:"load",now:base,legacy:null});await replay.handle({t:"speed",speed,now:base});
      expect(replay["save"]!.sim.region?.caravans).toEqual(checkpoint.sim.region?.caravans);
      const cap=80000/speed;
      for(let ms=250;ms<=cap;ms+=250)replay.tick(base+ms);
      await replay.handle({t:"speed",speed:0,now:base+cap});await replay.handle({t:"flush"});await replay.idle();
      return structuredClone(stored);
    };
    const slow=await run(1),fast=await run(4);
    expect(fast.sim.gameMinutes).toBe(slow.sim.gameMinutes);
    expect(fast.sim.region!.caravanLog).toEqual(slow.sim.region!.caravanLog);
    expect(fast.sim.region!.caravanLog!.filter(e=>e.id===c.id)).toHaveLength(1);
    expect(fast.sim.region!.neighbors.map(n=>n.local!.stock)).toEqual(slow.sim.region!.neighbors.map(n=>n.local!.stock));
 });
 it("suspends a missing town without losing its claims and returns both lots when a market closes",()=>{
    const s=book(home,r),c=s.region!.caravans![0], mid=step(s,DAY+20);
    const gone=step({...mid,region:{...mid.region!,neighbors:mid.region!.neighbors.filter(n=>n.id!==c.to)}},DAY+30);
    expect(gone.region!.caravans!.find(j=>j.id===c.id)?.status).toBe("blocked");
    const restored=step({...gone,region:{...gone.region!,neighbors:mid.region!.neighbors}},DAY+1100);
    expect(restored.region!.caravanLog!.find(j=>j.id===c.id)?.returned).toBe(true);
    equal(totals(restored),totals(s));
    const broken=mid.region!.neighbors.map(n=>{if(n.id!==c.to)return n;const l=n.local!,buildings={...l.buildings};delete buildings[c.toMarket];return {...n,local:{...l,buildings}};});
    const back=step({...mid,region:{...mid.region!,neighbors:broken}},DAY+1100);
    expect(back.region!.caravanLog!.find(j=>j.id===c.id)?.returned).toBe(true);
    equal(totals(back),totals(s));
 });
 it("does not mistake an added shortcut for removal of a booked route",()=>{
    const s=book(home,r), c=s.region!.caravans!.find(j=>j.metres>1000)!;
    const a=r.neighbors.find(n=>n.id===c.from)!,b=r.neighbors.find(n=>n.id===c.to)!;
    const straight={from:c.from,to:c.to,level:"stone" as const,sections:[{bridge:false,points:[[a.lng,a.lat],[b.lng,b.lat]] as [number,number][]}]};
    const region={...s.region!,links:[...s.region!.links!,straight]};
    const constrained=shipmentPath(region,c.from,c.to,s,c.fromMarket,c.toMarket,c.path,pinnedCorridor(c.path));
    expect(constrained && sameAlignment(constrained,c.path)).toBe(true);
    expect(step({...s,region},DAY+10).region!.caravans!.find(j=>j.id===c.id)?.status).toBe("outbound");
 });
 it("parks full loads when receiving storage fills; both are credited together only when space returns",()=>{
   const s=player(),c=s.region!.caravans!.find(j=>j.from===HOME)!;
   const full=new Ledger(s),limit=full.roomFor(c.get);full.put(c.get,limit,[0,0]);
   const waiting=step({...s,stock:full.stock,stores:full.stores},DAY+2000),job=waiting.region!.caravans!.find(j=>j.id===c.id)!;
   expect(job.status).toBe("unloading");expect(waiting.region!.caravanLog?.some(e=>e.id===c.id)).not.toBe(true);
   const capacity=withStock(waiting,{...waiting.stock,[c.get]:waiting.stock[c.get]-limit});
   const delivered=step(capacity,DAY+2010);
   expect(delivered.region!.caravanLog!.filter(e=>e.id===c.id)).toHaveLength(1);
   expect(delivered.stock[c.get]).toBeCloseTo(capacity.stock[c.get]+c.got);
   const bad={...c,id:c.id,gave:-1};
   expect(readCaravans([bad])).toBeUndefined();expect(readCaravans([c,c])).toHaveLength(1);
 });
});

// Opt-in reproducible evidence, outside pass/fail timing thresholds. No user save or network.
it("bounds the event scheduler independently of resident population",()=>{
  if(process.env.REBIRTH_CARAVAN_BENCH!=="1")return;
  const f=makeFrame(56,42),count=12;
  const neighbors=Array.from({length:count},(_,i)=>{const [lng,lat]=f.toLngLat(i*2200,0);return {...r.neighbors[i%3],id:"bench-"+i,lng,lat};});
  const region:Region={origin:[42,56],neighbors,links:neighbors.slice(1).map((n,i)=>({from:neighbors[i].id,to:n.id,level:"dirt",sections:[
    {bridge:false,points:[[neighbors[i].lng,neighbors[i].lat],[n.lng,n.lat]]}]}))};
  const fleet:Caravan[]=[];
  for(let i=0;i<count;i++)for(let j=i+1;j<count&&fleet.length<64;j++){
    const a=neighbors[i],b=neighbors[j],fromMarket=marketGateRoutes(a.local!)[0].market,toMarket=marketGateRoutes(b.local!)[0].market;
    const path=shipmentPath(region,a.id,b.id,home,fromMarket,toMarket)!;
    fleet.push({id:"1:"+a.id+":"+b.id,from:a.id,to:b.id,fromMarket,toMarket,give:"logs",get:"food",gave:1,got:1,
      path,metres:pathLength(path),speed:CARAVAN_SPEED,status:"outbound",progress:0,started:DAY,departed:DAY,returning:false});
  }
  expect(fleet).toHaveLength(64);
  const measure=(fn:()=>unknown,calls:number)=>{
    for(let i=0;i<Math.min(calls,200);i++)fn();
    const samples=[];
    for(let j=0;j<21;j++){const t=performance.now();for(let i=0;i<calls;i++)fn();samples.push((performance.now()-t)/calls);}
    samples.sort((a,b)=>a-b);return {p50ms:samples[10],p95ms:samples[19],batches:samples.length,callsPerBatch:calls};
  };
  const workloads=[0,1,16,64].map(active=>{
    const jobs=fleet.slice(0,active), world={...home,gameMinutes:DAY+10,region:{...region,caravans:jobs}};
    expect(advanceCaravans(world,DAY)).toBe(world); // no mutation or per-frame snapshots
    return {active,vertices:jobs.reduce((v,c)=>v+c.path.length,0),saveBytes:new TextEncoder().encode(JSON.stringify(jobs)).length,
      sameTopologyTick:measure(()=>advanceCaravans(world,DAY),500)};
  });
  const clearing={baselineInstantPreview:measure(()=>clearNeighborBarter(r,1),30),physicalDispatch:measure(()=>book(home,r),30)};
  mkdirSync("evidence",{recursive:true});writeFileSync("evidence/caravan-benchmark.json",JSON.stringify({
    experiment:"Isolated worker scheduler only, not rendering or game FPS. Median and 95th percentile of per-call batch means; 12 towns and 336 seeded residents; no per-resident ticking by this feature.",
    clearingContext:"Same three market towns from Canada; topology warmed; physical dispatch includes game ledger creation, more than the baseline.",
    workloads,clearing},null,2));
});
