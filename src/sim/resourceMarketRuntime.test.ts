import {beforeAll,describe,expect,it} from "vitest";
import geo from "../../dev/caravan-canada.json";
import type {Region,Neighbor} from "./region";
import type {SimState} from "./types";
import {makeFrame} from "../world/frame";
import {buildNeighborLocal} from "./neighborLocal";
import {startNeighborEconomy,type Specialty} from "./neighborEconomy";
import {makeWildland,WILD_SIDE} from "./wildland";
import {emptyInventoryV2} from "./inventoryV2";
import {emptyResourceEconomy,type ResourceTown} from "./resourceTown";
import {batchOf} from "./resourceEvents";
import {prepareMarketWorld,commitCharter,moneySupply,tradeAccount,type MarketWorld} from "./marketDomain";
import {CANON_VERSION,WORLD_CURRENCY,type WorldState,type WorldSettlement} from "./worldTypes";
import {marketContext,advanceMarketTick,quoteResourceOrder,dispatchResourceOrder,recallResourceOrder,resourceMarketRead,resourceCaravanView,resourceDiplomacyRead,decideResourceTreaty,type ResourceMarketRuntime} from "./resourceMarketRuntime";
import {makeWorld,includeIndependentCommunities,applyFoundingGeography} from "./worldSeed";
import {CANON_NODES,INDEPENDENT_NODES,INITIAL_RELATIONS} from "./worldCanon";
import {canonicalCorridorCandidates,type CertifiedAggregateCorridor} from "./canonRegionSurvey";
import {equipInitialMarkets} from "./worldEconomy";
import {dispatchOrder,advanceShipments} from "./shipmentLedger";
import {offerTreaty} from "./politics";
import type {Order} from "./resourceRead";
import {marketGateRoutes} from "./tradeRoutes";
import {marketStrength} from "./production";
import {sameBatch} from "./itemLedger";

