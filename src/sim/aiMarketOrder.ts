import type {Batch} from "./itemTypes";
import {uint,takeBatch,validBatch} from "./itemLedger";
import {ITEM_REGISTRY} from "./goods";
import {marketBatchPrice} from "./marketQuotes";
import {own,type MarketContext,type TradeOrder} from "./marketDomain";
import {quoteOrder,dispatchOrder,nextOrderSequence,type TradeResult,type Refusal} from "./shipmentLedger";

export interface AIOffer {batch:Batch;maxQ:number}
const fail=(reason:Refusal):TradeResult=>({ok:false,reason});
const slice=(b:Batch,q:number)=>takeBatch([b],b,q)?.taken;
function largest(min:number,max:number,ok:(q:number)=>boolean){
 if(min>max||!ok(min))return 0;
 let lo=min,hi=max;while(lo<hi){const mid=lo+Math.ceil((hi-lo)/2);if(ok(mid))lo=mid;else hi=mid-1;}return lo;
}
// The caller has already established actual deficit, source surplus and bounded route candidates.
// Quote all candidate sizes against a single immutable current route. Only the chosen size dispatches.
export function chooseAIOrder(ctx:MarketContext,from:string,to:string,wanted:AIOffer,reciprocals:readonly AIOffer[]):TradeResult{
 const def=own(ITEM_REGISTRY,wanted.batch.itemId),max=Math.min(wanted.maxQ,wanted.batch.q);
 if(!def||!validBatch(wanted.batch,ITEM_REGISTRY)||!uint(max)||!max)return fail("stock");
 const route=ctx.route(from,to);if(!route)return fail("route");
 const c:MarketContext={...ctx,route:(a,b,p)=>a===from&&b===to&&!p?route:ctx.route(a,b,p)};
 const make=(q:number,back?:Batch):TradeOrder=>({from,to,seq:nextOrderSequence(c.world,from),offer:{...wanted.batch,q},payment:back?{mode:"barter",offer:back}:{mode:"money"}});
 const commit=(order:TradeOrder):TradeResult=>{const r=dispatchOrder(c,order);return r.ok?{...r,ctx:{...r.ctx,route:ctx.route}}:r;};
 const money=quoteOrder(c,make(max));
 if(money.ok)return commit(make(max));
 if(money.reason!=="funds"&&money.reason!=="capacity")return money;
 // AI does not repeatedly send individual gram fractions when a real display-unit delivery is useful.
 const min=Math.min(max,def.quantaPerUnit);
 const affordable=largest(min,max,q=>quoteOrder(c,make(q)).ok);
 if(affordable>0)return commit(make(affordable));
 // No feasible useful cash order: negotiate exact current local value of both genuinely wanted lots,
 // including wear, quality and integer rounding. Base price ratios alone can reject otherwise fair barter.
 const value=(batch:Batch,q:number,dest:string)=>{const part=slice(batch,q);return part?marketBatchPrice(c.world,part,dest)??0:0;};
 const ranked=reciprocals.filter(x=>x.batch.itemId!==wanted.batch.itemId&&validBatch(x.batch,ITEM_REGISTRY)&&uint(x.maxQ)&&x.maxQ>0)
  .sort((a,b)=>a.batch.itemId<b.batch.itemId?-1:a.batch.itemId>b.batch.itemId?1:(a.batch.quality??"").localeCompare(b.batch.quality??"","en")||(a.batch.state??"").localeCompare(b.batch.state??"","en")).slice(0,8);
 for(const other of ranked){
  const limit=Math.min(other.maxQ,other.batch.q),maxBack=value(other.batch,limit,from);if(!maxBack)continue;
  const maxOut=largest(min,max,q=>value(wanted.batch,q,to)<=maxBack);if(!maxOut)continue;
  let ceiling=maxOut;
  // Limit repeats; if group capacities changed, try a smaller pair, never an unpaid/partial transfer.
  for(let tries=0;tries<4&&ceiling>=min;tries++){
   let q=ceiling,price=value(wanted.batch,q,to);if(!price)break;
   let lo=1,hi=limit;
   while(lo<hi){const mid=lo+Math.floor((hi-lo)/2);if(value(other.batch,mid,from)>=price)hi=mid;else lo=mid+1;}
   let got=value(other.batch,lo,from);
   // A discrete piece can overshoot the 25% barter band. Try the next smaller reciprocal part
   // and adjust the primary quantity to its attainable value, rather than inventing change.
   if(BigInt(got)*4n>BigInt(price)*5n&&lo>1){
    const lower=value(other.batch,lo-1,from),fit=largest(min,q,x=>value(wanted.batch,x,to)<=lower);
    if(fit){q=fit;lo--;price=value(wanted.batch,q,to);got=value(other.batch,lo,from);}
   }
   if(price&&got>=price&&BigInt(got)*4n<=BigInt(price)*5n){
    const back=slice(other.batch,lo),candidate=back&&make(q,back);
    if(candidate){const check=quoteOrder(c,candidate);if(check.ok)return commit(candidate);if(check.reason==="route"||check.reason==="access"||check.reason==="market")return check;}
   }
   ceiling=Math.floor(q/2);
  }
 }
 return money;
}
