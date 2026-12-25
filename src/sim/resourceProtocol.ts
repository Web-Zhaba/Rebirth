import type {FoundRequest, LngLat} from "./worldTypes";
import type {Bounds, GearOp, Order, AcceptedQuote, TreatyOffer} from "./resourceRead";
import type {QualityId} from "./itemTypes";
// Only the build-time private QA candidate may activate before a full RC.
export const RESOURCE_V5_PRIVATE_QA = import.meta.env.VITE_PRIVATE_RESOURCE_QA === "1";
export type ResourceRequest =
 | {kind:"preview";factionId?:string;cultureId?:string;lngLat:LngLat}
 | {kind:"found";request:FoundRequest;confirmed:boolean;now:number}
 | {kind:"town"}
 | {kind:"summary"}
 | {kind:"territories"}
 | {kind:"atlas";bounds:Bounds;lod:number}
 | {kind:"market";partnerId?:string}
 | {kind:"quote";order:Order}
 | {kind:"dispatch";order:Order;expected:AcceptedQuote}
 | {kind:"recall";id:string}
 | {kind:"supply"}
 | {kind:"requisition";itemId:string;q:number;sequence:number}
 | {kind:"diplomacy"}
 | {kind:"offer";offer:TreatyOffer}
 | {kind:"decide";id:string;accept:boolean}
 | {kind:"bag";id:number}
 | {kind:"gear";op:GearOp}
 | {kind:"workplace";id:number}
 | {kind:"setWork";id:number;recipeId:string;quality?:QualityId;mode?:string}
 | {kind:"technology"}
 | {kind:"research";id:string}
 | {kind:"legacyArchive"}
 | {kind:"continueArchive";now:number;confirmed:boolean};
export type ResourceResult={t:"resourceResult";id:number;ok:true;data:unknown}|{t:"resourceResult";id:number;ok:false;reason:string};
