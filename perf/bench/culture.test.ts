import {it} from "vitest";
import {mkdirSync,writeFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {buildTownModel} from "../../src/map/townModels";
import {resolveStyle,CULTURE_IDS} from "../../src/sim/cultureCatalog";
import {cultureRole} from "../../src/buildings/cultureRole";
import {BUILDINGS} from "../../src/sim/buildings";
import type {XY} from "../../src/map/modelGeometry";
it("matched mesh construction: same 95 lots and seeds; timed CPU only",()=>{
 const biomes=["taiga","broadleaf","desert","rainforest","mountainMeadow"] as const;
 const cases=CULTURE_IDS.flatMap((id,k)=>biomes.map((biomeKey,j)=>{
   const template=["izba","barn","carpentry","market","townhall"][(j+k)%5],t=BUILDINGS[template],w=t.along/2,d=t.deep/2;
   return {t,ring:[[-w,-d],[w,-d],[w,d],[-w,d]] as XY[],s:resolveStyle({cultureId:id,eraId:3,role:cultureRole(template)!,site:{biomeKey,localEarth:true,available:["raw.logs"]}})!,seed:314+k*5+j};
 }));
 const results=[];
 for(const mode of ["legacy","near","far"]){
   const times:number[]=[];let tri=0,verts=0;
   for(let r=0;r<11;r++){
     const start=performance.now();tri=verts=0;
     for(const c of cases){const m=buildTownModel(c.ring,c.t.height,c.t.id,{front:[0,-1],seed:c.seed,culture:mode==="legacy"?null:c.s,lod:mode==="far"?"far":undefined});
       tri+=m.indices.length/3;verts+=m.positions.length/3;
     }if(r>=2)times.push(performance.now()-start);
   }times.sort((a,b)=>a-b);results.push({mode,lots:cases.length,medianMs:+times[4].toFixed(2),tri,verts});
 }
 mkdirSync("dist/culture-qa",{recursive:true});writeFileSync("dist/culture-qa/mesh-bench.json",JSON.stringify(results,null,2));
});
