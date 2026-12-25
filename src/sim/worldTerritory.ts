import type { LngLat, TerritoryCell, WorldState } from "./worldTypes";
import { bakedCode, distanceKm, isCanonLand, isLngLat, normalizedLng, compareId } from "./canon/earth";
import {gridXY} from "./canon/politicalTiles";
import { factionForNumber } from "./worldCanon";
export type AtlasKind="water"|"restricted"|"charter"|"sphere";
export interface Influence extends TerritoryCell {kind:AtlasKind}
export type Bounds=readonly [west:number,south:number,east:number,north:number];
const K=10; // sparse 0.1° administrative cells; base political tiles are baked separately at 0.01°.
export const cellIdAt=(p:LngLat)=>"c:"+gridXY(p,K).join(":");
function centerOf(id:string):LngLat{
  const [,x,y]=id.split(":").map(Number);return [-180+(x+.5)/K,90-(y+.5)/K];
}
function baseInfluence(p:LngLat):Influence{
  const land=isCanonLand(p), v=land?bakedCode(p):0, num=(v&31)-2;
  const sphereId=factionForNumber(num);
  return {cellId:isLngLat(p)?cellIdAt(p):"",ownerId:null,sphereId,contested:!!(v&32),
    kind:!land?"water":v<=1?"restricted":sphereId?"sphere":"charter"};
}
export function influenceAt(p:LngLat,world?:WorldState):Influence {
  const b=baseInfluence(p);if(b.kind==="water"||b.kind==="restricted")return b;
  const o=world?.territory[b.cellId];return o?{...b,...o,kind:o.sphereId?"sphere":"charter"}:b;
}
function around(p:LngLat):string[]{
  const [lng,lat]=centerOf(cellIdAt(p)), ids:string[]=[];
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    const q:LngLat=[normalizedLng(lng+dx/K),lat+dy/K];if(isLngLat(q))ids.push(cellIdAt(q));
  }return ids;
}
// Only the home cell is administered. The eight adjacent cells can change influence, never ownership.
// Use current and former locations when deleting/relocating a settlement; only changed cells are persisted.
export function recalculateAffectedCells(world:WorldState,changedNodeIds:readonly string[],previous:readonly LngLat[]=[]):string[]{
  const points=[...previous,...changedNodeIds.flatMap(id=>world.settlements[id]?[world.settlements[id].lngLat]:[])];
  const keys=new Set(points.flatMap(around)), nodes=Object.values(world.settlements).sort(compareId);
  const local=new Map<string,typeof nodes>();
  for(const n of nodes){if(!n.ownerId)continue;for(const k of around(n.lngLat))if(keys.has(k)){const list=local.get(k)??[];list.push(n);local.set(k,list);}}
  const changed:string[]=[];
  for(const key of [...keys].sort()){
    const center=centerOf(key), candidates=local.get(key)??[], home=candidates.filter(n=>cellIdAt(n.lngLat)===key);
    // A coastal cell's centre can be water while its legal settlement is on a verified dry pad.
    const ref=home[0]?.lngLat??center, b=baseInfluence(ref);
    let next:TerritoryCell|undefined;
    if(candidates.length&&b.kind!=="water"&&b.kind!=="restricted"){
      const supported=candidates.filter(n=>cellIdAt(n.lngLat)===key||[.25,.5,.75,1].every(t=>
        isCanonLand([normalizedLng(n.lngLat[0]+t*normalizedLng(ref[0]-n.lngLat[0])),n.lngLat[1]+t*(ref[1]-n.lngLat[1])])));
      supported.sort((a,c)=>distanceKm(ref,a.lngLat)-distanceKm(ref,c.lngLat)||compareId(a,c));
      const sponsor=home[0]?.ownerId??supported[0]?.ownerId??b.sphereId, owner=home[0]?.ownerId??null;
      const disputed=b.contested||supported.some(n=>n.ownerId!==sponsor);
      if(owner||sponsor!==b.sphereId||disputed!==b.contested)next={cellId:key,ownerId:owner,sphereId:sponsor,contested:disputed};
    }
    const old=world.territory[key];
    if(old?.ownerId===next?.ownerId&&old?.sphereId===next?.sphereId&&old?.contested===next?.contested)continue;
    if(next)world.territory[key]=next;else delete world.territory[key];changed.push(key);
  }return changed;
}
// Territory is a derived sparse cache, not a second map persisted independently of settlements.
// Rebuild at load so saves made under the old continental map retain every town's actual owner.
export function refreshTerritory(world:WorldState){
 const refreshed={...world,territory:{}};
 recalculateAffectedCells(refreshed,Object.keys(refreshed.settlements));
 return refreshed;
}
export interface AtlasTile extends Influence {bounds:Bounds;center:LngLat}
// Land-only tile samples, not legal polygons. A clipped viewport crossing the date line is two ranges.
// Pick by exact position with influenceAt; these bounded LOD tiles are display-only.
export function cellsInBounds(bounds:Bounds,lod=0,world?:WorldState):AtlasTile[]{
  const [w,s,e,n]=bounds;
  if(![...bounds,lod].every(Number.isFinite)||w< -180||w>180||e< -180||e>180||s< -90||n>90||s>=n||w===e)return [];
  const spans=w<e?[[w,e]]:[[w,180],[-180,e]];
  const widths=spans.reduce((a,[l,r])=>a+r-l,0);
  let step=[4,2,1,.5,.25,.1,.05][Math.max(0,Math.min(6,Math.floor(lod)))];
  while((widths/step+2)*(Math.ceil((n-s)/step)+1)>18000)step*=2;
  const out:AtlasTile[]=[];
  for(const [l,r] of spans){
    const fromX=Math.max(0,Math.floor((l+180)/step)), endX=Math.ceil((r+180)/step);
    const fromY=Math.max(0,Math.floor((s+90)/step)),endY=Math.ceil((n+90)/step);
    for(let y=fromY;y<endY;y++)for(let x=fromX;x<endX;x++){
      const left=Math.max(l,-180+x*step),right=Math.min(r,-180+(x+1)*step);
      const bottom=Math.max(s,-90+y*step),top=Math.min(n,-90+(y+1)*step);
      if(right<=left||top<=bottom)continue;
      const center:LngLat=[(left+right)/2,(bottom+top)/2], cell=influenceAt(center,world);
      if(cell.kind!=="water")out.push({...cell,center,bounds:[left,bottom,right,top]});
    }
  }return out;
}
