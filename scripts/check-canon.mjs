// Node 24, from repository root: node scripts/check-canon.mjs OUTPUT_DIRECTORY
// Uses actual V5 queries and the unmodified V4 regional fallback, not reference-map pixels.
import { createServer } from "vite";
import fs from "node:fs";
import path from "node:path";

import { cpus } from "node:os";
import { gzipSync } from "node:zlib";
const dir=process.argv[2];if(!dir)throw Error("Specify an evidence output directory.");
fs.mkdirSync(dir,{recursive:true});
const server=await createServer({mode:"test",server:{middlewareMode:true,ws:false,watch:null},appType:"custom",logLevel:"error"});
try{
 const {makeWorld,canonicalRegion,worldSummary,applyFoundingGeography}=await server.ssrLoadModule("/src/sim/worldSeed.ts");
 const {CANON_HASH,CANON_FACTIONS,CANON_NODES}=await server.ssrLoadModule("/src/sim/worldCanon.ts");
 const {influenceAt,cellsInBounds,recalculateAffectedCells}=await server.ssrLoadModule("/src/sim/worldTerritory.ts");
 const {isCanonLand}=await server.ssrLoadModule("/src/sim/canon/earth.ts");
 const {makeRegion}=await server.ssrLoadModule("/src/sim/region.ts");
 const w=makeWorld(),p=[6.7,51.15],o={lng:p[0],lat:p[1],foundedAt:1800000000000};
 const old=await makeRegion(o,(x,y)=>isCanonLand([x,y])), now=canonicalRegion(w,o);
 function measure(fn,n,inner=1){
    for(let i=0;i<5;i++)fn(i);
    const times=[];let check=0;
    for(let k=0;k<n;k++){const start=performance.now();for(let i=0;i<inner;i++)check+=fn(i)??0;times.push((performance.now()-start)/inner);}
    times.sort((a,b)=>a-b);return {medianMs:+times[n>>1].toFixed(6),p95Ms:+times[Math.floor(n*.95)].toFixed(6),samples:n,perSample:inner,check};
 }
 const founders=applyFoundingGeography(w,{name:"Test",lngLat:p,canonVersion:w.canonVersion,factionId:"faction.masonry",clientNonce:"qa:01"},{lngLat:p,dry:true});
 if(!founders.allowed)throw Error(founders.reason);
 const disk=fs.readFileSync("src/sim/canon/earth.v1.json"), stats={
   canon:CANON_HASH,hardware:cpus()[0]?.model,node:process.version,mode:"warm Vite SSR / Node; CPU query time, not FPS",snapshotBytes:Buffer.byteLength(JSON.stringify(worldSummary(w))),
   packedAtlasBytes:disk.length,packedAtlasGzipBytes:gzipSync(disk).length,startingAdminCells:Object.values(w.territory).filter(c=>c.ownerId).length,legacyFallbackCount:old.neighbors.length,
   canonicalNearbyCount:now.neighbors.length,canonicalWorldCount:CANON_NODES.length,scopedMapBoundsDegrees:[178,-24,-170,-11],
   seed:measure(()=>Object.keys(makeWorld().settlements).length,31),nearRegion:measure(()=>canonicalRegion(w,o).neighbors.length,31,100),
   query:measure(i=>influenceAt([i%360-179.5, ((17*i)%150)-65.25],w).sphereId?1:0,31,1500),
   globeLOD0:measure(()=>cellsInBounds([-180,-60,180,80],0,w).length,31),
   recheckOne:measure(()=>recalculateAffectedCells(w,[CANON_NODES[0].id]).length,31),
 };
 fs.writeFileSync(path.join(dir,"rebirth-world-metrics.json"),JSON.stringify(stats,null,2));
 const cards=[...CANON_FACTIONS].sort((a,b)=>a.number-b.number),lookup=new Map(cards.map(f=>[f.id,f]));
 const bg="#101d26", sea="#142733",land="#74828a", gray="#425058",white="#e6e9e4",soft="#b6c4c6";
 const rect=(x,y,w,h,fill,rx=0)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
 const txt=(x,y,s,size=18,color=white,weight=400)=>`<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}">${s}</text>`;
 const dot=(x,y,r,fill,stroke="none",sw=0)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
 const paths=new Map(),add=(k,x)=>paths.set(k,(paths.get(k)??"")+x);
 // Visible land copied from exact fine-mask sample; field colours are actual worker queries, not a painted draft.
 const X=35,Y=118,K=4, mapW=1440,mapH=570, lon=x=>(x-X)/K-180,lat=y=>81-(y-Y)/K;
 for(let y=0;y<mapH;y+=2){
    let last="",start=0;for(let x=0;x<=mapW;x+=2){
      const c=x<mapW?influenceAt([lon(X+x+1),lat(Y+y+1)],w):null;
      const col=!c||c.kind==="water"?"":c.contested?"#d5a5a4":lookup.get(c.sphereId)?.color??(c.kind==="charter"?land:gray);
      if(col!==last){if(last)add(last,`M${X+start} ${Y+y}h${x-start}v2h-${x-start}z`);last=col;start=x;}
    }
 }
 let svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1510" height="1040" viewBox="0 0 1510 1040"><g font-family="Segoe UI,Arial,sans-serif">`;
 svg+=rect(0,0,1510,1040,bg)+txt(35,42,"REBIRTH   /   АТЛАС ВОЗРОЖДЕНИЯ",16,"#e2bf83",650)+txt(35,84,"19 держав, 57 постоянных поселений",39,white,620)+txt(950,79,"КАНОН 01   /   ФИЗИЧЕСКАЯ СУША ЗЕМЛИ",17,soft);
 svg+=rect(X,Y,mapW,mapH,sea,7);
 for(const [col,d] of paths)svg+=`<path fill="${col}" d="${d}"/>`;
 for(let a=-150;a<=150;a+=30){const x=X+(a+180)*K;svg+=`<path d="M${x} ${Y}v${mapH}" stroke="#cddfdc" opacity=".10"/>`;}
 for(let a=-60;a<=60;a+=30){const y=Y+(81-a)*K;svg+=`<path d="M${X} ${y}h${mapW}" stroke="#cddfdc" opacity=".10"/>`;}
 for(const n of CANON_NODES.filter(n=>n.role!=="capital"))svg+=dot(X+(n.lngLat[0]+180)*K,Y+(81-n.lngLat[1])*K,3.8,white,"#17252c",1.3);
 for(const f of cards){const [x,y]=f.nodes[0].lngLat.map((v,i)=>i===0?X+(v+180)*K:Y+(81-v)*K);svg+=dot(x,y,9.2,"#17252c",white,1.3)+`<text text-anchor="middle" x="${x}" y="${y+4}" font-size="10.5" font-weight="700" fill="white">${f.number}</text>`;}
 svg+=txt(40,718,"●  Спутник      ①  Столица       Цвет = сфера влияния, не государственная граница.     Серый = нейтральная / недоступная земля.",16,soft);
 for(const [i,f] of cards.entries()){
   const x=38+Math.floor(i/5)*368,y=756+(i%5)*25;
   svg+=rect(x,y-14,24,17,f.color,3)+txt(x+4,y-1,String(f.number).padStart(2,"0"),11,"#102028",700)+txt(x+34,y,f.name[0],17);
 }
 svg+=rect(35,880,1440,103,"#1d303b",7)+txt(53,910,"ДО   /   Локальный резервный генератор v4",19,"#d4d7d1",600)+txt(53,942,`${old.neighbors.length} соседних точки в тесте возле Рейна; состав зависел от даты.`,17,soft)+txt(730,910,"ПОСЛЕ   /   Регион из общего мира v5",19,"#c7e4c3",600)+txt(730,942,`${now.neighbors.length} узел в радиусе 65 км: ${now.neighbors[0]?.name[0]??"нет"}. Остальные не подменяются.`,17,soft);
 svg+=txt(35,1011,"Данные: Natural Earth (public domain); биомы RESOLVE 2017 (CC BY 4.0). Карта построена через influenceAt / worldSummary. Не снимок релизного интерфейса.",15,soft)+"</g></svg>";
 fs.writeFileSync(path.join(dir,"rebirth-world-atlas.svg"),svg);
 fs.writeFileSync(path.join(dir,"atlas-preview.html"),'<meta charset="utf-8"><style>*{margin:0}svg{display:block}</style>'+svg);
 console.log(JSON.stringify(stats));
}finally{await server.close();}
