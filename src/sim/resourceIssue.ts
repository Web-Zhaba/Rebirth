import { ITEM_REGISTRY,fullService } from "./goods";
import type { EraId } from "./epochDefs";
import { applyResourceEvent,batchOf,type ResourceAccess } from "./resourceEvents";
import { uint } from "./itemLedger";
export type IssueOffice="civilGuard"|"stateService";
export function abstractIssueClass(itemId:string){
  const d=ITEM_REGISTRY[itemId];if(!d?.tags?.includes("issue"))return null;
  return {role:d.slot!,rating:d.era,eligibilityEra:d.era,office:d.era>=3?"stateService" as const:"civilGuard" as const,
    durability:fullService(itemId),upkeepMinor:Math.ceil(d.basePriceMinor/100)};
}
/** Requisition a finished abstract supply class. The political layer owns account balances.
 * transferExact is required to debit the payer AND credit the provider atomically; lack of budget/room creates no goods. */
export function requisitionIssue(a:ResourceAccess,id:string,q:number,era:EraId,office:IssueOffice,contractQuota:number,transferExact:(minor:number)=>boolean){
  const c=abstractIssueClass(id);if(!c||!uint(q)||q===0||!uint(contractQuota)||q>contractQuota||c.eligibilityEra>era||(office!=="stateService"&&c.office!==office))return false;
  const price=q*ITEM_REGISTRY[id].basePriceMinor;if(!uint(price))return false;
  const state={owners:{...Object.fromEntries(a.stores.filter(x=>a.state.owners[x.owner]).map(x=>[x.owner,a.state.owners[x.owner]]))},reservations:a.state.reservations};
  if(!applyResourceEvent({...a,state},[{kind:"credit",batch:batchOf(id,q)}]).ok||!transferExact(price))return false;
  for(const s of a.stores)if(state.owners[s.owner])a.state.owners[s.owner]=state.owners[s.owner];
  return true;
}

// Town/state procurement: institutional game service, not a workshop recipe.
// The paid quota is tied to actual clerks and the current game day.
import type {MarketWorld} from "./marketDomain";
import {transfer,tradeAccount,householdAccount} from "./marketDomain";
import type {SimState} from "./types";
import type {ResourceTown} from "./resourceTown";
import {siteAccess} from "./resourceLocal";
import {BUILDINGS} from "./buildings";
import {dayOf} from "./time";
import {L} from "../i18n";
import type {SupplyChoice,Pair} from "./resourceRead";
export type {SupplyChoice} from "./resourceRead";
function institution(t:ResourceTown,s:SimState,w:MarketWorld){
  const node=w.settlements[t.settlementId],owner=node?.ownerId&&w.factions[node.ownerId],from=tradeAccount(t.settlementId);
  const day=dayOf(s.gameMinutes),count=Object.values(s.residents).reduce((n,r)=>{const b=r.job&&s.buildings[r.job];return n+Number(!!b&&b.state==="active"&&!!BUILDINGS[b.template]?.seat);},0);
  const independent=Object.keys(w.factions).length===0;
  const admitted=(!!owner||independent&&Object.hasOwn(w.money.balances,householdAccount(t.settlementId)))&&w.playerSettlementId===t.settlementId&&node?.mode==="localRef"&&!!s.gov&&count>0;
  const quota=admitted?Math.max(0,Math.min(12,2*count)-(t.economy.issue?.day===day?t.economy.issue.used:0)):0;
  const sequence=(w.market.sequences[from+"/service"]??0)+1,to=owner?owner.treasuryAccountId:independent?householdAccount(t.settlementId):null;
  return {admitted,quota,day,from,to,sequence,budget:w.money.balances[from]??0};
}
export function resourceSupplyRead(t:ResourceTown,s:SimState,w:MarketWorld):readonly SupplyChoice[]{
  const c=institution(t,s,w),a=siteAccess(t,s),rows:SupplyChoice[]=[];
  for(const d of Object.values(ITEM_REGISTRY)){
    if(!d.tags?.includes("issue")||d.era>s.progress.era)continue;
    let limit=Math.min(c.quota,Math.floor(c.budget/d.basePriceMinor));
    const reason:Pair|undefined=!c.admitted?["Нужна работающая ратуша со служащим","An active staffed town hall is required"]:
      !c.quota?["Лимит снабжения на сегодня исчерпан","Daily supply quota exhausted"]:!limit?["Недостаточно талеров","Insufficient funds"]:undefined;
    while(limit>0&&!applyResourceEvent(a,[{kind:"credit",batch:batchOf(d.id,limit)}],true).ok)limit--;
    rows.push({itemId:d.id,available:limit>0,maxQty:limit,priceMinor:d.basePriceMinor,sequence:c.sequence,...(!limit&&{reason:reason??["Нет места на складе","No room in store"]})});
  }
  return rows;
}
export function requisitionTownIssue(t:ResourceTown,s:SimState,w:MarketWorld,id:string,q:number,sequence:number):
 {ok:true;resource:ResourceTown;world:MarketWorld;priceMinor:number}|{ok:false;reason:string}{
  const bad=(reason:string)=>({ok:false,reason} as const),c=institution(t,s,w),d=Object.hasOwn(ITEM_REGISTRY,id)?ITEM_REGISTRY[id]:null;
  if(!c.admitted||!c.to||!uint(q)||q===0||q>c.quota||!d?.tags?.includes("issue")||d.era>s.progress.era)return bad(L("Нет права или свободной квоты снабжения","No available supply authority or quota"));
  if(!uint(sequence)||sequence!==c.sequence)return bad(L("Поставка уже учтена или устарела. Обновите список.","This supply request is stale or already settled. Refresh the list."));
  const resource:ResourceTown={...t,ledger:{owners:{...t.ledger.owners},reservations:t.ledger.reservations},economy:{...t.economy}};
  let world:MarketWorld|null=null;
  const ok=requisitionIssue(siteAccess(resource,s),id,q,s.progress.era as EraId,"stateService",c.quota,price=>{world=transfer(w,c.from,c.to!,price,"service",sequence);return world!==null;});
  if(!ok||!world)return bad(L("Не хватает талеров или места на складе","Insufficient funds or room in store"));
  resource.economy.issue={day:c.day,used:(t.economy.issue?.day===c.day?t.economy.issue.used:0)+q};
  return {ok:true,resource,world,priceMinor:q*d.basePriceMinor};
}
