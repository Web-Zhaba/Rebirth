import {describe,it,expect} from "vitest";
import {step} from "./clock";
import {emptyGrowth} from "./growth";
import {addRoad,emptyRoads} from "./roads";
import {emptyZones} from "./zones";
import {emptyWeather} from "./weather";
import {displayStock} from "./resourceLocal";
import {foundResourceEconomy} from "./resourceTown";
import {ITEM_REGISTRY} from "./goods";
import {validLedgerV2} from "./saveV5";
import {validInventoryV2} from "./inventoryV2";
import {dayOf} from "./time";
import type {SimState} from "./types";
const id="settlement.player.01";
describe("V5 resource path through the existing 10-minute clock",()=>{
 it("takes physical road stock, advances one winter week, settles each midnight once and keeps projections read-only",()=>{
   const r=addRoad(emptyRoads(),[[0,0],[36,0]],"stone",1,[8]);if(!r.ok)throw Error(r.reason);
   let s:SimState={...emptyGrowth(81932,0),realTime:1800000000000,gameMinutes:0,roads:r.graph,zones:emptyZones(),weather:emptyWeather()};
   const v=foundResourceEconomy(id,s),before=displayStock(v,s);
   const amounts:number[]=[];let lastDay=-1;
   for(let i=0;i<8*144;i++){
     s=step(s,false,v);
     expect(s.gameMinutes).toBe(v.gameMinutes);
     expect(s.stock).toEqual(displayStock(v,s));expect(Object.keys(s.stores)).toHaveLength(0);
     expect(validInventoryV2(v.inventory,ITEM_REGISTRY,id=>!!s.residents[id])).toBe(true);
     if(dayOf(s.gameMinutes)!==lastDay){lastDay=dayOf(s.gameMinutes);amounts.push(s.stock.food);}
   }
   expect(v.economy.lastDay).toBe(dayOf(s.gameMinutes));
   expect(Object.values(s.roads.edges).some(e=>e.done>0)).toBe(true);
   expect(s.stock.stone).toBeLessThan(before.stone);
   expect(validLedgerV2(v.ledger,ITEM_REGISTRY,o=>o.startsWith(id+"/store/")||o===id+"/service/estates")).toBe(true);
   console.info("V5 CLOCK QA",JSON.stringify({start:before,end:s.stock,gameMinutes:s.gameMinutes,settledDay:v.economy.lastDay,foodByDay:amounts}));
 },20000);
});
