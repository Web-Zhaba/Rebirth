// Node 24, no user save/game profile; read actual OpenFreeMap and Terrarium data via game decoders.
import {createServer} from "vite";
import fs from "node:fs";
import path from "node:path";
const out=process.argv[2];if(!out)throw Error("Specify evidence destination.");
const server=await createServer({mode:"test",server:{middlewareMode:true,ws:false,watch:null},appType:"custom",logLevel:"error"});
const original=globalThis.fetch;
let received=0,failed=0;
globalThis.fetch=async (input,opts)=>{
 const url=String(input);if(url.includes("biomes.png")&&!/^https?:/.test(url))return new Response(fs.readFileSync("src/world/biomes.png"));
 try{const res=await original(input,opts);if(res.ok)received++;else failed++;return res;}catch(e){failed++;throw e;}
};
try{
 const {makeWorld,includeIndependentCommunities,canonicalRegion,applyFoundingGeography,foundingPreview}=await server.ssrLoadModule("/src/sim/worldSeed.ts");
 const {surveyLocalCandidate}=await server.ssrLoadModule("/src/sim/canonLocalSurvey.ts");
 const {marketGateRoutes}=await server.ssrLoadModule("/src/sim/tradeRoutes.ts");
 const {storeRoom}=await server.ssrLoadModule("/src/sim/buildings.ts");
 const w=includeIndependentCommunities(makeWorld()),candidates=["masonry","north","jade","niger","lakes","monsoon"].map(key=>w.settlements["community."+key+".01"]);
 const results=[];
 for(const n of candidates){
   const o={lng:n.lngLat[0],lat:n.lngLat[1]},marker=canonicalRegion(w,o).neighbors.find(x=>x.id===n.id);
   const started=performance.now();const body=await surveyLocalCandidate(marker,n,n.lngLat,{gameMinutes:7200},{building:()=>false,roads:()=>false},22_000);
   const row={id:n.id,lngLat:n.lngLat,pop:n.population,ms:Math.round(performance.now()-started),received,failed,promoted:!!body};
   if(body){row.housed=Object.values(body.households).filter(h=>h.home!==null).length;row.roster=Object.keys(body.residents).length;row.buildings=Object.keys(body.buildings).length;row.markets=marketGateRoutes(body);row.roadM=Math.round(Object.values(body.roads.edges).reduce((a,e)=>a+e.length,0));row.stock=body.stock;row.storage=Object.values(body.buildings).map(storeRoom).reduce((a,b)=>{for(const [g,v] of Object.entries(b))a[g]=(a[g]??0)+v;return a;},{});fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,"rebirth-local-candidate.json"),JSON.stringify({name:marker.name,lngLat:n.lngLat,roads:body.roads,buildings:body.buildings,zones:body.zones,markets:row.markets}));}
   results.push(row);console.log(JSON.stringify(row));if(body)break;
 }
 fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,"rebirth-local-survey-results.json"),JSON.stringify(results,null,2));

 // Explicit surveyed test of a local market to an actual mapped home entrance, never a user's save.
 const {surveyCanonicalRegion,surveyFoundSite,canonicalCorridorCandidates,surveyAggregateCorridor}=await server.ssrLoadModule("/src/sim/canonRegionSurvey.ts");
 const {surveyMapRegion}=await server.ssrLoadModule("/src/world/regionalTiles.ts");
 const {localTradeRoute}=await server.ssrLoadModule("/src/sim/worldMarketRoutes.ts");
 const {distanceKm}=await server.ssrLoadModule("/src/sim/canon/earth.ts");
 const {buildRegionLinks}=await server.ssrLoadModule("/src/sim/regionNetwork.ts");
 const pass=results.find(r=>r.promoted);
 if(pass){
  const n=w.settlements[pass.id],marker=canonicalRegion(w,{lng:n.lngLat[0],lat:n.lngLat[1]}).neighbors.find(x=>x.id===n.id),factionId="faction."+n.cultureId.slice(8);
  const mapOrigin={lng:n.lngLat[0],lat:n.lngLat[1],foundedAt:1},obs=await surveyMapRegion(mapOrigin);
  const pts=new Map();
  for(const q of obs.ways.filter(v=>!v.bridge).flatMap(v=>[v.from,v.to])){
    const d=distanceKm(q,n.lngLat);if(d>=3.2&&d<=6.5&&foundingPreview(w,factionId,q).allowed){
      const k=q.map(x=>Math.round(x*100)).join(",");if(!pts.has(k))pts.set(k,q);
    }
  }
  const routeResults=[],stages={founding:0,mapped:0,body:0};
  for(const q of [...pts.values()].sort((a,b)=>distanceKm(a,n.lngLat)-distanceKm(b,n.lngLat)).slice(0,6)){
   const stage=applyFoundingGeography(w,{name:"QA only",lngLat:q,factionId,clientNonce:"qa-local",canonVersion:w.canonVersion},await surveyFoundSite(q));
   if(!stage.allowed)continue;stages.founding++;
   const playerId=stage.world.playerSettlementId,homeMarker={...marker,id:playerId,lng:q[0],lat:q[1]},homeTown={...n,id:playerId,lngLat:q};
   const possible=buildRegionLinks(mapOrigin,[marker,homeMarker],obs.ways,obs.dry);
   if(!possible.length)continue;stages.mapped++;
   const body=await surveyLocalCandidate(homeMarker,homeTown,q,{gameMinutes:7200},{building:()=>false,roads:()=>false},10_000);
   if(!body)continue;stages.body++;
   const homeOrigin={lng:q[0],lat:q[1],foundedAt:1};
   const region=await surveyCanonicalRegion(stage.world,homeOrigin,body);
   const target=region.neighbors.find(x=>x.id===n.id),h=marketGateRoutes(body)[0],t=target?.local&&marketGateRoutes(target.local)[0];
   const terminals=t?{[playerId]:{regionId:"$home",market:h.market},[n.id]:{regionId:n.id,market:t.market}}:{};
   const route=t&&localTradeRoute(region,body,terminals)(playerId,n.id);
   const row={q,links:region.links?.length??0,targetLocal:!!target?.local,marketHome:h.market,marketTarget:t?.market,homeAccess:region.homeAccess,routeMetres:route?.metres,routeKind:route?.kind,blocked:route? !localTradeRoute({...region,links:[]},body,terminals)(playerId,n.id,route):null};
   routeResults.push(row);console.log(JSON.stringify(row));
   if(route){fs.writeFileSync(path.join(out,"rebirth-local-physical-route.json"),JSON.stringify({row,region:{origin:region.origin,homeAccess:region.homeAccess,links:region.links},route}));break;}
  }
  fs.writeFileSync(path.join(out,"rebirth-live-route-results.json"),JSON.stringify({node:n.id,observedRoads:obs.ways.length,candidateCount:pts.size,stages,results:routeResults},null,2));
 }

 const remote=[];
 for(const pair of canonicalCorridorCandidates(w).filter(c=>c.a.includes("north")||c.b.includes("north")||c.a.includes("masonry")||c.b.includes("masonry")||c.a.includes("jade")||c.b.includes("jade")).slice(0,3)){
    const start=performance.now(),cert=await surveyAggregateCorridor(w,pair.a,pair.b),r={...pair,ms:Math.round(performance.now()-start),metres:cert?.metres,verified:!!cert};
    remote.push(r);console.log(JSON.stringify(r));if(cert){fs.writeFileSync(path.join(out,"rebirth-aggregate-corridor.json"),JSON.stringify(cert));break;}
 }
 fs.writeFileSync(path.join(out,"rebirth-aggregate-results.json"),JSON.stringify(remote,null,2));
}finally{globalThis.fetch=original;await server.close();}
