import { change, inventoryView, move, validResidentId, type Pocket, type InventoryView } from "./residentInventory";
import type { Neighbor } from "./region";
import type { SimState } from "./types";
// In a statistical town the ordinal is an inventory address, not a biography. No townspeople
// are invented in the detailed roster; repeated ordinal lookups do not materialize any rows.
export type RegionalInventoryView = {kind:"regionalInventory"; settlement:string; id:number; model:"resident"|"ordinal"; inventory:InventoryView};
export function inspectNeighborInventory(n:Neighbor|undefined,id:number):RegionalInventoryView|null {
  if(!n||!validResidentId(id)||(n.local?!Object.hasOwn(n.local.residents,id):id>n.population))return null;
  return {kind:"regionalInventory",settlement:n.id,id,model:n.local?"resident":"ordinal",inventory:inventoryView(n.local?n.local.inventory:n.ordinalInventory,id)};
}
// Domain-only event credit/debit for future real item sources. Not a player command and not a
// distribution of communal stock. Materialized towns use their resident IDs instead of ordinals.
export function alterOrdinalPocket(n:Neighbor,id:number,k:Pocket,delta:number):Neighbor|null {
  if(n.local||!validResidentId(id)||id>n.population)return null;
  const e=change(n.ordinalInventory,id,k,delta);return e.ok?{...n,ordinalInventory:e.value}:null;
}
export function moveOrdinalPocket(n:Neighbor,from:number,to:number,k:Pocket,q:number):Neighbor|null {
  if(n.local||from>n.population||to>n.population)return null;
  const e=move(n.ordinalInventory,from,to,k,q);return e.ok?{...n,ordinalInventory:e.value}:null;
}
// Current seeding gives consecutive IDs 1..n. Refuse conversion if a future seed no longer
// satisfies this contract; never silently lose items, duplicate ownership, or bind them by name.
export function promoteOrdinalInventory(n:Neighbor,s:SimState):SimState|null {
  if(!n.ordinalInventory)return s;
  if(s.inventory||Object.keys(s.residents).length!==n.population)return null;
  for(let id=1;id<=n.population;id++)if(!Object.hasOwn(s.residents,id))return null;
  return {...s,inventory:n.ordinalInventory};
}
