import {caravanProgress,type Caravan} from "../../sim/caravanTypes";
import type {CartCargo} from "../../map/life";
type CargoKind=Exclude<CartCargo,"settlers">;
// Structural, read-only view of D's ResourceCaravan; no serializer or new sim state.
export interface RoadFreight {
 readonly id:string;readonly path:readonly (readonly [number,number])[];readonly started:number;readonly speed:number;readonly metres:number;
 readonly progress:number;readonly returning:boolean;readonly status:"outbound"|"returning"|"blocked";
 readonly cargo:readonly {readonly kind:CargoKind;readonly qty:number;readonly side:0|1}[];
}
export type VisualJob=Caravan|RoadFreight;
const none:readonly VisualJob[]=[];
export function visibleJobs(region?:{readonly caravans?:readonly Caravan[];readonly resourceCaravans?:readonly RoadFreight[]}):readonly VisualJob[]{
 return region?.resourceCaravans??region?.caravans??none;
}
const legacyKind=(s:string):CargoKind=>s==="logs"||s==="planks"||s==="food"||s==="stone"?s:"goods";
export function partyLoad(c:VisualJob,side:0|1):CargoKind|null{
 if(!("cargo" in c))return legacyKind(side===0?c.give:c.get);
 return c.cargo.find(row=>row.side===side&&Number.isFinite(row.qty)&&row.qty>0)?.kind??null;
}
export function displayProgress(c:VisualJob,minute:number){
 if(!("cargo" in c))return caravanProgress(c,minute);
 const elapsed=Math.max(0,minute-c.started),delta=c.status==="outbound"?1:c.status==="returning"?-1:0;
 return Math.max(0,Math.min(1,c.progress+(c.metres>0?delta*elapsed*c.speed/c.metres:0)));
}
