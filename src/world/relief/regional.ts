import packed from "./regionalPayload";
import { lngLatToTile, metersPerPixel } from "../mercator";

export const REGION_Z = 14, RX = 8540, RY = 5829, SIDE = 2, STEPS = 128, STRIDE = 259;
export const REGION_PAGES = packed.length ? 4 : 0;
export const REGION_MESH_Z = 16;
let samples: Uint16Array | undefined;
export function decodeRegion(s: string): Uint16Array {
  const b = atob(s);
  if (b.length !== STRIDE * STRIDE * 2) throw Error("Incomplete swiss-pilot height data: open the standard edition.");
  const a = new Uint16Array(STRIDE * STRIDE);
  let hash = 0x811c9dc5;
  for (let i=0;i<b.length;i++){ hash = Math.imul(hash ^ b.charCodeAt(i), 0x01000193); if(!(i&1))a[i>>1]=b.charCodeAt(i)|(b.charCodeAt(i+1)<<8); }
  if ((hash>>>0)!==PAYLOAD_CHECK) throw Error("Invalid swiss-pilot height data: open the standard edition.");
  return a;
}
const PAYLOAD_CHECK = 2729983870; // Immutable pilot v1. A changed pack requires a new save namespace.
export function regionSamples(): Uint16Array { return samples ??= decodeRegion(packed); }
export function coversTile(z:number,x:number,y:number):boolean {
  if(!REGION_PAGES)return false;
  const scale=2**(REGION_Z-z);
  return x*scale<RX+SIDE && (x+1)*scale>RX && y*scale<RY+SIDE && (y+1)*scale>RY;
}
// x/y in canonical lattice steps from the NW corner; -1/+1 halo for page gradients.
export function gridValue(x:number,y:number):number {
  const xi=Math.max(-1,Math.min(256,Math.floor(x))),yi=Math.max(-1,Math.min(256,Math.floor(y)));
  const fx=Math.max(0,Math.min(1,x-xi)),fy=Math.max(0,Math.min(1,y-yi));
  const q=regionSamples(),i=(yi+1)*STRIDE+xi+1;
  const a=q[i],b=q[i+1],c=q[i+STRIDE],d=q[i+STRIDE+1];
  return (fx+fy<=1?a+(b-a)*fx+(c-a)*fy:d+(c-d)*(1-fx)+(b-d)*(1-fy))*.1;
}
export function localGrid(lng:number,lat:number): [number,number] | null {
  if(!REGION_PAGES || lng<7.64 || lng>7.72 || lat<45.94 || lat>46.02)return null;
  const f=lngLatToTile(lng,lat,REGION_Z),x=(f.x-RX)*STEPS,y=(f.y-RY)*STEPS;
  return x>=0 && y>=0 && x<256 && y<256?[x,y]:null;
}
export function regionalSample(lng:number,lat:number) {
  const xy=localGrid(lng,lat); if(!xy)return null;
  const [x,y]=xy,i=Math.floor(x),j=Math.floor(y),t=(j+1)*STRIDE+i+1,q=regionSamples();
  const a=q[t],b=q[t+1],c=q[t+STRIDE],d=q[t+STRIDE+1];
  const metric=metersPerPixel(lat,REGION_Z)*2;
  const first=(x-i)+(y-j)<=1;
  const elevation=gridValue(x,y);
  // WGS84 radii of curvature at this height, matching the engine's ECEF metre.
  const e2=.0066943799901413165,r=Math.sqrt(1-e2*Math.sin(lat*Math.PI/180)**2),h=elevation/6378137;
  const east=metric*(1/r+h),south=metric*((1-e2)/r**3+h);
  return {elevation,slope:Math.atan(Math.hypot((first?b-a:d-c)*.1/east,(first?c-a:d-b)*.1/south))*180/Math.PI};
}
