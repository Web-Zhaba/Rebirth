// Offline fixture acquisition for a private fresh pace run: measures only game geography, no assets or game state.
import {createServer} from "vite";
import fs from "node:fs";
const out=process.argv[2];let sites=process.argv[3]?.startsWith("bearings")?Array.from({length:8},(_,i)=>({point:[41.86946,56.26193],angle:i*Math.PI/4})): [[31.2456,-20.41190784910674],[113.32174301147461,35.17493084974927],[41.86946,56.26193]].map(point=>({point,angle:0}));
const server=await createServer({mode:"test",server:{middlewareMode:true,ws:false,watch:null},appType:"custom",logLevel:"error"});
const orig=globalThis.fetch;globalThis.fetch=(i,o)=>String(i).includes("biomes.png")&&!/^https?:/.test(String(i))?Promise.resolve(new Response(fs.readFileSync("src/world/biomes.png"))):orig(i,o);
try{
 const {makeFrame}=await server.ssrLoadModule("/src/world/frame.ts");
 const {terrainAt}=await server.ssrLoadModule("/src/world/terrain.ts");
 const {landAt}=await server.ssrLoadModule("/src/world/landcover.ts");
 const {biomeAtLocation}=await server.ssrLoadModule("/src/world/biomeMap.ts");
 const {surveyFoundSite}=await server.ssrLoadModule("/src/sim/canonRegionSurvey.ts");
 if(process.argv[3]==="bearings-shift"){const f=makeFrame(56.26193,41.86946),p=f.toLngLat(-Math.SQRT1_2*1000,Math.SQRT1_2*1000);sites=sites.map(s=>({...s,point:p}));}
 const reports=[];
 for(const {point,angle} of sites){
  const frame=makeFrame(point[1],point[0]),dem=new Map(),sample=async(x,y)=>{const p=frame.toLngLat(x*Math.cos(angle)-y*Math.sin(angle),x*Math.sin(angle)+y*Math.cos(angle)),[land,t]=await Promise.all([landAt(...p,true),terrainAt(...p,dem)]);if(t.incomplete||!Number.isFinite(t.slope)||!Number.isFinite(t.elevation))throw Error("Incomplete measured terrain");return {x,y,land,slope:t.slope,elev:t.elevation};};
  const cells=[];let error=null;
  try {const survey=await surveyFoundSite(point);if(!survey?.dry||!survey.buildable)throw Error("No verified founding site");
    for(let x=0;x<=1200;x+=50)for(let y=-180;y<=180;y+=30)cells.push(await sample(x,y));
    const road=cells.filter(p=>Math.abs(p.y)<=1),stats=cells.reduce((a,p)=>{a[p.land]=(a[p.land]??0)+1;return a;},{});
    const row={point,angle,survey,biome:await biomeAtLocation(point[0],point[1]),stats,maxSlope:Math.max(...cells.map(p=>p.slope)),road:road.map(p=>[p.x,p.land,p.slope]),cells};reports.push(row);console.log(JSON.stringify({...row,cells:undefined}));
  }catch(e){error=String(e);reports.push({point,angle,error,cells:cells.length});console.log(JSON.stringify({point,angle,error,cells:cells.length}));}
 }
 fs.writeFileSync(out,JSON.stringify(reports,null,2));
}finally{await server.close()}
