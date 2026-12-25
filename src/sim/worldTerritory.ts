import type { LngLat, TerritoryCell, WorldState } from "./worldTypes";
import {isCanonLand,isEligibleLand,isLngLat} from "./canon/earth";
import {baseCodeAt,forgetGeometry,pointCode,territoryGeometry} from "./territoryGeometry";
import {gridXY} from "./canon/politicalTiles";
import { factionForNumber } from "./worldCanon";
export type AtlasKind="water"|"restricted"|"charter"|"sphere";
export interface Influence extends TerritoryCell {kind:AtlasKind}
export type Bounds=readonly [west:number,south:number,east:number,north:number];
const K=10; // legacy V5 cache key only; never used as ownership geometry.
export const cellIdAt=(p:LngLat)=>"c:"+gridXY(p,K).join(":");
export function influenceAt(p:LngLat,world?:WorldState):Influence{
 const cellId=isLngLat(p)?cellIdAt(p):"";
 if(!isCanonLand(p))return {cellId,ownerId:null,sphereId:null,contested:false,kind:"water"};
 if(!isEligibleLand(p))return {cellId,ownerId:null,sphereId:null,contested:false,kind:"restricted"};
 const code=world?pointCode(p,territoryGeometry(world)):baseCodeAt(p);
 const sphereId=factionForNumber(code&31),ownerId=code&64?sphereId:null;
 return {cellId,ownerId,sphereId,contested:!!(code&32),kind:sphereId?"sphere":"charter"};
}
// Save this small compatibility cache for older V5 readers, but it no longer assigns square territory.
// All ownership is derived from the exact city anchors plus the appropriate political bake.
export function recalculateAffectedCells(world:WorldState,_ids:readonly string[],_previous:readonly LngLat[]=[]):string[]{
 const next:Record<string,TerritoryCell>={};
 for(const n of Object.values(world.settlements).sort((a,b)=>a.id.localeCompare(b.id,"en"))){
   if(!n.ownerId)continue;
   const cellId=cellIdAt(n.lngLat);
   next[cellId]={cellId,ownerId:n.ownerId,sphereId:n.ownerId,contested:false};
 }
 const changed=[...new Set([...Object.keys(world.territory),...Object.keys(next)])].filter(k=>{
   const a=world.territory[k],b=next[k];return a?.ownerId!==b?.ownerId||a?.sphereId!==b?.sphereId||a?.contested!==b?.contested
 }).sort();
 for(const k of changed){if(next[k])world.territory[k]=next[k];else delete world.territory[k]}
 forgetGeometry(world);
 return changed;
}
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
