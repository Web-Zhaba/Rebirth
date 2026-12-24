import {describe,it,expect} from "vitest";
import {townAccess,applyResourceEvent,batchOf,projectedStoreStock} from "./resourceEvents";
import {emptyItemLedger,createItemLedger} from "./itemLedger";
import {ITEM_REGISTRY} from "./goods";
import {displayStock} from "./resourceLocal";
import {emptyRoads} from "./roads";
import {BUILDINGS} from "./buildings";
import {storePoints,haulMetres} from "./storage";
import type {Building,RoadGraph} from "./types";
function barn(id:number,x:number):Building{const b=BUILDINGS.barn;return {id,template:"barn",zone:b.zone,lot:{cx:x,cy:0,angle:0,w:b.w,d:b.d},side:1,footprint:[],height:b.height,state:"active",labor:0,done:0,created:0,paid:true,level:1,streak:0};}
describe("physical access read geometry",()=>{
 it("reuses roads and store geometry but attaches the exact current ledger, with no inherited stock or capacity",()=>{
  const roads=emptyRoads(),buildings={1:barn(1,100),2:barn(2,-100)},town={roads,buildings},a=emptyItemLedger(),b=emptyItemLedger(),pos:[number,number]=[12,8];
  const access=townAccess("settlement.a",a,town,pos),again=townAccess("settlement.a",b,town,[12,8]);
  const exact=storePoints(buildings).map(p=>({owner:"settlement.a/store/"+p.id,metres:haulMetres(roads,pos,p.at)})).sort((x,y)=>x.metres-y.metres||x.owner.localeCompare(y.owner));
  expect(again.stores).toBe(access.stores);expect(access.stores).toEqual(exact);expect(again.state).toBe(b);
  expect(again.capacity("settlement.a/store/1","food")).toBe(access.capacity("settlement.a/store/1","food"));
  expect(applyResourceEvent(access,[{kind:"credit",batch:batchOf("food.grain",1000)}]).ok).toBe(true);
  expect(b.owners).toEqual({});
  const other=townAccess("settlement.b",b,town,pos);
  expect(other.stores.every(x=>x.owner.startsWith("settlement.b/"))).toBe(true);expect(other.capacity("settlement.a/store/1","food")).toBe(0);
  const closed=townAccess("settlement.a",a,{roads,buildings:{2:buildings[2]}},pos);
  expect(closed.capacity("settlement.a/store/1","food")).toBe(0);expect(closed.stores).not.toBe(access.stores);
  const road:RoadGraph={nodes:{1:{id:1,x:0,y:0},2:{id:2,x:100,y:0}},edges:{3:{id:3,a:1,b:2,kind:"dirt",length:100,labor:40,done:40}},nextId:4};
  const moved=townAccess("settlement.a",a,{roads:road,buildings},pos);
  expect(moved.stores).not.toBe(access.stores);
  expect(moved.stores).toEqual(storePoints(buildings).map(p=>({owner:"settlement.a/store/"+p.id,metres:haulMetres(road,pos,p.at)})).sort((x,y)=>x.metres-y.metres||x.owner.localeCompare(y.owner)));
  expect(townAccess("settlement.a",a,town,[13,8]).stores).not.toBe(access.stores);
 });
 it("reuses multi-store presentation only while every backing row and physical store is unchanged",()=>{
  const ledger=emptyItemLedger(),v={settlementId:"s",ledger},town={roads:emptyRoads(),buildings:{1:barn(1,10)}};
  const move=createItemLedger(ledger,ITEM_REGISTRY);
  expect(move.putProduction("s/store/0",batchOf("food.grain",6000))).toBe(true);
  expect(move.putProduction("s/store/1",batchOf("food.preserved",7000))).toBe(true);
  const first=displayStock(v,town);expect(first.food).toBe(13);expect(displayStock(v,town)).toBe(first);
  expect(move.consume({owner:"s/store/1",itemId:"food.preserved",state:"fresh"},1000)).toBe(true);
  const next=displayStock(v,town);expect(next.food).toBe(12);expect(next).not.toBe(first);expect(first.food).toBe(13);
  expect(displayStock(v,{...town,buildings:{}}).food).toBe(6);
  expect(displayStock(v,town).food).toBe(12);expect(displayStock({...v,settlementId:"other"},town).food).toBe(0);
  expect(displayStock(v,town).food).toBe(12);
 });
 it("reuses a frozen single-store projection until an actual atomic resource move replaces its backing rows",()=>{
  const state=emptyItemLedger(),town={roads:emptyRoads(),buildings:{}},access=townAccess("settlement.a",state,town),owner="settlement.a/store/0";
  expect(applyResourceEvent(access,[{kind:"credit",batch:batchOf("food.grain",6000)}]).ok).toBe(true);
  const before=projectedStoreStock(state,[owner]);expect(before.food).toBe(6);expect(projectedStoreStock(state,[owner])).toBe(before);
  expect(applyResourceEvent(access,[{kind:"debit",ids:["food.grain"],q:1000}]).ok).toBe(true);
  const after=projectedStoreStock(state,[owner]);expect(after.food).toBe(5);expect(after).not.toBe(before);expect(before.food).toBe(6);expect(Object.isFrozen(after)).toBe(true);
  expect(projectedStoreStock(state,new Set([owner]))).toEqual(after);
 });
});
