import {describe,it,expect} from "vitest";
import {ITEM_REGISTRY,catalogAt} from "../sim/goods";
import {hudGroups,hudTotals} from "./resourceHudModel";

describe("native V5 resource ledger",()=>{
  it.each([1,2,3,4,5] as const)("shows every current-era item exactly once (%s), including zero stock",era=>{
    const groups=hudGroups(ITEM_REGISTRY,era,{rows:[],truncated:false});
    const rows=groups.flatMap(g=>g.rows);
    expect(rows.map(x=>x.d.id).sort()).toEqual(catalogAt(era).map(x=>x.id).sort());
    expect(rows.every(x=>x.q===0)).toBe(true);
  });
  it("shows future-era goods if acquired, without pretending locked goods are produced",()=>{
    const rows=hudGroups(ITEM_REGISTRY,1,{rows:[{itemId:"mat.steel",q:12345}],truncated:false}).flatMap(g=>g.rows);
    expect(rows.find(x=>x.d.id==="mat.steel")?.q).toBe(12345);
    expect(rows.some(x=>x.d.id==="mat.cement")).toBe(false);
  });
  it("preserves each SKU's units and quantities, only sums compatible food weight or finished pieces",()=>{
    const stock={rows:[
      {itemId:"food.grain",q:2400001},{itemId:"food.fish",q:151},
      {itemId:"raw.logs",q:100123},{itemId:"raw.stone",q:12017},
      {itemId:"gear.tool.field.simple",q:5},{itemId:"goods.dishes",q:6},
      {itemId:"mat.machineParts",q:3},{itemId:"raw.fibre",q:500000},
    ],truncated:false};
    const totals=hudTotals(ITEM_REGISTRY,stock);
    expect(totals.food).toBeCloseTo(2400.152,8);expect(totals.pieces).toBe(11);
    expect(totals.logs).toBe(100123);expect(totals.stone).toBe(12017);
    const rows=hudGroups(ITEM_REGISTRY,5,stock).flatMap(g=>g.rows);
    for(const x of stock.rows)expect(rows.find(y=>y.d.id===x.itemId)?.q).toBe(x.q);
  });
  it("shows unavailable instead of inventing zeros on a truncated stock read",()=>{
    const stock={rows:[{itemId:"food.grain",q:1001}],truncated:true};
    const rows=hudGroups(ITEM_REGISTRY,1,stock).flatMap(g=>g.rows);
    expect(rows.find(x=>x.d.id==="food.grain")?.q).toBe(1001);
    expect(rows.find(x=>x.d.id==="food.fish")?.q).toBeNull();
    expect(hudTotals(ITEM_REGISTRY,stock).food).toBeNull();
  });
});
