import type { ItemRegistry, ItemLedgerState } from "./itemTypes";
import { cleanId, rec, uint } from "./itemLedger";
import { validRowsV2, validInventoryV2 } from "./inventoryV2";
import { CANON_VERSION, WORLD_CURRENCY, type SaveV5 } from "./worldTypes";
import { isEraId } from "./epochDefs";
import { parseCity } from "./saveChecks";

// The caller supplies immutable canon identities (C) and active local refs/residents (G).
// No default fixture or fallback produces a playable town on a failed check.
export interface SaveV5Policy {
  items: ItemRegistry;
  canon(kind:"faction"|"culture"|"leader",id:string):boolean;
  roster(factionIds:readonly string[], settlementIds:readonly string[],seed:number):boolean;
  localRef(ref:string,settlement:string,sim:Readonly<Record<string,unknown>>,world:Readonly<Record<string,unknown>>):boolean;
  owner(ref:string,sim:Readonly<Record<string,unknown>>):boolean;
  resident(id:number,sim:Readonly<Record<string,unknown>>):boolean;
  worldExtension?(world:Readonly<Record<string,unknown>>,sim:Readonly<Record<string,unknown>>):boolean;
  localExtension?(sim:Readonly<Record<string,unknown>>,world:Readonly<Record<string,unknown>>):boolean;
}
function keysOnly(v:Record<string,unknown>,keys:readonly string[]) {return Object.keys(v).every(k=>keys.includes(k));}
function table(v:unknown,limit:number,check:(row:Record<string,unknown>,k:string)=>boolean) {
  if(!rec(v))return false;
  let n=0;for(const k in v){if(!Object.hasOwn(v,k))continue;const row=v[k];if(++n>limit||!cleanId(k)||!rec(row)||!check(row,k))return false;}return true;
}
const finite=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v);
const pos=(v:unknown):v is number=>uint(v)&&v>0;
const lngLat=(v:unknown):v is [number,number]=>Array.isArray(v)&&v.length===2&&finite(v[0])&&Math.abs(v[0])<=180&&finite(v[1])&&Math.abs(v[1])<=90;
const has=(o:unknown,k:unknown)=>rec(o)&&cleanId(k)&&Object.hasOwn(o,k);
export function validLedgerV2(raw:unknown,items:ItemRegistry,validOwner:(id:string)=>boolean):raw is ItemLedgerState {
  if(!rec(raw)||!rec(raw.owners)||!rec(raw.reservations))return false;
  const balance=new Map<string,number>(), key=(o:string,b:{itemId:string;quality?:unknown;state?:unknown})=>[o,b.itemId,b.quality??"",b.state??""].join("|");
  let n=0;for(const [id,rows] of Object.entries(raw.owners)){
    if(++n>100000||!cleanId(id)||!validOwner(id)||!validRowsV2(rows,items,1024)||!rows.length)return false;
    for(const b of rows)balance.set(key(id,b),b.q);
  }
  return table(raw.reservations,4096,(h,id)=>{
    if(h.id!==id||!pos(h.q)||!rec(h.source)||!cleanId(h.source.owner)||!cleanId(h.source.itemId))return false;
    const s=h.source;if((s.state!==undefined && typeof s.state!=="string")||(s.quality!==undefined && typeof s.quality!=="string"))return false;
    const k=key(h.source.owner,{itemId:h.source.itemId,quality:s.quality,state:s.state});const left=balance.get(k);
    if(left===undefined||h.q>left)return false;balance.set(k,left-h.q);return true;
  });
}
export function parseSaveV5(raw:unknown,p:SaveV5Policy): SaveV5|null {
  // A domain-specific extension may inspect a malformed local record. Refuse it
  // as invalid so recovery keeps its original bytes rather than failing load.
  try {return checkSaveV5(raw,p);} catch {return null;}
}
function checkSaveV5(raw:unknown,p:SaveV5Policy): SaveV5|null {
  if(!rec(raw)||!keysOnly(raw,["version","city","sim","world","roadHouses"])||raw.version!==5||!parseCity(raw.city)||!rec(raw.sim)||!rec(raw.world))return null;
  const s=raw.sim,w=raw.world;
  if(w.canonVersion!==CANON_VERSION||!uint(w.day)||!uint(w.seed)||w.seed>0xffffffff||!cleanId(w.playerSettlementId)||w.playerSettlementId!==s.settlementId||!rec(w.factions)||!rec(w.settlements)||!rec(w.money)||!rec(w.money.balances))return null;
  const money=w.money, balances=money.balances, localTown=w.playerSettlementId;
  if(!rec(balances)||Object.keys(balances).length>65536||money.currency!==WORLD_CURRENCY||Object.entries(balances).some(([id,value])=>!cleanId(id)||!uint(value)))return null;
  let total=0;for(const value of Object.values(balances)){total+=Number(value);if(!uint(total))return null;}
  const fac=w.factions, towns=w.settlements, localRefs=new Set<string>();
  if(!table(fac,512,(f,id)=>f.id===id&&p.canon("faction",id)&&typeof f.canonId==="string"&&p.canon("faction",f.canonId)&&cleanId(f.leaderId)&&p.canon("leader",f.leaderId)&&has(towns,f.capitalId)&&has(balances,f.treasuryAccountId)&&Array.isArray(f.institutions)&&f.institutions.length<=128&&f.institutions.every(cleanId)&&rec(f.doctrine)&&Object.keys(f.doctrine).length<=128&&Object.entries(f.doctrine).every(([k,v])=>cleanId(k)&&finite(v))))return null;
  if(!table(towns,4096,(t,id)=>{
    if(t.id!==id||!(t.ownerId===null||has(fac,t.ownerId))||!cleanId(t.cultureId)||!p.canon("culture",t.cultureId)||!lngLat(t.lngLat)||!isEraId(t.eraId)||!uint(t.population)||"local" in t||"region" in t)return false;
    if(t.mode==="aggregate")return !("localRef" in t)&&validRowsV2(t.batches,p.items,1024)&&(t.inventory===undefined||validInventoryV2(t.inventory,p.items,ordinal=>ordinal<=(t.population as number)));
    if(t.mode!=="localRef"||"batches" in t||"inventory" in t||!cleanId(t.localRef)||localRefs.has(t.localRef)||!p.localRef(t.localRef,id,s,w)||!uint(t.revision))return false;
    localRefs.add(t.localRef);return true;
  })||!has(towns,localTown))return null;
  const player=towns[localTown];if(!rec(player)||player.mode!=="localRef"||!lngLat(player.lngLat)||!rec(raw.city)||player.lngLat[0]!==raw.city.lng||player.lngLat[1]!==raw.city.lat||!p.roster(Object.keys(fac),Object.keys(towns),w.seed))return null;
  if(!table(w.territory,100000,(c,k)=>c.cellId===k&&(c.ownerId===null||has(fac,c.ownerId))&&(c.sphereId===null||has(fac,c.sphereId))&&typeof c.contested==="boolean"))return null;
  if(!table(w.shipments,4096,(j,k)=>(!!p.worldExtension || keysOnly(j,["id","from","to","cargo","payment","quoteMinor","status","remainingMinutes"]))&&j.id===k&&j.from!==j.to&&has(towns,j.from)&&has(towns,j.to)&&validRowsV2(j.cargo,p.items,256)&&j.cargo.length>0&&["money","barter"].some(v=>v===j.payment)&&uint(j.quoteMinor)&&["outbound","blocked","returning"].some(v=>v===j.status)&&finite(j.remainingMinutes)&&j.remainingMinutes>=0&&(j.payment==="money"?has(money.escrow,k):!has(money.escrow,k))))return null;
  if(!table(money.escrow,4096,(e,k)=>{
    if(!pos(e.minor)||!uint(total+=e.minor))return false;
    const sh=rec(w.shipments)?w.shipments[k]:null;return rec(sh)&&sh.payment==="money"&&pos(e.minor)&&e.minor===sh.quoteMinor&&e.payer!==e.payee&&has(balances,e.payer)&&has(balances,e.payee);
  }))return null;
  if(!finite(s.gameMinutes)||s.gameMinutes<0||!validInventoryV2(s.inventory,p.items,id=>p.resident(id,s))||!validLedgerV2(s.ledger,p.items,id=>{
    // Cargo and a resident bag have dedicated physical owners. Never mirror them in local stores.
    const [settlement,kind,local,...rest]=id.split("/");return p.owner(id,s)&&settlement===localTown&&["store","installed","service"].includes(kind)&&!!local&&rest.length===0;
  }))return null;
  if(p.worldExtension?!p.worldExtension(w,s):Object.keys(w).some(k=>!["canonVersion","seed","day","playerSettlementId","money","settlements","shipments","territory","factions"].includes(k)))return null;
  if("stock" in s||"stores" in s||"region" in s)return null;
  if(p.localExtension?!p.localExtension(s,w):Object.keys(s).some(k=>!["ledger","inventory","settlementId","gameMinutes"].includes(k)))return null;
  if(raw.roadHouses!==undefined&&(!Array.isArray(raw.roadHouses)||raw.roadHouses.length>65536||!raw.roadHouses.every(r=>rec(r)&&cleanId(r.template)&&typeof r.only==="boolean"&&Array.isArray(r.edges)&&r.edges.length<=65536&&r.edges.every(pos))))return null;
  return raw as unknown as SaveV5; // wholly validated above; retain approved extension fields verbatim
}
export type V5Load = {kind:"loaded";save:SaveV5}|{kind:"missing"}|{kind:"legacy";raw:unknown}|{kind:"invalid"|"future";raw:unknown};
export function classifySaveV5(raw:unknown,legacy:unknown,p:SaveV5Policy):V5Load {
  if(raw===null||raw===undefined)return legacy===null||legacy===undefined?{kind:"missing"}:{kind:"legacy",raw:legacy};
  if(rec(raw)&&uint(raw.version)&&raw.version>5)return {kind:"future",raw};
  const save=parseSaveV5(raw,p);return save?{kind:"loaded",save}:{kind:"invalid",raw};
}
