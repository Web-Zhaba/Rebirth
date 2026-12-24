// Node 24+. Run from project root: node perf/bench/inventory/scale.mjs [repetitions=3]
// Each case lives in its own Node process. Size is INVENTORY only, never the existing city.
import * as inv from "../../../src/sim/residentInventory.ts";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const [arg,nstr,trial]=process.argv.slice(2);
if(arg!=="dense"&&arg!=="sparse"){
  const runs=Number(arg??3),rows=[];
  for(let t=0;t<runs;t++)for(const n of [10000,100000,1000000])for(const mode of (t%2?["sparse","dense"]:["dense","sparse"])){
    const proc=spawnSync(process.execPath,["--expose-gc","--max-old-space-size=1500",fileURLToPath(import.meta.url),mode,String(n),String(t)],{encoding:"utf8"});
    if(proc.status!==0)throw Error(proc.stderr||String(proc.signal));
    rows.push(JSON.parse(proc.stdout));process.stderr.write(mode+" "+n+" run "+(t+1)+" done\n");
  }
  console.log(JSON.stringify({node:process.version,runs,rows},null,2));process.exit(0);
}
const N=Number(nstr),sparse=arg==="sparse";
const coin=id=>{let h=Math.imul(id^(id>>>16),0x45d9f3b);h=Math.imul(h^(h>>>16),0x45d9f3b);return(h^(h>>>16))>>>0;};
const names=[...inv.POCKETS,...inv.SLOTS.map(s=>"eq_"+s)],zero=Object.fromEntries(names.map(k=>[k,0]));
let pockets, dense, entries=0, owners=0;
function credit(id,key,q){ if(sparse){const e=inv.change(pockets,id,key,q);if(!e.ok)throw Error("credit");pockets=e.value;}else dense[id-1][key]+=q; }
function equip(id,slot){const item=inv.FITS[slot];if(sparse){const e=inv.dress(pockets,id,slot,true);if(!e.ok)throw Error("equip");pockets=e.value;}else{dense[id-1][item]--;dense[id-1]["eq_"+slot]=1;}}
function fill(n){
  if(!sparse)dense=new Array(n);
  for(let id=1;id<=n;id++){
    if(!sparse)dense[id-1]={...zero};
    const h=coin(id),from=entries;
    if(h%100<55){credit(id,"food",250+h%1500);entries++;}
    if((h>>>7)%100<25){credit(id,"clothes",1);equip(id,"clothing");entries++;}
    if((h>>>12)%100<15){credit(id,"tools",1);equip(id,"tool");entries++;}
    if((h>>>17)%100<3){credit(id,"planks",5+h%200);entries++;}
    if((h>>>21)%100<1){credit(id,"armor",1);equip(id,"armor");entries++;}
    if((h>>>22)%100<1){credit(id,"weapon",1);equip(id,"weapon");entries++;}
    if(from!==entries)owners++;
  }
}
function timed(fn){const begin=performance.now();const value=fn();return {ms:performance.now()-begin,value};}
function sumQueries(n){let check=0;for(let i=1;i<=n;i++){const id=1+coin(i*17)%N;check+=sparse?inv.quantity(pockets,id,"food"):dense[id-1].food;}return check;}
global.gc();const initial=process.memoryUsage().heapUsed;
const build=timed(()=>fill(N));global.gc();const heapBytes=process.memoryUsage().heapUsed-initial;
const query=timed(()=>sumQueries(100000));
const serialize=timed(()=>JSON.stringify(sparse?pockets:dense));const jsonBytes=Buffer.byteLength(serialize.value);
const update=timed(()=>{for(let i=1;i<=25000;i++){const id=1+coin(i*19)%N;credit(id,"food",1);}});
console.log(JSON.stringify({mode:arg,n:N,trial:Number(trial),owners,entries,heapBytes,jsonBytes,buildMs:build.ms,lookupMs:query.ms,checksum:query.value,updateMs:update.ms,serializeMs:serialize.ms}));
