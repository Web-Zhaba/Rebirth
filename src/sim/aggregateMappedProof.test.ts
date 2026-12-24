import {describe,it,expect} from "vitest";
import {makeWorld,includeIndependentCommunities} from "./worldSeed";
import {distanceKm} from "./canon/earth";
import {makeFrame} from "../world/frame";
import {validMappedAggregateProof,verifiedMappedAggregateProof,availableMappedAggregateProof,type ApprovedMappedAggregateCorridor} from "./aggregateMappedProof";
import {drySegmentLabor,validRepairPlan,verifiedRepairPlan,type AggregateRepairPlan,type DrySegmentSurvey} from "./aggregateRepairPlan";
import type {LngLat} from "./worldTypes";

const w=includeIndependentCommunities(makeWorld()),a="community.lakes.01",b="settlement.lakes.01",start=w.settlements[a].lngLat,end=w.settlements[b].lngLat;
const frame=makeFrame(start[1],start[0]),m0=frame.toLngLat(40,0),m1=frame.toLngLat(110,0),center=frame.toLngLat(75,0);
const routeDistance=(sections:{points:LngLat[]}[])=>Math.ceil(sections.reduce((sum,s)=>sum+s.points.slice(1).reduce((n,p,i)=>n+distanceKm(p,s.points[i])*1000,0),0));
const source={map:"OpenStreetMap" as const,hydrology:"OpenFreeMap" as const,dem:"Terrarium" as const,observedAt:"2026-12-24T17:00:00Z"};
// Synthetic contract shape ONLY: this is not observed geography, and the production registry must reject it.
function mockMapped():ApprovedMappedAggregateCorridor{
  const length=distanceKm(m0,m1)*1000;
  const sections:ApprovedMappedAggregateCorridor["link"]["sections"]=[
    {kind:"mapped-ground",bridge:false,points:[start,m0],hydro:"mapped-dry",topology:"exact-source"},
    {kind:"official-dry-overpass",bridge:true,points:[m0,m1],osmWayId:10,osmNodeIds:[20,21],layer:1,hydroZ12:"land",hydroZ14:"land",topology:"private-interior",
      deckMetres:length,official:{nbiId:"000000000000010",inventoryYear:2024,inspection:"2024-07",openStatus:"A",clearanceM:5,lengthM:length,widthM:10,location:center,carries:"Test",crosses:"Test",sourceUrl:"https://www.fhwa.dot.gov/bridge/nbi/"}},
    {kind:"mapped-ground",bridge:false,points:[m1,end],hydro:"mapped-dry",topology:"exact-source"}
  ];
  return {kind:"official-mapped-aggregate-v1",aggregateOnly:true,open:true,id:"mapped-aggregate:"+a+":"+b,a,b,metres:routeDistance(sections),link:{from:a,to:b,level:"dirt",sections},source:{...source,rawSourceHashes:[{name:"synthetic",sha256:"0".repeat(64)}]}};
}
describe("independently approved aggregate-only proof",()=>{
  it("tests shape independently of production trust; unreviewed route cannot activate",()=>{
    const p=mockMapped();expect(validMappedAggregateProof(w,p)).toBe(true);
    expect(verifiedMappedAggregateProof(w,p)).toBe(false);expect(availableMappedAggregateProof(w,p)).toBe(false);
  });
  it("fails closed on forged topology, grade separation, unknown source/status or tampered metres",()=>{
    const p=mockMapped();
    expect(validMappedAggregateProof(w,{...p,metres:p.metres+1})).toBe(false);
    expect(validMappedAggregateProof(w,{...p,aggregateOnly:false})).toBe(false);
    const deck=p.link.sections[1];if(deck.kind!=="official-dry-overpass")throw Error("test fixture broken");
    const variants=[
      {...deck,bridge:false},
      {...deck,hydroZ14:"river"},
      {...deck,layer:0},
      {...deck,topology:"shared-interior"},
      {...deck,official:{...deck.official,openStatus:"K"}},
      {...deck,official:{...deck.official,clearanceM:0}},
      {...deck,official:{...deck.official,location:[0,0]}},
      {...deck,official:{...deck.official,sourceUrl:"https://example.com/nbi"}},
      {...deck,deckMetres:200},
      {...deck,osmNodeIds:[20,20]}
    ];
    for(const v of variants)expect(validMappedAggregateProof(w,{...p,link:{...p.link,sections:[p.link.sections[0],v,p.link.sections[2]]}})).toBe(false);
    const moved=structuredClone(w);moved.settlements[a].lngLat=[1,1];expect(validMappedAggregateProof(moved,p)).toBe(false);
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
