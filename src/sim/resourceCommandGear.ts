import { ITEM_REGISTRY } from "./goods";
import {createItemLedger,creditBatch,sameBatch,uint} from "./itemLedger";
import {readBagV2,issueBatchV2,returnBatchV2,equipV2,unequipV2,movePocketV2} from "./inventoryV2";
import {freeQ} from "./resourceNeeds";
import {siteAccess} from "./resourceLocal";
import {lotFront} from "./people";
import type {Batch} from "./itemTypes";
import type {GearOp,BagRead} from "./resourceRead";
import type {ResourceTown} from "./resourceTown";
import type {SimState} from "./types";
const exists=(s:SimState,id:number)=>uint(id)&&id>0&&Object.hasOwn(s.residents,id);
function access(t:ResourceTown,s:SimState,id:number){const r=s.residents[id],home=s.households[r.household]?.home,b=home?s.buildings[home]:null;return siteAccess(t,s,b?lotFront(b):undefined);}
export function resourceBagRead(t:ResourceTown,s:SimState,id:number):BagRead|null{
  if(!exists(s,id))return null;
  let issuer:Batch[]=[];for(const p of access(t,s,id).stores)for(const b of t.ledger.owners[p.owner]??[]){
    const q=freeQ(t.ledger,p.owner,b);if(q<=0)continue;const part={...b,q,...(b.serviceRemaining!==undefined?{serviceRemaining:Number(BigInt(b.serviceRemaining)*BigInt(q)/BigInt(b.q))}:{})};issuer=creditBatch(issuer,part)??issuer;}
  const person=s.residents[id],name=[person.first,person.last].filter(Boolean).join(" ");
  return {owner:[name,name],bag:readBagV2(t.inventory,id),issuer,allowed:["issue","return","equip","unequip","transfer"]};
}
// Called on a staged town, only the involved sparse pages are detached by the caller.
export function applyGear(t:ResourceTown,s:SimState,op:GearOp){
  if(!op||!exists(s,op.id))return false;
  const inv=t.inventory;if(op.kind==="unequip")return unequipV2(inv,op.id,op.slot);
  if(!op.item||!Object.hasOwn(ITEM_REGISTRY,op.item.itemId))return false;
  if(op.kind==="equip")return equipV2(inv,op.id,op.item,op.slot,ITEM_REGISTRY);
  const q=op.item.q;if(!uint(q)||q===0)return false;
  if(op.kind==="transfer")return !!op.to&&exists(s,op.to)&&movePocketV2(inv,op.id,op.to,op.item,q);
  const a=access(t,s,op.id),l=createItemLedger(t.ledger,ITEM_REGISTRY,a.capacity),def=ITEM_REGISTRY[op.item.itemId];let left=q;
  for(const p of a.stores){
    const rows=l.read(p.owner);
    if(op.kind==="issue"){
      const b=rows.find(x=>sameBatch(x,op.item));if(!b)continue;const n=Math.min(left,freeQ(t.ledger,p.owner,b));
      if(n>0&&issueBatchV2(inv,op.id,l,{...b,owner:p.owner},n))left-=n;
    }else if(op.kind==="return"){
      const used=rows.reduce((v,row)=>{const d=ITEM_REGISTRY[row.itemId];return v+(d.capacityGroup===def.capacityGroup?row.q/d.quantaPerUnit*d.capacityPerUnit:0)},0);
      const n=Math.min(left,Math.floor((a.capacity(p.owner,def.capacityGroup)-used)*def.quantaPerUnit/def.capacityPerUnit+1e-8));
      if(n>0&&returnBatchV2(inv,op.id,op.item,n,l,p.owner))left-=n;
    }else return false;
    if(!left)return true;
  }
  return false;
}
