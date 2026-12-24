import type {ResourceTown} from "./resourceTown";
import {forkInventoryV2} from "./inventoryV2";

// All ledger mutations replace complete row arrays/reservations (itemLedger,
// resourceEvents/Recipes/Needs, market storeStage). Share those immutable values,
// not the maps themselves. Economy has mutable per-site accumulators: keep its clone.
export function forkResourceTown(t:ResourceTown):ResourceTown {
  return {...t,ledger:{owners:{...t.ledger.owners},reservations:{...t.ledger.reservations}},inventory:forkInventoryV2(t.inventory),economy:structuredClone(t.economy)};
}
