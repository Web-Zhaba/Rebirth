import type { Bag, Batch, BatchKey, InventoryV2, ItemLedger, ItemRegistry, SlotId, StackRef } from "./itemTypes";
import { cleanId, creditBatch, rec, takeBatch, uint, validBatch } from "./itemLedger";

const PAGE=256, MAX_ID=0xffffffff;
const validId=(id:number)=>Number.isInteger(id)&&id>0&&id<=MAX_ID;
const fresh=():Bag=>({version:2,entries:[]});
const slots=["clothing","armor","tool","weapon"] as const;
export const emptyInventoryV2=(): InventoryV2=>({version:2,pages:{}});
const at=(s:InventoryV2,id:number)=>s.pages[Math.floor(id/PAGE)]?.[id%PAGE];
export function readBagV2(inv:InventoryV2,id:number):Bag {
  const b=validId(id)?at(inv,id):undefined;if(!b)return fresh();
  const view:Bag={version:2,entries:b.entries.map(x=>({...x}))};
  if(b.worn){const worn:NonNullable<Bag["worn"]>={};for(const slot of slots)if(b.worn[slot])worn[slot]={...b.worn[slot]!};view.worn=worn;}
  return view;
}
function write(s:InventoryV2,id:number,b:Bag) {
  const page=Math.floor(id/PAGE), off=id%PAGE;
  if(b.entries.length||Object.keys(b.worn??{}).length){(s.pages[page]??={})[off]=b;return;}
  if(s.pages[page]){delete s.pages[page][off];if(!Object.keys(s.pages[page]).length)delete s.pages[page];}
}
export function issueBatchV2(inv:InventoryV2,id:number,ledger:ItemLedger,source:StackRef,q:number,maxPocketRows=256):boolean {
  if(!validId(id))return false;
  const old=at(inv,id)??fresh(), part=takeBatch(ledger.read(source.owner),source,q);
  if(!part)return false;
  const next=creditBatch(old.entries,part.taken); if(!next||next.length>maxPocketRows||!ledger.consume(source,q))return false;
  write(inv,id,{...old,entries:next});return true;
}
export function movePocketV2(inv:InventoryV2,from:number,to:number,key:BatchKey,q:number,maxPocketRows=256):boolean {
  if(!validId(from)||!validId(to)||from===to)return false;
  const old=at(inv,from),dest=at(inv,to)??fresh();if(!old)return false;
  const part=takeBatch(old.entries,key,q);if(!part)return false;
  const entries=creditBatch(dest.entries,part.taken);if(!entries||entries.length>maxPocketRows)return false;
  write(inv,from,{...old,entries:part.rows});write(inv,to,{...dest,entries});return true;
}
export function returnBatchV2(inv:InventoryV2,id:number,key:BatchKey,q:number,ledger:ItemLedger,to:string):boolean {
  if(!validId(id))return false;
  const old=at(inv,id); if(!old)return false;
  const part=takeBatch(old.entries,key,q);if(!part||!ledger.putProduction(to,part.taken))return false;
  write(inv,id,{...old,entries:part.rows});return true;
}
export function equipV2(inv:InventoryV2,id:number,key:BatchKey,slot:SlotId,registry:ItemRegistry):boolean {
  if(!validId(id)||!slots.includes(slot)||!cleanId(key.itemId)||registry[key.itemId]?.slot!==slot)return false;
  const old=at(inv,id);if(!old||old.worn?.[slot])return false;
  const part=takeBatch(old.entries,key,1);if(!part||part.taken.serviceRemaining===undefined)return false;
  const {q:_,...item}=part.taken;
  write(inv,id,{version:2,entries:part.rows,worn:{...old.worn,[slot]:{...item,serviceRemaining:part.taken.serviceRemaining}}});return true;
}
export function unequipV2(inv:InventoryV2,id:number,slot:SlotId,maxPocketRows=256):boolean {
  if(!validId(id)||!slots.includes(slot))return false;
  const old=at(inv,id), gear=old?.worn?.[slot];if(!old||!gear)return false;
  const next=creditBatch(old.entries,{...gear,q:1});if(!next||next.length>maxPocketRows)return false;
  const worn={...old.worn};delete worn[slot];write(inv,id,{version:2,entries:next,...(Object.keys(worn).length&&{worn})});return true;
}
// Death/evacuation: move the entire estate to an heir atomically; neither gear nor quality disappears.
export function inheritBagV2(inv:InventoryV2,from:number,heir:number,maxPocketRows=256):boolean {
  if(!validId(from)||!validId(heir)||from===heir)return false;
  const old=at(inv,from), dest=at(inv,heir)??fresh();if(!old)return true;
  let next:readonly Batch[]=dest.entries;
  for(const item of [...old.entries,...Object.values(old.worn??{}).map(g=>({...g,q:1}))]){
    const merged=creditBatch(next,item);if(!merged||merged.length>maxPocketRows)return false; next=merged;
  }
  write(inv,heir,{...dest,entries:next});write(inv,from,fresh());return true;
}
// Source consumed only after every occupied ordinal maps to one vacant resident.
export function promoteBagsV2(source:InventoryV2,dest:InventoryV2,idFor:(ordinal:number)=>number|undefined):boolean {
  if(source===dest)return false;
  const staged=new Map<number,Bag>();
  for(const [p,page] of Object.entries(source.pages))for(const [o,bag] of Object.entries(page)){
    const id=idFor(Number(p)*PAGE+Number(o));if(id===undefined||!validId(id)||at(dest,id)||staged.has(id))return false;
    staged.set(id,bag);
  }
  for(const [id,b] of staged)write(dest,id,b);source.pages={};return true;
}
export function validRowsV2(v:unknown,registry:ItemRegistry,max=256):v is Batch[] {
  if(!Array.isArray(v)||v.length>max)return false;
  const seen=new Set<string>();
  for(const b of v){if(!validBatch(b,registry))return false;const k=[b.itemId,b.quality??"",b.state??""].join("|");if(seen.has(k))return false;seen.add(k);}
  return true;
}
export function validInventoryV2(v:unknown,registry:ItemRegistry,exists:(id:number)=>boolean=()=>true):v is InventoryV2 {
  if(!rec(v)||v.version!==2||!rec(v.pages))return false;
  let rowCount=0;
  for(const [p,page] of Object.entries(v.pages)){
    const base=Number(p);if(String(base)!==p||!uint(base)||base>Math.floor(MAX_ID/PAGE)||!rec(page))return false;
    const offsets=Object.entries(page);if(!offsets.length||offsets.length>PAGE)return false;
    for(const [o,b] of offsets) {
      const off=Number(o),id=base*PAGE+off;
      if(String(off)!==o||!uint(off)||off>=PAGE||!validId(id)||!exists(id)||!rec(b)||b.version!==2||!validRowsV2(b.entries,registry)||++rowCount>1000000)return false;
      if(b.worn!==undefined){
        if(!rec(b.worn))return false;
        for(const [slot,g] of Object.entries(b.worn)) {
          if(!slots.some(x=>x===slot)||!rec(g)||"q" in g||!validBatch({...g,q:1},registry)||typeof g.itemId!=="string"||registry[g.itemId]?.slot!==slot)return false;
        }
      }
      if(!b.entries.length&&(!b.worn||!Object.keys(b.worn).length))return false;
    }
  }
  return true;
}
