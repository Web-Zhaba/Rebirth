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
function scan(p:LngLat,k:number,idx:DataView,data:DataView,stride:number) {
  const x=Math.floor((p[0]+180)*k)%(360*k), y=Math.min(180*k-1,Math.floor((90-p[1])*k));
  let a=idx.getUint32(y*4,true);const start=a, end=idx.getUint32(y*4+4,true);let b=end;
  while(a<b){const m=(a+b)>>>1;if(data.getUint16(m*stride,true)<=x)a=m+1;else b=m;}
  return stride===2 ? (a-start)%2 : a<end ? data.getUint8(a*stride+2):0;
}
export function isCanonLand(p:LngLat){return isLngLat(p)&&scan(p,packed.fine,ends,edges,2)===1;}
export function bakedCode(p:LngLat){return isLngLat(p)?scan(p,packed.coarse,rows,runs,3):0;}
// Expand the baked scanlines once, on demand, without millions of point queries.
export function canonRaster(){
 const width=3600,out=new Uint16Array(width*1800),row=new Uint16Array(width);
 for(let y=0;y<1800;y++){
   if(y%5===0){
     row.fill(0);const r=Math.floor(y/5);
     let x=0;for(let i=rows.getUint32(r*4,true);i<rows.getUint32(r*4+4,true);i++){
       const end=runs.getUint16(i*3,true)*5,code=runs.getUint8(i*3+2);
       row.fill(Math.max(0,(code&31)-2)|(code&32),x,end);x=end;
     }
   }
   const start=y*width;out.set(row,start);
   for(let dy=0;dy<2;dy++){
     const r=2*y+dy, a=ends.getUint32(r*4,true),b=ends.getUint32(r*4+4,true);
     for(let i=a;i<b;i+=2){
       const end=i+1<b?edges.getUint16((i+1)*2,true):width*2;
       for(let x=edges.getUint16(i*2,true);x<end;x++)out[start+(x>>1)]|=1<<(8+dy*2+(x&1));
     }
   }
 }
 return out;
}
export function distanceKm(a:LngLat,b:LngLat) {
  const r=Math.PI/180, q=Math.sin((a[1]-b[1])*r/2)**2+Math.cos(a[1]*r)*Math.cos(b[1]*r)*Math.sin((a[0]-b[0])*r/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,q))));
}
export const compareId=(a:{id:string},b:{id:string})=>a.id<b.id?-1:a.id>b.id?1:0;
