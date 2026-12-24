import { afterAll, expect, it, vi } from "vitest";
import { Handler } from "./handler";
import { worldRegion } from "./worldSampler";
import { startNeighborEconomy } from "./neighborEconomy";
import type { Neighbor } from "./region";
import type { SaveV4 } from "./types";
import { savedRegion } from "./saveMigrations";
import { neighborMapAt } from "../world/neighborMap";
import { availablePartnerMarkets } from "./trade";
vi.mock("../world/neighborMap",()=>({neighborMapAt:vi.fn(async()=>undefined)}));
// Reused suite workers must start this fixture with its own map/sampler mocks.
const cfg=vi.hoisted(()=>{vi.resetModules(); return {missing:false,complete:true,forest:true};});
vi.mock("../world/regionalTiles",async orig=>({...await orig<typeof import("../world/regionalTiles")>(),surveyMapRegion:async()=>({places:[],ways:[],dry:()=>true,complete:cfg.complete}),knownSettlementLand:async()=>true}));
vi.mock("../world/biomeMap",()=>({biomeAtLocation:async()=>({key:"broadleaf"})}));
vi.mock("../world/terrain",()=>({terrainAt:async()=>({elevation:200,slope:0})}));
vi.mock("../world/landcover",async orig=>({...await orig<typeof import("../world/landcover")>(),forestGrid:async(_f:unknown,side:number)=>new Uint8Array(side*side).fill(1),landAt:async()=>{
  if(cfg.missing)throw Error("tile temporarily unavailable");
  return cfg.forest?"forest":"meadow";
}}));
it("real survey retries missing future street after save/reload without rebuilding its live town",async()=>{
 const city={lng:42,lat:56,name:"Home",foundedAt:1800000000000};
 const n:Neighbor={id:"test",name:["test","test"],lat:56,lng:42.13,population:28,form:"republic"};
 n.economy=startNeighborEconomy(n,"timber");
 // Two nearby large unmodelled towns avoid requesting fallback locations.
 const others=[1,2].map(i=>({...n,id:"big-"+i,lng:42+.3*i,population:400}));
 const initial=await worldRegion(city,{origin:[city.lng,city.lat],links:[],neighbors:[n,...others]});
 // Lose only the frontier survey, not the live town. This must not depend on
 // an eastbound road, its length, or the new generator's chosen street layout.
 const incomplete={...initial.neighbors[0],expansion:undefined,surveyedExpansion:undefined,surveyedStreets:undefined,frontierSearch:undefined};
 expect(incomplete.local).toBeDefined();
 cfg.missing=true;
 const r=await worldRegion(city,{...initial,neighbors:[incomplete,...others]});
 const a=r.neighbors[0];expect(a.local).toBeDefined();expect(a.expansion).toBeUndefined();expect(a.local!.weather.site?.elev).toBe(200);
 expect(a.surveyedExpansion).not.toBe(true);
 const home=structuredClone(a.local!);
 let raw:SaveV4={version:4,city,sim:{...home,region:r}};
 cfg.missing=false;
 const h=new Handler({get:async()=>JSON.parse(JSON.stringify(raw)),put:async s=>{raw=structuredClone(s);},clear:async()=>{}},()=>{},undefined,undefined,undefined,undefined,worldRegion,true);
 await h.handle({t:"load",now:city.foundedAt,legacy:null});await h.idle();
 const b=raw.sim.region!.neighbors[0];expect(b.expansion?.labor).toBeGreaterThan(0);
 expect(b.surveyedExpansion).toBe(true);
 const stable=savedRegion(r,city)!.neighbors[0].local!;
 expect(b.local!.buildings).toEqual(stable.buildings);expect(b.local!.households).toEqual(stable.households);
 expect(b.local!.stock).toEqual(stable.stock);expect(b.local!.gameMinutes).toBe(stable.gameMinutes);
 // Legacy lumberjack: upgrade without destroying the standing building or its residents.
 const old=structuredClone(r);
 const legacy=old.neighbors[0].local!;legacy.weather.site=null;
 const cutter=Object.values(legacy.buildings).find(b=>b.template==="woodcutter")!;
 cutter.site={forest:0.375,water:0,rock:0};cfg.forest=false;
 const repaired=(await worldRegion(city,old)).neighbors[0].local!;
 expect(repaired.buildings[cutter.id].site?.forest).toBe(0);
 expect(repaired.buildings[cutter.id].footprint).toEqual(cutter.footprint);
 expect(repaired.residents).toEqual(legacy.residents);
 cfg.complete=false;
 const link={from:n.id,to:others[0].id,level:"dirt" as const,sections:[{bridge:false,points:[[n.lng,n.lat],[others[0].lng,others[0].lat]] as [number,number][]}]};
 const partial=await worldRegion(city,{...r,links:[link],networkVersion:undefined});
 expect(partial.links).toEqual([link]);expect(partial.networkVersion).toBeUndefined();
});

it("the actual regional survey feeds mapped streets to a new village and leaves aggregate towns unbuilt",async()=>{
 cfg.missing=false;cfg.complete=true;cfg.forest=true;
 const city={lng:42,lat:56,name:"Home",foundedAt:1800000000000};
 const n:Neighbor={id:"mapped",name:["Map","Map"],lng:42.13,lat:56,form:"monarchy",population:28,mapped:true};
 n.economy=startNeighborEconomy(n,"farm");
 const q:[number,number]=[47,23];
 vi.mocked(neighborMapAt).mockResolvedValueOnce({foundations:[],streets:[
   {id:"1",cls:"minor",pts:[[-110,-41],[0,0],q,[145,51]]},
   {id:"2",cls:"minor",pts:[q,[24,128]]},
   {id:"3",cls:"minor",pts:[q,[77,-105]]},
 ]});
 const others=[1,2].map(i=>({...n,id:"large-"+i,lng:42.4+i/5,population:400}));
 const r=await worldRegion(city,{networkVersion:2,links:[],origin:[city.lng,city.lat],neighbors:[n,...others]});
 const local=r.neighbors[0].local!;
 expect(Object.values(local.roads.nodes).some(node=>Math.hypot(node.x-q[0],node.y-q[1])<.01)).toBe(true);
 expect(availablePartnerMarkets(local).length).toBeGreaterThan(0);
 expect(r.neighbors.slice(1).map(n=>[n.population,n.local,n.economy?.specialty])).toEqual([[400,undefined,"farm"],[400,undefined,"farm"]]);
});

// Release fixture-only modules before reusing this worker for unrelated tests.
afterAll(() => {
  vi.doUnmock("../world/neighborMap");
  vi.doUnmock("../world/regionalTiles");
  vi.doUnmock("../world/biomeMap");
  vi.doUnmock("../world/terrain");
  vi.doUnmock("../world/landcover");
  vi.resetModules();
});
