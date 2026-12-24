import type { MaterialRequest } from "./itemTypes";
import type { ResourceTown } from "./resourceTown";
import { payPhysicalMaterials } from "./resourceTown";
import { applyResourceEvent,townAccess } from "./resourceEvents";
import { ITEM_REGISTRY } from "./goods";
import { lotFront } from "./people";
import type { SimState,Building } from "./types";
import { upgradeMaterials,type Materials } from "./buildings";
import { siteMaterials } from "./maintenanceCost";
export interface PhysicalConstruction {
  resources:ResourceTown;town:SimState;
  materialFor?:(b:Building)=>MaterialRequest|null;
  stamp?:(b:Building,paidItem:string|null)=>Building;
}
export interface PaidShell {paidItem:string|null;hand:number;haul:number;styled:boolean}
/** Whole structural bill. Without a survey there is no hand-built wood or stone by default.
 * A local earth wall is real extra site work; until those person-hours are spent it is not a finished building. */
export function payConstructionBill(port:PhysicalConstruction,b:Building,m:Materials,preview=false):PaidShell|null {
  if(![m.logs,m.planks,m.stone].every(n=>Number.isFinite(n)&&n>=0))return null;
  const a=townAccess(port.resources.settlementId,port.resources.ledger,port.town,lotFront(b)),mass=m.logs*.6+m.planks*.5+m.stone;
  if(!mass)return {paidItem:null,hand:0,haul:0,styled:false};
  if(!port.materialFor){const res=payPhysicalMaterials(a,m,preview);return res.ok?{paidItem:null,hand:0,haul:res.haulHours,styled:false}:null;}
  const req=port.materialFor(b);if(!req)return null;
  for(const id of req.options){
    if(!["mat.brick","raw.logs","raw.stone","mat.planks"].includes(id))continue;
    const d=ITEM_REGISTRY[id];if(d.era>port.town.progress.era)continue;
    const q=Math.ceil(mass/d.massTonnesPerUnit*d.quantaPerUnit-1e-10);
    const res=applyResourceEvent(a,[{kind:"debit",ids:[id],q}],preview);
    if(res.ok)return {paidItem:id,hand:0,haul:res.haulHours,styled:true};
  }
  return req.localEarth?{paidItem:null,hand:4*mass,haul:0,styled:true}:null;
}
export function eligibleConstruction(port:PhysicalConstruction,b:Building){
  const up=b.state==="active"?b.upgrade:undefined;
  if(up?up.paid:b.paid)return true;const m=up?upgradeMaterials(b):siteMaterials(b);
  return !m||!!payConstructionBill(port,b,m,true);
}

