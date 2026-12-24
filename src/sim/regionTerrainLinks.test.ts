import {afterAll,expect,it,vi} from "vitest";
import {makeFrame} from "../world/frame";
import {Handler} from "./handler";
import {worldRegion} from "./worldSampler";
import {neighborReach} from "./tradeRoutes";
import type {SaveV4} from "./types";

// This fixture intentionally installs a different map/terrain from regionRecovery.test.ts.
// The suite reuses workers; do not inherit that test's already-instantiated worldSampler.
const spy=vi.hoisted(()=>{vi.resetModules();return {surveys:0,fine:0};});
vi.mock("../world/regionalTiles",async orig=>({...await orig<typeof import("../world/regionalTiles")>(),
 knownSettlementLand:async()=>true,
 surveyMapRegion:async()=>{
  spy.surveys++;
  const f=makeFrame(56,42);
  return {places:[8,16,24].map((n)=>({kind:"town",name:["T"+n,"T"+n],at:f.toLngLat(n*1000,0)})),ways:[],dry:()=>true,
    crossing:()=>({kind:"land"}),refineCrossing:async()=>{spy.fine++;return ()=>({kind:"land"});},complete:true};
 }}));
vi.mock("../world/terrain",()=>({terrainAt:async()=>({elevation:85,slope:0})}));
it("the player founding command surveys gaps, and reload never recalculates those routes",async()=>{
 const city={name:"Test",lng:42,lat:56,foundedAt:1800000000000};
 let file:SaveV4|undefined;
 const storage={get:async()=>structuredClone(file),put:async(s:SaveV4)=>{file=structuredClone(s);},clear:async()=>{file=undefined;}};
 const handler=()=>new Handler(storage,()=>{},undefined,undefined,undefined,undefined,worldRegion,true);
 const h=handler();await h.handle({t:"found",city,now:city.foundedAt,elevation:85});await h.idle();
 const region=file!.sim.region!;
 expect(region.links).toHaveLength(2);expect(region.links!.every(l=>l.level==="stone")).toBe(true);
 expect(neighborReach(region)(region.neighbors[0].id).size).toBe(3);
 expect(spy.fine).toBe(2);expect(spy.surveys).toBe(1);
 const r=handler();await r.handle({t:"load",now:city.foundedAt+1,legacy:null});await r.idle();
 expect(spy.surveys).toBe(1);expect(spy.fine).toBe(2);
 expect(file!.sim.region!.links!.map(l=>l.sections)).toEqual(region.links!.map(l=>l.sections));
});

// Release fixture-only modules before reusing this worker for unrelated tests.
afterAll(() => {
  vi.doUnmock("../world/regionalTiles");
  vi.doUnmock("../world/terrain");
  vi.resetModules();
});