const P="settlement.player.01",F="faction.qa",G="faction.other";
let fixture:ResourceMarketRuntime,peer:string;
function resource(id:string,s:SimState):ResourceTown{
 return {settlementId:id,gameMinutes:0,inventory:emptyInventoryV2(),economy:emptyResourceEconomy(),ledger:{owners:{[id+"/store/0"]:[batchOf("food.grain",20000),batchOf("raw.logs",2000)]},reservations:{}}};
}
beforeAll(async()=>{
 const geometry=geo as unknown as Region;
 const nodes=await Promise.all(geometry.neighbors.map(async(site,i)=>{
  const n={...site,population:28},economy=startNeighborEconomy(n,(["farm","timber","crafts"] as Specialty[])[i]);
  const local=(await buildNeighborLocal({...n,economy},async()=>({land:"forest",slope:0,elevation:200}),undefined,{
   gameMinutes:0,weather:{lng:n.lng,lat:n.lat,elev:200,biome:"broadleaf",seed:8590,phase:0},wildland:makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true)}))!;
  return {...n,local,economy} satisfies Neighbor;
 }));
 const land=geometry.links![1].sections.find(s=>!s.bridge&&s.points.length>2)!,origin=land.points[Math.floor(land.points.length/2)];
 const home={...nodes[1].local,gameMinutes:0,region:undefined},region:Region={...geometry,origin,neighbors:nodes.map(({local,economy,...n})=>n)};
 const makeTown=(n:Neighbor,ownerId:string):WorldSettlement=>({id:n.id,ownerId,lngLat:[n.lng,n.lat],eraId:2,population:28,cultureId:"culture.qa",mode:"aggregate",batches:[]});
 const base:WorldState={canonVersion:CANON_VERSION,seed:1,day:0,playerSettlementId:"",factions:Object.fromEntries([[F,nodes[0].id],[G,nodes[1].id]].map(([id,capitalId])=>[id,{id,canonId:id,leaderId:id+".leader.01",capitalId,treasuryAccountId:id+"/treasury",institutions:[],doctrine:{}}])),settlements:Object.fromEntries(nodes.map((n,i)=>[n.id,makeTown(n,i===0?F:G)])),territory:{},money:{currency:WORLD_CURRENCY,balances:{},escrow:{}},shipments:{}};
 const w=prepareMarketWorld(base),staged={...w,playerSettlementId:P,settlements:{...w.settlements,[P]:{id:P,ownerId:F,lngLat:origin,eraId:2,population:28,cultureId:"culture.qa",mode:"localRef",localRef:P,revision:0} satisfies WorldSettlement}};
 const world=commitCharter(w,staged)!;
 for(const n of nodes){const {mode,batches,...rest}=world.settlements[n.id] as Extract<WorldSettlement,{mode:"aggregate"}>;world.settlements[n.id]={...rest,mode:"localRef",localRef:"ref."+n.id,revision:0};}
 const details=Object.fromEntries(nodes.map(n=>["ref."+n.id,{town:{...n.local,region:undefined},resource:resource(n.id,n.local)}]));
 fixture={world,region,home,player:resource(P,home),details};
 peer=nodes[0].id;
},20000);
const buy=():Order=>({from:peer,to:P,offer:{itemId:"food.grain",state:"fresh",q:6000},payment:{mode:"money"}});
const total=(r:ResourceMarketRuntime,item:string)=>[r.player,...Object.values(r.details).map(x=>x.resource)].reduce((q,s)=>q+Object.values(s.ledger.owners).flat().filter(b=>b.itemId===item).reduce((a,b)=>a+b.q,0),0)+Object.values(r.world.shipments).flatMap(j=>[...j.cargo,...j.returnCargo]).filter(b=>b.itemId===item).reduce((q,b)=>q+b.q,0);
const snap=(r:ResourceMarketRuntime)=>JSON.parse(JSON.stringify(r));
const step=(r:ResourceMarketRuntime,n:number)=>advanceMarketTick({...r,home:{...r.home,gameMinutes:r.home.gameMinutes+n}},n);
const order=(r:ResourceMarketRuntime,o=buy())=>{const accepted=quoteResourceOrder(r,o);if(!accepted.ok)throw Error(accepted.reason);const x=dispatchResourceOrder(r,o,accepted);if(!x.ok)throw Error(x.reason);return x;};
describe("runtime markets against actual local markets and Canadian archive",()=>{
 it("neutral towns use the same physical Canadian local feeder and pay the seller directly",()=>{
  const base=fixture.world,balances={...base.money.balances};for(const f of Object.values(base.factions)){balances[tradeAccount(f.capitalId)]+=balances[f.treasuryAccountId];delete balances[f.treasuryAccountId];}
  const world={...base,factions:{},territory:{},settlements:Object.fromEntries(Object.entries(base.settlements).map(([id,n])=>[id,{...n,ownerId:null}])),money:{...base.money,balances},market:{...base.market,relations:{},treaties:{},disputes:{},lastOffer:{}}};
  const r={...fixture,world},start=total(r,"food.grain");expect(resourceMarketRead(r,peer).partners.some(n=>n.id===peer)).toBe(true);
  const x=order(r),j=x.runtime.world.shipments[x.id];expect(j.feeAccount).toBe(tradeAccount(peer));expect(j.route.kind).toBe("road");expect(j.route.metres).toBeGreaterThan(5000);
  const loaded=snap(step(x.runtime,10)),finished=step(loaded,j.duration-10);
  expect(finished.world.shipments).toEqual({});expect(total(finished,"food.grain")).toBe(start);expect(moneySupply(finished.world.money)).toBe(moneySupply(world.money));
  expect(finished.world.money.balances[tradeAccount(peer)]).toBe(world.money.balances[tradeAccount(peer)]+j.quoteMinor);
 });
 it("rejects every changed waybill term and absent acceptance with no physical or financial mutation",()=>{
  const r=fixture,before=JSON.stringify(r),accepted=quoteResourceOrder(r,buy());if(!accepted.ok)throw Error(accepted.reason);
  for(const field of ["quoteMinor","goodsMinor","feeMinor","duration","metres"] as const){
   expect(dispatchResourceOrder(r,buy(),{...accepted,[field]:accepted[field]+1})).toEqual({ok:false,reason:"quote-changed"});
   expect(JSON.stringify(r)).toBe(before);
  }
  expect(dispatchResourceOrder(r,buy(),undefined as unknown as typeof accepted)).toEqual({ok:false,reason:"quote-changed"});
  expect(JSON.stringify(r)).toBe(before);
  expect(dispatchResourceOrder(r,buy(),accepted).ok).toBe(true);
 });
 it("binds authoritative ledgers only; buys real free stock through a staffed road, reloads and settles exactly once",()=>{
  const r=fixture,before=total(r,"food.grain"),c=marketContext(r),old=JSON.stringify(r.world);
  expect(c.ports[P].open).toBe(true);expect(c.ports[peer].open).toBe(true);
  expect(c.locals["ref."+peer].ledger).toBe(r.details["ref."+peer].resource.ledger);
  expect(resourceMarketRead(r,peer).partners.some(n=>n.id===peer)).toBe(true);
  const q=quoteResourceOrder(r,buy());if(!q.ok)throw Error(q.reason);expect(JSON.stringify(r.world)).toBe(old);
  const x=order(r),j=x.runtime.world.shipments[x.id];expect(j.route.kind).toBe("road");expect(j.quoteMinor).toBe(q.quoteMinor);
  expect(total(x.runtime,"food.grain")).toBe(before);expect(x.runtime.player.ledger).toBe(r.player.ledger);
  expect(x.runtime.details["ref."+peer].resource.ledger.owners[peer+"/store/0"][0].q).toBe(14000);
  const rows=resourceCaravanView(x.runtime);expect(rows[0].cargo).toEqual([{kind:"food",qty:6,side:0}]);expect(rows[0].progress).toBe(0);
  const first=step(x.runtime,10),loaded=snap(first) as ResourceMarketRuntime;
  expect(resourceCaravanView(loaded)[0].progress).toBeCloseTo(10/j.duration);
  const done=step(loaded,j.duration-10);expect(done.world.shipments).toEqual({});expect(total(done,"food.grain")).toBe(before);
  expect(done.player.ledger.owners[P+"/store/0"].find(b=>sameBatch(b,buy().offer))?.q).toBe(26000);
  expect(done.player.economy.activity.deliveries).toBe(1);expect(moneySupply(done.world.money)).toBe(moneySupply(r.world.money));
  expect(advanceMarketTick(done,0).player.economy.activity.deliveries).toBe(1);
  const route=j.route.kind==="road"?j.route.path:[];
  console.info("MARKET_ACTUAL_RUNTIME",JSON.stringify({distance:q.metres,path:route.length,duration:q.duration,paid:q.quoteMinor,from:q.goodsMinor,fee:q.feeMinor,samples:route,
   before:[r.world.money.balances[tradeAccount(P)],r.world.money.balances[tradeAccount(peer)],r.world.money.balances[F+"/treasury"]],
   transit:[first.world.money.balances[tradeAccount(P)],first.world.money.balances[tradeAccount(peer)],first.world.money.balances[F+"/treasury"]],
   after:[done.world.money.balances[tradeAccount(P)],done.world.money.balances[tradeAccount(peer)],done.world.money.balances[F+"/treasury"]]}));
 });
 it("blocks when a real feeder/road breaks, does not teleport, resumes or refunds on physical arrival",()=>{
  const r=fixture,x=order(r),mid=step(x.runtime,10),job=mid.world.shipments[x.id],loaded=snap(mid) as ResourceMarketRuntime;
  const emptyRoads={...loaded.home.roads,edges:{}},broken=step({...loaded,home:{...loaded.home,roads:emptyRoads},region:{...loaded.region!,links:[]}},20);
  expect(broken.world.shipments[x.id]).toMatchObject({status:"blocked",travelled:job.travelled,recalling:false});
  expect(resourceCaravanView(broken)[0].progress).toBe(resourceCaravanView(mid)[0].progress);
  const recalled=recallResourceOrder(broken,x.id);if(!recalled.ok)throw Error(recalled.reason);
  const parked=step(recalled.runtime,20);expect(parked.world.shipments[x.id]).toMatchObject({status:"blocked",recalling:true,travelled:10});
  const resumed=step({...parked,home:{...parked.home,roads:r.home.roads},region:r.region},10);
  expect(resumed.world.shipments).toEqual({});expect(resumed.world.money).toEqual(r.world.money);expect(total(resumed,"food.grain")).toBe(total(r,"food.grain"));expect(resumed.player.economy.activity.deliveries).toBe(0);
 });
 it("credits each successful arrival, including two distinct sellers arriving in the same worker step",()=>{
  const r=fixture,other=resourceMarketRead(r).partners.find(p=>p.id!==peer);if(!other)throw Error("Expected connected archive markets");
  const x=order(r),y=order(x.runtime,{...buy(),from:other.id,offer:{...buy().offer,q:1000}});
  const elapsed=Math.max(...Object.values(y.runtime.world.shipments).map(j=>j.duration)),done=step(y.runtime,elapsed);
  expect(done.world.shipments).toEqual({});expect(done.player.economy.activity.deliveries).toBe(2);
  expect(total(done,"food.grain")).toBe(total(r,"food.grain"));
 });
 it("measures one ten-minute worker market step repeatedly against unchanged surveyed topology",()=>{
  const active=order(fixture).runtime,now={...active,home:{...active.home,gameMinutes:10}};
  const times:number[]=[];for(let i=0;i<130;i++){
   const t=performance.now(),next=advanceMarketTick(now,10);const time=performance.now()-t;
   if(i>=30)times.push(time);expect(Object.values(next.world.shipments)[0].travelled).toBe(10);
   expect(Object.values(active.world.shipments)[0].travelled).toBe(0);
  }
  times.sort((a,b)=>a-b);console.info("MARKET_LOCAL_TICK",JSON.stringify({steps:100,localCities:1+Object.keys(active.details).length,activeCaravans:1,meanMs:times.reduce((a,b)=>a+b)/times.length,p95Ms:times[95],maxMs:times.at(-1)}));
 });
 it("refuses phantom region, unstaffed endpoints, V4-only town, cross-peer spoof and stale location",()=>{
  const r=fixture,noOps={...r,region:undefined};expect(quoteResourceOrder(noOps,buy()).ok).toBe(false);
  const d=r.details["ref."+peer],withoutStaff={...d.town,residents:Object.fromEntries(Object.entries(d.town.residents).map(([id,res])=>[id,{...res,job:null}]))};
  expect(quoteResourceOrder({...r,details:{...r.details,["ref."+peer]:{...d,town:withoutStaff}}},buy()).ok).toBe(false);
  const details={...r.details};delete details["ref."+peer];const neighbors=r.region!.neighbors.map(n=>n.id===peer?{...n,local:d.town}:n);
  expect(quoteResourceOrder({...r,details,region:{...r.region!,neighbors}},buy()).ok).toBe(false);
  expect(quoteResourceOrder(r,{...buy(),to:r.region!.neighbors[1].id}).ok).toBe(false);
  expect(quoteResourceOrder({...r,region:{...r.region!,origin:[0,0]}},buy()).ok).toBe(false);
 });
 it("publishes actual local receipts only at tick completion and never advances a detailed town's goods twice at midnight",()=>{
  const r=fixture,first=step({...r,home:{...r.home,gameMinutes:1070}},10);
  expect(first.world.day).toBe(1);expect(first.player.ledger).toEqual(r.player.ledger);
  for(const key of Object.keys(r.details))expect(first.details[key].resource.ledger).toEqual(r.details[key].resource.ledger);
  expect(advanceMarketTick(first,0).world).toBe(first.world);
 });
 it("uses only validated aggregate corridor evidence; a missing, invalid or promoted terminal cannot teleport a network job",()=>{
  // Synthetic structural-validation fixture ONLY. This is not a surveyed route used by the game.
  const roles=Object.fromEntries([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.role]));
  const before=equipInitialMarkets(prepareMarketWorld(includeIndependentCommunities(makeWorld()),INITIAL_RELATIONS),id=>roles[id]),lngLat=[6.7,51.15] as const;
  const found=applyFoundingGeography(before,{name:"QA",lngLat,factionId:"faction.masonry",clientNonce:"qa:aggregate",canonVersion:CANON_VERSION},{lngLat,dry:true});
  if(!found.allowed)throw Error(found.reason);let w=commitCharter(before,found.world)!;
  const [cand]=canonicalCorridorCandidates(w);if(!cand)throw Error("No canonical candidate");
  const a=w.settlements[cand.a] as Extract<WorldSettlement,{mode:"aggregate"}>,b=w.settlements[cand.b] as Extract<WorldSettlement,{mode:"aggregate"}>;
  w={...w,settlements:{...w.settlements,[a.id]:{...a,batches:[batchOf("food.grain",20000)]},[b.id]:{...b,batches:[]}}};
  const link:CertifiedAggregateCorridor={...cand,metres:Math.ceil(cand.km*1000),open:true,link:{from:cand.a,to:cand.b,level:"path",sections:[{bridge:false,points:[[...a.lngLat],[...b.lngLat]]}]}};
  const r={...fixture,world:w,details:{},region:undefined,aggregateCorridors:[link]},ctx=marketContext(r);
  expect(marketContext({...r,aggregateCorridors:[]}).route(a.id,b.id)).toBeUndefined();
  expect(marketContext({...r,aggregateCorridors:[{...link,metres:5}]}).route(a.id,b.id)).toBeUndefined();
  expect(marketContext({...r,aggregateCorridors:[{...link,link:{...link.link,source:"generated"}}]}).route(a.id,b.id)).toBeUndefined();
  const o=dispatchOrder(ctx,{from:a.id,to:b.id,seq:1,offer:{itemId:"food.grain",state:"fresh",q:2000},payment:{mode:"money"}});
  if(!o.ok)throw Error(o.reason);
  const mid=advanceShipments(o.ctx,10),live={...r,world:mid.world};
  expect(mid.world.shipments[o.id].route.kind).toBe("network");expect(resourceCaravanView(live)).toEqual([]);
  const loaded=snap(live) as ResourceMarketRuntime,broken=step({...loaded,aggregateCorridors:[]},10);
  expect(broken.world.shipments[o.id]).toMatchObject({status:"blocked",travelled:10,recalling:false});
  const moved=step({...broken,aggregateCorridors:[link]},10);expect(moved.world.shipments[o.id].travelled).toBe(20);
  const promoted={...w,settlements:{...w.settlements,[a.id]:{id:a.id,ownerId:a.ownerId,cultureId:a.cultureId,lngLat:a.lngLat,eraId:a.eraId,population:a.population,mode:"localRef" as const,localRef:a.id,revision:0}}};
  expect(marketContext({...r,world:promoted}).route(a.id,b.id)).toBeUndefined();
 });
 it("rejects foreign treaty decisions; accepts local accession without rewriting local ledger/culture",()=>{
  const r=fixture,w=offerTreaty(r.world,{kind:"accession",from:G,to:F,town:P,autonomy:95,contributionBps:100},{shortageCovered:1,surplusSold:1})!;
  const t=Object.values(w.market.treaties).at(-1)!;
  const out=decideResourceTreaty({...r,world:w},t.id,true);if(!out.ok)throw Error(out.reason);
  expect(out.runtime.world.settlements[P].ownerId).toBe(G);expect(out.runtime.world.settlements[P].cultureId).toBe(r.world.settlements[P].cultureId);
  expect(out.runtime.player.ledger).toBe(r.player.ledger);expect(decideResourceTreaty(out.runtime,t.id,true).ok).toBe(false);
 });
});
