// Stable v1 wire IDs. Append new items rather than renumbering old saves.
// Each good has a logical pocket on EVERY resident. Empty pockets have no row.
import type { Stock } from "./types";
export const POCKETS = ["food", "logs", "planks", "stone", "clothes", "dishes", "furniture", "tools", "armor", "weapon"] as const;
export type Pocket = typeof POCKETS[number];
export const SLOTS = ["clothing", "armor", "tool", "weapon"] as const;
export type GearSlot = typeof SLOTS[number];
export const FITS = { clothing:"clothes", armor:"armor", tool:"tools", weapon:"weapon" } as const satisfies Record<GearSlot, Pocket>;
// 1g of food, 1 litre of timber, 1kg of stone, or one complete item.
export const SCALE = {food:1000, logs:1000, planks:1000, stone:1000, clothes:1, dishes:1, furniture:1, tools:1} satisfies Record<keyof Stock,number>;
export const MAX_QUANTA = 0xffffffff;
const STRIDE = 16, EQUIP = 10, PAGE = 64;
const SHIFT = [27,20,13,6] as const;
export const validResidentId = (id:number) => Number.isInteger(id) && id > 0 && id <= MAX_QUANTA;
export const validQuanta = (n:number) => Number.isInteger(n) && n > 0 && n <= MAX_QUANTA;
export const stockPocket = (k:unknown): k is keyof Stock => typeof k === "string" && Object.hasOwn(SCALE,k);
export const validPocket = (k:unknown): k is Pocket => POCKETS.includes(k as Pocket);
export const validSlot = (k:unknown): k is GearSlot => SLOTS.includes(k as GearSlot);

