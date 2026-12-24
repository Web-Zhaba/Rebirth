import { isEraId } from "./epochDefs";
import type { Batch, BatchKey, ItemDef, ItemLedger, ItemLedgerState, ItemRegistry, OwnerCapacity, QualityId, StackRef, StockView } from "./itemTypes";

export const uint = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const positive = (v:unknown): v is number => uint(v) && v > 0;
export const cleanId = (v:unknown): v is string => typeof v === "string" && v.length <= 160 && /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/.test(v) && !Object.hasOwn(Object.prototype,v);
export const rec = (v:unknown): v is Record<string,unknown> => !!v && typeof v === "object" && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const own = <T>(o:Readonly<Record<string,T>>, k:string):T|undefined => Object.hasOwn(o,k) ? o[k] : undefined;
export const sameBatch = (a:BatchKey,b:BatchKey) => a.itemId===b.itemId && a.state===b.state && a.quality===b.quality;
export function validItemDef(d: ItemDef): boolean {
  return !!d && !!d.names && [d.names.ru,d.names.en].every(n=>typeof n==="string"&&n.trim().length>0&&n.length<=120) && isEraId(d.era) && cleanId(d.id) && cleanId(d.family) && cleanId(d.capacityGroup) &&
    ["food","raw","intermediate","consumer","gear"].includes(d.category) && ["kg","m3","t","piece"].includes(d.unit) &&
    positive(d.quantaPerUnit) && (d.unit==="piece"?d.quantaPerUnit===1:d.quantaPerUnit>=1000) &&
    [d.cartLoadUnits,d.capacityPerUnit,d.massTonnesPerUnit].every(x=>Number.isFinite(x)&&x>0) && uint(d.basePriceMinor) &&
    (!d.slot || (d.category==="gear" && d.unit==="piece" && ["tool","clothing","armor","weapon"].includes(d.slot))) &&
    (!d.qualities || (!!d.slot && d.qualities.length>0 && d.qualities.every(x=>["normal","sturdy","masterwork"].includes(x)))) &&
    (d.servicePerPiece===undefined || (!!d.slot && rec(d.servicePerPiece) && Object.keys(d.servicePerPiece).length===3 &&
       [d.servicePerPiece.normal,d.servicePerPiece.sturdy,d.servicePerPiece.masterwork].every(positive)));
}
export function validBatch(value:unknown, registry: ItemRegistry): value is Batch {
  if(!rec(value)||!cleanId(value.itemId)||!positive(value.q))return false;
  for(const k in value)if(Object.hasOwn(value,k)&&k!=="itemId"&&k!=="q"&&k!=="quality"&&k!=="state"&&k!=="serviceRemaining")return false;
  const d=own(registry,value.itemId); if(!d || d.id!==value.itemId) return false;
  if(value.quality!==undefined && (!d.qualities || !d.qualities.some(q=>q===value.quality))) return false;
  if(d.qualities && value.quality===undefined) return false;
  const s=value.state;if(s!==undefined&&!(d.slot?s==="new"||s==="used"||s==="worn":d.category==="food"&&(s==="fresh"||s==="aging")))return false;
  if(!d.slot)return value.serviceRemaining===undefined;
  if(!uint(value.serviceRemaining))return false;
  if(d.servicePerPiece===undefined)return true; // optional only for non-production structural test registries
  if(!rec(d.servicePerPiece))return false;
  const cap=own(d.servicePerPiece,(value.quality??"normal") as QualityId);
  // A finite product within the safe range is exact. A larger product
  // is necessarily >= any allowed service value, so rounding cannot change this comparison.
  return positive(cap)&&value.serviceRemaining<=cap*value.q;
}
export function takeBatch(rows:readonly Batch[],key:BatchKey,q:number): {rows:Batch[]; taken:Batch}|null {
  const idx=rows.findIndex(x=>sameBatch(x,key)); if(idx<0 || !positive(q) || rows[idx].q<q) return null;
  const old=rows[idx], next=rows.slice(), taken={...old,q};
  if(old.serviceRemaining!==undefined && q!==old.q) {
    // At legal save maxima service*q exceeds IEEE's exact integer range.
    taken.serviceRemaining=Number(BigInt(old.serviceRemaining)*BigInt(q)/BigInt(old.q));
  }
  if(q===old.q) next.splice(idx,1);
  else next[idx]={...old,q:old.q-q,...(old.serviceRemaining!==undefined && {serviceRemaining:old.serviceRemaining-taken.serviceRemaining!})};
  return {rows:next,taken};
}
export function creditBatch(rows:readonly Batch[], batch:Batch): Batch[]|null {return creditOwnedRows(rows.slice(),batch);}
function creditOwnedRows(next:Batch[],batch:Batch):Batch[]|null {
  const i=next.findIndex(x=>sameBatch(x,batch));
  if(i<0){next.push({...batch});return next;}
  const old=next[i],q=old.q+batch.q,service=(old.serviceRemaining??0)+(batch.serviceRemaining??0);
  if(!uint(q)||!uint(service)||(old.serviceRemaining===undefined)!==(batch.serviceRemaining===undefined)) return null;
  next[i]={...old,q,...(old.serviceRemaining!==undefined && {serviceRemaining:service})}; return next;
}
// Integer rate numerator per time quantum; retain a bounded remainder instead of a fractional stock balance.
export function accrueQuanta(numerator:number, elapsed:number, denominator:number, remainder=0):{q:number;remainder:number}|null {
  if(!uint(numerator)||!uint(elapsed)||!positive(denominator)||!uint(remainder)||remainder>=denominator)return null;
  const n=BigInt(numerator)*BigInt(elapsed)+BigInt(remainder),d=BigInt(denominator),q=Number(n/d);
  return uint(q)?{q,remainder:Number(n%d)}:null;
}
export function emptyItemLedger(): ItemLedgerState {return {owners:{},reservations:{}};}
const noCapacity:OwnerCapacity=()=>Infinity;
function batchRowsFit(owner:string,next:readonly Batch[],registry:ItemRegistry,capacity:OwnerCapacity) {
  const used=new Map<string,number>();
  for(const b of next) {
    const d=own(registry,b.itemId); if(!d)return false;
    const n=(used.get(d.capacityGroup)??0)+(b.q/d.quantaPerUnit)*d.capacityPerUnit;
    if(!Number.isFinite(n))return false;
    used.set(d.capacityGroup,n);
  }
  for(const [g,n] of used)if(!(n<=capacity(owner,g)))return false;
  return true;
}
// Use service from the freely available part of one gear stack. Exactly the same
// split/debit and used-stack merge as the ledger's consume + put, without a new
// ledger/owner map or a second split of that identical unreserved batch.
export function consumePoolService(state:ItemLedgerState,registry:ItemRegistry,owner:string,key:BatchKey,amount:number,unit:number):number {
  if(!cleanId(owner)||!positive(amount)||!positive(unit))return 0;
  const rows=own(state.owners,owner);if(!rows)return 0;
  const live=rows.find(x=>sameBatch(x,key));if(!live||!validBatch(live,registry)||!live.serviceRemaining)return 0;
  const def=own(registry,live.itemId);if(!def?.slot||(def.servicePerPiece&&def.servicePerPiece[live.quality??"normal"]!==unit))return 0;
  let free=live.q;for(const id in state.reservations){if(!Object.hasOwn(state.reservations,id))continue;const h=state.reservations[id];if(h.source.owner===owner&&sameBatch(live,h.source))free-=h.q;}
  if(free<=0)return 0;
  const part=takeBatch(rows,live,free);if(!part||!part.taken.serviceRemaining)return 0;
  const n=Math.min(amount,part.taken.serviceRemaining),remain=part.taken.serviceRemaining-n;
  let next=part.rows;
  if(remain){
    const used:Batch={...live,state:"used",q:Math.min(free,Math.ceil(remain/unit)),serviceRemaining:remain};
    if(!validBatch(used,registry))return 0;
    const merged=creditOwnedRows(next,used);
    if(!merged||!batchRowsFit(owner,merged,registry,noCapacity))return 0;next=merged;
  }
  if(next.length)state.owners[owner]=next;else delete state.owners[owner];return n;
}
export function createItemLedger(state:ItemLedgerState, registry:ItemRegistry, capacity:OwnerCapacity=noCapacity): ItemLedger {
  const rows=(owner:string)=>own(state.owners,owner)??[];
  const save=(owner:string,v:Batch[])=>{if(v.length)state.owners[owner]=v;else delete state.owners[owner];};
  const canFit=(owner:string,next:readonly Batch[])=>batchRowsFit(owner,next,registry,capacity);
  function free(source:StackRef,except?:string) {
    let n=rows(source.owner).find(x=>sameBatch(x,source))?.q??0;
    for(const id in state.reservations){if(!Object.hasOwn(state.reservations,id))continue;const h=state.reservations[id];if(h.id!==except&&h.source.owner===source.owner&&sameBatch(h.source,source))n-=h.q;}
    return n;
  }
  function stage(source:StackRef,to:string,q:number,except?:string) {
    if(!cleanId(source.owner)||!cleanId(to)||source.owner===to||!positive(q)||q>free(source,except))return null;
    const out=takeBatch(rows(source.owner),source,q);
    if(!out) return null; const into=creditBatch(rows(to),out.taken);
    return into && canFit(to,into) ? {out:out.rows,into}:null;
  }
  function move(source:StackRef,to:string,q:number,except?:string) {
    const next=stage(source,to,q,except); if(!next)return false;
    save(source.owner,next.out);save(to,next.into);return true;
  }
  return {
    read:owner=>rows(owner).map(b=>({...b})),
    stockTotals(owners,limit=128):StockView {
      if(!uint(limit))throw new RangeError("Invalid stock view limit");
      const sums=new Map<string,number>();
      for(const owner of new Set(owners)) for(const b of rows(owner)) {
        const n=(sums.get(b.itemId)??0)+b.q;if(!uint(n))throw new RangeError("Stock view total exceeds safe integer");sums.set(b.itemId,n);
      }
      const sorted=[...sums].sort(([a],[b])=>a<b?-1:a>b?1:0), n=Math.min(limit,256);
      return {rows:sorted.slice(0,n).map(([itemId,q])=>({itemId,q})),truncated:sorted.length>n};
    },
    canTransfer:(s,t,q)=>!!stage(s,t,q),transfer:(s,t,q)=>move(s,t,q),
    reserve(id,s,q) {
      if(!cleanId(id)||!cleanId(s.owner)||own(state.reservations,id)||!positive(q)||q>free(s))return false;
      state.reservations[id]={id,source:{owner:s.owner,itemId:s.itemId,...(s.quality&&{quality:s.quality}),...(s.state&&{state:s.state})},q};return true;
    },
    commit(id,to){const h=own(state.reservations,id);if(!h||!move(h.source,to,h.q,id))return false;delete state.reservations[id];return true;},
    release(id){if(!own(state.reservations,id))return false;delete state.reservations[id];return true;},
    putProduction(owner,batch){if(!cleanId(owner)||!validBatch(batch,registry))return false;
      const into=creditBatch(rows(owner),batch);if(!into||!canFit(owner,into))return false;save(owner,into);return true;},
    consume(s,q){if(!cleanId(s.owner)||!positive(q)||q>free(s))return false;const out=takeBatch(rows(s.owner),s,q);if(!out)return false;save(s.owner,out.rows);return true;},
  };
}
