import type {ResourceTown,ResourceTownEconomy} from "./resourceTown";
import {forkInventoryV2} from "./inventoryV2";

// Clone the validated plain-data economy directly: structuredClone of this small,
// known schema was a fixed cost on every local tick. Every mutable nested record
// is detached (work rows are mutable); unknown future object fields still detach
// through the generic fallback instead of quietly becoming shared.
function forkEconomy(e:ResourceTownEconomy):ResourceTownEconomy {
  const work:ResourceTownEconomy["work"]={};
  for(const id in e.work)work[id]={...e.work[id]};
  const out={...e,work,machineHours:{...e.machineHours},power:{...e.power,suppliedBy:{...e.power.suppliedBy}},
    activity:{...e.activity},rotCarry:{...e.rotCarry},serviceCarry:{...e.serviceCarry},eraStreak:{...e.eraStreak},...(e.issue&&{issue:{...e.issue}})};
  for(const key of Object.keys(e) as (keyof ResourceTownEconomy)[]){
    const value=e[key];
    if(value!==null&&typeof value==="object"&&out[key]===value)Object.assign(out,{[key]:structuredClone(value)});
  }
  return out;
}
// All ledger mutations replace complete row arrays/reservations (itemLedger,
// resourceEvents/Recipes/Needs, market storeStage). Share those immutable values,
// not the maps themselves. Economy has mutable per-site accumulators.
export function forkResourceTown(t:ResourceTown):ResourceTown {
  return {...t,ledger:{owners:{...t.ledger.owners},reservations:{...t.ledger.reservations}},inventory:forkInventoryV2(t.inventory),economy:forkEconomy(t.economy)};
}
