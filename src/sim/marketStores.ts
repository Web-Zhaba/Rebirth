import {creditBatch,takeBatch,validBatch,sameBatch,uint} from "./itemLedger";
import {ITEM_REGISTRY} from "./goods";
import type {Batch} from "./itemTypes";
import {marketStore,own,type MarketContext,type TradeLine} from "./marketDomain";

// Copy only the affected stores. Abandon the draft if either endpoint cannot commit.
export function storeStage(ctx:MarketContext,id:string){
 const town=own(ctx.world.settlements,id),port=own(ctx.ports,id);if(!town||!port)return;
 const local=town.mode==="localRef"?own(ctx.locals,town.localRef):undefined;
 if(town.mode==="localRef"&&(!local||local.settlementId!==id))return;
 const agg=town.mode==="aggregate"?town:undefined;
 const owners=agg?[marketStore(id)]:[...new Set(port.communalOwners)].filter(k=>k.startsWith(id+"/store/")).sort();
 if(!owners.length)return;
 const rows={...(agg?{[marketStore(id)]:agg.batches}:local!.ledger.owners)};
 const held=local?Object.values(local.ledger.reservations):[];
 const free=(o:string,b:TradeLine)=>(rows[o]?.find(x=>sameBatch(x,b))?.q??0)-held.reduce((n,h)=>n+(h.source.owner===o&&sameBatch(h.source,b)?h.q:0),0);
 return {
  withdraw(b:TradeLine):Batch|null{
    if(!uint(b.q)||b.q===0)return null;
    let left=b.q,merged:Batch[]=[];
    for(const o of owners){const live=rows[o]?.find(x=>sameBatch(x,b));if(live&&!validBatch(live,ITEM_REGISTRY))return null;const q=Math.min(left,free(o,b));if(q<=0)continue;const part=takeBatch(rows[o]??[],b,q);
     if(!part||!validBatch(part.taken,ITEM_REGISTRY))return null;
     const next=creditBatch(merged,part.taken);if(!next)return null;
     merged=next;if(agg||part.rows.length)rows[o]=part.rows;else delete rows[o];if((left-=q)===0)break;
    }return left===0?merged[0]:null;
  },
  deposit(b:Batch){
   const def=own(ITEM_REGISTRY,b.itemId);if(!def||!validBatch(b,ITEM_REGISTRY))return false;
   let remainder=[b];
   for(const o of owners){const current=rows[o]??[];if(current.some(x=>!validBatch(x,ITEM_REGISTRY)))return false;const used=current.reduce((n,x)=>{const d=ITEM_REGISTRY[x.itemId];return n+(d.capacityGroup===def.capacityGroup?x.q*d.capacityPerUnit/d.quantaPerUnit:0)},0);
    const capacity=port.capacity(o,def.capacityGroup),room=Math.floor(Math.max(0,capacity-used)*def.quantaPerUnit/def.capacityPerUnit+1e-8);
    if(!(room>=1))continue;const q=Math.min(remainder[0].q,room),part=takeBatch(remainder,b,q);
    if(!part)return false;const next=creditBatch(current,part.taken);if(!next)return false;rows[o]=next;remainder=part.rows;
    if(!remainder.length)return true;
   }return false;
  },
  publish(next:MarketContext):MarketContext{
   if(agg)return {...next,world:{...next.world,settlements:{...next.world.settlements,[id]:{...agg,batches:rows[marketStore(id)]}}}};
   const ref=town.mode==="localRef"?town.localRef:""; return {...next,locals:{...next.locals,[ref]:{...local!,ledger:{...local!.ledger,owners:rows}}}};
  }
 };
}
