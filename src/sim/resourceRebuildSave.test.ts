import {describe,it,expect} from "vitest";
import {createResourceGame,packResourceGame,restoreResourceGame,resourceSavePolicy} from "./resourceRuntime";
import {parseSaveV5} from "./saveV5";
import {CANON_VERSION} from "./worldTypes";
import {damageBuilding} from "./structureFire";
import {displayStock,siteAccess} from "./resourceLocal";
import {batchOf,takeAvailable} from "./resourceEvents";
import {stageResourceCommand} from "./resourceCommands";
import {payMaterials} from "./production";
import {advanceBuildings} from "./growth";
import type {Building} from "./types";
const now=1800000000000,lngLat=[6.7,51.15] as const;
function fixture(){
  const start=createResourceGame({name:"Rebuild QA",lngLat,factionId:"faction.masonry",canonVersion:CANON_VERSION,clientNonce:"qa:rebuild"},
    now,{lngLat,dry:true,buildable:true});if(!start.ok)throw Error(start.reason);
  const r=start.runtime,barn:Building={id:1,template:"barn",zone:"placed",lot:{cx:40,cy:17,angle:0,w:2,d:2},side:1,
    footprint:[[34,3],[46,3],[46,16],[34,16]],height:7,state:"active",labor:160,done:160,created:0,paid:true,level:1,streak:0,
    styleId:"cs1/masonry/local/temperate/1/granary/timber",materialProfileId:"timber"};
  const camp=r.player.settlementId+"/store/0",store=r.player.settlementId+"/store/1",fish=batchOf("food.fish",6000);
  r.home={...r.home,buildings:{1:barn},nextBuildingId:2};r.player.ledger.owners[store]=[fish];
  expect(parseSaveV5(packResourceGame(r),resourceSavePolicy)).not.toBeNull();
  const closed={...r,home:damageBuilding(r.home,1,100)};
  const round=()=>restoreResourceGame(JSON.parse(JSON.stringify(packResourceGame(closed))),now+1);
  return {r,closed,round,store,camp,fish,barn};
}
describe("V5: stores closed by physical damage",()=>{
  it("keeps the paid shell and exactly one inaccessible lot; paid reconstruction reopens the same store",()=>{
    const {round,barn,store,fish}=fixture(),v=round();expect(v).not.toBeNull();if(!v)throw Error("rebuild did not load");
    expect(v.home.buildings[1]).toMatchObject({state:"building",paid:false,durability:0,styleId:barn.styleId});
    expect(v.player.ledger.owners[store]).toEqual([fish]);
    const closedStock=displayStock(v.player,v.home);expect(takeAvailable(siteAccess(v.player,v.home),["food.fish"],6000)).toBe(0);
    const paid=payMaterials(v.home.buildings,closedStock,400,Infinity,[],false,undefined,undefined,{resources:v.player,town:v.home});
    expect(paid.buildings[1].paid).toBe(true);expect(paid.stock.logs).toBeLessThan(closedStock.logs);
    const buildings=advanceBuildings(paid.buildings,400),home={...v.home,buildings};
    expect(home.buildings[1]).toMatchObject({state:"active",styleId:barn.styleId,materialProfileId:barn.materialProfileId});
    expect(displayStock(v.player,home).food).toBe(closedStock.food+6);
    expect(restoreResourceGame(packResourceGame({...v,home}),now+2)?.player.ledger.owners[store]).toEqual([fish]);
  });
  it("refuses demolition without destination space; a successful demolition transfers the exact lot just once",()=>{
    const {closed,store,camp,fish}=fixture(),{player,home}=closed;
    // The full founding camp has no room for a second food lot.
    const full=stageResourceCommand(player,home,{type:"demolish",id:1});
    expect(full).toMatchObject({handled:true,ok:false});expect(player.ledger.owners[store]).toEqual([fish]);
    expect(takeAvailable(siteAccess(player,home),["food.grain"],6000)).toBe(6000);
    const accepted=stageResourceCommand(player,home,{type:"demolish",id:1});
    if(!accepted.handled||!accepted.ok)throw Error("expected demolition after freeing space");
    expect(accepted.resources.ledger.owners[store]).toBeUndefined();expect(accepted.resources.ledger.owners[camp].filter(b=>b.itemId==="food.fish")).toEqual([fish]);
    expect(restoreResourceGame(packResourceGame({...closed,home:accepted.sim,player:accepted.resources}),now+1)).not.toBeNull();
  });
  it("still rejects a never-built store, phantom store, non-store, invalid damage or fabricated stamp",()=>{
    const {closed,store}=fixture();const original=packResourceGame(closed);
    for(const mode of ["new","phantom","non-store","bad-damage","bad-stamp"]){
      const save=structuredClone(original),b=save.sim.body.buildings[1];
      if(mode==="new"){delete b.durability;b.done=0;}
      if(mode==="phantom")delete save.sim.body.buildings[1];
      if(mode==="non-store")b.template="woodcutter";
      if(mode==="bad-damage")b.durability=50;
      if(mode==="bad-stamp")b.materialProfileId="stone";
      expect(save.sim.ledger.owners[store]).toHaveLength(1);
      expect(parseSaveV5(save,resourceSavePolicy),mode).toBeNull();
    }
  });
});
