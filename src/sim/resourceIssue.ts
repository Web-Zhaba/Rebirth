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
