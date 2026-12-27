import {describe,it,expect} from "vitest";
import {ITEM_REGISTRY,catalogAt} from "../sim/goods";
import {hudGroups} from "./resourceHudModel";

describe("grouped resource ledger",()=>{
  it.each([1,2,3,4,5] as const)("shows each era %s item once, including zero stock, with matching units",era=>{
    const groups=hudGroups(ITEM_REGISTRY,era,{rows:[],truncated:false});
    expect(groups.flatMap(g=>g.rows.map(x=>x.d.id)).sort()).toEqual(catalogAt(era).map(x=>x.id).sort());
    for(const g of groups){
      expect(g.total).toBe(0);
      expect(g.rows.every(x=>x.q===0&&x.d.unit===g.unit)).toBe(true);
    }
  });
  it("counts acquired future goods without exposing the rest of the locked catalog",()=>{
    const groups=hudGroups(ITEM_REGISTRY,1,{rows:[{itemId:"mat.steel",q:12345}],truncated:false});
    const bulk=groups.find(g=>g.id==="bulk")!;
    expect(bulk.total).toBe(12.345);
    expect(bulk.rows.find(x=>x.d.id==="mat.steel")?.q).toBe(12345);
    expect(bulk.rows.some(x=>x.d.id==="mat.cement")).toBe(false);
  });
  it("adds compatible quantities across categories and keeps food, gear and materials separate",()=>{
    const stock={rows:[
      {itemId:"food.grain",q:2400001},{itemId:"food.fish",q:151},
      {itemId:"raw.logs",q:100123},{itemId:"mat.planks",q:1250},
      {itemId:"raw.stone",q:12017},{itemId:"mat.steel",q:1000},
      {itemId:"raw.fibre",q:500000},{itemId:"mat.cloth",q:1100},
      {itemId:"goods.dishes",q:6},{itemId:"mat.machineParts",q:3},
      {itemId:"gear.tool.field.simple",q:5},{itemId:"gear.clothing.shirt",q:2},
      {itemId:"gear.weapon.ranged.bow",q:4},{itemId:"gear.armor.light.basic",q:3},
    ],truncated:false};
    const groups=hudGroups(ITEM_REGISTRY,5,stock);
    expect(groups.map(g=>g.id)).toEqual(["food","wood","bulk","materials","goods","clothing","tool","issue"]);
    const totals=[2400.152,101.373,13.017,501.1,9,2,5,7];
    groups.forEach((g,i)=>expect(g.total).toBeCloseTo(totals[i],8));
    const rows=groups.flatMap(g=>g.rows);
    for(const x of stock.rows)expect(rows.find(y=>y.d.id===x.itemId)?.q).toBe(x.q);
    expect(rows.some(x=>x.missing)).toBe(false);
  });
  it("marks only essential stockouts even when other items keep group totals positive",()=>{
    const groups=hudGroups(ITEM_REGISTRY,5,{rows:[{itemId:"food.fish",q:999},{itemId:"mat.steel",q:1000}],truncated:false});
    const missing=groups.flatMap(g=>g.rows.filter(x=>x.missing).map(x=>x.d.id));
    expect(missing).toEqual(["food.grain","raw.logs","mat.planks","raw.stone"]);
  });
  it("keeps all 60 holdings and their exact quanta",()=>{
    const stock={rows:catalogAt(5).map((d,i)=>({itemId:d.id,q:(i+1)*d.quantaPerUnit})),truncated:false};
    const rows=hudGroups(ITEM_REGISTRY,5,stock).flatMap(g=>g.rows);
    expect(rows.length).toBe(60);
    for(const b of stock.rows)expect(rows.find(x=>x.d.id===b.itemId)?.q).toBe(b.q);
  });
  it("keeps known quantities on partial reads without inventing totals or shortages",()=>{
    const groups=hudGroups(ITEM_REGISTRY,1,{rows:[{itemId:"food.grain",q:1001}],truncated:true});
    const rows=groups.flatMap(g=>g.rows);
    expect(rows.find(x=>x.d.id==="food.grain")?.q).toBe(1001);
    expect(rows.find(x=>x.d.id==="raw.logs")?.q).toBeNull();
    expect(groups.every(g=>g.total===null)).toBe(true);
    expect(rows.some(x=>x.missing)).toBe(false);
  });
});
