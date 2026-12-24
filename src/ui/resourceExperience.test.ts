import {describe,it,expect} from "vitest";
import {amountQ,batchKey,batchName,money,qty,roman} from "./resourceText";
import {atlasWindow} from "../view/politicalAtlas";
import type {ItemRegistry} from "../sim/itemTypes";
const r:ItemRegistry={grain:{id:"grain",names:{ru:"Зерно",en:"Grain"},family:"grain",era:1,category:"food",unit:"kg",quantaPerUnit:1000,massTonnesPerUnit:.001,capacityGroup:"food",capacityPerUnit:1,cartLoadUnits:1,basePriceMinor:2}};
describe("resource display contract",()=>{
 it.each([[100,"1 талер"],[200,"2 талера"],[500,"5 талеров"],[1100,"11 талеров"],[2100,"21 талер"],[10000,"100 талеров"],[125,"1,25 талера"]])("Russian minor-unit amount %s", (minor,out)=>expect(money(Number(minor),"ru")).toBe(out));
 it("English uses whole and fractional thalers",()=>{expect(money(100,"en")).toBe("1 thaler");expect(money(101,"en")).toBe("1.01 thalers");expect(money(10000,"en")).toBe("100 thalers")});
 it("never rounds an illegal batch",()=>{expect(amountQ("1,125",1000)).toBe(1125);for(const q of ["0","-1","1.1","1e3","1.0001","2x"])expect(amountQ(q,1)).toBeNull()});
 it("keeps otherwise identical lots separate",()=>{expect(batchKey({itemId:"grain",state:"fresh"})).not.toBe(batchKey({itemId:"grain",state:"aging"}));expect(batchName(r,{itemId:"grain",state:"aging"})).toContain("теряет свежесть");expect(qty(r,"grain",1500)).toBe("1,5 кг")});
 it("renders all actual era ids",()=>expect([1,2,3,4,5].map(roman)).toEqual(["I","II","III","IV","V"]));
 it("requests only the visible side of the date line at local scales",()=>{const {bounds:[w,s,e,n],lod}=atlasWindow([179.9,60],100,[1200,600]);expect(w).toBeGreaterThan(e);expect(s).toBeLessThan(60);expect(n).toBeGreaterThan(60);expect(lod).toBe(5)});
 it("caps polar/global view bounds",()=>expect(atlasWindow([100,-80],100000,[1200,600]).bounds).toEqual([-180,-90,180,90]));
});
