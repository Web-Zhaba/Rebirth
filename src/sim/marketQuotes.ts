import { ITEM_REGISTRY, fullService } from "./goods";
import {uint,validBatch} from "./itemLedger";
import type {Batch} from "./itemTypes";
import {own,type MarketWorld} from "./marketDomain";

export function nextScarcity(previousBps:number, targetQ:number, stockQ:number, inboundQ:number):number {
 if(![targetQ,stockQ,inboundQ].every(uint))throw new Error("Invalid demand");
 const ratio=targetQ===0?7500:Math.min(15000,Math.max(7500,Math.round(10000+5000*(targetQ-stockQ-inboundQ)/targetQ)));
 return Math.round((3*Math.max(7500,Math.min(15000,previousBps))+ratio)/4);
}
// A shared settlement price function used by both the authoritative quote and the AI's candidate search.
export function marketBatchPrice(w:MarketWorld,b:Batch,destination:string):number|null{
 const d=own(ITEM_REGISTRY,b.itemId);return d?quoteMinor(b,own(w.market.ratios,destination+"/"+(d.category==="food"?"food":d.family))??10000):null;
}
// One upward rounding on the entire offered line. Splitting never underpays. Wear adjusts gear prices only.
export function quoteMinor(b:Batch,bps:number):number|null{
 const d=own(ITEM_REGISTRY,b.itemId);
 if(!d||!validBatch(b,ITEM_REGISTRY)||!uint(bps)||bps<7500||bps>15000)return null;
 const svc=fullService(b.itemId),remaining=b.serviceRemaining;
 if(d.slot&&(!uint(remaining)||remaining===0))return null;
 const units=d.slot&&remaining!==undefined?BigInt(remaining):BigInt(b.q);
 const divisor=d.slot?BigInt(svc):1n;
 const num=BigInt(d.basePriceMinor)*BigInt(bps)*units,den=10000n*BigInt(d.quantaPerUnit)*divisor;
 const price=Number((num+den-1n)/den);return uint(price)&&price>0?price:null;
}
