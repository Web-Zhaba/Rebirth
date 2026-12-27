import {gridXY,politicalCode} from "./politicalTiles";
import packed from "./earth.v1.json";
import type { LngLat } from "../worldTypes";

// Both arrays are offline scanline runs. Decode once; binary-search longitude on its row.
const bytes = (s:string) => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
const view = (s:string) => new DataView(bytes(s).buffer);
const ends=view(packed.fineOffsets), edges=view(packed.fineEdges);
const rows=view(packed.coarseOffsets), runs=view(packed.coarseRuns);
export const CANON_HASH=packed.hash;
export const PADS:Readonly<Record<string,number[]>>=packed.pads;
export const COMMUNITY_PADS:Readonly<Record<string,number[]>>=packed.independent;
export function isLngLat(v:unknown):v is LngLat {
  return Array.isArray(v)&&v.length===2&&Number.isFinite(v[0])&&Math.abs(v[0])<=180&&Number.isFinite(v[1])&&Math.abs(v[1])<=90;
}
export function normalizedLng(x:number){return ((x+180)%360+360)%360-180;}
function scanCell(x:number,y:number,idx:DataView,data:DataView,stride:number) {
  let a=idx.getUint32(y*4,true);const start=a, end=idx.getUint32(y*4+4,true);let b=end;
  while(a<b){const m=(a+b)>>>1;if(data.getUint16(m*stride,true)<=x)a=m+1;else b=m;}
  return stride===2 ? (a-start)%2 : a<end ? data.getUint8(a*stride+2):0;
}
function scan(p:LngLat,k:number,idx:DataView,data:DataView,stride:number) {
  const [x,y]=gridXY(p,k);
  return scanCell(x,y,idx,data,stride);
}
export function isCanonLand(p:LngLat){return isLngLat(p)&&scan(p,packed.fine,ends,edges,2)===1;}
// Coarse 0.5° neighbourhood check (cell + 8 neighbours). Natural Earth 1:50m fine pixels (~5.5 km)
// swallow wide rivers, reservoirs, estuaries and narrow coasts; this rejects deep open ocean
// synchronously while leaving exact dry-land proof to the worker's OpenMapTiles + DEM survey.
export function isNearCanonLand(p:LngLat){
  if(!isLngLat(p))return false;
  const k=packed.coarse,w=360*k,h=180*k,[cx,cy]=gridXY(p,k);
  for(let dy=-1;dy<=1;dy++){
    const y=Math.max(0,Math.min(h-1,cy+dy));
    for(let dx=-1;dx<=1;dx++)if(scanCell((cx+dx+w)%w,y,rows,runs,3)>0)return true;
  }
  return false;
}
export function isEligibleLand(p:LngLat){return isLngLat(p)&&scan(p,packed.coarse,rows,runs,3)>1}
export function bakedCode(p:LngLat,legacy=false){
 if(!isEligibleLand(p))return 1;
 const code=politicalCode(p,legacy);
 return (code&31)+2|(code&32);
}
export function distanceKm(a:LngLat,b:LngLat) {
  const r=Math.PI/180, q=Math.sin((a[1]-b[1])*r/2)**2+Math.cos(a[1]*r)*Math.cos(b[1]*r)*Math.sin((a[0]-b[0])*r/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,q))));
}
export const compareId=(a:{id:string},b:{id:string})=>a.id<b.id?-1:a.id>b.id?1:0;
