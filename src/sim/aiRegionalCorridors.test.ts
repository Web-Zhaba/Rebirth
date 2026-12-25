
import {describe,expect,it,vi} from "vitest";
import {makeFrame} from "../world/frame";
import type {MapRoad, Point} from "../world/regionalTiles";
import {buildRegionLinks,chooseMappedAlternatives,surveyMappedCandidates} from "./regionNetwork";
import {fillRegionalGaps} from "./regionTerrainLinks";
import type {Neighbor,RegionalLink} from "./region";
import type {Crossing,Sample} from "./terrainRoad";
import {neighborReach} from "./tradeRoutes";
import {savedRegion} from "./saveMigrations";

const origin={lng:37,lat:56,foundedAt:1},f=makeFrame(origin.lat,origin.lng);
const geo=(p:Point)=>f.toLngLat(...p);
const n=(id:string,p:Point):Neighbor=>{const [lng,lat]=geo(p);return {id,name:[id,id],lng,lat,population:100,form:"monarchy"};};
const way=(a:Point,b:Point,bridge=false):MapRoad=>({from:geo(a),to:geo(b),bridge});
const dry=()=>true,land:Crossing=()=>({kind:"land"}),flat:Sample=async()=>({elevation:10,slope:0});
const map={dry,crossing:land,refineCrossing:async()=>land};
const run=(link:RegionalLink)=>link.sections.flatMap(s=>s.points.map(p=>f.toLocal(...p)));
const length=(pts:Point[])=>pts.reduce((d,p,i)=>i?d+Math.hypot(p[0]-pts[i-1][0],p[1]-pts[i-1][1]):d,0);

