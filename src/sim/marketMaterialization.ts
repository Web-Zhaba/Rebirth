import type {WorldSettlement} from "./worldTypes";
import {uint,cleanId} from "./itemLedger";
import {emptyInventoryV2,promoteBagsV2,validInventoryV2,validRowsV2} from "./inventoryV2";
import {ITEM_REGISTRY} from "./goods";
import type {InventoryV2} from "./itemTypes";
import {marketStore,own,type LocalMarket,type MarketWorld} from "./marketDomain";
export interface DetailedMarket extends LocalMarket {inventory:InventoryV2;revision:number}
export interface Materialized {world:MarketWorld;locals:Record<string,DetailedMarket>}
// A detailed town is activated only after surveyed land/rooms and roster actually exist.
// Existing capacities/empty store arrays are not a second copy of cargo.
export function promoteMarketTown(s:Materialized,id:string,ref:string,fit:(town:WorldSettlement)=>boolean,person:(ordinal:number)=>number|undefined):Materialized|null{
 const n=own(s.world.settlements,id);
 if(!n||n.mode!=="aggregate"||!cleanId(ref)||own(s.locals,ref)||Object.values(s.world.settlements).some(x=>x.mode==="localRef"&&x.localRef===ref)||!fit(n)||!validRowsV2(n.batches,ITEM_REGISTRY,1024))return null;
 const bagSource=structuredClone(n.inventory??emptyInventoryV2()),inv=emptyInventoryV2();
 if(!validInventoryV2(bagSource,ITEM_REGISTRY,o=>o<=n.population)||!promoteBagsV2(bagSource,inv,person))return null;
 const {mode,batches,inventory,...base}=n,rev=0;
 const local:DetailedMarket={settlementId:id,revision:rev,inventory:inv,ledger:{owners:batches.length?{[marketStore(id)]:batches}:{},reservations:{}}};
 return {world:{...s.world,settlements:{...s.world.settlements,[id]:{...base,mode:"localRef",localRef:ref,revision:rev}}},locals:{...s.locals,[ref]:local}};
}
export function demoteMarketTown(s:Materialized,id:string,ordinal:(person:number)=>number|undefined):Materialized|null{
 const n=own(s.world.settlements,id);if(!n||n.mode!=="localRef"||id===s.world.playerSettlementId)return null;
 const l=own(s.locals,n.localRef);if(!l||l.settlementId!==id||!uint(l.revision)||l.revision!==n.revision||Object.keys(l.ledger.reservations).length)return null;
 // Do not annihilate installed machines or private owner addresses to force a downgrade.
 // Keep the town detailed until active reservations and other ownership have been resolved.
 if(Object.entries(l.ledger.owners).some(([k,rows])=>k!==marketStore(id)&&rows.length))return null;
 const source=structuredClone(l.inventory),inv=emptyInventoryV2();
 if(!promoteBagsV2(source,inv,ordinal)||!validInventoryV2(inv,ITEM_REGISTRY,o=>o<=n.population))return null;
 const locals={...s.locals};delete locals[n.localRef];const {mode,localRef,revision,...base}=n;
 return {locals,world:{...s.world,settlements:{...s.world.settlements,[id]:{...base,mode:"aggregate",batches:l.ledger.owners[marketStore(id)]??[],inventory:inv}}}};
}
