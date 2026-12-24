// Node 24, from repo root. Exact baseline source via git; two implementations
// in the same process, alternating order. No game/network/GPU. Ten pairs.
import {build} from "esbuild";import {execFileSync} from "node:child_process";import {createHash} from "node:crypto";import path from "node:path";
const base="c059581caa9a2d323d50129b49f7f8d8281b0207";
const files=["itemLedger","resourceNeeds","resourceRecipes"],repo=process.cwd();
const old=Object.fromEntries(files.map(n=>[n,execFileSync("git",["-c","safe.directory="+repo.replaceAll("\\","/"),"show",base+":src/sim/"+n+".ts"],{encoding:"utf8"})]));
const source=`
import {toolWork,clotheDay} from './src/sim/resourceNeeds';
import {RECIPE_CATALOG,runRecipe,recipeForecast} from './src/sim/resourceRecipes';
import {emptyItemLedger,createItemLedger} from './src/sim/itemLedger';
import {emptyInventoryV2} from './src/sim/inventoryV2';
import {ITEM_REGISTRY,fullService} from './src/sim/goods';
const owner="settlement.test/store/0",outer="settlement.test/store/1",tool="gear.tool.field.simple",coat="gear.clothing.warm";
const gear=(itemId,q,quality="normal")=>({itemId,q,quality,state:"new",serviceRemaining:fullService(itemId,quality)*q});
export function suite(seed){
 const state=emptyItemLedger(),l=createItemLedger(state,ITEM_REGISTRY),inv=emptyInventoryV2(),owners=[owner,outer,owner],out=[];
 let rng=seed;const rand=()=>((rng=Math.imul(rng,1664525)+1013904223>>>0)>>>8);
 // Real service functions, selected pool rows remain eligible; one stack reserved.
 l.putProduction(owner,gear(tool,2000));l.putProduction(owner,gear(coat,500));l.putProduction(outer,gear("gear.tool.workshop.simple",1000,"sturdy"));
 l.reserve("tools",{owner,itemId:tool,quality:"normal",state:"new"},50);
 let weighted=0;
 for(let j=0;j<8000;j++){const v=toolWork(state,owners,inv,1+j%41,j%2?"workshop":"field",1+rand()%80);weighted+=v.effectiveHours;if(j%10===0)weighted+=clotheDay(state,owners,inv,1+j%41,j%20===0).served;}
 out.push({state,inv,weighted});
 // Differential forecasts and commits include single/multiple stores, every
 // catalog recipe, held inputs, lack of room, seasons, quality and powered fallback.
 for(let j=0;j<1200;j++){
   const recipe=RECIPE_CATALOG[j%RECIPE_CATALOG.length],s=emptyItemLedger(),ledger=createItemLedger(s,ITEM_REGISTRY);
   for(const input of recipe.inputs)for(const id of input.ids){
     const d=ITEM_REGISTRY[id],q=input.q*(1+rand()%8);
     ledger.putProduction(owner,{itemId:id,q,...(d.category==="food"&&{state:"fresh"})});
     if(j%3===0)ledger.putProduction(outer,{itemId:id,q,...(d.category==="food"&&{state:"aging"})});
   }
   if(j%4===0)ledger.putProduction(outer,{itemId:"raw.coal",q:200});
   if(j%5===0&&recipe.inputs.length){const id=recipe.inputs[0].ids[0];ledger.reserve("input",{owner,itemId:id,...(ITEM_REGISTRY[id].category==="food"&&{state:"fresh"})},recipe.inputs[0].q);}
   const mode=["hand","manufacture","mechanical","electric"][j%4],ctx={state:s,stores:j%3===0?owners:[owner],capacity:()=>j%7===0?0:10000,era:5,techs:recipe.unlock?[recipe.unlock]:[],role:recipe.role,season:j%4,sourceCycles:recipe.site?{[recipe.site]:2+rand()%6}:{},quality:["normal","sturdy","masterwork"][j%3],hours:recipe.laborHours*(rand()%15)/5,carryHours:0.1,haulMetres:{[owner]:90,[outer]:10},machineService:j%5,powerAvailable:j%8,mode};
   const forecast=recipeForecast(ctx,recipe),result=runRecipe(ctx,recipe);out.push({forecast,result,s});
 }
 return out;
}`;
async function load(before){
 const options={stdin:{contents:source,resolveDir:repo},bundle:true,format:"esm",platform:"node",write:false,define:{"import.meta.env":JSON.stringify({VITE_PLATFORM:"standalone",MODE:"test",DEV:false,PROD:true})},
   plugins:before?[{name:"baseline",setup(b){b.onLoad({filter:/(itemLedger|resourceNeeds|resourceRecipes)\.ts$/},args=>({contents:old[path.parse(args.path).name],loader:"ts",resolveDir:path.dirname(args.path)}));}}]:[]};
 const {outputFiles}=await build(options);
 return await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].contents).toString("base64"));
}
const prior=await load(true),next=await load(false),digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
for(const seed of [123,456])if(digest(prior.suite(seed))!==digest(next.suite(seed)))throw Error("Warmup differential failed");
const samples=[];
for(let pair=0;pair<10;pair++){
 const results={};
 for(const [name,mod] of (pair%2===0?[["before",prior],["after",next]]:[["after",next],["before",prior]])){
  const start=performance.now(),result=mod.suite(7751+pair),ms=performance.now()-start;
  results[name]={ms,digest:digest(result)};
 }
 if(results.before.digest!==results.after.digest)throw Error("Differential failed at "+pair);
 samples.push({pair,...results});
}
console.log(JSON.stringify({base,node:process.version,scope:"8000 active tool work + 800 garments + 1200 forecast/commit mixed recipe contexts per variant, real B functions, identical raw item/state outputs",samples},null,2));
