import type { Batch, InventoryV2, ItemLedgerState } from "./itemTypes";
import type { EraId } from "./epochDefs";
import type { FlagDesign } from "./heraldry";
import type { City, RoadHouses, Site } from "./types";
export const CANON_VERSION = "rebirth_earth_v1" as const;
export const WORLD_CURRENCY = "world_currency" as const;
export const STARTING_FUND_MINOR = 10000;
export type CurrencyId = typeof WORLD_CURRENCY;
export type SettlementId = string;
export type FactionId = string;
export type CultureId = string;
export type AccountId = string;
export type LngLat = readonly [number, number];
export interface FoundRequest { name: string; lngLat: LngLat; factionId?: FactionId; cultureId?: CultureId; canonVersion: typeof CANON_VERSION; clientNonce: string; site?: Site; flag?: FlagDesign; starter?: boolean }
export interface FactionState { id: FactionId; canonId: string; leaderId: string; capitalId: SettlementId; treasuryAccountId: AccountId; institutions: readonly string[]; doctrine: Record<string, number> }
export type Faction = FactionState;
interface SettlementBase { id: SettlementId; ownerId: FactionId|null; cultureId: CultureId; lngLat: LngLat; eraId: EraId; population: number }
export type WorldSettlement = SettlementBase & (
  { mode:"aggregate"; batches: Batch[]; inventory?: InventoryV2 } |
  { mode:"localRef"; localRef: string; revision: number }
);
export interface TerritoryCell { cellId: string; ownerId: FactionId|null; sphereId: FactionId|null; contested: boolean }
export interface MoneyLedger { currency: CurrencyId; balances: Record<AccountId,number>; escrow: Record<string,{ payer:AccountId; payee:AccountId; minor:number }> }
export interface Shipment { id: string; from: SettlementId; to: SettlementId; cargo: Batch[]; payment: "barter"|"money"; quoteMinor: number; status: "outbound"|"blocked"|"returning"; remainingMinutes: number }
export interface WorldState { canonVersion: typeof CANON_VERSION; seed: number; playerSettlementId: SettlementId; factions: Record<FactionId,FactionState>; settlements: Record<SettlementId,WorldSettlement>; territory: Record<string,TerritoryCell>; money: MoneyLedger; shipments: Record<string,Shipment>; day: number }
export interface WorldView { canonVersion: typeof CANON_VERSION; day: number; playerSettlementId: SettlementId|null; markers: readonly Pick<WorldSettlement,"id"|"ownerId"|"cultureId"|"lngLat"|"eraId"|"population">[] }
export interface LocalResourceState { settlementId: SettlementId; ledger: ItemLedgerState; inventory: InventoryV2; gameMinutes: number }
// A detailed neighbor persists only here. WorldSettlement.localRef is a pointer to
// this record, never another copy of its stock or resident bags.
export interface LocalTownDetail extends LocalResourceState { revision:number; body:unknown; economy:unknown }
export const MAX_LOCAL_DETAILS=64;
export interface ResourceSaveState extends LocalResourceState { details?:Record<string,LocalTownDetail> }
export interface SaveV5 { version:5; city: City; sim: ResourceSaveState; world: WorldState; roadHouses?: RoadHouses[] }
