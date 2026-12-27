import {describe,expect,it} from "vitest";
import {createResourceGame,packResourceGame,restoreResourceGame} from "./resourceRuntime";
import {ResourceController} from "./resourceController";
import {advanceResourceStep,resourceGameView} from "./resourceRuntime";
import type {ResourceSession} from "./saveNamespace";
import {CANON_VERSION} from "./worldTypes";
import {finishResourceConstruction} from "./resourceAdmin";
import {displayStock} from "./resourceLocal";
import {addRoad,emptyRoads} from "./roads";
import type {Cmd} from "./protocol";
const now=1800000000000;
function game(){
  const p=[6.7,51.15] as const;
  const r=createResourceGame({canonVersion:CANON_VERSION,name:"QA",cultureId:"culture.masonry",lngLat:p,clientNonce:"qa.build"},now,{lngLat:p,dry:true,buildable:true});
  if(!r.ok)throw Error(r.reason);
  const x=r.runtime;x.home.gameMinutes=180;x.player.gameMinutes=180;
  for(let i=-16;i<=16;i++)for(let j=-12;j<=12;j++)x.home.zones.terrain[i+":"+j]={land:"meadow",slope:1};
  return x;
}
function stage(c:ResourceController,v:ReturnType<typeof resourceGameView>,cmd:Cmd,free=false){
  return c.legacyCommand(v,cmd,false,free).then(r=>{if(!r.ok)throw Error(r.reason);return r.view;});
}
describe("V5 dev-only construction",()=>{
 it("normally charges an actual house bill and takes labor; the free path consumes neither",async()=>{
  for(const cheat of [false,true]){
   const g=game(),ledger=structuredClone(g.player.ledger);
   let durable=packResourceGame(g);const c=new ResourceController({load:async()=>({kind:"loaded",save:durable}),put:async v=>{durable=v as typeof durable;},start:async()=>{},reset:async()=>{},exportCurrent:async()=>durable,exportLegacy:async()=>null} satisfies ResourceSession);
   const l=await c.load(now);if(l.kind!=="loaded")throw Error(l.kind);let view=l.view;
   view=await stage(c,view,{type:"addRoad",kind:"path",pts:[[-40,0],[40,0]],snapTol:1,labor:[5]});
   view=await stage(c,view,{type:"admin",op:{k:"finish"}}); // allow a comparable ready street on both arms
   const edge=Object.values(view.sim.roads.edges)[0].id;
   view=await stage(c,view,{type:"placeStroke",template:"izba",spans:[{edge,side:1,from:0,to:18}]},cheat);
   const placed=Object.values(view.sim.buildings);expect(placed).toHaveLength(1);
   expect(placed[0].state).toBe(cheat?"active":"planned");expect(durable.sim.ledger).toEqual(ledger);
   const saved=restoreResourceGame(durable,now)!;expect(saved).not.toBeNull();const before=displayStock(saved.player,saved.home);
   const next=advanceResourceStep(saved,2500,false,cheat),after=displayStock(next.player,next.home);
   const b=next.home.buildings[placed[0].id];expect(b.paid).toBe(true);
   if(cheat){expect(b.done).toBe(b.labor);expect(after.logs).toBe(before.logs);}
   else{expect(b.done).toBeGreaterThan(0);expect(b.done).toBeLessThan(b.labor);
    expect(before.logs-after.logs).toBeCloseTo(17);expect(before.planks-after.planks).toBeCloseTo(1.5);expect(before.stone-after.stone).toBeCloseTo(1);}
  }
 });
 it("waives outstanding stone, including an upgrade, and credits actual clearing timber only once",()=>{
  const x=game(),road=addRoad(emptyRoads(),[[-40,0],[40,0]],"stone",1,[90]);if(!road.ok)throw Error(road.reason);
  const [id]=road.added;expect(road.graph.edges[id].stone).toBeGreaterThan(0);
  const town={...x.home,roads:road.graph,clearings:[{id:1,pts:[[0,2],[20,2],[20,22],[0,22]] as [number,number][],area:400,forest:.5,labor:100,done:0}]};
  const before=displayStock(x.player,town),done=finishResourceConstruction(town,x.player);
  expect(done.roads.edges[id]).toMatchObject({done:90,labor:90});expect(done.roads.edges[id].stone).toBeUndefined();
  expect(displayStock(x.player,done).stone).toBe(before.stone);expect(displayStock(x.player,done).logs).toBeGreaterThan(before.logs);
  const saved=JSON.stringify(x.player.ledger);expect(finishResourceConstruction(done,x.player)).toBe(done);expect(JSON.stringify(x.player.ledger)).toBe(saved);
  const upgrade={...done,roads:{...done.roads,edges:{[id]:{...done.roads.edges[id],kind:"dirt" as const,upgrade:{kind:"stone" as const,stone:22,labor:15,done:2}}}}};
  const u=finishResourceConstruction(upgrade,x.player).roads.edges[id];expect(u).toMatchObject({kind:"stone",done:105,labor:105});expect(u.upgrade).toBeUndefined();expect(JSON.stringify(x.player.ledger)).toBe(saved);
 });
 it("supports stock, unlock, era and reveal dev admin commands in V5 with valid saves",async()=>{
  const g=game();
  let durable=packResourceGame(g);
  const c=new ResourceController({load:async()=>({kind:"loaded",save:durable}),put:async v=>{durable=v as typeof durable;},start:async()=>{},reset:async()=>{},exportCurrent:async()=>durable,exportLegacy:async()=>null} satisfies ResourceSession);
  const l=await c.load(now);if(l.kind!=="loaded")throw Error(l.kind);let view=l.view;
  const before=displayStock(g.player,g.home);
  view=await stage(c,view,{type:"admin",op:{k:"stock"}});
  expect(view.sim.stock.food).toBeCloseTo(before.food+1000);
  expect(view.sim.stock.logs).toBeCloseTo(before.logs+1000);
  expect(view.sim.stock.planks).toBeCloseTo(before.planks+1000);
  expect(view.sim.stock.stone).toBeCloseTo(before.stone+1000);
  expect(view.sim.stock.clothes).toBe(before.clothes+1000);
  expect(view.sim.stock.dishes).toBe(before.dishes+1000);
  expect(view.sim.stock.furniture).toBe(before.furniture+1000);
  expect(view.sim.stock.tools).toBe(before.tools+1000);
  view=await stage(c,view,{type:"admin",op:{k:"era"}});
  expect(view.sim.progress.era).toBe(2);
  view=await stage(c,view,{type:"admin",op:{k:"unlock"}});
  expect(view.sim.progress.era).toBe(5);
  expect(view.sim.progress.techs.length).toBeGreaterThan(0);
  view=await stage(c,view,{type:"admin",op:{k:"reveal",x:10,y:20,r:100}});
  expect(view.sim.finds.revealed).toHaveLength(1);
  const restored=restoreResourceGame(durable,now);
  expect(restored).not.toBeNull();
  expect(restored!.home.progress.era).toBe(5);
  expect(restored!.home.finds.revealed).toHaveLength(1);
 });
});
