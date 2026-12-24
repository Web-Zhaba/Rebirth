import {beforeAll,expect,it} from "vitest";
import {zeroStock} from "./goods";
import {startNeighborEconomy} from "./neighborEconomy";
import {buildNeighborLocal} from "./neighborLocal";
import {marketStrength} from "./production";
import type {Neighbor,Region} from "./region";
import {regionView} from "./regionView";
import {emptyRoads} from "./roads";
import {savedRegion} from "./saveMigrations";
import {availablePartnerMarkets,routeWork,throughPartnerGate,TRADE,tradeDay} from "./trade";
import {marketGateRoutes} from "./tradeRoutes";
import type {SimState} from "./types";

const village:Neighbor={id:"peer",name:["Сосед","Peer"],lng:42.1,lat:56,form:"monarchy",population:28};
const economy=startNeighborEconomy(village,"farm");
const gate={market:1,metres:1700,mode:"land" as const};
let town:SimState;
beforeAll(async()=>{town=(await buildNeighborLocal({...village,economy},async()=>({land:"forest",slope:1,elevation:200})))!;});
const region=(local?:SimState):Region=>({origin:[42,56],neighbors:[{...village,economy:local?{...economy,stock:local.stock}:economy,local}]});
const ship=(r:Region)=>tradeDay({...zeroStock(),logs:100},r,[{partnerId:village.id,give:"logs",get:"food",keep:0}],new Map([[village.id,[gate]]]),new Map([[1,4]]),{food:1000,goods:200,wood:200,stone:60});

it("uses the staffed market door at both ends, charges the full route, and preserves aggregate-era orders",()=>{
  const valid=region(town), access=availablePartnerMarkets(town)[0], ok=ship(valid)!,done=ok.swaps[0];
  expect(access.metres).toBeGreaterThan(0);
  expect(done.got/done.gave).toBeCloseTo(1);
  expect(done.points).toBeCloseTo(done.gave*TRADE.value.logs*routeWork(throughPartnerGate(gate,access.metres)));
  expect(regionView(valid,0).neighbors[0].scene?.marketApproach).toBe(access.metres);
  expect(savedRegion(ok.region)?.neighbors[0].local?.stores).toEqual(ok.region.neighbors[0].local?.stores);
  const old=ship(region())!.swaps[0];expect(old.points).toBeCloseTo(old.gave*TRADE.value.logs*routeWork(gate));
});
it("refuses a broken feeder, destroyed market, or traders employed only by a market disconnected from the gate",()=>{
  const market=marketGateRoutes(town)[0].market, b=town.buildings[market], remote=999;
  const misassigned={...town,buildings:{...town.buildings,[remote]:{...b,id:remote,door:[10000,10000] as [number,number]}},
    residents:Object.fromEntries(Object.entries(town.residents).map(([k,v])=>[k,v.job===market?{...v,job:remote}:v]))};
  expect(marketStrength(misassigned).get(remote)).toBeGreaterThan(0);
  for(const local of [{...town,roads:emptyRoads()},{...town,buildings:{...town.buildings,[market]:{...b,durability:0}}},misassigned]){
    const r=region(local),before=structuredClone(r);
    expect(ship(r)).toBeNull();expect(r).toEqual(before);
    expect(regionView(r,0).neighbors[0].scene?.marketApproach).toBeNull();
  }
});
