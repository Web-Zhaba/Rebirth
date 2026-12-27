import { geoCultureFor } from "./cultureCatalog";
import { CANON_NODES, LEGACY_CANON_NODES, INDEPENDENT_NODES, usesLegacyCityPads, type CanonNode } from "./worldCanon";
import { distanceKm, isNearCanonLand, normalizedLng } from "./canon/earth";
import { makeFrame } from "../world/frame";
import type { LngLat, WorldState, WorldSettlement } from "./worldTypes";

const PREFIX="community.regional.";
export const MIN_REGIONAL_COMMUNITIES=5;
export const MAX_REGIONAL_COMMUNITIES=7;
export const regionalCommunityId=(id:string)=>/^community\.regional\.(0[1-9]|1[0-2])$/.test(id);

/** Deterministic per-anchor count in [MIN, MAX], independent of clock, reload order or worker RNG. */
export function regionalCommunityTarget(home:LngLat):number{
 const hash=(Math.abs(Math.sin(home[0]*127.1+home[1]*311.7))*43758.5453123)%1;
 return MIN_REGIONAL_COMMUNITIES+Math.floor(hash*(MAX_REGIONAL_COMMUNITIES-MIN_REGIONAL_COMMUNITIES+1));
}

const names=[
 ["Берёзовая Слобода","Birch Borough"],["Новая Переправа","New Crossing"],["Вольные Холмы","Free Hills"],
 ["Тихая Долина","Quiet Vale"],["Старая Межа","Old Boundary"],["Речной Двор","Riverstead"],
 ["Новый Посад","New Borough"],["Дальний Ключ","Far Spring"],["Лесная Слобода","Woodland Borough"],
 ["Каменный Лог","Stone Hollow"],["Рассвет","Dawnstead"],["Заречье","Riverside"],
] as const;
// Mix of small villages (деревеньки) and larger rural villages (сёла) within each ring.
const populations=[180,280,210,360,240,160,320,420,220,300,190,390] as const;
/** Immutable candidates derive from the player's actual anchor, not the clock,
 * camera, reload order or worker RNG. Only worker-surveyed rows enter the world. */
const cache=new Map<string,CanonNode[]>();
export function regionalCommunityCandidates(home:LngLat,legacy=false):CanonNode[]{
 const cities=legacy?LEGACY_CANON_NODES:CANON_NODES,fixed=[...cities,...INDEPENDENT_NODES];
 const cacheKey=Number(legacy)+":"+home.join(":");const cached=cache.get(cacheKey);if(cached)return cached;
 const tf=makeFrame(home[1],home[0]);
 const phase=(Math.abs(Math.sin(home[0]*12.9898+home[1]*78.233))*43758.5453)%1;
 const result=names.flatMap((name,i)=>{
  const d=8000+Math.floor(i/4)*9000, a=(phase+i*.381966)*Math.PI*2;
  const p=tf.toLngLat(Math.cos(a)*d,Math.sin(a)*d);
  const lngLat:LngLat=[Number(normalizedLng(p[0]).toFixed(7)),Number(p[1].toFixed(7))];
  if(Math.abs(p[1])>=85||!isNearCanonLand(lngLat)||fixed.some(n=>distanceKm(n.lngLat,lngLat)<4))return [];
  return [{id:PREFIX+String(i+1).padStart(2,"0"),name,ownerId:null,cultureId:geoCultureFor(lngLat),lngLat,eraId:2,population:populations[i],role:"independent"} satisfies CanonNode];
 });
 if(cache.size>=8)cache.delete(cache.keys().next().value!);cache.set(cacheKey,result);return result;
}
export function regionalCommunityNodes(w:WorldState):CanonNode[]{
 const home=w.settlements[w.playerSettlementId];
 return home?regionalCommunityCandidates(home.lngLat,usesLegacyCityPads(w)):[];
}
export function validRegionalCommunity(w:WorldState,n:WorldSettlement):boolean{
 const c=regionalCommunityNodes(w).find(c=>c.id===n.id);
 return !!c&&c.cultureId===n.cultureId&&c.lngLat.every((a,i)=>a===n.lngLat[i])&&
   Object.values(w.settlements).every(o=>o.id===n.id||distanceKm(o.lngLat,n.lngLat)>=3);
}
/** Stage geography only. Acceptance equips exactly these new communities once;
 * never mutates an existing community or creates a new copy of its stock. */
export function stageRegionalCommunities<T extends WorldState>(w:T,ids:readonly string[]):T{
 const home=w.settlements[w.playerSettlementId];
 if(!home)return w;
 const candidates=regionalCommunityNodes(w);
 const settlers={...w.settlements};
 let left=regionalCommunityTarget(home.lngLat)-Object.keys(settlers).filter(regionalCommunityId).length;
 for(const id of ids){
  const c=candidates.find(c=>c.id===id);
  if(!c||Object.hasOwn(settlers,id)||left<=0||Object.values(settlers).some(n=>distanceKm(n.lngLat,c.lngLat)<3))continue;
  const {cultureId,lngLat,population,eraId}=c;
  settlers[id]={id,ownerId:null,cultureId,lngLat:[...lngLat],population,eraId,mode:"aggregate",batches:[]};
  left--;
 }
 return Object.keys(settlers).length===Object.keys(w.settlements).length?w:{...w,settlements:settlers};
}
