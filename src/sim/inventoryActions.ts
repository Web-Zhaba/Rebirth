import { L } from "../i18n";
import { Ledger } from "./storage";
import type { SimState, Stock } from "./types";
import { change, dress, move, SCALE, stockPocket, validQuanta, validResidentId, type GearSlot, type Pocket } from "./residentInventory";

export type InventoryOp =
  | { kind: "issue" | "return"; id: number; pocket: keyof Stock; quanta: number }
  | { kind: "transfer"; id: number; to: number; pocket: Pocket; quanta: number }
  | { kind: "equip" | "unequip"; id: number; slot: GearSlot };
const refused=()=>({ok:false as const,reason:L("Недостаточно вещей или места, либо действие недоступно.", "Not enough items or space, or the action is unavailable.")});
const missing=()=>({ok:false as const,reason:L("Жителя больше нет.", "Resident no longer available.")});
export function applyInventory(s:SimState,op:InventoryOp) {
  if(!op||!validResidentId(op.id)||!Object.hasOwn(s.residents,op.id))return missing();
  const inv=s.inventory;
  if(op.kind==="equip"||op.kind==="unequip"){
    const e=dress(inv,op.id,op.slot,op.kind==="equip");return e.ok?{ok:true as const,sim:{...s,inventory:e.value}}:refused();
  }
  if(op.kind==="transfer"){
    if(!validResidentId(op.to)||!Object.hasOwn(s.residents,op.to))return missing();
    const e=move(inv,op.id,op.to,op.pocket,op.quanta);
    return e.ok?{ok:true as const,sim:{...s,inventory:e.value}}:refused();
  }
  if(op.kind!=="issue"&&op.kind!=="return")return refused();
  if(!stockPocket(op.pocket)||!validQuanta(op.quanta))return refused();
  const k=op.pocket,q=op.quanta/SCALE[k],issue=op.kind==="issue";
  const bag=change(inv,op.id,k,issue?op.quanta:-op.quanta);
  if(!bag.ok||!Number.isFinite(s.stock[k])||(issue&&s.stock[k]<q)||s.stock[k]+(issue?-q:q)===s.stock[k])return refused();
  // Ledger works on private copies. If a partial transfer or reconciliation loss occurred,
  // discard the entire transaction: no inventory, warehouse, or town total is published.
  const led=new Ledger(s);
  if(Object.keys(led.lost).length)return refused();
  const actual=issue?led.take(k,q,[0,0]).taken:led.put(k,q,[0,0]).stored;
  if(Math.abs(actual-q)>Math.max(1,q)*Number.EPSILON*2)return refused();
  return {ok:true as const,sim:{...s,stock:led.stock,stores:led.stores,inventory:bag.value}};
}
