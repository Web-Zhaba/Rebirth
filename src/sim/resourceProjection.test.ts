import {describe,it,expect} from "vitest";
import {projectedStoreStock,projectedStock,batchOf,LEGACY_FAMILIES} from "./resourceEvents";
import {ITEM_REGISTRY} from "./goods";
import type {ItemLedgerState} from "./itemTypes";
describe("single read-only ledger projection",()=>{
 it("uses exact integer quanta, selected store owners only, and no display-dependent mutation",()=>{
  const owners:ItemLedgerState["owners"]={};
  for(let i=0;i<30;i++)owners["town/store/"+i]=Object.values(LEGACY_FAMILIES).flatMap(ids=>ids.map(id=>batchOf(id,i+1)));
  owners["town/installed/7"]=[batchOf("raw.logs",10000)];
  const state:ItemLedgerState={owners,reservations:{}};
  const keys=Object.keys(owners).filter(k=>k.includes("/store/")),before=structuredClone(state);
  const a=projectedStoreStock(state,keys),b=projectedStoreStock(state,keys.slice().reverse());
  expect(a).toEqual(b);expect(Object.isFrozen(a)).toBe(true);
  for(const [family,ids] of Object.entries(LEGACY_FAMILIES))expect(a[family as keyof typeof a]).toBe(465*ids.length/ITEM_REGISTRY[ids[0]].quantaPerUnit);
  expect(projectedStock({state,stores:keys.map(owner=>({owner,metres:0})),capacity:()=>0})).toEqual(a);
  expect(state).toEqual(before);
 });
});
