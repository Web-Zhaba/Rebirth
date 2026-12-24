import { rec,cleanId,uint } from "./itemLedger";
import { RECIPE_BY_ID } from "./resourceRecipes";
import type { ItemLedgerState } from "./itemTypes";
import type { ResourceTownEconomy } from "./resourceTown";
const natural=(x:unknown)=>typeof x==="number"&&Number.isFinite(x)&&x>=0;
const day=(x:unknown)=>x===-1||uint(x);
const keys=(v:Record<string,unknown>,allowed:readonly string[])=>Object.keys(v).every(k=>allowed.includes(k));
function table(v:unknown,check:(k:string,n:unknown)=>boolean,max=65536){
  if(!rec(v))return false;let n=0;for(const [k,x] of Object.entries(v))if(++n>max||!cleanId(k)||!check(k,x))return false;return true;
}
export function validResourceEconomy(x:unknown,ledger:ItemLedgerState,settlement:string,building:(id:number)=>boolean):x is ResourceTownEconomy{
  if(!rec(x)||!keys(x,["version","issue","work","machineHours","power","activity","rotCarry","serviceCarry","eraStreak","lastDay"])||x.version!==1||!day(x.lastDay)||!rec(x.eraStreak)||!day(x.eraStreak.lastDay)||!uint(x.eraStreak.days)||x.eraStreak.days>10)return false;
  if(x.issue!==undefined&&(!rec(x.issue)||!keys(x.issue,["day","used"])||!uint(x.issue.day)||x.issue.day>Math.max(0,Number(x.lastDay))||!uint(x.issue.used)||x.issue.used>12))return false;
  const ac=x.activity;if(!rec(ac)||!keys(ac,["deliveries","manufactured","mechanized","generated","books","care","farmBoost"])||!["deliveries","manufactured","mechanized","generated","books","care","farmBoost"].every(k=>uint(ac[k])))return false;
  const site=(k:string)=>String(Number(k))===k&&uint(Number(k))&&Number(k)>0&&building(Number(k));
  if(!table(x.work,(k,w)=>site(k)&&rec(w)&&keys(w,["recipe","quality","mode","carryHours"])&&typeof w.recipe==="string"&&RECIPE_BY_ID.has(w.recipe)&&
    ["normal","sturdy","masterwork"].some(s=>s===w.quality)&&["hand","manufacture","mechanical","electric"].some(s=>s===w.mode)&&natural(w.carryHours)&&Number(w.carryHours)<1e6))return false;
  if(!table(x.machineHours,(k,n)=>site(k)&&uint(n)&&n<=100&&ledger.owners[settlement+"/installed/"+k]?.some(b=>b.itemId==="goods.factoryEquipment"&&b.q===1)===true))return false;
  if(!rec(x.machineHours))return false;
  for(const [owner,batches] of Object.entries(ledger.owners)){const prefix=settlement+"/installed/";if(owner.startsWith(prefix)&&(!Object.hasOwn(x.machineHours,owner.slice(prefix.length))||batches.some(b=>!(b.itemId==="goods.factoryEquipment"||b.itemId==="mat.electricalGoods")||b.q!==1)||batches.length>2))return false;}
  const p=x.power;if(!rec(p)||!keys(p,["interval","remaining","suppliedBy"])||!day(p.interval)||!uint(p.remaining)||!table(p.suppliedBy,(k,n)=>site(k)&&uint(n)&&n<=4)||!rec(p.suppliedBy))return false;
  if(p.remaining>Object.values(p.suppliedBy).reduce<number>((n,q)=>n+Number(q)*4,0))return false;
  // Remainder keys reference either a stable owner/stack or site/geometry. Clearings may have signed decimal coordinates.
  const fractions=(v:unknown)=>rec(v)&&Object.keys(v).length<=65536&&Object.entries(v).every(([k,n])=>k.length>0&&k.length<=200&&!Object.hasOwn(Object.prototype,k)&&natural(n)&&Number(n)<1.0000001);
  return fractions(x.rotCarry)&&fractions(x.serviceCarry);
}
