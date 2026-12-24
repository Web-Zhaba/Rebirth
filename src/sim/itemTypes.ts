import type { EraId } from "./epochDefs";

export const RESOURCE_CONTRACT = "res-rework-v1" as const;
export type ItemId = string;
export type QualityId = "normal" | "sturdy" | "masterwork";
export type SlotId = "clothing" | "armor" | "tool" | "weapon";
export type Unit = "kg" | "m3" | "t" | "piece";
export type BatchState = "fresh" | "aging" | "new" | "used" | "worn";
export interface ItemDef {
  id: ItemId; names: { ru: string; en: string }; family: string; era: EraId;
  category: "food" | "raw" | "intermediate" | "consumer" | "gear";
  unit: Unit; quantaPerUnit: number; massTonnesPerUnit: number; capacityGroup: string;
  capacityPerUnit: number; cartLoadUnits: number; basePriceMinor: number;
  qualities?: readonly QualityId[]; slot?: SlotId; tags?: readonly string[];
  /** Catalog service cap per whole piece; optional for legacy/custom structural registries. */
  servicePerPiece?: Readonly<Record<QualityId,number>>;
}
export type ItemRegistry = Readonly<Record<ItemId, ItemDef>>;
export interface BatchKey { itemId: ItemId; quality?: QualityId; state?: BatchState }
export interface Batch extends BatchKey { q: number; serviceRemaining?: number }
export interface StackRef extends BatchKey { owner: string }
export interface SlotEntry { itemId: ItemId; quality?: QualityId; state?: BatchState; serviceRemaining: number }
export interface Bag { version: 2; entries: readonly Batch[]; worn?: Partial<Record<SlotId, SlotEntry>> }
// Sparse keyed directory, 256 residents per page. Page/offset are decimal strings in JSON; never index an array by ID.
export interface InventoryV2 { version: 2; pages: Record<string, Record<string, Bag>> }
export type ResidentInventoryView = Bag;
export interface StockView { rows: readonly { itemId: ItemId; q: number }[]; truncated: boolean }
export interface HeldItem { id: string; source: StackRef; q: number }
export interface ItemLedgerState { owners: Record<string, Batch[]>; reservations: Record<string,HeldItem> }
export type OwnerCapacity = (owner: string, group: string) => number;
export interface ItemLedger {
  read(owner: string): readonly Batch[];
  stockTotals(communalOwners: readonly string[], limit?: number): StockView;
  canTransfer(from: StackRef, to: string, q: number): boolean;
  transfer(from: StackRef, to: string, q: number): boolean;
  reserve(id: string, source: StackRef, q: number): boolean;
  commit(id: string, to: string): boolean;
  release(id: string): boolean;
  putProduction(owner: string, batch: Batch): boolean;
  consume(source: StackRef, q: number): boolean;
}
export interface MaterialRequest { climate: "cold"|"temperate"|"dry-hot"|"humid-hot"|"mountain-coast"; options: readonly ItemId[]; localEarth: boolean }