type Page = number[]; // sorted [6-bit resident offset * stride + slot, uint32 quantity, ...]
type Directory = (Directory | Page | null | undefined)[];
export interface Inventory { v:1; p:Directory }
export type Inv = Inventory | undefined;
export interface InventoryView { pockets:Partial<Record<Pocket,number>>; gear:Partial<Record<GearSlot,Pocket>> }
function pageOf(inv:Inv,id:number):Page|undefined {
  let n:Page|Directory|undefined=inv?.p;
  for (const shift of SHIFT) n=(n as Directory|undefined)?.[(id>>>shift)&127]??undefined;
  return n as Page|undefined;
}
function lower(p:Page,code:number):number {
  let l=0,h=p.length/2;while(l<h){const mid=(l+h)>>>1;if(p[2*mid]<code)l=mid+1;else h=mid;}return 2*l;
}
function putPage(inv:Inv,id:number,page:Page):Inv {
  // Copy only one bounded path; in-flight saves/queries may own earlier roots.
  function set(node:Directory|undefined,depth:number):Directory|undefined{
    const k=(id>>>SHIFT[depth])&127;
    const ch=depth===3?(page.length?page:undefined):set(node?.[k] as Directory|undefined,depth+1);
    const out=node?.slice()??[];
    if(ch)out[k]=ch;else {delete out[k];while(out.length && !out[out.length-1])out.length--;}
    return out.length?out:undefined;
  }
  const p=set(inv?.p,0);return p?{v:1,p}:undefined;
}
function read(inv:Inv,id:number,slot:number):number {
  const p=pageOf(inv,id);if(!p)return 0;
  const code=(id%PAGE)*STRIDE+slot,i=lower(p,code);return p[i]===code?p[i+1]:0;
}
function write(inv:Inv,id:number,slot:number,q:number):Inv {
  const p=pageOf(inv,id)?.slice()??[],code=(id%PAGE)*STRIDE+slot,i=lower(p,code);
  if(p[i]===code){if(q===0)p.splice(i,2);else p[i+1]=q;}else if(q)p.splice(i,0,code,q);
  return putPage(inv,id,p);
}
export const quantity = (inv:Inv,id:number,k:Pocket):number => validResidentId(id)&&validPocket(k)?read(inv,id,POCKETS.indexOf(k)):0;
export type Edit = {ok:true; value:Inv}|{ok:false};
// Domain ingress for future loot/rewards; never exposed as a mint command to the client.
export function change(inv:Inv,id:number,k:Pocket,delta:number):Edit {
  if(!validResidentId(id)||!validPocket(k)||!validQuanta(Math.abs(delta)))return {ok:false};
  const slot=POCKETS.indexOf(k),n=read(inv,id,slot)+delta;
  return n>=0 && n<=MAX_QUANTA ? {ok:true,value:write(inv,id,slot,n)}:{ok:false};
}
export function move(inv:Inv,from:number,to:number,k:Pocket,q:number):Edit {
  if(from===to||!validQuanta(q))return {ok:false};
  const debit=change(inv,from,k,-q);return debit.ok?change(debit.value,to,k,q):debit;
}
export function dress(inv:Inv,id:number,s:GearSlot,on:boolean):Edit {
  if(!validResidentId(id)||!validSlot(s)||typeof on!=="boolean")return {ok:false};
  const slot=EQUIP+SLOTS.indexOf(s),k=FITS[s];
  if(!!read(inv,id,slot)===on)return {ok:false};
  const bag=change(inv,id,k,on?-1:1);
  return bag.ok?{ok:true,value:write(bag.value,id,slot,on?1:0)}:bag;
}
export function discardOwner(inv:Inv,id:number):Inv {
  if(!inv||!validResidentId(id))return inv;
  const p=pageOf(inv,id);if(!p)return inv;
  const first=(id%PAGE)*STRIDE, a=lower(p,first),b=lower(p,first+STRIDE);
  if(a===b)return inv;return putPage(inv,id,p.slice(0,a).concat(p.slice(b)));
}
export function inventoryView(inv:Inv,id:number):InventoryView {
  const pockets:InventoryView["pockets"]={},gear:InventoryView["gear"]={};
  if(validResidentId(id)){
    const p=pageOf(inv,id),start=(id%PAGE)*STRIDE;
    if(p)for(let i=lower(p,start);i<p.length&&p[i]<start+STRIDE;i+=2){
      const s=p[i]-start;if(s<EQUIP)pockets[POCKETS[s]]=p[i+1];else {const slot=SLOTS[s-EQUIP];gear[slot]=FITS[slot];}
    }
  }
  return {pockets,gear};
}
// IndexedDB (sparse holes) and JSON (null holes) use the same schema. Validation is bounded
// per branch/page, proportional to stored entries, not the largest ID or regional population.
export function restoreInventory(raw:unknown,exists:(id:number)=>boolean):Inv|null {
  if(raw===undefined)return undefined;
  if(!raw||typeof raw!=="object"||!("v" in raw)||raw.v!==1||!("p" in raw))return null;
  let invalid=false;
  function branch(x:unknown,depth:number,base:number):Directory|undefined {
    if(!Array.isArray(x)||x.length>(depth===0?32:128)){invalid=true;return;}
    const out:Directory=[];
    for(let i=0;i<x.length&&!invalid;i++){
      const n=x[i];if(n==null)continue;
      const start=base+i*2**SHIFT[depth];
      if(depth<3){const b=branch(n,depth+1,start);if(b)out[i]=b;continue;}
      if(!Array.isArray(n)||n.length>PAGE*(POCKETS.length+SLOTS.length)*2||n.length%2){invalid=true;break;}
      const p:Page=[];let prev=-1;
      for(let j=0;j<n.length;j+=2){
        const code=n[j],q=n[j+1],slot=code%STRIDE,id=start+Math.floor(code/STRIDE);
        if(!Number.isInteger(code)||code<=prev||code>=PAGE*STRIDE||slot>=EQUIP+SLOTS.length||!validResidentId(id)||!validQuanta(q)||(slot>=EQUIP&&q!==1)){invalid=true;break;}
        prev=code;if(exists(id))p.push(code,q);
      }
      if(p.length)out[i]=p;
    }
    return out.length?out:undefined;
  }
  const p=branch(raw.p,0,0);return invalid?null:p?{v:1,p}:undefined;
}
