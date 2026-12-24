import {describe,it,expect} from "vitest";
import {makeWorld,includeIndependentCommunities} from "./worldSeed";
import {distanceKm} from "./canon/earth";
import {makeFrame} from "../world/frame";
import {validMappedAggregateProof,verifiedMappedAggregateProof,availableMappedAggregateProof,VERIFIED_MAPPED_AGGREGATE_PROOFS} from "./aggregateMappedProof";
import {drySegmentLabor,validRepairPlan,verifiedRepairPlan,type AggregateRepairPlan,type DrySegmentSurvey} from "./aggregateRepairPlan";
import type {LngLat} from "./worldTypes";

const w=includeIndependentCommunities(makeWorld()),a="community.lakes.01",b="settlement.lakes.01",start=w.settlements[a].lngLat,end=w.settlements[b].lngLat;
const frame=makeFrame(start[1],start[0]);
const routeDistance=(sections:{points:LngLat[]}[])=>Math.ceil(sections.reduce((sum,s)=>sum+s.points.slice(1).reduce((n,p,i)=>n+distanceKm(p,s.points[i])*1000,0),0));
const source={map:"OpenStreetMap" as const,hydrology:"OpenFreeMap" as const,dem:"Terrarium" as const,observedAt:"2026-12-24T17:00:00Z"};

