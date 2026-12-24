import {displayProgress,partyLoad,type VisualJob} from "./caravanVisual";
import type {CartCargo} from "../../map/life";

type P=[number,number];
interface Index {cumulative:Float64Array;built:number}
export interface Party {c:VisualJob;kind:CartCargo;side:0|1;at:P;dir:P;walked:number;distance:number}
export const PARTY_CAP=4,INDEX_BUDGET=4096,PARTY_REACH=150;

// Immutable paths: use shipment IDs rather than snapshot object identity. At most 64 × 16,384
// doubles; construct incrementally even on loading a late-game save. No work at orbit zoom.
export class CaravanMotion {
  private indexes=new Map<string,Index>();
  clear(){this.indexes.clear();}
  nearby(jobs:readonly VisualJob[],minute:number,eye:P,budget=INDEX_BUDGET):Party[]{
    const live=new Set(jobs.map(c=>c.id)),near:Party[]=[];
    for(const id of this.indexes.keys())if(!live.has(id))this.indexes.delete(id);
    for(const c of jobs){
      const ps=c.path;
      if(ps.length<2||ps.length>16384)continue;
      let ix=this.indexes.get(c.id);
      if(!ix||ix.cumulative.length!==ps.length){if(budget<=0)continue;this.indexes.set(c.id,ix={cumulative:new Float64Array(ps.length),built:1});}
      const d=ix.cumulative;
      while(ix.built<ps.length&&budget>0){const i=ix.built++;d[i]=d[i-1]+Math.hypot(ps[i][0]-ps[i-1][0],ps[i][1]-ps[i-1][1]);budget--;}
      if(ix.built!==ps.length||!d.at(-1))continue;
      const t=displayProgress(c,minute);
      for(const side of [0,1] as const){
        const kind=partyLoad(c,side);if(!kind)continue;
        const q=(side?1-t:t)*d[d.length-1],sign=(side?-1:1)*(c.returning?-1:1);
        // First positive-length segment ending at or after q (skip duplicated endpoints).
        let lo=1,hi=ps.length-1;
        while(lo<hi){const mid=(lo+hi)>>1;if(d[mid]<q||(q===0&&d[mid]===0))lo=mid+1;else hi=mid;}
        const i=lo,span=d[i]-d[i-1];if(!(span>0))continue;
        const u=(q-d[i-1])/span,dx=ps[i][0]-ps[i-1][0],dy=ps[i][1]-ps[i-1][1];
        const at:P=[ps[i-1][0]+u*dx,ps[i-1][1]+u*dy],distance=Math.hypot(at[0]-eye[0],at[1]-eye[1]);
        if(distance>PARTY_REACH)continue;
        near.push({c,kind,side,at,dir:[dx/span*sign,dy/span*sign],walked:side?d[d.length-1]-q:q,distance});
      }
    }
    return near.sort((a,b)=>a.distance-b.distance).slice(0,PARTY_CAP);
  }
}