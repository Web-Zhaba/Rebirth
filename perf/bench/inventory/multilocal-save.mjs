// Run from Rebirth root on Node 24. Synthetic populated bags, not a full scene/FPS test.
import {build} from "esbuild";import {gzipSync} from "node:zlib";
const {outputFiles}=await build({stdin:{contents:`export {parseSaveV5} from "./src/sim/saveV5";export {coreFixtureV5,CORE_TEST_POLICY,TEST_PLAYER} from "./src/sim/resourceCore.fixture";`,resolveDir:process.cwd()},bundle:true,format:"esm",platform:"node",write:false});
const {parseSaveV5,coreFixtureV5,CORE_TEST_POLICY,TEST_PLAYER}=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].contents).toString("base64"));
const policy={...CORE_TEST_POLICY,owner:(key,sim)=>key===sim.settlementId+"/store/0",resident:(id,sim)=>Object.hasOwn(sim.body.residents,id),localExtension:s=>!!s.body&&!!s.economy};
function fixture(count,occupied){
 const save=coreFixtureV5(),details={};
 function town(id){
  const pages={},residents={};for(let n=0;n<occupied;n++){
   const k=n*1000+11;residents[k]={id:k};(pages[Math.floor(k/256)]??={})[k%256]={version:2,entries:[{itemId:"food.grain",q:25}]};
  }
  return {settlementId:id,revision:0,gameMinutes:550,inventory:{version:2,pages},ledger:{owners:{[id+"/store/0"]:[{itemId:"food.grain",q:200}]},reservations:{}},body:{residents},economy:{version:1}};
 }
 save.sim={...town(TEST_PLAYER),details};
 save.world.settlements[TEST_PLAYER].population=occupied;
 for(let i=1;i<=count;i++){const id="settlement.peer."+i;save.world.settlements[id]={id,ownerId:null,cultureId:"culture.test",lngLat:[20,50],eraId:1,population:occupied,mode:"localRef",localRef:id,revision:0};details[id]=town(id);}
 // Distant ordinals: one million-address inactive town, no allocated personal entries.
 save.world.settlements["settlement.remote"]={id:"settlement.remote",ownerId:null,cultureId:"culture.test",lngLat:[12,10],eraId:1,population:1000000,mode:"aggregate",batches:[]};
 return save;
}
function median(a){return [...a].sort((a,b)=>a-b)[Math.floor(a.length/2)];}
const results=[];
for(const n of [0,8,64]){
 const save=fixture(n,1000),raw=JSON.stringify(save),parsed=JSON.parse(raw);
 if(!parseSaveV5(parsed,policy))throw Error("Rejected benchmark fixture "+n);
 const times=[];for(let i=0;i<7;i++){const t=performance.now(),validated=parseSaveV5(parsed,policy);const end=performance.now();if(!validated)throw Error("failed validation");times.push(end-t);}
 const cloneTimes=[];for(let i=0;i<7;i++){const t=performance.now();if(!parseSaveV5(structuredClone(save),policy))throw Error("failed clone");cloneTimes.push(performance.now()-t);}
 results.push({detailedNeighbors:n,filledBags:(n+1)*1000,virtualOrdinals:1000000,jsonBytes:Buffer.byteLength(raw),gzipBytes:gzipSync(raw).length,validateMs:median(times),cloneValidateMs:median(cloneTimes),runsMs:times,cloneRunsMs:cloneTimes});
}
console.log(JSON.stringify({node:process.version,scope:"Synthetic roster IDs and one grain stack per occupied bag; no full village body or scene",results},null,2));
