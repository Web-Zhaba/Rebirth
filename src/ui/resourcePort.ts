import {signal,type ReadonlySignal} from "@preact/signals";
import type {ItemRegistry,QualityId} from "../sim/itemTypes";
import type {FoundRequest,LngLat} from "../sim/worldTypes";
import type {Realm,Preview,Reply,TownRead,Bounds,AtlasCell,MarketRead,Order,Quote,DiplomacyRead,TreatyOffer,BagRead,GearOp,WorkRead,TechRead,SupplyChoice,ResourceSummary} from "../sim/resourceRead";
export type * from "../sim/resourceRead";
export interface ResourcePort {
 readonly roster:readonly Realm[];readonly registry:ItemRegistry;
 /** Increment on a relevant world change, never for a camera frame. */ readonly revision:ReadonlySignal<number>;readonly atlasRevision?:ReadonlySignal<number>;
 territories?():Promise<import("../sim/territoryGeometry").TerritoryGeometry>;
 preview(factionId:string,lngLat:LngLat):Promise<Preview>;found(request:FoundRequest):Promise<Reply>;
 summary?():Promise<ResourceSummary>;town():Promise<TownRead>;atlas?(bounds:Bounds,lod:number):Promise<readonly AtlasCell[]>;
 market?(partnerId?:string):Promise<MarketRead>;quote?(order:Order):Promise<Quote>;dispatch?(order:Order,expected:Extract<Quote,{ok:true}>):Promise<Reply>;recall?(id:string):Promise<Reply>;
 supply?():Promise<readonly SupplyChoice[]>;requisition?(itemId:string,q:number,sequence:number):Promise<Reply>;
 diplomacy?():Promise<DiplomacyRead>;offer?(proposal:TreatyOffer):Promise<Reply>;decide?(id:string,accept:boolean):Promise<Reply>;
 bag?(residentId:number):Promise<BagRead|null>;gear?(op:GearOp):Promise<Reply>;
 workplace?(id:number):Promise<WorkRead|null>;setWork?(id:number,recipeId:string,quality?:QualityId,mode?:string):Promise<Reply>;
 technology?():Promise<TechRead>;research?(id:string):Promise<Reply>;legacyArchive?:()=>Promise<void>;continueArchive?():Promise<Reply>
}
export const resourcePort=signal<ResourcePort|null>(null);
export function installResourcePort(port:ResourcePort|null){resourcePort.value=port}