const measured=VERIFIED_MAPPED_AGGREGATE_PROOFS[0];
describe("independently approved aggregate-only proof",()=>{
  it("admits exactly the actual Lakes mapped route, with every original source edge and whole deck",()=>{
    expect(VERIFIED_MAPPED_AGGREGATE_PROOFS).toHaveLength(1);
    expect(measured).toMatchObject({a,b,metres:55546,aggregateOnly:true,open:true});
    expect(validMappedAggregateProof(w,measured)).toBe(true);
    expect(verifiedMappedAggregateProof(w,structuredClone(measured))).toBe(true);
    expect(availableMappedAggregateProof(w,measured)).toBe(true);
    expect(measured.link.sections.filter(s=>s.kind==="mapped-river")).toHaveLength(4);
    expect(measured.link.sections.filter(s=>s.kind==="official-dry-overpass")).toHaveLength(1);
    expect(measured.link.sections.filter(s=>s.kind==="mapped-ground").reduce((n,s)=>n+s.sourceEdges.length,0)).toBe(1004);
    expect(Object.isFrozen(measured.link.sections[0].points[0])).toBe(true);
  });
  it("unreviewed or tampered-but-structural historical input cannot activate",()=>{
    const p=structuredClone(measured);
    p.source.observedAt="2026-12-24T17:00:00Z";
    expect(validMappedAggregateProof(w,p)).toBe(true);
    expect(verifiedMappedAggregateProof(w,p)).toBe(false);
    expect(availableMappedAggregateProof(w,p)).toBe(false);
    const h=structuredClone(measured);
    h.source.rawSourceHashes[0].sha256="0".repeat(64);
    expect(validMappedAggregateProof(w,h)).toBe(true);
    expect(verifiedMappedAggregateProof(w,h)).toBe(false);
  });
  it("fails closed on broken source topology, hydro, grade separation, unknown source/status or tampered metres",()=>{
    const p=measured;
    expect(validMappedAggregateProof(w,{...p,metres:p.metres+1})).toBe(false);
    expect(validMappedAggregateProof(w,{...p,aggregateOnly:false})).toBe(false);
    const i=p.link.sections.findIndex(s=>s.kind==="official-dry-overpass"),deck=p.link.sections[i];
    if(deck.kind!=="official-dry-overpass")throw Error("actual fixture broken");
    const variants=[
      {...deck,bridge:false},
      {...deck,hydroZ14:"river"},
      {...deck,layer:0},
      {...deck,topology:"shared-interior"},
      {...deck,banks:[{...deck.banks[0],land:"water"},deck.banks[1]]},
      {...deck,official:{...deck.official,openStatus:"K"}},
      {...deck,official:{...deck.official,clearanceM:0}},
      {...deck,official:{...deck.official,location:[0,0]}},
      {...deck,official:{...deck.official,sourceUrl:"https://example.com/nbi"}},
      {...deck,official:{...deck.official,lidar:{...deck.official.lidar,observations:[]}}},
      {...deck,deckMetres:200},
      {...deck,surveyMetres:181},
      {...deck,osmNodeIds:[deck.osmNodeIds[0],deck.osmNodeIds[0]]}
    ];
    for(const v of variants)expect(validMappedAggregateProof(w,{...p,link:{...p.link,sections:p.link.sections.map((s,j)=>j===i?v:s)}})).toBe(false);
    const bad=structuredClone(p);
    const ground=bad.link.sections.find(s=>s.kind==="mapped-ground")!;
    ground.sourceEdges[1].nodes[0]=42;
    expect(validMappedAggregateProof(w,bad)).toBe(false);
    const reused=structuredClone(p);
    const g=reused.link.sections.find(s=>s.kind==="mapped-ground")!;
    g.sourceEdges[1].nodes[1]=g.sourceEdges[0].nodes[0];g.sourceEdges[2].nodes[0]=g.sourceEdges[0].nodes[0];
    expect(validMappedAggregateProof(w,reused)).toBe(false);
    const fine=structuredClone(p);
    const f=fine.link.sections.find(s=>s.kind==="mapped-ground")!;
    Object.assign(f,{hydroZ14:"river"});
    expect(validMappedAggregateProof(w,fine)).toBe(false);
    const moved=structuredClone(w);moved.settlements[a].lngLat=[1,1];
    expect(validMappedAggregateProof(moved,p)).toBe(false);
  });
  it("retains historical certificate but closes transport as soon as either endpoint becomes detailed",()=>{
    for(const id of [a,b]){
      const local=structuredClone(w);
      Object.assign(local.settlements[id],{mode:"localRef",localRef:id});
      expect(verifiedMappedAggregateProof(local,measured)).toBe(true);
      expect(availableMappedAggregateProof(local,measured)).toBe(false);
    }
  });
});
function mockRepair():AggregateRepairPlan{
  const q=frame.toLngLat(10,0);
  const proof:DrySegmentSurvey={from:start,to:q,centre:["meadow","meadow","meadow","meadow","meadow"],elevations:[80,80,80,80,80],shoulders:Array(10).fill("meadow"),slopes:Array(15).fill(0),hydro:"fine-dry",topologicalClearance:"no-grade-separated-crossing"};
  const cost=drySegmentLabor(start,start,q,proof);if(cost===null)throw Error("test proof invalid");
  const sections:AggregateRepairPlan["link"]["sections"]=[{kind:"generated-dry",bridge:false,points:[start,q],osmWayId:5},{kind:"mapped-ground",bridge:false,points:[q,end],wayIds:[9],hydro:"mapped-dry",topology:"exact-source"}];
  return {kind:"surveyed-aggregate-repair-v1",id:"repair:"+a+":"+b+":5",a,b,metres:routeDistance(sections),link:{from:a,to:b,level:"path",sections},
    repair:{osmWayId:5,level:"path",lngLat:[start,q],origin:start,laborHours:[cost],materials:[],survey:[proof]},source:{...source,digest:"0".repeat(64)}};
}
describe("repair plans recompute normal path costs; grounded geometry alone never grants trusted construction",()=>{
  it("requires exact frozen topology, true dry sample dimensions, paid work hours and no invented path material",()=>{
    const p=mockRepair();expect(validRepairPlan(w,p)).toBe(true);expect(verifiedRepairPlan(w,p)).toBe(false);
    const x=structuredClone(p);x.repair.laborHours[0]=0.1;expect(validRepairPlan(w,x)).toBe(false);
    const y=structuredClone(p);y.repair.survey[0].shoulders[3]="water";expect(validRepairPlan(w,y)).toBe(false);
    const z=structuredClone(p);z.repair.survey[0].slopes[7]=40;expect(validRepairPlan(w,z)).toBe(false);
    const t=structuredClone(p);t.repair.lngLat[1]=frame.toLngLat(30,0);expect(validRepairPlan(w,t)).toBe(false);
    expect(validRepairPlan(w,{...p,repair:{...p.repair,materials:[{itemId:"raw.stone",q:1000}]}})).toBe(false);
  });
});
