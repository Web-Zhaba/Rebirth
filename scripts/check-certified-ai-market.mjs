// Isolated executable acceptance harness. Never creates/updates a user save or certifies geography.
// Input must be an independently reviewed positive real C/roads certificate with provenance.
// "unit" fixture paths are NOT acceptable as live evidence and are intentionally rejected here.
import {createServer} from "vite";
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
const [proofPath,out]=process.argv.slice(2);if(!proofPath||!out)throw Error("Usage: node scripts/check-certified-ai-market.mjs <reviewed-real-certificate.json> <private-output-dir>");
const raw=fs.readFileSync(proofPath,"utf8"),proof=JSON.parse(raw),cert=proof.cert??proof.corridor??proof;
if(!cert.source||proof.synthetic===true||proof.testOnly===true||cert.kind!=="official-mapped-aggregate-v1")throw Error("Require reviewed pinned official geographic proof; structural/synthetic certificates cannot qualify");
const hash=createHash("sha256").update(raw).digest("hex");fs.mkdirSync(out,{recursive:true});
const server=await createServer({mode:"test",server:{middlewareMode:true,ws:false,watch:null},appType:"custom",logLevel:"error"});
const original=globalThis.fetch;
globalThis.fetch=async (i,o)=>{const u=String(i);if(u.includes("biomes.png")&&!/^https?:/.test(u))return new Response(fs.readFileSync("src/world/biomes.png"));return original(i,o);};
const check=(x,msg)=>{if(!x)throw Error(msg);};
const clone=x=>JSON.parse(JSON.stringify(x));
try{
 const {initialResourceWorld,createResourceGame,advanceResourceStep,packResourceGame,restoreResourceGame,resourceSavePolicy}=await server.ssrLoadModule("/src/sim/resourceRuntime.ts");
 const {surveyFoundSite}=await server.ssrLoadModule("/src/sim/canonRegionSurvey.ts");
 const {verifiedMappedAggregateProof}=await server.ssrLoadModule("/src/sim/aggregateMappedProof.ts");
 const {parseSaveV5}=await server.ssrLoadModule("/src/sim/saveV5.ts");
 const {CANON_NODES,INDEPENDENT_NODES}=await server.ssrLoadModule("/src/sim/worldCanon.ts");
 const {marketContext,advanceMarketTick,roadFreightRows}=await server.ssrLoadModule("/src/sim/resourceMarketRuntime.ts");
 const {advanceWorldDay}=await server.ssrLoadModule("/src/sim/worldEconomy.ts");
 const {canonicalHubs,aggregatePorts,currentMarketPorts}=await server.ssrLoadModule("/src/sim/marketRuntime.ts");
 const {networkTradeRoute}=await server.ssrLoadModule("/src/sim/worldMarketRoutes.ts");
 const {advanceShipments,recallShipment,quoteOrder,nextOrderSequence,occupiedCarts}=await server.ssrLoadModule("/src/sim/shipmentLedger.ts");
 const {moneySupply,marketStore,tradeAccount,transfer}=await server.ssrLoadModule("/src/sim/marketDomain.ts");
 const {consumptionPlan,serveFood}=await server.ssrLoadModule("/src/sim/resourceNeeds.ts");
 const {createItemLedger}=await server.ssrLoadModule("/src/sim/itemLedger.ts");
 const {ITEM_REGISTRY}=await server.ssrLoadModule("/src/sim/goods.ts");
 const {BUILDINGS}=await server.ssrLoadModule("/src/sim/buildings.ts");
 const {validateMarketWorld}=await server.ssrLoadModule("/src/sim/worldMarketValidation.ts");
 const w0=initialResourceWorld();
 check(verifiedMappedAggregateProof(w0,cert),"Geographic certificate rejected by the pinned official registry");
 check(cert.link.sections.length&&cert.link.sections.flatMap(x=>x.points).length>2,"Input must include measured route geometry, not only endpoints");
 const A=cert.a,B=cert.b,edge={id:"official:"+cert.id,a:A,b:B,metres:cert.metres,open:true},route=networkTradeRoute([edge]),roles=Object.fromEntries([...CANON_NODES,...INDEPENDENT_NODES].map(n=>[n.id,n.role]));
 const pid="settlement.player.01",site=[31.2456,-20.41190784910674],factionId="faction.hills";
 const dry=await surveyFoundSite(site);check(dry?.dry&&dry.buildable,"Actual QA founding survey unavailable; do not substitute a dry fixture");
 const begin=createResourceGame({name:"Detached market proof",lngLat:site,factionId,clientNonce:"ai-real-proof",canonVersion:w0.canonVersion},Date.now(),dry);
 check(begin.ok,"Real founding rejected: "+begin.reason);
 const virgin={...begin.runtime,officialMappedCorridors:[cert]},supply=moneySupply(virgin.world.money);
 const stock=(w,id,k)=>{const n=w.settlements[id];return n.mode==="aggregate"?n.batches.filter(b=>b.itemId===k).reduce((s,b)=>s+b.q,0):0};
 const cargoTotal=(w,k)=>Object.values(w.shipments).flatMap(j=>[...j.cargo,...j.returnCargo]).filter(b=>b.itemId===k).reduce((s,b)=>s+b.q,0);
 const total=(w,k)=>stock(w,A,k)+stock(w,B,k)+cargoTotal(w,k);
 const jobOf=w=>Object.values(w.shipments).find(j=>(j.from===A&&j.to===B||j.from===B&&j.to===A)&&j.route.kind==="network");
 const assertMoney=w=>check(moneySupply(w.money)===supply&&Object.values(w.money.balances).every(x=>Number.isSafeInteger(x)&&x>=0),"Money supply or available account invalid");
 const actualRoute=marketContext(virgin).route(A,B);check(actualRoute?.kind==="network"&&actualRoute.metres===cert.metres,"Market failed to accept real certificate");
 check(!marketContext({...virgin,officialMappedCorridors:[]}).route(A,B),"A missing certificate became a route");
 const prep=(world,season,custom,routeOpen=true)=>{
  const hub=canonicalHubs(world,roles,[edge],season);if(custom)custom(hub);
  const c={world,locals:{},ports:aggregatePorts(world),route:routeOpen?route:()=>undefined};
  return {ctx:{...c,ports:currentMarketPorts(c,hub,season)},hub};
 };
 // 120-day actual canonical aggregate economy on this real edge, no artificial route matrix or duplicate local tics.
 function longRun(){
  let world=clone(virgin.world),ctx=prep(world,0).ctx,samples=[],cash=0,barter=0,peak=0,first=null,firstCash=null,firstBarter=null;
  for(let day=1;day<=120;day++){
   const t=performance.now(),season=Math.floor(day/8)%4;
   ctx=advanceShipments(ctx,1440);const {ctx:fresh,hub}=prep(ctx.world,season);
   ctx=advanceWorldDay(fresh,{day,season,hubs:hub,updateCells:()=>{}});
   const list=Object.values(ctx.world.shipments);peak=Math.max(peak,list.length);
   for(const j of list)if(j.travelled===0){j.payment==="money"?cash++:barter++;first??={day,from:j.from,to:j.to,mode:j.payment};if(j.payment==="money")firstCash??={day,order:clone(j)};else firstBarter??={day,order:clone(j)};}
   if(day>8)samples.push(performance.now()-t);
   assertMoney(ctx.world);check(validateMarketWorld(clone(ctx.world)),"Invalid saved market after day "+day);
   check(advanceWorldDay(ctx,{day,season,hubs:hub,updateCells:()=>{}})===ctx,"Duplicate day mutated economy");
  }
  samples.sort((a,b)=>a-b);
  return {cash,barter,peak,first,firstCash,firstBarter,meanMs:samples.reduce((a,b)=>a+b)/samples.length,p95Ms:samples[Math.floor(samples.length*.95)],bytes:new TextEncoder().encode(JSON.stringify(ctx.world)).length,world:ctx.world};
 }
 const natural=longRun();console.log("NATURAL",JSON.stringify({...natural,world:undefined}));const repeat=longRun();check(JSON.stringify(natural.world)===JSON.stringify(repeat.world),"Deterministic aggregate replay differs");
 const {world:finalWorld,...long}=natural,{world:_repeatWorld,...longRepeat}=repeat;
 check(long.firstCash,"Default autonomous canonical economy did not dispatch any paid shipment over the approved route");
 // A controlled drought opening stock, using actual existing portions consumed by B; no goods or money created.
 const impoverish=(r,id)=>{
  const w=r.world,n=w.settlements[id],store=marketStore(id),state={owners:{[store]:n.batches},reservations:{}};
  const removed=serveFood(state,[store],consumptionPlan(n).foodQ*8).servedQ;
  return {runtime:{...r,world:{...w,settlements:{...w.settlements,[id]:{...n,batches:state.owners[store]??[]}}}},removed};
 };
 const buyer=virgin.world.settlements[A].population<=virgin.world.settlements[B].population?A:B,seller=buyer===A?B:A;
 let r=virgin,job,day1Save;
 // Advance the actual worker from its unmodified canonical economy; no drought, inserted stock or direct dispatch.
 for(let i=0;i<(long.firstCash.day+1)*144;i++){
  r=advanceResourceStep(r,2500);assertMoney(r.world);
  if(r.world.day===1&&!day1Save)day1Save=clone(packResourceGame(r));
  job=jobOf(r.world);if(job?.payment==="money")break;
 }
 check(job?.payment==="money","Default full worker did not reproduce autonomous paid aggregate order");
 check(r.world.day===long.firstCash.day,"Default worker and domain scheduler disagree on first dispatch day");
 const order=clone(job),atDispatch=clone(r.world),saved=clone(packResourceGame(r));
 check(roadFreightRows(r.world,r.home.gameMinutes).every(x=>x.id!==job.id),"Aggregate-only shipment leaked into physical local renderer");
 check(saved.sim.regional.officialMappedCorridors[0].id===cert.id,"Actual route proof not persisted");
 const goodsTotals=w=>{const out={};const visit=b=>{const key=b.itemId;const a=out[key]??=[0,0];a[0]+=b.q;a[1]+=b.serviceRemaining??0;};for(const n of Object.values(w.settlements))if(n.mode==="aggregate")n.batches.forEach(visit);for(const j of Object.values(w.shipments))[...j.cargo,...j.returnCargo].forEach(visit);return JSON.stringify(Object.fromEntries(Object.entries(out).sort()));};
 const dispatchedGoods=goodsTotals(r.world),expectedBalances=clone(r.world.money.balances);
 expectedBalances[job.fromAccount]+=job.goodsMinor;expectedBalances[job.feeAccount]+=job.feeMinor;check(parseSaveV5(saved,resourceSavePolicy),"V5 parser refused dispatched cargo");
 const bad=clone(saved);bad.sim.regional.officialMappedCorridors[0].metres++;check(!parseSaveV5(bad,resourceSavePolicy),"Tampered measured geometry accepted");
 const dup=clone(saved);dup.sim.regional.officialMappedCorridors.push(dup.sim.regional.officialMappedCorridors[0]);check(!parseSaveV5(dup,resourceSavePolicy),"Duplicate official proof accepted");
 r=restoreResourceGame(saved,r.home.realTime+1);check(r,"Actual resource runtime could not reload money shipment");
 check(JSON.stringify(r.world.shipments[job.id])===JSON.stringify(order),"Physical cargo changed in save");
 // Advance one actual worker tick, remove live geographic certificate and assert stalled movement.
 r=advanceResourceStep(r,2500);const progress=r.world.shipments[job.id]?.travelled;check(progress>0,"Expected real travel");
 const paused=advanceResourceStep({...r,officialMappedCorridors:[]},2500);
 check(paused.world.shipments[job.id]?.status==="blocked"&&paused.world.shipments[job.id].travelled===progress,"Missing route did not block");
 const hold=restoreResourceGame(clone(packResourceGame(paused)),paused.home.realTime+1);check(hold,"Blocked route reload invalid");
 // Put the independently verified certificate back. The cargo must arrive at the originally booked edge over elapsed game time.
 let resumed={...hold,officialMappedCorridors:[cert]},ticks=0;
 while(resumed.world.shipments[job.id]&&ticks++<Math.ceil(job.duration/10)+10)resumed=advanceResourceStep(resumed,2500);
 check(!resumed.world.shipments[job.id],"Certified route did not finish in its bounded travel time");
 assertMoney(resumed.world);check(!resumed.world.money.escrow[job.id],"Money remained reserved after receipt");
 check(resumed.world.day===atDispatch.day,"Cash QA crossed an unrelated production/consumption boundary");
 check(goodsTotals(resumed.world)===dispatchedGoods,"Aggregate goods or service appeared/disappeared in shipment motion");
 check(JSON.stringify(resumed.world.money.balances)===JSON.stringify(expectedBalances),"Seller fee/cash did not settle exactly once");
 check(parseSaveV5(clone(packResourceGame(resumed)),resourceSavePolicy),"Final delivered V5 refused reload");
 // A second, separate controlled project/barter scenario (not the same user game):
 // a starving buyer has no spendable cash after a recorded institutional service payment.
 // Seller commissions a real building's timber supply from an existing communal ledger; no fictitious cargo.
 const drought=impoverish(virgin,buyer);
 let bar=drought.runtime.world,commission=bar.settlements[seller],store=marketStore(seller),s={owners:{[store]:commission.batches},reservations:{}};
 const ledger=createItemLedger(s,ITEM_REGISTRY),logs=s.owners[store].find(b=>b.itemId==="raw.logs");
 if(logs)check(ledger.consume({owner:store,...logs},logs.q),"QA prior timber consumption failed");
 bar={...bar,settlements:{...bar.settlements,[seller]:{...commission,batches:s.owners[store]??[]}}};
 const current=bar.money.balances[tradeAccount(buyer)],carryingFaction=bar.settlements[buyer].ownerId??bar.settlements[seller].ownerId;
 check(carryingFaction,"No named funding account");bar=transfer(bar,tradeAccount(buyer),bar.factions[carryingFaction].treasuryAccountId,current,"service",1);
 check(bar,"Recorded QA service payment failed");assertMoney(bar);
 const timberProject=Object.values(BUILDINGS).map(b=>b.materials?.logs).filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b).find(n=>n>=1)??1;
 const projectQ=Math.ceil(timberProject*1000),configure=h=>{h[seller]={...h[seller],suppliers:[],needs:[...(h[seller].needs??[]),{priority:"materials",ids:["raw.logs"],q:projectQ}]};};
 const {ctx:barCtx,hub:barHub}=prep(bar,0,configure);
 let barter=advanceWorldDay(barCtx,{day:1,season:0,hubs:barHub,updateCells:()=>{}});
 const bj=jobOf(barter.world);check(bj?.payment==="barter","No genuine reciprocal barter under controlled material project and zero cash");
 // Replay the controlled domain dispatch through the actual V5 worker and the exact same surveyed route.
 check(day1Save,"Missing independent real day-1 local clock");
 const barSaved={...day1Save,world:{...barter.world,settlements:{...barter.world.settlements,[pid]:day1Save.world.settlements[pid]}}};
 let barRuntime=restoreResourceGame(clone(barSaved),Date.now());check(barRuntime,"Controlled reciprocal dispatch failed V5 restore");
 const barAssets=goodsTotals(barRuntime.world),barMoney=JSON.stringify(barRuntime.world.money);
 const initialLots={grainBuyer:stock(barRuntime.world,bj.to,bj.cargo[0].itemId),woodSeller:stock(barRuntime.world,bj.from,bj.returnCargo[0].itemId),
   grainSeller:stock(barRuntime.world,bj.from,bj.cargo[0].itemId),woodBuyer:stock(barRuntime.world,bj.to,bj.returnCargo[0].itemId)};
 for(let i=0;i<Math.floor(bj.duration/20);i++)barRuntime=advanceResourceStep(barRuntime,2500);
 const barMid=barRuntime.world.shipments[bj.id].travelled;
 barRuntime=advanceResourceStep({...barRuntime,officialMappedCorridors:[]},2500);
 check(barRuntime.world.shipments[bj.id]?.status==="blocked"&&barRuntime.world.shipments[bj.id].travelled===barMid,"Barter did not stop on absent certified proof");
 const barReload=restoreResourceGame(clone(packResourceGame(barRuntime)),barRuntime.home.realTime+1);
 check(barReload&&validateMarketWorld(barReload.world),"Blocked reciprocal V5 reload invalid");
 const complete=x=>{let i=0;while(x.world.shipments[bj.id]&&i++<Math.ceil(bj.duration/10)+10)x=advanceResourceStep(x,2500);
  check(!x.world.shipments[bj.id]&&x.world.day===1,"Reciprocal shipment did not complete within original day");
  check(goodsTotals(x.world)===barAssets&&JSON.stringify(x.world.money)===barMoney,"Reciprocal shipment changed other goods, service or currency");
  check(occupiedCarts(Object.values(x.world.shipments),seller)===0&&occupiedCarts(Object.values(x.world.shipments),buyer)===0,"Transport remained booked");
  check(parseSaveV5(clone(packResourceGame(x)),resourceSavePolicy),"Final reciprocal V5 state invalid");return x;};
 const open={...barReload,officialMappedCorridors:[cert]},delivered=complete(open);
 check(stock(delivered.world,bj.to,bj.cargo[0].itemId)===initialLots.grainBuyer+bj.cargo[0].q&&
  stock(delivered.world,bj.from,bj.returnCargo[0].itemId)===initialLots.woodSeller+bj.returnCargo[0].q,"Reciprocal delivered lots wrong");
 const back=recallShipment(marketContext(open),bj.id,seller);check(back.ok,"Physical barter recall failed");
 const returned=complete({...open,world:back.ctx.world});
 check(stock(returned.world,bj.from,bj.cargo[0].itemId)===initialLots.grainSeller+bj.cargo[0].q&&
  stock(returned.world,bj.to,bj.returnCargo[0].itemId)===initialLots.woodBuyer+bj.returnCargo[0].q,"Reciprocal returned lots wrong");
 const extra=advanceResourceStep(returned,2500);check(goodsTotals(extra.world)===barAssets&&JSON.stringify(extra.world.money)===barMoney,"Completed recall paid or credited again");
 const report={kind:"real-certificate-market-acceptance",inputSHA256:hash,normalizedProofSHA256:createHash("sha256").update(raw.replace(/\r\n/g,"\n")).digest("hex"),certificateId:cert.id,endpoints:[A,B],metres:cert.metres,playerVerifiedSite:site,totalSupplyMinor:supply,
   defaultAutoPaid:true,actualAutoPaid:{id:order.id,from:order.from,to:order.to,cargo:order.cargo,travelMinutes:order.duration,paymentMinor:order.quoteMinor,goodsMinor:order.goodsMinor,feeMinor:order.feeMinor,blockedTravelled:progress,resumeWorkerSteps:ticks},
   controlledBarter:{from:bj.from,to:bj.to,cargo:bj.cargo,reciprocal:bj.returnCargo,projectQ,priorFoodConsumptionQ:drought.removed,priorTimberConsumptionQ:logs?.q??0,priorServicePaymentMinor:current,travelMinutes:bj.duration,blockedTravelled:barMid,unchangedFunds:true,delivered:true,returned:true,v5Reload:true},
   benchmark:{...long,second:longRepeat},limitations:["Real geographic certificate independently supplied, not inferred by this harness.","Barter uses a controlled existing timber-demand project, not a claim that every natural initial pair immediately barters."]};
 fs.writeFileSync(path.join(out,"certified-ai-market-evidence.json"),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{globalThis.fetch=original;await server.close();}
