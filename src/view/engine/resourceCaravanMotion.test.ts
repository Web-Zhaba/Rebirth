import {describe,it,expect} from "vitest";
import {CaravanMotion} from "./caravanMotion";
import {visibleJobs,type RoadFreight} from "./caravanVisual";
const one:RoadFreight={id:"test/shipment/1",path:[[0,0],[0,30],[40,30]],metres:70,started:10,speed:1,progress:10/70,returning:false,status:"outbound",cargo:[{side:0,kind:"food",qty:8}]};
describe("read-only canonical cargo in the road renderer",()=>{
 it("a cash order has one visible cargo, never a made-up payment cart",()=>{const m=new CaravanMotion();const rows=m.nearby(visibleJobs({resourceCaravans:[one]}),15,[0,0]);expect(rows.map(p=>[p.side,p.kind,p.at])).toEqual([[0,"food",[0,15]]]);expect(m.nearby([{...one,cargo:[]}],15,[0,0])).toEqual([])});
 it("real barter has two sides and an empty return never sprouts a second wagon",()=>{const m=new CaravanMotion(),both={...one,cargo:[...one.cargo,{side:1 as const,kind:"planks" as const,qty:2}]};
 const rows=m.nearby([both],10,[0,0]).sort((a,b)=>a.side-b.side);expect(rows.map(p=>p.kind)).toEqual(["food","planks"]);expect(rows[1].at[0]).toBeCloseTo(30);expect(rows[1].at[1]).toBe(30);expect(rows[1].dir[0]).toBe(-1);
 expect(m.nearby([{...both,cargo:[...one.cargo,{side:1,kind:"planks",qty:0}]}],10,[0,0])).toHaveLength(1)});
 it("blocked cargo freezes and recall retraces the very same road",()=>{const m=new CaravanMotion(),blocked={...one,status:"blocked" as const};expect(m.nearby([blocked],10,[0,0])).toEqual(m.nearby([blocked],500,[0,0]));const p=m.nearby([{...one,returning:true,status:"returning"}],13,[0,0])[0];expect(p.at[1]).toBeCloseTo(7);expect(p.dir[1]).toBe(-1);expect(m.nearby([],13,[0,0])).toEqual([])});
 it("a V5 empty projection wins over V4 cargo",()=>{const m=new CaravanMotion();expect(m.nearby(visibleJobs({resourceCaravans:[]}),22,[0,0])).toEqual([])});
});
