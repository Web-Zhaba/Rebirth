// Node 24, from repo root. Same populated sparse inventory and actual toolWork for both cloning paths.
// 50,000 occupied inventories among 1,000,000 logical addresses. No physical city/render workload.
import {build} from "esbuild";import {spawnSync} from "node:child_process";import {fileURLToPath} from "node:url";import {createHash} from "node:crypto";
const [mode,scenario]=process.argv.slice(2);
const variants={idle:{ticks:12,changes:0},light:{ticks:24,changes:128},dense:{ticks:4,changes:50000}};
if(!["clone","cow"].includes(mode)){
 const rows=[];for(let rep=0;rep<3;rep++)for(const key of Object.keys(variants)){
  const pair=[];for(const m of (rep%2?["cow","clone"]:["clone","cow"])){
   const r=spawnSync(process.execPath,["--expose-gc",fileURLToPath(import.meta.url),m,key],{encoding:"utf8"});
   if(r.status!==0)throw Error(r.stderr||r.stdout);const result=JSON.parse(r.stdout);pair.push(result);rows.push({...result,rep});}
  if(pair[0].digest!==pair[1].digest)throw Error("Non-identical state "+key);
 }
 console.log(JSON.stringify({node:process.version,logical:1000000,filled:50000,scope:"Inventory draft fork + actual B toolWork, 64 store maps; not full step/render",rows},null,2));process.exit(0);
}
const {outputFiles}=await build({stdin:{contents:`export {forkResourceTown} from "./src/sim/resourceDraft";export {emptyResourceEconomy} from "./src/sim/resourceTown";export {toolWork} from "./src/sim/resourceNeeds";export {createItemLedger} from "./src/sim/itemLedger";export {ITEM_REGISTRY} from "./src/sim/goods";`,resolveDir:process.cwd()},bundle:true,format:"esm",platform:"node",define:{"import.meta.env":JSON.stringify({VITE_PLATFORM:"standalone",MODE:"test",DEV:false,PROD:true})},write:false});
const {forkResourceTown,emptyResourceEconomy,toolWork,createItemLedger,ITEM_REGISTRY}=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].contents).toString("base64"));
const N=1000000, M=50000, {ticks,changes}=variants[scenario],index=i=>((i*373537)%N)+1,id="settlement.scale",owner=id+"/store/0",ids=[];let pages={},owners={};
for(let i=0;i<64;i++)owners[id+"/store/"+i]=[{itemId:"food.grain",state:"fresh",q:1000}];
for(let i=0;i<M;i++){const j=index(i);ids.push(j);(pages[Math.floor(j/256)]??={})[j%256]={version:2,entries:[{itemId:"food.grain",state:"fresh",q:25}],worn:{tool:{itemId:"gear.tool.field.simple",quality:"normal",state:"new",serviceRemaining:500000}}};}
let value={settlementId:id,gameMinutes:0,inventory:{version:2,pages},ledger:{owners,reservations:{}},economy:emptyResourceEconomy()};
const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
// Drop construction aliases before sampling; keep current state only, just as a committed tick.
pages=undefined;owners=undefined;global.gc();const baseline=process.memoryUsage(),times=[], touched=[];let peak=baseline.heapUsed;
for(let tick=0;tick<ticks;tick++){
 const start=performance.now();
 const draft=mode==="cow"?forkResourceTown(value):structuredClone(value),edited=new Set();
 const ledger=createItemLedger(draft.ledger,ITEM_REGISTRY);ledger.consume({owner,itemId:"food.grain",state:"fresh"},1);ledger.putProduction(owner,{itemId:"food.grain",state:"fresh",q:1});
 let check=0;for(let j=0;j<changes;j++){const person=ids[(tick*128+j)%M];edited.add(Math.floor(person/256));check+=toolWork(draft.ledger,[],draft.inventory,person,"field",5).personal;}
 if(check!==changes*5)throw Error("service mismatch");
 draft.gameMinutes+=10;draft.economy.power.interval=tick;value=draft;
 times.push(performance.now()-start);peak=Math.max(peak,process.memoryUsage().heapUsed);touched.push(edited.size);
}
global.gc();const endHeap=process.memoryUsage().heapUsed;
const q=(xs,p)=>[...xs].sort((a,b)=>a-b)[Math.min(xs.length-1,Math.floor(xs.length*p))];
console.log(JSON.stringify({mode,scenario,ticks,changes,pages:Object.keys(value.inventory.pages).length,medianPagesTouched:q(touched,.5),medianMs:q(times,.5),p95Ms:q(times,.95),times,baseHeap:baseline.heapUsed,observedPeakOverBase:peak-baseline.heapUsed,retainedDelta:endHeap-baseline.heapUsed,digest:digest(value)}));