describe("AI intersettlement roads prefer complete mapped corridors",()=>{
 it("requests real z14 corridors even if complete z12 has no roads",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0])],ways=[way([8000,0],[16000,0])];
  const refine=vi.fn(async()=>ways);
  const known=await surveyMappedCandidates(origin,ns,{ways:[],dry,complete:true,refineRoads:refine});
  expect(refine).toHaveBeenCalledOnce();expect(known.mapped).toHaveLength(1);
  expect(known.mapped[0]).not.toHaveProperty("pendingGround");
  expect(known.budgetMs).toBeLessThanOrEqual(6000);
  refine.mockClear();
  expect((await surveyMappedCandidates(origin,ns,{ways:[],dry,complete:false,refineRoads:refine})).mapped).toEqual([]);
  expect(refine).not.toHaveBeenCalled();
 });
 it("targets a single isolated place and combines zoom levels only at the identical real entrance",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("c",[23000,0])];
  const coarse=[way([8000,0],[16000,0])],fine=[way([16000,0],[23000,0])];
  const refine=vi.fn(async(pairs:readonly [Point,Point][])=>{
    expect(pairs.some(([a,b])=>Math.abs(a[0]-16000)<.01&&Math.abs(b[0]-23000)<.01)).toBe(true);
    return fine;
  });
  const result=await surveyMappedCandidates(origin,ns,{ways:coarse,dry,complete:true,refineRoads:refine});
  expect(refine).toHaveBeenCalledOnce();expect(result.mapped).toHaveLength(2);
  const certified=await fillRegionalGaps(origin,ns,result.mapped,map,flat,()=>false,false);
  expect(neighborReach({neighbors:ns,origin:[origin.lng,origin.lat],links:certified})("a").has("c")).toBe(true);
  const conflicting=buildRegionLinks(origin,ns,[way([16000,100],[23000,0])],dry);
  const initial=buildRegionLinks(origin,ns,coarse,dry);
  expect(chooseMappedAlternatives(origin,initial,conflicting)).toEqual(initial);
 });
 it("also searches between independent coarse components, not just unconnected places",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("c",[23000,0]),n("d",[30000,0])];
  const coarse=[way([8000,0],[16000,0]),way([23000,0],[30000,0])];
  const refine=vi.fn(async(pairs:readonly [Point,Point][])=>{
    expect(pairs.some(([a,b])=>Math.abs(a[0]-16000)<.01&&Math.abs(b[0]-23000)<.01)).toBe(true);
    return [way([16000,0],[23000,0])];
  });
  const result=await surveyMappedCandidates(origin,ns,{ways:coarse,dry,complete:true,refineRoads:refine});
  expect(result.mapped).toHaveLength(3);
  const links=await fillRegionalGaps(origin,ns,result.mapped,map,flat,()=>false,false);
  expect(neighborReach({neighbors:ns,origin:[origin.lng,origin.lat],links})("a").size).toBe(4);
 });
 it("may replace a smaller uncommitted coarse component with a richer whole detailed one",()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("c",[23000,0]),n("d",[30000,0])];
  const coarse=buildRegionLinks(origin,ns,[way([8000,0],[16000,100])],dry);
  const fine=buildRegionLinks(origin,ns,[way([16000,0],[23000,0]),way([23000,0],[30000,0])],dry);
  const chosen=chooseMappedAlternatives(origin,coarse,fine);
  expect(chosen.map(l=>[l.from,l.to].sort().join("")).sort()).toEqual(["bc","cd"]);
  expect(chosen.every(l=>l.from!=="a"&&l.to!=="a")).toBe(true);
  // A larger component with a not-yet-surveyed entrance cannot displace a safe candidate.
  const unproven=buildRegionLinks(origin,ns,[way([16000,-100],[23000,0]),way([23000,0],[30000,0])],dry);
  const kept=chooseMappedAlternatives(origin,coarse,unproven);
  expect(kept).toContain(coarse[0]);expect(kept.some(l=>[l.from,l.to].sort().join("")==="bc")).toBe(false);
 });
 it("takes the genuine longer real-world bends instead of a shorter generated corridor",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0])];
  const ways=[way([8000,0],[9000,1200]),way([9000,1200],[13000,1800]),way([13000,1800],[16000,0])];
  const dem=vi.fn(flat),known=buildRegionLinks(origin,ns,ways,dry);
  const links=await fillRegionalGaps(origin,ns,known,map,dem,()=>false);
  expect(links).toEqual(known);expect(links[0]).not.toHaveProperty("source");
  expect(length(run(links[0]))).toBeGreaterThan(9000);
  expect(dem).not.toHaveBeenCalled(); // mapped road is measured, not a new construction
 });
 it("does not stitch two unconnected fragments into a pretend mapped route; generates a whole verified route",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0])];
  const ways=[way([8000,0],[11000,1300]),way([13000,1400],[16000,0])];
  const known=buildRegionLinks(origin,ns,ways,dry);
  expect(known).toEqual([]);
  const out=await fillRegionalGaps(origin,ns,known,map,flat,()=>false);
  expect(out).toHaveLength(1);expect(out[0].source).toBe("generated");
  expect(length(run(out[0]))).toBeCloseTo(8000,2);
  expect(await fillRegionalGaps(origin,ns,known,{...map,refineCrossing:async()=>()=>({kind:"blocked"})},flat,()=>false)).toEqual([]);
  expect(await fillRegionalGaps(origin,ns,known,map,async()=>({elevation:10,slope:0,incomplete:true}),()=>false)).toEqual([]);
 });
 it("traverses projections in their actual order instead of backtracking to an end of the mapped way",async()=>{
  const ns=[n("a",[8000,60]),n("b",[16000,60]),n("c",[12000,60])];
  const ways=[way([1000,0],[23000,0])];
  const known=buildRegionLinks(origin,ns,ways,dry);
  const links=await fillRegionalGaps(origin,ns,known,map,flat,()=>false);
  expect(links).toHaveLength(2);expect(length(run(links[0]))).toBeCloseTo(8120,3);
  const parsed=savedRegion({neighbors:ns,links,origin:[origin.lng,origin.lat]},origin)!;
  expect(parsed.links).toEqual(links);
  expect(neighborReach(parsed)("a").get("b")!.metres).toBeCloseTo(8120,3);
 });
 it("leaves even a dry sub-metre gap disconnected rather than inventing a mapped road",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0])];
  const ways=[way([8000,0],[12000,0]),way([12000.2,0],[16000,0])];
  expect(buildRegionLinks(origin,ns,ways,()=>false)).toEqual([]);
  const known=buildRegionLinks(origin,ns,ways,dry);
  expect(known).toEqual([]);
  expect(await fillRegionalGaps(origin,ns,known,map,flat,()=>false,false)).toEqual([]);
  expect(await fillRegionalGaps(origin,ns,known,{...map,refineCrossing:async()=>()=>({kind:"blocked"})},flat,()=>false,false)).toEqual([]);
 });
 it("never uses a third settlement gate to convert two mapped roads into a chain",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("middle",[12000,0])];
  // Both disconnected road ends are reachable from the middle label. The label is not a real junction.
  const ways=[way([8000,0],[11900,0]),way([12100,0],[16000,0])];
  const known=buildRegionLinks(origin,ns,ways,dry);
  expect(known).toHaveLength(1);expect(known[0].from).toBe("middle");
  const result=await fillRegionalGaps(origin,ns,known,map,flat,()=>false,false);
  expect(result).toHaveLength(1);
  expect(neighborReach({neighbors:ns,origin:[origin.lng,origin.lat],links:result})("a").has("b")).toBe(false);
  const filled=await fillRegionalGaps(origin,ns,known,map,flat,()=>false);
  expect(filled).toHaveLength(2);expect(filled.some(l=>l.source==="generated")).toBe(true);
 });
 it("joins a true source T at an exact vertex, not merely a nearby endpoint",()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("c",[12000,4000])];
  const ways=[way([8000,0],[16000,0]),way([12000,0],[12000,4000])];
  const known=buildRegionLinks(origin,ns,ways,()=>false);
  expect(known).toHaveLength(2);expect(known.every(l=>!l.pendingGround)).toBe(true);
  expect(known.flatMap(run).some(p=>Math.abs(p[0]-12000)<1e-5&&Math.abs(p[1])<1e-5)).toBe(true);
 });
 it("does not make a ground-road junction on the interior vertex of a tagged bridge",()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("c",[12000,1000])];
  const ways=[way([8000,0],[11980,0]),{...way([11980,0],[12000,0],true),bridgeInteriorTo:true as const},
   {...way([12000,0],[12020,0],true),bridgeInteriorFrom:true as const},way([12020,0],[16000,0]),way([12000,0],[12000,1000])];
  const links=buildRegionLinks(origin,ns,ways,()=>false);
  expect(links).toHaveLength(1);expect(links[0].sections.map(s=>s.bridge)).toEqual([false,true,false]);
  expect([links[0].from,links[0].to]).not.toContain("c");
 });
 it("keeps crossing bridge decks separate even when their interior vertices coincide",()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("c",[12000,-1000]),n("d",[12000,1000])];
  const ways=[way([8000,0],[11980,0]),way([12020,0],[16000,0]),
    {...way([11980,0],[12000,0],true),bridgeId:"horizontal",bridgeInteriorTo:true as const},
    {...way([12000,0],[12020,0],true),bridgeId:"horizontal",bridgeInteriorFrom:true as const},
    way([12000,-1000],[12000,-20]),way([12000,20],[12000,1000]),
    {...way([12000,-20],[12000,0],true),bridgeId:"vertical",bridgeInteriorTo:true as const},
    {...way([12000,0],[12000,20],true),bridgeId:"vertical",bridgeInteriorFrom:true as const}];
  const links=buildRegionLinks(origin,ns,ways,()=>false);
  expect(links).toHaveLength(2);
  expect(links.map(l=>[l.from,l.to].sort().join(""))).toEqual(["ab","cd"]);
 });
 it("requires independent fine river-bank evidence for an inherited long mapped deck before publishing a route",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0])],ways=[way([8000,0],[11500,0]),way([11500,0],[12300,0],true),way([12300,0],[16000,0])];
  const known=buildRegionLinks(origin,ns,ways,()=>false);
  expect(known).toHaveLength(1);expect(known[0].pendingDecks).toHaveLength(1);
  expect(await fillRegionalGaps(origin,ns,known,map,flat,()=>false,false)).toEqual([]);
  expect(await fillRegionalGaps(origin,ns,known,{...map,verifyExistingDecks:async()=>[false]},flat,()=>false,false)).toEqual([]);
  const verify=vi.fn(async()=>[true]);
  const accepted=await fillRegionalGaps(origin,ns,known,{...map,verifyExistingDecks:verify},flat,()=>false,false);
  expect(verify).toHaveBeenCalledOnce();expect(accepted).toHaveLength(1);
  expect(accepted[0]).not.toHaveProperty("pendingDecks");
  expect(neighborReach({neighbors:ns,origin:[origin.lng,origin.lat],links:accepted})("a").has("b")).toBe(true);
 });
 it("an alternate candidate cannot turn a previously certified entrance into an unrelated junction",async()=>{
  const ns=[n("a",[8000,0]),n("middle",[12000,0]),n("b",[16000,0]),n("d",[20000,0])];
  const plain:RegionalLink={from:"a",to:"middle",level:"dirt",sections:[{bridge:false,points:[geo([8000,0]),geo([12000,0])]}]};
  const bad={from:"b",to:"d",level:"dirt" as const,sections:[{bridge:false,points:[geo([16000,0]),geo([20000,100]),geo([20000,0])]}],
   pendingGround:[[[20000,100],[20000,0]]] as [Point,Point][]};
  const alt={from:"middle",to:"b",level:"dirt" as const,sections:[{bridge:false,points:[geo([12000,0]),geo([12000,100]),geo([16000,0])]}],
   pendingGround:[[[12000,0],[12000,100]]] as [Point,Point][]};
  const strict:Crossing=(a,b)=>Math.max(a[0],b[0])>19000?{kind:"blocked"}:{kind:"land"};
  const result=await fillRegionalGaps(origin,ns,[plain,bad],{...map,refineCrossing:async()=>strict},flat,()=>false,false,()=>[alt]);
  expect(result).toEqual([plain]);
 });
 it("tries an alternate real approach when the first is reserved; preserves saved links on resurvey",async()=>{
  const ns=[n("a",[8000,0]),n("b",[16000,0]),n("c",[23000,0])];
  const ways=[way([8100,0],[16000,0]),way([8000,160],[16000,0])];
  const reserve=(a:Point,b:Point)=>Math.abs(a[1]-b[1])<10&&Math.hypot(a[0]-b[0],a[1]-b[1])<150;
  const known=buildRegionLinks(origin,ns,ways,dry);
  const out=await fillRegionalGaps(origin,ns,known,map,flat,reserve,false,allow=>buildRegionLinks(origin,ns,ways,allow));
  expect(out).toHaveLength(1);expect(run(out[0]).some(p=>p[1]>120)).toBe(true);
  const old:RegionalLink={from:"a",to:"b",level:"path",source:"generated",sections:[{bridge:false,points:[geo([8000,0]),geo([12000,-1000]),geo([16000,0])]}]};
  const result=await fillRegionalGaps(origin,ns,known,map,flat,()=>false,true,undefined,[old]);
  expect(result[0]).toBe(old);expect(result).toHaveLength(2);
  expect(neighborReach({neighbors:ns,origin:[origin.lng,origin.lat],links:result})("a").size).toBe(3);
 });
});

