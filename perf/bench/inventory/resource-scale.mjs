// Node 24, from repo root. Compare the same public per-resident inspection of one real batch on the same IDs.
import {build} from "esbuild";import {spawnSync} from "node:child_process";import {fileURLToPath} from "node:url";import {gzipSync} from "node:zlib";
const [mode,count,trial]=process.argv.slice(2);
if(!["v1","v2"].includes(mode)){
 const rows=[];for(let t=0;t<3;t++)for(const n of [1000,50000])for(const v of (t%2?["v2","v1"]:["v1","v2"])){
  const r=spawnSync(process.execPath,["--expose-gc",fileURLToPath(import.meta.url),v,String(n),String(t)],{encoding:"utf8"});if(r.status!==0)throw Error(r.stderr);rows.push(JSON.parse(r.stdout));
 }console.log(JSON.stringify({node:process.version,logicalResidents:1000000,queries:100000,trials:3,rows},null,2));process.exit(0);
}
const built=await build({stdin:{contents:`export * as one from './src/sim/residentInventory';export * as two from './src/sim/inventoryV2';export * as led from './src/sim/itemLedger';export * as ex from './src/sim/resourceCore.fixture';`,resolveDir:process.cwd()},bundle:true,format:"esm",platform:"node",write:false});
const {one,two,led,ex}=await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].contents).toString("base64"));
const n=Number(count), N=1000000,index=i=>(i*373537)%N+1, grain={itemId:"food.grain"};
let old;const current=two.emptyInventoryV2(), l=led.createItemLedger(led.emptyItemLedger(),ex.CORE_TEST_REGISTRY);
l.putProduction(ex.TEST_OWNER,{...grain,q:n});global.gc();const base=process.memoryUsage().heapUsed;
for(let i=0;i<n;i++){const id=index(i);if(mode==="v1"){const e=one.change(old,id,"food",1);if(!e.ok)throw Error("v1");old=e.value;}
else if(!two.issueBatchV2(current,id,l,{owner:ex.TEST_OWNER,...grain},1))throw Error("v2");}
global.gc();const heapBytes=process.memoryUsage().heapUsed-base;
let sum=0;const start=performance.now();for(let i=0;i<100000;i++){const id=index(i%2===0?i%n:500000+(i%n));
sum+=mode==="v1"?(one.inventoryView(old,id).pockets.food??0):(two.readBagV2(current,id).entries[0]?.q??0);}
const queryMs=performance.now()-start;if(sum!==50000)throw Error("invalid checksum "+sum);
const raw=JSON.stringify(mode==="v1"?old:current);
console.log(JSON.stringify({mode,n,trial:Number(trial),heapBytes,queryMs,checksum:sum,jsonBytes:Buffer.byteLength(raw),gzipBytes:gzipSync(raw).length}));
