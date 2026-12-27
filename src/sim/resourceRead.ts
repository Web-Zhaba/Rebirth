import type {Batch,BatchKey,Bag,QualityId,SlotId,StockView} from "../sim/itemTypes";
import type {LngLat,WorldView} from "../sim/worldTypes";
export type Pair=readonly [string,string];
export interface SupplyChoice {itemId:string;available:boolean;maxQty:number;priceMinor:number;sequence:number;reason?:Pair}
export interface ResourceSummary {foodDays:number|null;treasuryMinor:number;era:number;stock:StockView}
export type Reply={ok:true}|{ok:false;reason:string};
export type Bounds=readonly [number,number,number,number];
export interface Realm {id:string;number:number;name:Pair;leader:Pair;region:Pair;symbol:Pair;policy:Pair;color:string;
 cultureId:string;capitalId:string;nodes:readonly {id:string;name:Pair;lngLat:LngLat;eraId:number;population:number}[];
 cultureName?:Pair;priorities?:readonly string[]}
export type Preview={allowed:false;reason:string}|{allowed:true;sponsorId:string|null;cultureId:string;nearestKm:number|null;accessibility:"near"|"remote";styleName?:Pair};
export type AtlasCell={cellId:string;center:LngLat;bounds:Bounds;ownerId:string|null;sphereId:string|null;contested:boolean;kind:string};
export interface TownRead {world:WorldView;stock:StockView;treasuryMinor:number;foodDays:number|null;incoming:readonly Batch[];era:number;
 supply?:readonly {name:Pair;used:number;capacity:number;unit:Pair}[];household?:Pair;work?:Pair;stockDetails?:readonly (Batch&{location:Pair})[]}
export type Offer=BatchKey&{q:number};
export interface Order {from:string;to:string;offer:Offer;payment:{mode:"money"}|{mode:"barter";offer:Offer}}
export type Quote={ok:false;reason:string}|{ok:true;quoteMinor:number;goodsMinor:number;feeMinor:number;duration:number;metres:number};
export type AcceptedQuote=Extract<Quote,{ok:true}>;
export interface Partner {id:string;name:Pair}
export interface Delivery {id:string;from:string;to:string;cargo:readonly Batch[];status:"outbound"|"blocked"|"returning"|"delivered"|"refunded";payment:"money"|"barter";quoteMinor:number;recalling:boolean;canRecall:boolean}
export interface MarketRead {playerId:string;partners:readonly Partner[];available:readonly Batch[];local:readonly Batch[];deliveries:readonly Delivery[];reserveMinor:number}
export type TreatyKind="trade"|"transit"|"nonaggression"|"association"|"accession"|"secession";
export interface TreatyOffer {kind:TreatyKind;from:string;to:string;town?:string;autonomy:number;contributionBps:number}
export interface DiplomacyRead {owner:Pair|null;leader?:Pair;culture:Pair;grace?:Pair;relations:readonly {id:string;name:Pair;standing:Pair;cause:Pair}[];treaties:readonly {id:string;name:Pair;status:Pair;terms:Pair;canDecide:boolean}[];offers:readonly {name:Pair;terms:Pair;offer:TreatyOffer}[]}
export type GearOp={kind:"issue"|"return"|"transfer";id:number;item:Offer;to?:number}|{kind:"equip";id:number;item:BatchKey;slot:SlotId}|{kind:"unequip";id:number;slot:SlotId};
export interface BagRead {owner:Pair;bag:Bag;issuer:readonly Batch[];allowed:readonly GearOp["kind"][]}
export interface WorkRead {id:number;current:string|null;currentMode?:string;currentQuality?:QualityId;machine?:Pair;energy?:Pair;maintenance?:Pair;fallback?:Pair;choices:readonly {id:string;name:Pair;inputs:readonly Batch[];outputs:readonly Batch[];hours:number;reason?:Pair;quality?:QualityId;mode?:string}[]}
export interface TechRead {current:number;eras:readonly {id:number;name:Pair;gate?:Pair;entryGate?:Pair;knowledge:readonly {id:string;name:Pair;status:Pair;canStart:boolean}[]}[]}
