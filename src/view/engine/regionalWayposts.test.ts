import { expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import { TownMesh } from "../../engine/scene/townMesh";
import { frame,state } from "../../simClient";
import { makeFrame } from "../../world/frame";
import { knownSettlementLand } from "../../world/regionalTiles";
import { attachRoadside } from "./regionalWayposts";

// Workers are shared (isolate:false); models.test also imports this attachment with a different state mock.
vi.hoisted(()=>vi.resetModules());
vi.mock("../../simClient",async()=>{const {signal}=await import("@preact/signals");return {frame:signal(null),state:signal(null),city:signal(null)};});
vi.mock("../../world/regionalTiles",()=>({knownSettlementLand:vi.fn(async()=>true)}));
vi.mock("../../map/modelItems",()=>({seatedModelOf:()=>({})}));
vi.mock("../../map/waypostModel",()=>({waypostModel:()=>({})}));
vi.mock("../../engine/scene/townMesh",()=>({TownMesh:class {setOrigin(){};setRoads=vi.fn();setBuildings=vi.fn();}}));
it("requires known land for a post, tolerates an evicted drape mask, and makes no steady-state uploads",async()=>{
  const f=makeFrame(56,41),pos=(x:number)=>f.toLngLat(x,0);
  const a=pos(-1750),b=pos(2000);frame.value=f;
  const towns=[a,b].map(([lng,lat],i)=>({id:String(i),lng,lat,name:[String(i),String(i)]}));
  state.value={region:{neighbors:towns,links:[{from:"0",to:"1",level:"dirt",sections:[{bridge:false,points:[a,b]}]}]},roads:{nodes:{},edges:{}},buildings:{}} as unknown as NonNullable<typeof state.value>;
  let tick=(_:number)=>{},water:number|null=null,mpp=.75;
  const drawables:TownMesh[]=[];
  const e={groundAt:()=>42,groundZoomAt:()=>11,terrain:{waterAt:()=>water},metersPerPixel:()=>mpp,
    onBeforeFrame:(cb:typeof tick)=>{tick=cb},state:{lat:56,lng:41},frameU:{},drawables} as unknown as Engine;
  attachRoadside(e,{} as TownMesh,()=>()=>1,list=>({vertices:new Float32Array(list.length),indices:new Uint32Array(list.length)}));
  for(let i=0;i<8;i++){tick(i*250);await Promise.resolve();}
  expect(knownSettlementLand).toHaveBeenCalled();expect(drawables).toHaveLength(1);
  const m=drawables[0];expect(vi.mocked(m.setRoads).mock.lastCall?.[0].indices.length).toBeGreaterThan(0);expect(vi.mocked(m.setBuildings).mock.lastCall?.[0].indices.length).toBe(1);
  const builds=vi.mocked(m.setBuildings).mock.calls.length,roads=vi.mocked(m.setRoads).mock.calls.length;
  state.value={...state.value!,region:structuredClone(state.value!.region)};
  tick(2500);tick(2750);expect(m.setBuildings).toHaveBeenCalledTimes(builds);expect(m.setRoads).toHaveBeenCalledTimes(roads);
  water=1;tick(3000);expect(vi.mocked(m.setBuildings).mock.lastCall![0].indices.length).toBe(0);
  expect(vi.mocked(m.setRoads).mock.lastCall![0].indices.length).toBe(0);
  mpp=10;water=null;tick(3500);expect(m.setBuildings).toHaveBeenCalledTimes(builds+1);
});
