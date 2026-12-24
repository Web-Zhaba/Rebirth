import {describe,it,expect} from "vitest";
import {prepareMarketWorld,commitCharter,moneySupply,tradeAccount,transfer,type MarketContext,type MarketWorld} from "./marketDomain";
import {CANON_VERSION,WORLD_CURRENCY,type WorldState,type WorldSettlement} from "./worldTypes";
import {batchOf} from "./resourceEvents";
import {fullService} from "./goods";
import {demandFor} from "./worldEconomy";
import {equipInitialMarkets,advanceWorldDay,exportSurplus,availableMarketBatches,type Hub} from "./worldEconomy";
import {aggregatePorts,currentMarketPorts} from "./marketRuntime";
import {networkTradeRoute} from "./worldMarketRoutes";
import {advanceShipments,recallShipment,occupiedCarts} from "./shipmentLedger";
import {chooseAIOrder} from "./aiMarketOrder";
import {validateMarketWorld} from "./worldMarketValidation";
import {marketBatchPrice} from "./marketQuotes";
import type {Batch} from "./itemTypes";
const A="settlement.qa.a",B="settlement.qa.b",P="settlement.player.01",F="faction.qa.a",G="faction.qa.b";
const town=(id:string,ownerId:string):WorldSettlement=>({id,ownerId,cultureId:"culture.qa",lngLat:[0,0],eraId:2,population:10,mode:"aggregate",batches:[]});
function start():MarketWorld{
 const factions=Object.fromEntries([[F,A],[G,B]].map(([id,capitalId])=>[id,{id,canonId:id,leaderId:id+".leader.01",capitalId,treasuryAccountId:id+"/treasury",institutions:[],doctrine:{}}]));
 const base:WorldState={canonVersion:CANON_VERSION,seed:1,day:0,playerSettlementId:"",factions,settlements:{[A]:town(A,F),[B]:town(B,G)},territory:{},shipments:{},money:{currency:WORLD_CURRENCY,balances:{},escrow:{}}};
 const initial=equipInitialMarkets(prepareMarketWorld(base),()=>"independent"),w=commitCharter(initial,{...initial,playerSettlementId:P,settlements:{...initial.settlements,[P]:{id:P,ownerId:F,cultureId:"culture.qa",lngLat:[0,0],eraId:2,population:10,mode:"localRef",localRef:P,revision:0}}})!;
 // Explicit QA opening stock: no change to default canon or any saved player's stock. 
 const x={...w.settlements[A],mode:"aggregate" as const,batches:[batchOf("food.grain",100000)]},y={...w.settlements[B],mode:"aggregate" as const,batches:[batchOf("raw.logs",10000)]};
 return {...w,settlements:{...w.settlements,[A]:x,[B]:y}};
}
const route=networkTradeRoute([{id:"qa.synthetic.edge",a:A,b:B,metres:4800,open:true}]); // Unit-test topology ONLY.
const hubs:Record<string,Hub>={[A]:{role:"capital",suppliers:[],needs:[{priority:"materials",ids:["raw.logs"],q:3000}]},[B]:{role:"independent",suppliers:[A]}};
const day={day:1,season:0 as const,hubs,updateCells:()=>{}};
const context=(w:MarketWorld):MarketContext=>{const c:MarketContext={world:w,ports:aggregatePorts(w),locals:{},route};return {...c,ports:currentMarketPorts(c,hubs,0)};};
const noCash=(w:MarketWorld)=>transfer(w,tradeAccount(B),G+"/treasury",w.money.balances[tradeAccount(B)],"service",1)!;
const stock=(w:MarketWorld,id:string,item:string)=>{const a=w.settlements[id];return a.mode==="aggregate"?a.batches.filter(b=>b.itemId===item).reduce((n,b)=>n+b.q,0):0};
const total=(w:MarketWorld,item:string)=>stock(w,A,item)+stock(w,B,item)+Object.values(w.shipments).flatMap(j=>[...j.cargo,...j.returnCargo]).filter(b=>b.itemId===item).reduce((n,b)=>n+b.q,0);
describe("unassisted AI offers on bounded test topology (not real-route evidence)",()=>{
 it("selects a seller's true surplus, escrows cash and delivers only after actual aggregate travel",()=>{
  const w=start(),ctx=context(w),next=advanceWorldDay(ctx,day),jobs=Object.values(next.world.shipments);expect(jobs).toHaveLength(1);
  const j=jobs[0];expect(j.from).toBe(A);expect(j.to).toBe(B);expect(j.payment).toBe("money");expect(j.quoteMinor).toBeGreaterThan(0);
  expect(stock(next.world,B,"food.grain")).toBe(0);
  expect(stock(next.world,A,"food.grain")).toBe(100000-7000-j.cargo[0].q);expect(total(next.world,"food.grain")).toBe(93000);
  expect(next.world.money.balances[tradeAccount(A)]).toBe(w.money.balances[tradeAccount(A)]);
  expect(next.world.money.escrow[j.id].minor).toBe(j.quoteMinor);expect(moneySupply(next.world.money)).toBe(moneySupply(w.money));
  expect(advanceWorldDay(next,day)).toBe(next);
  const mid=advanceShipments(next,j.duration-1),raw=JSON.parse(JSON.stringify(mid.world));expect(validateMarketWorld(raw)).toBe(true);
  expect(stock(mid.world,B,"food.grain")).toBe(0);
  const done=advanceShipments({...mid,world:raw},1);expect(stock(done.world,B,"food.grain")).toBe(j.cargo[0].q);
  expect(done.world.money.balances[tradeAccount(A)]).toBe(w.money.balances[tradeAccount(A)]+j.goodsMinor);
  expect(total(done.world,"food.grain")).toBe(93000);expect(moneySupply(done.world.money)).toBe(moneySupply(w.money));
 });
 it("when the buyer has no cash, negotiates actual reciprocal demand, blocks/reloads, and settles both lots once",()=>{
  const w=noCash(start()),ctx=context(w),next=advanceWorldDay(ctx,day),j=Object.values(next.world.shipments)[0];
  expect(j?.payment).toBe("barter");expect(j.cargo[0].itemId).toBe("food.grain");expect(j.returnCargo[0].itemId).toBe("raw.logs");
  expect(j.quoteMinor).toBe(0);expect(next.world.money).toEqual(w.money);expect(stock(next.world,B,"raw.logs")).toBe(10000-j.returnCargo[0].q);
  expect(total(next.world,"food.grain")).toBe(93000);expect(total(next.world,"raw.logs")).toBe(10000);
  expect(occupiedCarts(Object.values(next.world.shipments),A)).toBe(1);expect(occupiedCarts(Object.values(next.world.shipments),B)).toBe(1);
  const mid=advanceShipments(next,20),park=advanceShipments({...mid,route:()=>undefined},30),raw=JSON.parse(JSON.stringify(park.world));
  expect(validateMarketWorld(raw)).toBe(true);expect(park.world.shipments[j.id]).toMatchObject({status:"blocked",travelled:20});
  const resumed=advanceShipments({...park,world:raw,route},j.duration-20);
  expect(resumed.world.shipments).toEqual({});expect(stock(resumed.world,A,"raw.logs")).toBe(j.returnCargo[0].q);expect(stock(resumed.world,B,"food.grain")).toBe(j.cargo[0].q);
  expect(total(resumed.world,"food.grain")).toBe(93000);expect(total(resumed.world,"raw.logs")).toBe(10000);expect(resumed.world.money).toEqual(w.money);
  expect(advanceShipments(resumed,99)).toBe(resumed);
 });
 it("aggregates actual B crew service without resident bags; unloaded/worn tools change yield and demand",()=>{
  const base=start(),n=base.settlements[A],b=base.settlements[B];if(n.mode!=="aggregate"||b.mode!=="aggregate")throw Error("fixture");
  const tool=batchOf("gear.tool.field.simple",1),w={...base,settlements:{...base.settlements,[A]:{...n,batches:[...n.batches,tool]}}};
  const work:Hub={role:"supplies",suppliers:[],hours:10,works:[{recipeId:"grain",hours:10}],sourceCycles:{harvest:100},needs:[{priority:"service",ids:["gear.tool.field.simple"],q:1,servicePoints:fullService(tool.itemId)}]};
  const options={...day,hubs:{[A]:work,[B]:{role:"independent",suppliers:[]} satisfies Hub}};
  const loaded=advanceWorldDay(context(w),options).world,unloaded=advanceWorldDay(context(base),options).world;
  expect(stock(loaded,A,"food.grain")-stock(unloaded,A,"food.grain")).toBe(8000);
  const remaining=(loaded.settlements[A] as Extract<WorldSettlement,{mode:"aggregate"}>).batches.find(x=>x.itemId===tool.itemId);
  expect(remaining?.serviceRemaining).toBe(fullService(tool.itemId)-1000);
  expect(remaining?.state).toBe("used");
  const needs=demandFor(context(loaded),A,work,0);expect(needs.find(x=>x.ids.includes(tool.itemId))?.shortage).toBe(1);
  expect(moneySupply(loaded.money)).toBe(moneySupply(w.money));expect(Object.hasOwn(loaded.settlements[A],"inventory")).toBe(false);
 });
 it("uncovered staffed hours complete available crop at B's 50% rate; exhausted source/cap does not wear extra tools",()=>{
  const base=start(),n=base.settlements[A];if(n.mode!=="aggregate")throw Error("fixture");
  const tool=batchOf("gear.tool.field.simple",1),w={...base,settlements:{...base.settlements,[A]:{...n,batches:[...n.batches,tool]}}};
  const field:Hub={role:"supplies",suppliers:[],hours:25,works:[{recipeId:"grain",hours:25}],sourceCycles:{harvest:20}};
  const options={...day,hubs:{[A]:field}};
  const bare=advanceWorldDay(context(base),options).world,full=advanceWorldDay(context(w),options).world;
  // 20 kg × .625 effective hours = 12.5 effective hours. The vacant-tool crew
  // has 25 real hours at 50%; equipped crew spends 12.5 real hours, not its entire shift.
  expect(stock(bare,A,"food.grain")).toBe(113000);expect(stock(full,A,"food.grain")).toBe(113000);
  const remaining=(x:MarketWorld)=>(x.settlements[A] as Extract<WorldSettlement,{mode:"aggregate"}>).batches.find(b=>b.itemId===tool.itemId)?.serviceRemaining;
  expect(remaining(full)).toBe(tool.serviceRemaining!-1250);
  const ctx=context(w),noCapacity={...ctx,ports:{...ctx.ports,[A]:{...ctx.ports[A],capacity:(_o:string,g:string)=>g==="food"?100:1000}}};
  const held=advanceWorldDay(noCapacity,options).world;
  expect(stock(held,A,"food.grain")).toBe(93000);expect(remaining(held)).toBe(tool.serviceRemaining);
 });
 it("does not wear aggregate tools when the actual recipe is locked by B knowledge",()=>{
  const base=start(),n=base.settlements[A];if(n.mode!=="aggregate")throw Error("fixture");
  const tool=batchOf("gear.tool.workshop.simple",2),w={...base,settlements:{...base.settlements,[A]:{...n,batches:[...n.batches,tool,batchOf("raw.logs",1000),batchOf("raw.stone",1000)]}}};
  const forge:Hub={role:"workshop",suppliers:[],hours:80,techs:[],works:[{recipeId:"make.gear.tool.field.simple",hours:80}]};
  const next=advanceWorldDay(context(w),{...day,hubs:{[A]:forge}}).world;
  expect(stock(next,A,"gear.tool.field.simple")).toBe(0);
  expect((next.settlements[A] as Extract<WorldSettlement,{mode:"aggregate"}>).batches.find(b=>b.itemId===tool.itemId)).toEqual(tool);
 });
 it("a shared food basket is preserved, and raw material reserves are not duplicated by subtype",()=>{
  const r=context(start()),rows=availableMarketBatches(r,A),grain=rows[0];expect(exportSurplus(r,A,rows,grain,hubs[A],0)).toBe(72000);
  const wood=availableMarketBatches(r,B)[0];
  expect(exportSurplus(r,B,[wood],wood,{role:"capital",suppliers:[],needs:[{priority:"materials",ids:["raw.logs","mat.planks"],q:9000}]},0)).toBe(1000);
  expect(exportSurplus(r,B,[wood],wood,{role:"capital",suppliers:[],needs:[{priority:"materials",ids:["raw.logs","mat.planks"],q:10000}]},0)).toBe(0);
 });
 it("a failed physical route cannot generate a trade; a return with full sender retains both lots and refunds once",()=>{
  const w=noCash(start()),empty=advanceWorldDay({...context(w),route:()=>undefined},day);expect(empty.world.shipments).toEqual({});expect(empty.world.money).toEqual(w.money);
  const c=advanceWorldDay(context(w),day),j=Object.values(c.world.shipments)[0],mid=advanceShipments(c,20);
  const recall=recallShipment(mid,j.id,A);if(!recall.ok)throw Error(recall.reason);
  const full={...recall.ctx,ports:{...recall.ctx.ports,[A]:{...recall.ctx.ports[A],capacity:()=>0}}};
  const held=advanceShipments(full,20);expect(held.world.shipments[j.id]).toMatchObject({status:"blocked",recalling:true,travelled:0});
  expect(total(held.world,"food.grain")).toBe(93000);expect(total(held.world,"raw.logs")).toBe(10000);
  const done=advanceShipments({...held,ports:recall.ctx.ports},1);expect(done.world.shipments).toEqual({});
  expect(stock(done.world,A,"food.grain")).toBe(93000);expect(stock(done.world,B,"raw.logs")).toBe(10000);expect(done.world.money).toEqual(w.money);
 });
});
