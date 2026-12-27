import type { EraId } from "./epochDefs";
import { FULL_ROLES } from "./resourceRoles";
import { ITEM_REGISTRY, fullService, QUALITY_COST } from "./goods";
import type { Batch, HeldItem, ItemLedgerState, OwnerCapacity, QualityId } from "./itemTypes";
import { createItemLedger, sameBatch, uint } from "./itemLedger";

export type WorkMode="hand"|"manufacture"|"mechanical"|"electric";
export interface Input {ids:readonly string[];q:number}
export interface Output {itemId:string;q:number;byproduct?:boolean}
export interface RecipeDef {id:string;era:EraId;role:string;unlock?:string;site?:string;inputs:readonly Input[];outputs:readonly Output[];laborHours:number;mode:WorkMode; seasonal?:readonly number[]}
const i=(id:string,q:number):Input=>({ids:id.split("|"),q});
const o=(itemId:string,q:number):Output=>({itemId,q});
const r=(id:string,era:EraId,role:string,laborHours:number,inputs:Input[],outputs:Output[],extra:Partial<Pick<RecipeDef,"site"|"unlock"|"mode"|"seasonal">>={}):RecipeDef=>({id,era,role,laborHours,inputs,outputs,mode:"hand",...extra});
// The same harvested kilogram can instead supply a smaller food lot and plant fibre.
export const MIXED_FIBRE_Q=200;
function withFibre(base:RecipeDef):RecipeDef[] {
  return [base,{...base,id:base.id+"Mixed",outputs:[o(base.outputs[0].itemId,1000-MIXED_FIBRE_Q),{...o("raw.fibre",MIXED_FIBRE_Q),byproduct:true}]}];
}
const fresh="food.fish|food.meat|food.produce";
// q is quanta per cycle. Site inputs are witnessed locally (landed catch, reaped crop, etc.),
// not contents of a second stock. A hunting/harvest delivery grants only its measured source cycles.
const recipes:RecipeDef[]=[
  ...withFibre(r("grain",1,"harvest",1/1.6,[],[o("food.grain",1000)],{site:"harvest"})),
  ...withFibre(r("forage",1,"gather",1/.13,[],[o("food.produce",1000)],{site:"plants",unlock:"foraging",seasonal:[.3,1,1.4,0]})),
  r("orchard",1,"gather",1/.8,[],[o("food.produce",1000)],{site:"fruit",unlock:"orchards",seasonal:[0,0,1,0]}),
  ...withFibre(r("garden",1,"gather",5,[],[o("food.produce",1000)],{site:"plants",seasonal:[1,1,1,0]})),
  r("catch",1,"fish",1/.6,[],[o("food.fish",1000)],{site:"water",unlock:"fishing",seasonal:[1,1,1,.5]}),
  r("hunt",1,"hunt",1/.15,[],[o("food.meat",1000),o("raw.hides",100)],{site:"game",unlock:"foraging"}),
  r("dry",1,"preserve",5,[i(fresh,10000)],[o("food.preserved",8000)],{unlock:"storage"}),
  r("honey",2,"gather",1/.3,[],[o("food.honey",1000)],{site:"flowers",unlock:"beekeeping",seasonal:[.3,1,.7,0]}),
  r("cut",1,"timber",.625,[],[o("raw.logs",1000)],{site:"forest"}),
  r("stone",1,"mineral",1/.6,[],[o("raw.stone",1000)],{site:"stone",unlock:"stonework"}),
  r("fibre",1,"gather",1.5,[],[o("raw.fibre",1000)],{site:"plants"}),
  r("iron",2,"mineral",10,[],[o("raw.iron",100)],{site:"salvage",unlock:"stonework"}),
  r("saw",1,"saw",1.25,[i("raw.logs",160)],[o("mat.planks",100)],{unlock:"carpentry"}),
  r("weave",1,"weave",8,[i("raw.fibre",1200)],[o("mat.cloth",1000)],{unlock:"crafts"}),
  r("pottery",1,"potter",40,[],[o("goods.dishes",1)],{site:"earth",unlock:"crafts"}),
  r("join",1,"join",1/.015,[i("mat.planks",30)],[o("goods.furnishings",1)],{unlock:"crafts"}),
  r("bake",3,"preserve",1.5,[i("food.grain",1200)],[o("food.bread",1000)],{unlock:"townCraft"}),
  r("dairy",3,"gather",2,[i("food.grain|food.produce",1300)],[o("food.dairy",1000)],{site:"pasture",unlock:"townCraft"}),
  r("leather",3,"weave",3,[i("raw.hides",1200)],[o("mat.leather",1000)],{unlock:"townCraft"}),
  r("brick",3,"potter",6,[i("raw.logs",30)],[o("mat.brick",200)],{site:"earth",unlock:"townCraft"}),
  r("glass",3,"potter",4,[i("raw.logs",10)],[o("mat.glass",1000)],{site:"mineral",unlock:"townCraft"}),
  r("paper",3,"join",5,[i("raw.fibre",1200)],[o("goods.paperBooks",1)],{unlock:"townCraft"}),
  r("care",3,"weave",4,[i("mat.cloth",800)],[o("goods.medicalSupplies",1)],{unlock:"townCraft"}),
  r("fittings",3,"smith",2,[i("raw.iron",2)],[o("mat.fittings",1000)],{unlock:"townCraft"}),
  r("coal",4,"mineral",8,[],[o("raw.coal",200)],{site:"mineral",unlock:"engineering"}),
  // Electrical output is an interval flow, never a commodity or a stored recipe by-product.
  r("coalPower",4,"smith",1,[i("raw.coal",2)],[],{site:"generator",unlock:"engineering"}),
  r("liquidPower",5,"smith",1,[i("raw.liquidFuel",1600)],[],{site:"generator",unlock:"electrification"}),
  r("steel",4,"smith",8,[i("raw.iron",120),i("raw.coal",25)],[o("mat.steel",100)],{unlock:"engineering"}),
  r("cement",4,"potter",5,[i("raw.stone",220),i("raw.coal",20)],[o("mat.cement",200)],{unlock:"engineering"}),
  r("parts",4,"smith",8,[i("mat.steel",40),i("mat.fittings",300)],[o("mat.machineParts",1)],{unlock:"engineering"}),
  r("equipment",4,"smith",12,[i("mat.machineParts",3),i("mat.steel",80)],[o("goods.factoryEquipment",1)],{unlock:"engineering"}),
  r("fuel",5,"mineral",5,[i("raw.coal",10)],[o("raw.liquidFuel",5000)],{site:"mineral",unlock:"electrification"}),
  r("electricGoods",5,"smith",8,[i("mat.fittings",800),i("mat.machineParts",1)],[o("mat.electricalGoods",1)],{unlock:"electrification"}),
  r("farmSupplies",5,"join",3,[i("mat.fittings",500),i("raw.fibre",1000)],[o("goods.farmSupplies",1)],{unlock:"electrification"}),
  r("homewares",5,"potter",4,[i("mat.glass",700),i("mat.fittings",300)],[o("goods.massHousehold",1)],{unlock:"electrification"}),
  r("herd",3,"gather",5,[i("food.grain|food.produce",2000)],[o("food.meat",1000),o("raw.hides",100)],{site:"pasture",unlock:"townCraft"}),
  // No hunting dependency for cold communities.
  r("warmWoven",1,"weave",65,[i("mat.cloth",2200)],[o("gear.clothing.warm",1)],{unlock:"crafts"}),
];
for(const d of Object.values(ITEM_REGISTRY)){
  if(d.slot!=="tool"&&d.slot!=="clothing")continue;
  const tool=d.slot==="tool", inputs=tool?
    d.era===1?[i("raw.stone",3),i("raw.logs",5)]:d.era<=3?[i("raw.iron",5),i("mat.planks",5)]:[i("mat.steel",5),i("mat.fittings",100)]:
    [i("mat.cloth",1000),...(d.id.endsWith(".warm")?[i("raw.hides|mat.leather",650)]:d.era>=3?[i("mat.fittings",50)]:[])];
  recipes.push(r("make."+d.id,d.era,tool?"smith":"weave",tool?1/.015:50,inputs,[o(d.id,1)],{unlock:d.era<=2?"crafts":d.era===3?"townCraft":d.era===4?"engineering":"electrification"}));
}
export const RECIPE_CATALOG:readonly RecipeDef[]=Object.freeze(recipes);
export const RECIPE_BY_ID:ReadonlyMap<string,RecipeDef>=new Map(recipes.map(x=>[x.id,x]));
export type MissingCode="era"|"research"|"role"|"site"|"labor"|"season"|"input"|"capacity"|"power"|"maintenance"|"machine"|"quality"|"invalid";
export interface MissingReason {code:MissingCode;id?:string}
export interface WorkContext {
  state:ItemLedgerState; stores:readonly string[]; capacity?:OwnerCapacity;
  era:EraId; techs:readonly string[]; role:string; season:0|1|2|3;
  /** Each site cycle must be supplied from this work interval, e.g. actual delivered game kg. */
  sourceCycles?:Readonly<Record<string,number>>; quality?:QualityId; hours:number;
  /** Unused fraction of one eligible work cycle, held by the building, scoped to recipe & quality. */
  carryHours?:number; haulMetres?:Readonly<Record<string,number>>; mode?:WorkMode;
  machineService?:number; powerAvailable?:number;
}
export interface RecipeResult {cycles:number;carryHours:number;laborSpent:number;powerUsed:number;machineWear:number;mode:WorkMode;missing?:MissingReason;fallback?:MissingReason}
const no=(mode:WorkMode,code:MissingCode,id?:string,carryHours=0):RecipeResult=>({cycles:0,carryHours,laborSpent:0,powerUsed:0,machineWear:0,mode,missing:{code,id}});
const capDefault:OwnerCapacity=()=>Infinity;
function trial(c:WorkContext,recipe:RecipeDef,n:number,quality:QualityId,extra:readonly Input[],owners:readonly string[],held:readonly HeldItem[]){
  // Copy-on-write by store, not the whole town/region. Core replaces rather than mutating its row arrays.
  const state:ItemLedgerState={owners:{},reservations:c.state.reservations};
  for(const s of owners) if(c.state.owners[s])state.owners[s]=c.state.owners[s];
  const cap=c.capacity??capDefault, ledger=createItemLedger(state,ITEM_REGISTRY,cap);let haul=0;
  const cart=(id:string,s:string,q:number)=>{const d=ITEM_REGISTRY[id];haul+=q/d.quantaPerUnit*d.massTonnesPerUnit*(c.haulMetres?.[s]??0)/2000;};
  for(const input of extra.length?[...recipe.inputs,...extra]:recipe.inputs){
    let left=n*input.q;
    for(const id of input.ids)for(const owner of owners)for(const b of state.owners[owner]??[]){
      if(b.itemId!==id||!left)continue;
      let free=b.q;for(const h of held)if(h.source.owner===owner&&sameBatch(b,h.source))free-=h.q;
      const take=Math.min(free,left);if(take<=0)continue;
      if(!ledger.consume({owner,...b},take))return {reason:{code:"input",id} as MissingReason};left-=take;cart(id,owner,take);
    }
    if(left)return {reason:{code:"input",id:input.ids[0]} as MissingReason};
  }
  for(const {itemId,q,byproduct} of recipe.outputs){
    const d=ITEM_REGISTRY[itemId];let left=q*n;
    for(const owner of owners){
      const used=(state.owners[owner]??[]).reduce((a,b)=>{const other=ITEM_REGISTRY[b.itemId];return a+(other.capacityGroup===d.capacityGroup?b.q/other.quantaPerUnit*other.capacityPerUnit:0);},0);
      const room=Math.floor((cap(owner,d.capacityGroup)-used)*d.quantaPerUnit/d.capacityPerUnit+1e-8);
      const put=Math.min(left,room);if(put<=0)continue;
      const batch:Batch=d.slot?{itemId,q:put,quality,state:"new",serviceRemaining:fullService(itemId,quality)*put}:{itemId,q:put,...(d.category==="food"?{state:"fresh" as const}:{})};
      if(!ledger.putProduction(owner,batch))continue;left-=put;cart(itemId,owner,put);if(!left)break;
    }
    // A full goods store must not interrupt the food harvest.
    if(left&&!byproduct)return {reason:{code:"capacity",id:d.capacityGroup} as MissingReason};
  }
  return {state,haul,owners};
}
const modes:Record<WorkMode,{speed:number;era:EraId}>={hand:{speed:1,era:1},manufacture:{speed:1.15,era:3},mechanical:{speed:2,era:4},electric:{speed:3,era:5}};
export function recipeLaborHours(r:RecipeDef,quality:QualityId,mode:WorkMode,seasonal=1){return r.laborHours*QUALITY_COST[quality]/(seasonal*modes[mode].speed);}
function solve(c:WorkContext,r:RecipeDef,commit:boolean):RecipeResult{
  const q=c.quality??"normal",wanted=c.mode??"hand";
  if(!Number.isFinite(c.hours)||c.hours<0||!Number.isFinite(c.carryHours??0)||(c.carryHours??0)<0||!Object.hasOwn(modes,wanted)||!Object.hasOwn(QUALITY_COST,q))return no(wanted,"invalid");
  if(r.era>c.era)return no(wanted,"era",String(r.era));if(r.unlock&&!c.techs.includes(r.unlock))return no(wanted,"research",r.unlock);
  if(!FULL_ROLES.includes(c.role)||r.role!==c.role)return no(wanted,"role",r.role);
  if(q!=="normal"&&(!r.outputs.some(x=>ITEM_REGISTRY[x.itemId].qualities)||c.era<(q==="sturdy"?2:3)))return no(wanted,"quality",q);
  const seasonal=r.seasonal?.[c.season]??1;if(!seasonal)return no(wanted,"season");
  const source=r.site?c.sourceCycles?.[r.site]??0:Infinity;if(r.site&&(!uint(source)||source===0))return no(wanted,"site",r.site,c.carryHours??0);
  const owners=c.stores.length<=1?c.stores:[...new Set(c.stores)].sort((a,b)=>(c.haulMetres?.[a]??0)-(c.haulMetres?.[b]??0));
  const held=Object.values(c.state.reservations);
  let mode=wanted, fallback:MissingReason|undefined;
  const fallbackToHand=(code:MissingCode,id?:string)=>{mode="hand";fallback={code,id};};
  if(modes[mode].era>c.era)fallbackToHand("era");
  if(mode==="mechanical"||mode==="electric"){
    if(!uint(c.machineService)||c.machineService===0)fallbackToHand("maintenance");
    else if(mode==="electric"&&(!uint(c.powerAvailable)||c.powerAvailable===0))fallbackToHand("power");
  }
  const coal=mode==="mechanical"?[i("raw.coal",1)]:[];
  const poweredFirst=mode==="mechanical"?trial(c,r,1,q,coal,owners,held):undefined;
  if(poweredFirst?.reason?.id==="raw.coal")fallbackToHand("input","raw.coal");
  const powered=mode==="electric"||mode==="mechanical";
  const hours=recipeLaborHours(r,q,mode,seasonal);
  const work=c.hours+(c.carryHours??0),capCycles=Math.min(source,powered?c.machineService!:Infinity,mode==="electric"?c.powerAvailable!:Infinity,1000000);
  const extra=mode==="mechanical"?coal:[];
  const first=mode==="mechanical"&&poweredFirst?poweredFirst:trial(c,r,1,q,extra,owners,held);if(!first.state)return {...no(mode,first.reason!.code,first.reason!.id,c.carryHours??0),fallback};
  const ceiling=Math.floor(work/hours+1e-10);
  let hi=Math.min(capCycles,ceiling),lo=0,best:ReturnType<typeof trial>|undefined;
  while(lo<hi){
    const mid=lo+Math.ceil((hi-lo)/2),s=mid===1?first:trial(c,r,mid,q,extra,owners,held);
    if(s.state&&s.haul!+mid*hours<=work+1e-9){lo=mid;best=s;}else hi=mid-1;
  }
  const exact=best?.state?best:undefined,spent=lo*hours+(exact?.haul??0);
  // Only fractional eligible work is banked. Full output stopped by a shortage may not accrue for free.
  const canContinue=lo===0||lo<capCycles&&!!trial(c,r,lo+1,q,extra,owners,held).state;
  const carry=canContinue?Math.max(0,Math.min(work-spent,hours+(first.haul??0)-1e-10)):0;
  if(exact&&commit)for(const owner of exact.owners!){const next=exact.state!.owners[owner];if(next)c.state.owners[owner]=next;else delete c.state.owners[owner];}
  return {cycles:lo,carryHours:carry,laborSpent:spent,mode,powerUsed:mode==="electric"?lo:0,machineWear:powered?lo:0,...(fallback&&{fallback}),...(lo===0&&{missing:{code:"labor" as const}})};
}
export const recipeForecast=(c:WorkContext,r:RecipeDef)=>solve(c,r,false);
export const runRecipe=(c:WorkContext,r:RecipeDef)=>solve(c,r,true);

