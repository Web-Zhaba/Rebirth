import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
// The page contains the release renderer. Only the test region / paused snapshot is transient.
export async function freightSmoke(page,domain,output){
 const data=await page.evaluate(async domain=>{
 const D=id=>import(domain+"/src/sim/"+id+".ts");
 const [{roadFreightRows},{localTradeRoute},{prepareMarketWorld},{CANON_NODES,CANON_FACTIONS,INITIAL_RELATIONS},{makeWorld},{equipInitialMarkets},{aggregatePorts},ship,{Handler},{makeFrame}]=await Promise.all([
 D("resourceMarketRuntime"),D("worldMarketRoutes"),D("marketDomain"),D("worldCanon"),D("worldSeed"),D("worldEconomy"),D("marketRuntime"),D("shipmentLedger"),import("/src/sim/handler.ts"),import("/src/world/frame.ts")]);
 const region=await (await fetch("/dev/caravan-canada.json")).json(),link=region.links[1],w=equipInitialMarkets(prepareMarketWorld(makeWorld(),INITIAL_RELATIONS),id=>CANON_NODES.find(n=>n.id===id).role);
 const [b,a]=CANON_FACTIONS[0].nodes,ports=aggregatePorts(w),home={roads:{nodes:{},edges:{}},buildings:{}};
 ports[b.id]={...ports[b.id],demand:()=>10000};
 const route=localTradeRoute(region,home,{[a.id]:{regionId:link.from,market:0},[b.id]:{regionId:link.to,market:0}}),ctx={world:w,ports,route,locals:{}};
 const q=ship.dispatchOrder(ctx,{seq:1,from:a.id,to:b.id,offer:{itemId:"food.grain",state:"fresh",q:8000},payment:{mode:"money"}});
 if(!q.ok)throw Error(q.reason);const j=q.ctx.world.shipments[q.id];if(j.route.kind!=="road")throw Error("Missing physical road");
 const progressMinutes=Math.max(1,Math.floor(j.duration*.3));const mid=ship.advanceShipments(q.ctx,progressMinutes);
 const f=makeFrame(region.origin[1],region.origin[0]),clock=720;
 const rows=roadFreightRows(mid.world,clock);if(rows.length!==1||rows[0].cargo.length!==1)throw Error("Cash order must have one cargo side");
 const {CaravanMotion}=await import("/src/view/engine/caravanMotion.ts");const m=new CaravanMotion();const path=j.route.path;
 let cumulative=0,est;for(let i=1;i<path.length;i++){const dx=path[i][0]-path[i-1][0],dy=path[i][1]-path[i-1][1],l=Math.hypot(dx,dy),d=rows[0].progress*j.route.metres;if(cumulative+l>=d){const t=(d-cumulative)/l;est=[path[i-1][0]+t*dx,path[i-1][1]+t*dy];break}cumulative+=l}
 const party=m.nearby(rows,clock,est)[0];if(!party)throw Error("Actual paid cargo is off camera");const [lng,lat]=f.toLngLat(...party.at);const c={name:"Freight QA",lng:region.origin[0],lat:region.origin[1],foundedAt:1800000000000};
 let loaded;const h=new Handler({get:async()=>null,put:async()=>{},clear:async()=>{}},msg=>{if(msg.t==="loaded")loaded=msg.save},async()=>({land:"meadow",slope:0}),async()=>200);
 await h.handle({t:"found",city:c,now:c.foundedAt});const s=loaded.sim;
 s.shelters=[];s.gameMinutes=clock;s.realTime=Date.now();s.region={...region,resourceCaravans:rows};s.speed=0;
 const sc=window.simClient,engine=window.__engine;sc.speed.value=0;sc.frame.value=f;sc.city.value=c;sc.state.value=s;sc.gameClock.value=clock;
 engine.view.jumpTo({center:[lng,lat],distance:13,heading:34,pitch:52});
 const mesh=engine.engine.drawables.find(x=>typeof x.setCaravanFigures==="function");if(!mesh)throw Error("Missing production caravan mesh");
 const geometry=()=>({vertices:mesh.caravanFigures.vertices,ground:engine.engine.groundAt(lat,lng),mpp:engine.view.metersPerPixel(),clock:sc.gameNow()});
 window.qaFreight={geometry,set:mode=>{let world;
 if(mode==="visible")world=mid.world;else if(mode==="delivered")world=ship.advanceShipments(mid,99999).world;
 else {const r=ship.recallShipment(mid,q.id,b.id);if(!r.ok)throw Error(r.reason);world=r.ctx.world}
 const jobs=mode==="empty"?[]:roadFreightRows(world,clock);sc.state.value={...sc.state.value,region:{...region,resourceCaravans:jobs}};return jobs.map(x=>({status:x.status,side:x.cargo.length,returning:x.returning}))}};
 document.getElementById("ui").style.visibility="hidden";
 return {metres:j.route.metres,pathPoints:path.length,q:rows[0].cargo[0].qty,cargoSides:rows[0].cargo.map(o=>o.side),actual:party.at,lng,lat,source:"existing archived Canadian road and verified shipment; test account terminals mapped to its endpoints; isolated snapshot at fixed minute"};
 },domain);
 await page.waitForFunction(()=>window.qaFreight.geometry().vertices>0,null,{timeout:30000});
 // Give tile uploads a chance to settle at this exact camera before comparing the two paused snapshots.
 await page.waitForTimeout(1700);
 const rendered=await page.evaluate(()=>window.qaFreight.geometry());assert.ok(rendered.ground!==null);assert.ok(rendered.mpp<.48);
 await page.screenshot({path:join(output,"freight-paid.png")});await page.evaluate(()=>window.qaFreight.set("empty"));await page.waitForFunction(()=>!window.qaFreight.geometry().vertices);
 await page.screenshot({path:join(output,"freight-empty.png")});
 const back=await page.evaluate(()=>window.qaFreight.set("recall"));assert.deepEqual(back,[{status:"returning",side:1,returning:true}]);await page.waitForFunction(()=>window.qaFreight.geometry().vertices>0);
 const end=await page.evaluate(()=>window.qaFreight.set("delivered"));assert.deepEqual(end,[]);await page.waitForFunction(()=>!window.qaFreight.geometry().vertices);
 const out={...data,rendered,recalled:back,verticesAfterDelivery:await page.evaluate(()=>window.qaFreight.geometry().vertices)};await writeFile(join(output,"freight.json"),JSON.stringify(out,null,2));return out;
}
