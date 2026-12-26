import {describe,it,expect} from "vitest";
import {consumePoolService,createItemLedger,emptyItemLedger,validBatch,takeBatch} from "./itemLedger";
import {ITEM_REGISTRY,fullService} from "./goods";
import type {Batch,ItemLedgerState} from "./itemTypes";
import {clotheDay,toolWork,freeQ,crewToolWork} from "./resourceNeeds";
import {emptyInventoryV2} from "./inventoryV2";
import {RECIPE_BY_ID,recipeForecast,runRecipe,type WorkContext} from "./resourceRecipes";
const owner="settlement.test/store/0",outer="settlement.test/store/1",tool="gear.tool.field.simple",coat="gear.clothing.warm",MAX=Number.MAX_SAFE_INTEGER;
const gear=(itemId:string,q:number,serviceRemaining:number,state:Batch["state"]="new"):Batch=>({itemId,q,serviceRemaining,state,quality:"normal"});
function reference(state:ItemLedgerState,owner:string,live:Batch,amount:number,unit:number){
  const free=freeQ(state,owner,live);if(!free||!live.serviceRemaining)return 0;
  const temp:ItemLedgerState={owners:{[owner]:state.owners[owner]},reservations:state.reservations},l=createItemLedger(temp,ITEM_REGISTRY);
  const service=Number(BigInt(live.serviceRemaining)*BigInt(free)/BigInt(live.q)),n=Math.min(amount,service);
  if(!n||!l.consume({owner,...live},free))return 0;
  const remain=service-n,count=Math.min(free,Math.ceil(remain/unit));
  if(remain&&!l.putProduction(owner,{...live,state:"used",q:count,serviceRemaining:remain}))return 0;
  if(temp.owners[owner])state.owners[owner]=temp.owners[owner];else delete state.owners[owner];return n;
}
describe("active local V5 perf equivalence",()=>{
 it("scoped crew scans match independent worker calls as tool wear and rank change",()=>{
   for(let seed=1;seed<90;seed++){
     const state=emptyItemLedger(),l=createItemLedger(state,ITEM_REGISTRY),inv=emptyInventoryV2();
     l.putProduction(owner,gear(tool,1,100+seed,"used"));
     l.putProduction(outer,gear(tool,2,2*fullService(tool)));
     l.putProduction(owner,{itemId:"gear.tool.workshop.simple",q:1,state:"new",quality:"normal",serviceRemaining:fullService("gear.tool.workshop.simple")});
     if(seed%2===0)l.reserve("hold",{owner:outer,itemId:tool,quality:"normal",state:"new"},1);
     const expected=structuredClone(state),bag=structuredClone(inv),owners=[outer,owner,outer];
     const draws=Array.from({length:50},(_,i)=>({id:i+1,n:1+(i*seed)%389}));
     const reference=draws.map(x=>toolWork(expected,owners,bag,x.id,"field",x.n)),actual:ReturnType<typeof toolWork>[]=[];
     crewToolWork(state,owners,inv,"field",work=>{for(const x of draws)actual.push(work(x.id,x.n));});
     expect(actual).toEqual(reference);expect(state).toEqual(expected);expect(inv).toEqual(bag);
   }
 });
 it("matches the former atomic temporary-ledger path for seeded reservations, used/new pools and exhausted gear",()=>{
   let seed=5507;const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8);
   for(let i=0;i<600;i++){
     const item=i%2===0?tool:coat,unit=fullService(item),qty=1+rand()%80,max=qty*unit;
     const live=gear(item,qty,rand()%(max+1),"new"),state=emptyItemLedger(),l=createItemLedger(state,ITEM_REGISTRY);
     expect(l.putProduction(owner,live)).toBe(true);
     if(i%3===0)l.putProduction(owner,gear(item,2,100,"used"));
     if(i%5!==0)expect(l.reserve("hold",{owner,...live},1+rand()%qty)).toBe(true);
     const expected=structuredClone(state),snapshot=structuredClone(state),request=1+rand()%250000;
     const n=reference(expected,owner,live,request,unit);
     expect(consumePoolService(state,ITEM_REGISTRY,owner,live,request,unit)).toBe(n);
     expect(state).toEqual(expected);expect(state.reservations).toEqual(snapshot.reservations);
     if(n===0)expect(state).toEqual(snapshot);
   }
 });
 it("retains rank/tie ordering, does not double-consume duplicate owners, and uses personal-free pools correctly",()=>{
   const state=emptyItemLedger(),l=createItemLedger(state,ITEM_REGISTRY),inv=emptyInventoryV2();
   l.putProduction(owner,gear(tool,1,100));
   l.putProduction(outer,gear(tool,1,fullService(tool)));
   l.reserve("locked",{owner,...gear(tool,1,100)},1);
   l.putProduction(owner,gear(coat,1,500));l.putProduction(outer,gear("gear.clothing.shirt",1,500));
   expect(toolWork(state,[owner,outer,outer],inv,1,"field",150)).toMatchObject({communal:150,personal:0,uncovered:0});
   expect(state.owners[owner][0].serviceRemaining).toBe(100);expect(state.owners[outer].find(b=>b.itemId===tool)?.serviceRemaining).toBe(fullService(tool)-150);
   expect(clotheDay(state,[outer,owner,owner],inv,1,true)).toEqual({served:1,coatShare:1});
   expect(state.owners[owner].find(b=>b.itemId===coat)?.serviceRemaining).toBe(400);
 });
 it("refuses malformed or unsafe amounts and proves service bound vs bigint around the exact-integer edge",()=>{
    for(const item of [tool,coat])for(const q of [1,2,Math.floor(MAX/fullService(item)),Math.ceil(MAX/fullService(item)),MAX]){
      const cap=fullService(item);
      for(const service of [0,1,cap-1,cap,MAX-1,MAX,MAX+1,-1,1.5,NaN]){
       const good=Number.isSafeInteger(service)&&service>=0&&BigInt(service)<=BigInt(q)*BigInt(cap);
       expect(validBatch(gear(item,q,service),ITEM_REGISTRY),[item,q,service].join(":")).toBe(good);
       if(good){const part=takeBatch([gear(item,q,service)],gear(item,q,service),q)!;expect(part.taken.serviceRemaining).toBe(service);}
      }
    }
    const state=emptyItemLedger(),bad=gear(tool,1,fullService(tool)+1);state.owners[owner]=[bad];
    expect(consumePoolService(state,ITEM_REGISTRY,owner,bad,1,fullService(tool))).toBe(0);
    expect(consumePoolService(state,ITEM_REGISTRY,owner,bad,-1,fullService(tool))).toBe(0);
    expect(state.owners[owner]).toEqual([bad]);
 });
 it("keeps recipe previews exact and leaves rejected store trials untouched for shared reservations/capacity",()=>{
   for(const name of ["preserve","bread","fittings","steel","equipment","electricGoods","make.gear.tool.field.simple"]){
     const recipe=RECIPE_BY_ID.get(name);if(!recipe)continue;
     const state=emptyItemLedger(),l=createItemLedger(state,ITEM_REGISTRY);
     for(const input of recipe.inputs)for(const id of input.ids)l.putProduction(owner,{itemId:id,q:input.q*3,...(ITEM_REGISTRY[id].category==="food"&&{state:"fresh" as const})});
     if(recipe.inputs.length){const id=recipe.inputs[0].ids[0];l.reserve("hold",{owner,itemId:id,...(ITEM_REGISTRY[id].category==="food"&&{state:"fresh" as const})},recipe.inputs[0].q);}
     for(const mode of ["hand","mechanical","electric"] as const){
       const c:WorkContext={state:structuredClone(state),stores:[owner,outer,owner],capacity:()=>1000,era:5,role:recipe.role,techs:recipe.unlock?[recipe.unlock]:[],season:1,hours:recipe.laborHours*2,sourceCycles:recipe.site?{[recipe.site]:2}:{},machineService:2,powerAvailable:2,mode};
       const before=JSON.stringify(c.state),forecast=recipeForecast(c,recipe);expect(JSON.stringify(c.state)).toBe(before);
       expect(runRecipe(c,recipe)).toEqual(forecast);expect(c.state.reservations).toEqual(state.reservations);
       const rejected={...c,state:structuredClone(state),capacity:()=>0},raw=JSON.stringify(rejected.state);
       expect(runRecipe(rejected,recipe).cycles).toBe(0);expect(JSON.stringify(rejected.state)).toBe(raw);
     }
   }
 });
});
