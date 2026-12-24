import {describe,it,expect} from "vitest";
import {CANON_NODES,CANON_FACTIONS,INITIAL_RELATIONS} from "./worldCanon";
import {makeWorld,applyFoundingGeography,canonIdentity,canonRoster,validWorldIdentities} from "./worldSeed";
import {recalculateAffectedCells} from "./worldTerritory";
import {prepareMarketWorld,commitCharter,moneySupply,tradeAccount,type MarketContext} from "./marketDomain";
import {canonicalHubs,aggregatePorts,currentMarketPorts} from "./marketRuntime";
import {networkTradeRoute,type TradeEdge} from "./worldMarketRoutes";
import {advanceWorldDay,equipInitialMarkets,demandFor} from "./worldEconomy";
import {advanceShipments,dispatchOrder,recallShipment} from "./shipmentLedger";
import {validateMarketWorld} from "./worldMarketValidation";
import {parseSaveV5} from "./saveV5";
import {emptyInventoryV2} from "./inventoryV2";
import {ITEM_REGISTRY} from "./goods";
import {emptyItemLedger} from "./itemLedger";
import {CANON_VERSION} from "./worldTypes";

const roles=Object.fromEntries(CANON_NODES.map(n=>[n.id,n.role]));
function start(){
 const before=equipInitialMarkets(prepareMarketWorld(makeWorld(),INITIAL_RELATIONS),id=>roles[id]),lngLat=[6.7,51.15] as const;
 const req={name:"Pilot",lngLat,factionId:"faction.masonry",clientNonce:"market.canon.1",canonVersion:CANON_VERSION};
 const stage=applyFoundingGeography(before,req,{lngLat,dry:true});if(!stage.allowed)throw Error(stage.reason);
 const w=commitCharter(before,stage.world)!;
 return {w,lngLat,player:w.playerSettlementId,supply:moneySupply(before.money)};
}
describe("canonical world economic replay",()=>{
 it("passes the real A2 reader with C identities and D data; rejects corrupt extension",()=>{
  const {w,lngLat,player}=start();const raw={version:5,city:{name:"QA",lng:lngLat[0],lat:lngLat[1],foundedAt:1},sim:{gameMinutes:0,settlementId:player,ledger:emptyItemLedger(),inventory:emptyInventoryV2()},world:w};
  const policy={items:ITEM_REGISTRY,canon:canonIdentity,roster:canonRoster,owner:()=>true,resident:()=>true,localRef:(r:string,id:string)=>r===id,worldExtension:validateMarketWorld};
  const saved=JSON.parse(JSON.stringify(raw));expect(parseSaveV5(saved,policy)?.world).toEqual(w);
  expect(validWorldIdentities(w)).toBe(true);expect(w.money.balances[tradeAccount(player)]).toBe(10000);expect(Object.keys(w.factions)).toHaveLength(19);
  saved.world.market.supply++;expect(parseSaveV5(saved,policy)).toBeNull();
  const [cap,supply]=CANON_FACTIONS[0].nodes,ports=aggregatePorts(w);ports[cap.id]={...ports[cap.id],demand:()=>10000};
  const route=networkTradeRoute([{id:"qa.link",a:supply.id,b:cap.id,metres:4800,open:true}]);
  const order=dispatchOrder({world:w,locals:{},ports,route},{from:supply.id,to:cap.id,seq:1,offer:{itemId:"food.grain",state:"fresh",q:8000},payment:{mode:"money"}});
  if(!order.ok)throw Error(order.reason);const mid=advanceShipments(order.ctx,30),packed=JSON.parse(JSON.stringify({...raw,world:mid.world}));
  const parsed=parseSaveV5(packed,policy);expect(parsed?.world).toEqual(mid.world);if(!parsed||!("market" in parsed.world))throw Error("V5");
  const resumed={...mid,world:packed.world};const recall=recallShipment(resumed,order.id,cap.id);if(!recall.ok)throw Error(recall.reason);
  expect(advanceShipments(recall.ctx,30).world.money).toEqual(w.money);
  packed.world.shipments[order.id].feeMinor++;expect(parseSaveV5(packed,policy)).toBeNull();
 });
 it("runs 120 days / 57 autonomous towns on a fixed benchmark contract graph; no duplicate daily consumption or mint",()=>{
  const {w,supply}=start(),edges:TradeEdge[]=[];
  // Synthetic approved market contracts for repeatable load, NOT a global geographical route map.
  for(const f of CANON_FACTIONS){const [cap,supplier,workshop]=f.nodes;
   edges.push({id:"qa."+f.key+".1",a:cap.id,b:supplier.id,open:true,metres:45000},{id:"qa."+f.key+".2",a:workshop.id,b:supplier.id,open:true,metres:58000});}
  const run=()=>{
   let ctx:MarketContext={world:w,locals:{},ports:aggregatePorts(w),route:networkTradeRoute(edges)},active=0,moved=0;const dt:number[]=[];
   for(let day=1;day<=120;day++){
    const t=performance.now(),season=(Math.floor((day-1)/8)%4) as 0|1|2|3;
    ctx=advanceShipments(ctx,1440);const hubs=canonicalHubs(ctx.world,roles,edges,season);
    ctx={...ctx,ports:currentMarketPorts(ctx,hubs,season)};
    const options={day,season,hubs,updateCells:recalculateAffectedCells};
    ctx=advanceWorldDay(ctx,options);const count=Object.keys(ctx.world.shipments).length;active=Math.max(active,count);moved+=count;
    dt.push(performance.now()-t);
    expect(advanceWorldDay(ctx,options)).toBe(ctx);expect(moneySupply(ctx.world.money)).toBe(supply);expect(count).toBeLessThanOrEqual(64);
    if(day===50)ctx={...ctx,world:JSON.parse(JSON.stringify(ctx.world))};
   }
   expect(validateMarketWorld(JSON.parse(JSON.stringify(ctx.world)))).toBe(true);
   const times=dt.slice(8).sort((a,b)=>a-b);
   return {world:ctx.world,mean:times.reduce((a,b)=>a+b)/times.length,p95:times[Math.floor(times.length*.95)],max:times.at(-1),active,moved};
  };
  const a=run(),b=run();expect(a.world).toEqual(b.world);expect(a.active).toBeGreaterThan(0);
  const bytes=new TextEncoder().encode(JSON.stringify(a.world)).length;
  console.info("MARKET_BENCH",JSON.stringify({towns:57,player:1,days:120,edges:edges.length,supply,meanMs:a.mean,p95Ms:a.p95,maxMs:a.max,secondMeanMs:b.mean,secondP95Ms:b.p95,bytes,maxCaravans:a.active,caravanDays:a.moved}));
 },60000);
 it("one deficit is shared by interchangeable foods; pending cargo and completion of queued work reduce demand once",()=>{
  const {w}=start(),ids=CANON_FACTIONS[0].nodes.map(n=>n.id),[id]=ids,ctx:MarketContext={world:w,locals:{},route:()=>undefined,ports:aggregatePorts(w)};
  const n=w.settlements[id];if(n.mode!=="aggregate")throw Error();
  ctx.world={...w,settlements:{...w.settlements,[id]:{...n,batches:[{itemId:"food.fish",q:20000}]}}};
  const need=demandFor(ctx,id,{role:"capital",suppliers:[],needs:[{priority:"service",ids:["mat.machineParts"],q:10,alreadyQueued:8}]},0);
  expect(need[0].shortage).toBe(n.population*700*4-20000);expect(need[0].ids).toContain("food.meat");expect(need[1].shortage).toBe(2);
 });
});
