import {describe,it,expect} from "vitest";
import {ITEM_REGISTRY,BULK_IDS,catalogAt,fullService} from "./goods";
import {createItemLedger,emptyItemLedger,validItemDef} from "./itemLedger";
import {emptyInventoryV2,issueBatchV2,equipV2,readBagV2} from "./inventoryV2";
import {RECIPE_CATALOG,RECIPE_BY_ID,runRecipe,recipeForecast,type WorkContext} from "./resourceRecipes";
import {consumptionPlan,serveFood,stockNeeds,spoilFoodDay,toolWork,clotheDay,constructionMaterial} from "./resourceNeeds";
import {applyResourceEvent,batchOf,projectedStock,townAccess,takeAvailable,creditAvailable} from "./resourceEvents";
import {foundResourceEconomy,setupWork,workResourceTown,installMachine,serviceMachine,wireMachine,dailyResourceTown,consumeService,receiveHarvest} from "./resourceTown";
import {RESOURCE_KNOWLEDGE,researchResource,stepResourceEra} from "./resourceProgress";
import {BUILDINGS} from "./buildings";
import {initialProgress} from "./tech";
import {emptyWeather,startWeather} from "./weather";
import {emptyRoads} from "./roads";
import type {Building,Resident,Household} from "./types";
import {fullNeeds,needsAfterDay} from "./needs";
import type {EraId} from "./epochDefs";
import {DAYS_PER_SEASON} from "./time";
const owner="s/store/0",techs=RESOURCE_KNOWLEDGE.map(k=>k.id);
const recipe=(k:string)=>RECIPE_BY_ID.get(k)!;
function base(id="dry"):WorkContext{return {state:emptyItemLedger(),stores:[owner],era:5,role:recipe(id).role,techs,season:0,hours:1000};}
const put=(c:WorkContext,id:string,q:number)=>expect(createItemLedger(c.state,ITEM_REGISTRY).putProduction(owner,batchOf(id,q))).toBe(true);
const qOf=(c:WorkContext,id:string)=>(c.state.owners[owner]??[]).reduce((a,b)=>a+(b.itemId===id?b.q:0),0);
function building(id:number,t:string):Building{const b=BUILDINGS[t];return {id,template:t,zone:b.zone,lot:{cx:0,cy:0,angle:0,w:b.w,d:b.d},side:1,footprint:[],height:b.height,state:"active",labor:0,done:0,created:0,paid:true,level:1,streak:0};}
describe("canonical five-era resources",()=>{
  it("catalog stages have 15/23/28/32 goods; every active good has a producer and demand, and all 60 defs validate with A1",()=>{
    expect(BULK_IDS.length).toBe(32);expect(Object.values(ITEM_REGISTRY)).toHaveLength(60);expect(Object.values(ITEM_REGISTRY).every(validItemDef)).toBe(true);
    expect(([2,3,4,5] as EraId[]).map(e=>catalogAt(e).filter(x=>!x.slot).length)).toEqual([15,23,28,32]);
    const produced=new Set(RECIPE_CATALOG.flatMap(r=>r.outputs.map(o=>o.itemId)));
    const consumer=new Set([...RECIPE_CATALOG.flatMap(r=>r.inputs.flatMap(i=>i.ids)),...consumptionPlan({population:1}).accepted,
      "raw.logs","raw.stone","mat.planks","mat.brick","mat.cement","mat.glass","goods.dishes","goods.furnishings","goods.paperBooks","goods.medicalSupplies","goods.massHousehold","goods.factoryEquipment","raw.liquidFuel","mat.electricalGoods","goods.farmSupplies"]);
    for(const id of BULK_IDS){expect(produced.has(id),id).toBe(true);expect(consumer.has(id),id).toBe(true);}
    for(const r of RECIPE_CATALOG){expect(r.laborHours).toBeGreaterThan(0);expect(r.inputs.length>0||!!r.site).toBe(true);for(const d of [...r.outputs.map(x=>x.itemId),...r.inputs.flatMap(x=>x.ids)])expect(ITEM_REGISTRY[d],d).toBeTruthy();}
    expect(RECIPE_CATALOG.some(x=>x.outputs.some(o=>ITEM_REGISTRY[o.itemId].tags?.includes("issue")))).toBe(false);
  });
  it("mixed catch/produce 10 to 8, preserves capacity freed by inputs; unmet input/labour/reservations never mint product",()=>{
    const c=base(),l=createItemLedger(c.state,ITEM_REGISTRY);put(c,"food.fish",6000);put(c,"food.produce",4000);
    c.capacity=()=>10;expect(l.reserve("trade",{owner,itemId:"food.fish",state:"fresh"},1)).toBe(true);
    const before=JSON.stringify(c.state);expect(runRecipe(c,recipe("dry")).missing?.code).toBe("input");expect(JSON.stringify(c.state)).toBe(before);
    l.release("trade");c.hours=2;const a=runRecipe(c,recipe("dry"));expect(a.cycles).toBe(0);
    const reloaded:WorkContext={...c,state:JSON.parse(JSON.stringify(c.state)),carryHours:a.carryHours,hours:3};
    const f=recipeForecast(reloaded,recipe("dry"));expect(f.cycles).toBe(1);expect(qOf(reloaded,"food.fish")).toBe(6000);
    expect(runRecipe(reloaded,recipe("dry")).cycles).toBe(1);expect(qOf(reloaded,"food.preserved")).toBe(8000);
    expect(qOf(reloaded,"food.fish")+qOf(reloaded,"food.produce")).toBe(0);
    const h=base("hunt");h.sourceCycles={game:1};h.capacity=(_,group)=>group==="goods"?0:Infinity;expect(runRecipe(h,recipe("hunt")).missing?.code).toBe("capacity");expect(h.state.owners).toEqual({});
  });
  it("runs seeded limits and conservation under partial capacity and inputs",()=>{let seed=12345678;const rnd=(n:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
    for(let i=0;i<100;i++){const c=base("saw"),n=20+rnd(10000);put(c,"raw.logs",n);c.hours=rnd(30);c.capacity=()=>n/1000;const actual=runRecipe(c,recipe("saw"));
    expect(qOf(c,"raw.logs")+actual.cycles*160).toBe(n);expect(qOf(c,"mat.planks")).toBe(actual.cycles*100);expect(actual.laborSpent).toBeLessThanOrEqual(c.hours+1e-8);}
  });
  it("winter demand counts portions once; fish first, honey last; fresh fish vs preserves vs cellar",()=>{
    const c=base();put(c,"food.grain",6000);put(c,"food.fish",3000);put(c,"food.honey",7000);expect(serveFood(c.state,[owner],4000).used).toEqual({"food.fish":3000,"food.grain":1000});
    expect(stockNeeds({population:10,batches:c.state.owners[owner]},3,[batchOf("food.meat",1000)])[0].shortageQ).toBe(29000);
    function rot(id:string,cool:boolean){const b=base();put(b,id,100000);return spoilFoodDay(b.state,owner,emptyWeather(),cool?"cool":"open",{});}
    expect(rot("food.fish",false)).toBeGreaterThan(rot("food.fish",true));expect(rot("food.fish",true)).toBeGreaterThan(rot("food.preserved",false));
  });
  it("draws service from equipped tool only once; quality extends life, not output; warmth doesn't heat an unheated home",()=>{
    const c=base(),inv=emptyInventoryV2(),l=createItemLedger(c.state,ITEM_REGISTRY);
    put(c,"gear.tool.field.simple",2);const key={itemId:"gear.tool.field.simple",quality:"normal" as const,state:"new" as const};
    expect(issueBatchV2(inv,7,l,{...key,owner},1)).toBe(true);expect(equipV2(inv,7,key,"tool",ITEM_REGISTRY)).toBe(true);
    expect(toolWork(c.state,[owner],inv,7,"field",120)).toEqual({effectiveHours:1.2,personal:120,communal:0,uncovered:0});
    expect(readBagV2(inv,7).worn?.tool?.serviceRemaining).toBe(fullService(key.itemId)-120);expect(l.read(owner)[0].serviceRemaining).toBe(fullService(key.itemId));
    expect(toolWork(c.state,[owner],inv,8,"workshop",100).effectiveHours).toBe(.8);expect(toolWork(emptyItemLedger(),[],inv,9,"workshop",100).effectiveHours).toBe(.5);
    put(c,"gear.clothing.warm",1);const g=clotheDay(c.state,[owner],inv,8,true);expect(g.coatShare).toBe(1);
    const rr:Resident={id:8,first:"a",last:"b",sex:"m",born:0,household:1,spouse:null,job:null,commute:null,idleDays:0,literate:false,school:0,needs:fullNeeds()};
    const hh:Household={id:1,last:"b",home:null,members:[8],arrived:0,founder:true,mood:60};
    const daily={now:1,fed:1,served:1,gather:false,cold:true,hours:0};
    const mild=needsAfterDay(rr,hh,undefined,{...daily,coatShare:g.coatShare}).warmth;expect(mild).toBeLessThan(100);expect(mild).toBeGreaterThan(needsAfterDay(rr,hh,undefined,daily).warmth);
    expect(fullService(key.itemId,"masterwork")/fullService(key.itemId)).toBe(1.5);
  });
  it("rejects unavailable imports, pays one climate option or actual local labour and commits service use as one physical transaction",()=>{
    const c=base(),req={climate:"dry-hot" as const,localEarth:true,options:["mat.brick","raw.stone","raw.logs"]};
    expect(constructionMaterial(c.state,[owner],req,1,3)).toBeNull();expect(constructionMaterial(c.state,[owner],req,1,4)).toEqual({itemId:null,q:0,labor:4});
    put(c,"raw.stone",1000);expect(constructionMaterial(c.state,[owner],req,1,0)).toEqual({itemId:"raw.stone",q:1000,labor:0});expect(c.state.owners).toEqual({});
    const a={state:c.state,stores:[{owner,metres:50}],capacity:()=>1};creditAvailable(a,batchOf("goods.dishes",1));expect(consumeService(a,"dining")).toBe(true);
    expect(!consumeService(a,"dining")).toBe(true);
  });
  it("paid quality and carry survive reload; machine installation, physical fuel and finite shared power, breakdown and hand fallback",()=>{
    const b=building(3,"smithy"),town={roads:emptyRoads(),buildings:{3:b}},local=foundResourceEconomy("s",town),a=townAccess("s",local.ledger,town);
    expect(takeAvailable(a,["food.grain","food.preserved"],4000000)).toBe(3000000);
    for(const [id,q] of [["goods.factoryEquipment",1],["mat.machineParts",3],["raw.coal",100],["mat.fittings",2000],["mat.electricalGoods",1]] as const)expect(creditAvailable(a,batchOf(id,q))).toBe(q);
    expect(installMachine(local,town,b,4)).toBe(true);expect(installMachine(local,town,b,4)).toBe(false);expect(local.ledger.owners["s/installed/3"][0].q).toBe(1);
    expect(wireMachine(local,town,b,5)).toBe(true);expect(wireMachine(local,town,b,5)).toBe(false);
    expect(setupWork(local.economy,b,"coalPower")).toBe(true);
    expect(workResourceTown(local,town,b,{era:5,techs,season:0,hours:1.5,interval:22})?.cycles).toBe(1);expect(local.economy.power.remaining).toBe(4);
    expect(setupWork(local.economy,b,"electricGoods","normal","electric")).toBe(true);
    let r=workResourceTown(local,town,b,{era:5,techs,season:0,hours:4,interval:22})!;expect(r.cycles).toBeGreaterThan(0);expect(local.economy.power.remaining).toBe(4-r.powerUsed);
    const restored=JSON.parse(JSON.stringify(local)) as typeof local;r=workResourceTown(restored,town,b,{era:5,techs,season:0,hours:1,interval:23})!;
    expect(r.mode).toBe("hand");expect(r.fallback?.code).toBe("power");expect(serviceMachine(restored,town,b)).toBe(true);
  });
  it("requires actual knowledge, food and contiguous observed days to progress; no mandatory foreign town",()=>{
    let p=initialProgress(),streak={lastDay:-1,days:0},day=0;
    for(const e of [1,2,3,4] as const){for(const k of RESOURCE_KNOWLEDGE)if(k.era<=e)p=researchResource(p,k.id,k.hours);
      for(let n=0;n<(e<=2?7:10);n++){const ev={day:day++,population:120,fedShare:1,market:true,administration:true,localDeliveries:1,industrialOutput:true,poweredSpecialists:true};
        const t=stepResourceEra(p,streak,ev);p={...p,era:t.era};streak=t.streak;expect(stepResourceEra(p,streak,ev).streak).toEqual(streak);}
      expect(p.era).toBe(e+1);}
  });
  it("first winter: actual eight-day calendar, riverside choice vs inland grain-only settlement, and saved counters",()=>{
    const town={roads:emptyRoads(),buildings:{}},weather=startWeather({lat:58.378,lng:26.729,elev:60,seed:42,phase:0},24*1440);
    function winter(river:boolean){let s=foundResourceEconomy("s",town);const a=townAccess("s",s.ledger,town);takeAvailable(a,["food.grain","food.preserved"],3000000);
      if(river){creditAvailable(a,batchOf("food.fish",100000));const c={...base(),state:s.ledger,hours:25};expect(runRecipe(c,recipe("dry")).cycles).toBe(5);}
      else {expect(receiveHarvest(a,100,"grain").foodQ).toBe(100000);}
      let served=0,lost=0;for(let day=24;day<24+DAYS_PER_SEASON;day++){if(day===28)s=JSON.parse(JSON.stringify(s));const r=dailyResourceTown(s,town,{day,population:12,heatWoodQ:150,weather})!;
        served+=r.servedQ;lost+=r.spoiledQ;expect(r.fedShare).toBe(1);expect(dailyResourceTown(s,town,{day,population:12,heatWoodQ:150,weather})).toBeNull();}
      return {servedKg:served/1000,lostKg:lost/1000,leftKg:projectedStock(townAccess("s",s.ledger,town)).food};}
    const riverside=winter(true),inland=winter(false);console.info("B_WINTER "+JSON.stringify({riverside,inland}));expect(inland.servedKg).toBe(67.2);expect(riverside.servedKg).toBe(67.2);
  });
});

import { produceStep,dailyEconomy } from "./production";
import { emptyGrowth } from "./growth";
import { emptyZones } from "./zones";
import { zeroStock } from "./goods";
import { YEAR_MIN } from "./time";
import type { SimState } from "./types";
import { displayStock,townPhysicalPorts } from "./resourceLocal";
function scenario():SimState {
  const b={...building(1,"fisher"),site:{water:1,rock:0,forest:0}};
  const s:SimState={realTime:0,gameMinutes:24*1440,roads:emptyRoads(),zones:emptyZones(),...emptyGrowth(17,0),buildings:{1:b},
    stock:{...zeroStock(),food:100},weather:emptyWeather()};
  s.progress={...s.progress,era:1,techs:["fishing","storage","crafts"]};s.residents={};s.households={};
  for(let id=1;id<=12;id++){s.residents[id]={id,first:"A",last:"B",sex:"m",born:-30*YEAR_MIN,household:id,spouse:null,job:1,commute:1,idleDays:0,literate:false,school:0,needs:fullNeeds()};
    s.households[id]={id,last:"B",home:null,members:[id],arrived:0,founder:true,mood:60};}
  return s;
}
it("runs the same inherited game work and midnight entrypoints without a writable V4 ledger; 8 winter days",()=>{
  function run(kind:"legacy"|"fresh"|"preserved"){
    let s=scenario();let local=foundResourceEconomy("s",s);
    const ac=townAccess("s",local.ledger,s);takeAvailable(ac,["food.grain","food.preserved"],3000000);creditAvailable(ac,batchOf("food.fish",100000));
    if(kind==="preserved"){const c={...base(),state:local.ledger,hours:25,role:"preserve"};expect(runRecipe(c,recipe("dry")).cycles).toBe(5);}
    if(kind!=="legacy")s={...s,stock:displayStock(local,s)};
    const series=[s.stock.food];let duration=0;
    for(let i=0;i<8;i++){if(i===4)local=JSON.parse(JSON.stringify(local));
      s={...s,gameMinutes:(24+i)*1440};const t=performance.now();s=dailyEconomy(s,kind==="legacy"?undefined:local);duration+=performance.now()-t;series.push(s.stock.food);
      expect(s.residents[1].needs!.food).toBe(100);if(kind!=="legacy"){expect(s.stores).toEqual({});expect(Object.isFrozen(s.stores)).toBe(true);expect(s.stock).toEqual(displayStock(local,s));}
    }return {series,ms:duration};
  }
  const numbers={legacy:run("legacy"),fresh:run("fresh"),preserved:run("preserved")};
  const stats=(xs:number[])=>{xs.sort((a,b)=>a-b);return {medianMs8:xs[Math.floor(xs.length/2)],p95Ms8:xs[Math.ceil(xs.length*.95)-1]};};
  const samples:{legacy:number[];fresh:number[];preserved:number[]}={legacy:[],fresh:[],preserved:[]};
  const order=["legacy","fresh","preserved"] as const;
  for(let i=0;i<35;i++)for(let j=0;j<3;j++){const k=order[(i+j)%3],ms=run(k).ms;if(i>=5)samples[k].push(ms);}
  console.info("B_WORKER_TIMINGS "+JSON.stringify({trials:30,days:8,legacy:stats(samples.legacy),fresh:stats(samples.fresh),preserved:stats(samples.preserved)}));
  console.info("B_WORKER_WINTER "+JSON.stringify(numbers));expect(numbers.legacy.series.at(-1)).toBeCloseTo(32.8,4);
  let s=scenario();const v=foundResourceEconomy("s",s),a=townAccess("s",v.ledger,s);
  takeAvailable(a,["food.grain","food.preserved"],3000000);s={...s,stock:displayStock(v,s)};s=produceStep(s,2,1,v);
  expect(v.ledger.owners[owner].some(b=>b.itemId==="food.fish"&&b.q>0)).toBe(true);expect(s.stock.food).toBe(displayStock(v,s).food);
  const old=displayStock(v,s).stone;const ops=townPhysicalPorts(v,s);expect(ops.repair(s.buildings[1],{stone:.1,logs:0,planks:0})).toBe(1);expect(displayStock(v,s).stone).toBeCloseTo(old-.1);
});


import {payConstructionBill,eligibleConstruction} from "./resourceConstruction";
import {validResourceProgress} from "./resourceProgress";
import {validResourceEconomy} from "./resourceValidation";
import {enqueueResourceResearch,resourceResearchStep} from "./resourceCampaign";
it("a dry site charges one real structural material or counted earth labour; bad material and unknown research fail closed",()=>{
  const s=scenario(),v=foundResourceEconomy("s",s),b=building(4,"izba"),p={...b,state:"building" as const,paid:false},
    materials={logs:1,planks:0,stone:0},a=townAccess("s",v.ledger,s);
  const x={resources:v,town:s,materialFor:()=>({climate:"dry-hot" as const,options:["raw.stone","raw.logs"],localEarth:true})};
  const stone=displayStock(v,s).stone;expect(payConstructionBill(x,p,materials,true)?.paidItem).toBe("raw.stone");expect(displayStock(v,s).stone).toBe(stone);
  expect(payConstructionBill(x,p,materials)?.paidItem).toBe("raw.stone");expect(displayStock(v,s).stone).toBeCloseTo(stone-.6);
  takeAvailable(a,["raw.stone"],1e6);takeAvailable(a,["raw.logs"],1e6);
  expect(payConstructionBill(x,p,materials)).toEqual({paidItem:null,hand:2.4,haul:0,styled:true});
  expect(eligibleConstruction({...x,materialFor:()=>null},p)).toBe(false);expect(payConstructionBill({resources:v,town:s},p,materials)).toBeNull();
  const safe=initialProgress();expect(validResourceProgress(safe)).toBe(true);
  for(const node of RESOURCE_KNOWLEDGE) {
    if(node.era>safe.era)safe.era=node.era;
    if(node.requires.every(k=>safe.techs.includes(k)))safe.techs.push(node.id);
  }
  safe.era=5;expect(validResourceProgress(safe)).toBe(true);expect(validResourceProgress({...safe,techs:[...safe.techs,"bad"]})).toBe(false);
  s.progress={...initialProgress(),era:2,techs:RESOURCE_KNOWLEDGE.filter(k=>k.era<=2&&k.id!=="townCraft").map(k=>k.id)};
  const research=enqueueResourceResearch(s,"townCraft");expect(research).not.toBeNull();expect(resourceResearchStep(v,research!,1440).progress.research.active!.done).toBeGreaterThan(0);
  expect(validResourceEconomy(JSON.parse(JSON.stringify(v.economy)),v.ledger,"s",()=>true)).toBe(true);
  expect(validResourceEconomy({...v.economy,machineHours:{"99":100}},v.ledger,"s",()=>true)).toBe(false);
});

import {settleResourceCampaign} from "./resourceCampaign";
it("reaches V without an era grant or imports: actual work, research queue, staffed market/hall and finite shared generation",()=>{
  // Start with a developed, adequately provisioned local cohort. This is a gate/path test, not a 0-to-100 population pace claim.
  const town=scenario();town.progress=initialProgress();
  const templates=["market","townhall","quarry","smithy","smithy","pottery","gumno"];
  templates.forEach((t,k)=>{town.buildings[k+2]={...building(k+2,t),site:{water:0,rock:.3,forest:.2}};});
  for(let id=1;id<=100;id++)town.residents[id]={...town.residents[1],id,job:2+(id%7)};
  const v=foundResourceEconomy("s",town),a=townAccess("s",v.ledger,town);
  let day=0;
  function learn(){
    for(const k of RESOURCE_KNOWLEDGE){
      if(k.era>town.progress.era||town.progress.techs.includes(k.id))continue;
      const start=enqueueResourceResearch(town,k.id);if(!start)continue;
      town.progress=start.progress;
      for(let d=0;d<120&&!town.progress.techs.includes(k.id);d++)town.progress=resourceResearchStep(v,town,1440).progress;
      expect(town.progress.techs,k.id).toContain(k.id);
    }
  }
  function work(id:number,key:string,hours:number,mode:"hand"|"manufacture"|"mechanical"|"electric"="hand",sites:Record<string,number>={}){
    const b=town.buildings[id];expect(setupWork(v.economy,b,key,"normal",mode)).toBe(true);
    return workResourceTown(v,town,b,{era:town.progress.era as EraId,techs:town.progress.techs,season:0,hours,sourceCycles:sites,interval:day})!;
  }
  function settle(){
    // Serve real rations to the full cohort. Stock comes from measured local harvest, never an import.
    receiveHarvest(a,71,"grain");const meal=serveFood(v.ledger,a.stores.map(s=>s.owner),70000);
    town.gameMinutes=day++*1440;town.progress=settleResourceCampaign(v,town,meal.servedQ/70000).progress;
  }
  learn();for(let i=0;i<7;i++)settle();expect(town.progress.era).toBe(2);
  learn();for(let i=0;i<7;i++){expect(work(4,"stone",2,"hand",{stone:1}).cycles).toBe(1);settle();}expect(town.progress.era).toBe(3);
  learn();for(let i=0;i<10;i++){expect(work(8,"bake",2,"manufacture").cycles).toBeGreaterThan(0);settle();}expect(town.progress.era).toBe(4);
  learn();work(4,"iron",1500,"hand",{salvage:55});work(4,"coal",1000,"hand",{mineral:60});
  work(5,"steel",500);work(5,"fittings",80);work(5,"parts",120);work(5,"equipment",26);
  expect(installMachine(v,town,town.buildings[5],4)).toBe(true);expect(installMachine(v,town,town.buildings[6],4)).toBe(true);
  for(let i=0;i<10;i++){work(4,"iron",12,"hand",{salvage:1});expect(work(5,"coalPower",2).cycles).toBeGreaterThan(0);const produced=work(6,"fittings",3,"mechanical");expect(produced.cycles,JSON.stringify(produced)).toBeGreaterThan(0);settle();}
  expect(town.progress.era).toBe(5);learn();
  expect(work(6,"electricGoods",20,"hand").cycles).toBeGreaterThan(0);
  expect(wireMachine(v,town,town.buildings[6],5)).toBe(true);
  expect(work(5,"coalPower",8).cycles).toBe(4);expect(work(5,"coalPower",100).cycles).toBe(0);
  const a0=v.economy.power.remaining;
  const line=work(6,"fittings",4,"electric");expect(line.mode).toBe("electric");expect(line.powerUsed).toBeGreaterThan(0);
  expect(v.economy.power.remaining).toBe(a0-line.powerUsed);
  expect(validResourceEconomy(v.economy,v.ledger,"s",id=>Object.hasOwn(town.buildings,id))).toBe(true);
});

import {requisitionIssue} from "./resourceIssue";
it("requisitions finished abstract equipment only against real quota, budget, organisation, era and room",()=>{
  const s=scenario(),v=foundResourceEconomy("s",s),a=townAccess("s",v.ledger,s);let treasury=10000,provider=0;
  const pay=(n:number)=>{if(n>treasury)return false;treasury-=n;provider+=n;return true;},id="gear.armor.medium";
  expect(requisitionIssue(a,id,1,1,"stateService",1,pay)).toBe(false);expect(requisitionIssue(a,id,1,3,"civilGuard",1,pay)).toBe(false);
  expect(requisitionIssue({...a,capacity:()=>0},id,1,3,"stateService",1,pay)).toBe(false);expect(provider).toBe(0);
  expect(requisitionIssue(a,id,1,3,"stateService",1,()=>false)).toBe(false);
  expect(requisitionIssue(a,id,1,3,"stateService",1,pay)).toBe(true);
  expect(treasury+provider).toBe(10000);expect(provider).toBe(ITEM_REGISTRY[id].basePriceMinor);expect(v.ledger.owners[owner].find(b=>b.itemId===id)?.q).toBe(1);
});

import {evacuateResourceSite} from "./resourceTown";
it("site evacuation conserves batches, aborts on a reserved lot and dismantles equipment instead of renewing it",()=>{
  const s=scenario(),v=foundResourceEconomy("s",s);s.buildings={...s.buildings,12:building(12,"barn")};const ac=townAccess("s",v.ledger,s),owners="s/store/12",l=createItemLedger(v.ledger,ITEM_REGISTRY,ac.capacity);
  takeAvailable(ac,["food.grain","food.preserved"],50000);
  expect(l.putProduction(owners,batchOf("food.fish",8000))).toBe(true);expect(l.reserve("waiting",{owner:owners,itemId:"food.fish",state:"fresh"},2000)).toBe(true);
  const old=JSON.stringify(v.ledger);expect(evacuateResourceSite(v,s,s.buildings[12])).toBe(false);expect(JSON.stringify(v.ledger)).toBe(old);
  l.release("waiting");expect(evacuateResourceSite(v,s,s.buildings[12])).toBe(true);expect(l.read(owners)).toEqual([]);expect(l.read(owner).find(b=>b.itemId==="food.fish")?.q).toBe(8000);
});
