import {describe,it,expect} from "vitest";
import {requisitionOrder} from "./resourceSupplyModel";
import type {SupplyChoice} from "./resourcePort";
const row:SupplyChoice={itemId:"gear-class-example",available:true,maxQty:3,priceMinor:25,sequence:7};
describe("worker supply choices",()=>{
 it("copies the exact worker-issued sequence and positive whole count",()=>{expect(requisitionOrder(row,"2")).toEqual({itemId:row.itemId,q:2,sequence:7});expect(requisitionOrder({...row,sequence:8},"2")?.sequence).toBe(8)});
 it("rejects unavailable, stale/readless, out-of-range and fractional requests",()=>{for(const q of ["0","-1","1.5","4","1e0","","9007199254740992"])expect(requisitionOrder(row,q)).toBeNull();expect(requisitionOrder({...row,available:false,reason:["Нет места","No room"]},"1")).toBeNull();expect(requisitionOrder(undefined,"1")).toBeNull()});
});
