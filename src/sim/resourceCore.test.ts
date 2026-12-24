import {describe,it,expect} from "vitest";
import {createItemLedger,emptyItemLedger,validBatch,validItemDef,accrueQuanta} from "./itemLedger";
import {emptyInventoryV2,readBagV2,movePocketV2,issueBatchV2,returnBatchV2,equipV2,unequipV2,inheritBagV2,promoteBagsV2,validInventoryV2} from "./inventoryV2";
import {CORE_TEST_REGISTRY as reg,TEST_OWNER as owner} from "./resourceCore.fixture";
const grain={itemId:"food.grain"},gear={itemId:"gear.tool.field.iron",quality:"sturdy",state:"used"} as const;
describe("integer item transactions",()=>{
 it("validates catalog units and keeps fractional production remainder independent of tick partition",()=>{
   const def=reg["food.grain"];expect(validItemDef(def)).toBe(true);
   for(const bad of [{...def,quantaPerUnit:1},{...def,era:6 as never},{...def,names:{ru:"",en:" "}}])expect(validItemDef(bad)).toBe(false);
   const whole=accrueQuanta(7,123,31)!;let q=0,r=0;for(let i=0;i<123;i++){const a=accrueQuanta(7,1,31,r)!;q+=a.q;r=a.remainder;}
   expect({q,remainder:r}).toEqual(whole);expect(accrueQuanta(Number.MAX_SAFE_INTEGER,2,1)).toBeNull();
 });
 it("reserves without duplicating and leaves both ends untouched when full",()=>{
   const state=emptyItemLedger(), cargo="shipment.test", l=createItemLedger(state,reg,(id)=>id===cargo?0.25:10000);
   expect(l.putProduction(owner,{...grain,q:1000})).toBe(true);
   const from={owner,...grain};expect(l.reserve("hold",from,800)).toBe(true);
   const before=JSON.stringify(state);expect(l.transfer(from,cargo,250)).toBe(false);expect(l.commit("hold",cargo)).toBe(false);expect(JSON.stringify(state)).toBe(before);
   expect(l.release("hold")).toBe(true);expect(l.reserve("h2",from,250)).toBe(true);expect(l.commit("h2",cargo)).toBe(true);expect(l.commit("h2",cargo)).toBe(false);
   expect(l.stockTotals([owner,owner]).rows).toEqual([{...grain,q:750}]);expect(l.read(cargo)).toEqual([{...grain,q:250}]);
 });
 it("refuses unknown, fractional, negative and overflowed records",()=>{
   const s=emptyItemLedger(),l=createItemLedger(s,reg);
   for(const q of [NaN,Infinity,-1,0,1.1,2**53])expect(l.putProduction(owner,{...grain,q})).toBe(false);
   expect(validBatch({...grain,q:1,quality:"normal"},reg)).toBe(false);
   expect(l.putProduction(owner,{itemId:"ghost",q:1})).toBe(false);expect(l.putProduction("__proto__",{...grain,q:1})).toBe(false);
   expect(l.putProduction(owner,{...grain,q:Number.MAX_SAFE_INTEGER})).toBe(true);expect(l.putProduction(owner,{...grain,q:1})).toBe(false);
 });
 it("conserves every service point at the safe-integer boundary under seeded splits/merges",()=>{
   const l=createItemLedger(emptyItemLedger(),reg);const max=Number.MAX_SAFE_INTEGER;
   expect(l.putProduction(owner,{...gear,q:max,serviceRemaining:max-18})).toBe(true);
   let seed=444;const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8);
   for(let i=0;i<200;i++){const b="other",n=1+rand();expect(l.transfer({owner,...gear},b,n)).toBe(true);
      expect(l.read(b)[0].serviceRemaining).toBe(Number(BigInt(max-18)*BigInt(n)/BigInt(max)));
      expect(l.transfer({owner:b,...gear},owner,n)).toBe(true);}
   expect(l.read(owner)).toEqual([{...gear,q:max,serviceRemaining:max-18}]);
 });
});
describe("paged personal ownership",()=>{
 it("issues, wears, inherits and returns a real batch including wear; does not mint on failure",()=>{
   const s=emptyItemLedger(),i=emptyInventoryV2(),l=createItemLedger(s,reg,id=>id==="full"?0:Infinity);
   l.putProduction(owner,{...gear,q:3,serviceRemaining:101});
   const id=0xffffffff;
   expect(issueBatchV2(i,id,l,{owner,...gear},2)).toBe(true);expect(equipV2(i,id,gear,"armor",reg)).toBe(false);
   expect(equipV2(i,id,gear,"tool",reg)).toBe(true);expect(equipV2(i,id,gear,"tool",reg)).toBe(false);
   expect(readBagV2(i,id).worn?.tool?.serviceRemaining).toBe(33);
   const before=JSON.stringify(i);expect(returnBatchV2(i,id,gear,1,l,"full")).toBe(false);expect(JSON.stringify(i)).toBe(before);
   expect(validInventoryV2(JSON.parse(before),reg)).toBe(true);expect(validInventoryV2(structuredClone(i),reg)).toBe(true);
   expect(unequipV2(i,id,"tool")).toBe(true);expect(equipV2(i,id,gear,"tool",reg)).toBe(true);
   expect(inheritBagV2(i,id,3)).toBe(true);expect(returnBatchV2(i,3,gear,2,l,owner)).toBe(true);
   expect(l.read(owner)).toEqual([{...gear,q:3,serviceRemaining:101}]);expect(i).toEqual(emptyInventoryV2());
 });
 it("does not share mutable bag/gear records with a queried view and can move a partial pocket",()=>{
    const i=emptyInventoryV2(),l=createItemLedger(emptyItemLedger(),reg);l.putProduction(owner,{...gear,q:3,serviceRemaining:20});
    expect(issueBatchV2(i,1,l,{...gear,owner},3)).toBe(true);expect(equipV2(i,1,gear,"tool",reg)).toBe(true);
    const v=readBagV2(i,1);v.entries[0].q=102;v.worn!.tool!.serviceRemaining=200;
    expect(readBagV2(i,1).entries[0].q).toBe(2);expect(readBagV2(i,1).worn!.tool!.serviceRemaining).toBe(6);
    expect(movePocketV2(i,1,2,gear,2)).toBe(true);expect(readBagV2(i,2).entries[0].serviceRemaining).toBe(14);
 });
 it("allocates only occupied pages and maps ordinal to resident exactly once, refusing conflicts atomically",()=>{
   const a=emptyInventoryV2(),b=emptyInventoryV2(),l=createItemLedger(emptyItemLedger(),reg);l.putProduction(owner,{...grain,q:3});
   for(const id of [1,999999])expect(issueBatchV2(a,id,l,{owner,...grain},1)).toBe(true);
   const before=JSON.stringify(a);expect(promoteBagsV2(a,b,()=>1)).toBe(false);expect(JSON.stringify(a)).toBe(before);expect(JSON.stringify(b)).toBe('{"version":2,"pages":{}}');
   expect(promoteBagsV2(a,b,id=>id+1)).toBe(true);expect(readBagV2(b,1000000).entries).toEqual([{...grain,q:1}]);expect(a.pages).toEqual({});
   expect(promoteBagsV2(a,b,id=>id)).toBe(true);expect(readBagV2(b,2).entries[0].q).toBe(1);
 });
 it("rejects malformed or duplicate rows and slot collisions",()=>{
   const bag={version:2,entries:[{...grain,q:2}]};
   for(const pages of [{"-1":{1:bag}},{0:{256:bag}},{0:{0:bag}},{0:{1:{...bag,entries:[...bag.entries,...bag.entries]}}},{0:{1:{...bag,worn:{tool:{...grain,serviceRemaining:2}}}}}])
      expect(validInventoryV2({version:2,pages},reg)).toBe(false);
 });
});
