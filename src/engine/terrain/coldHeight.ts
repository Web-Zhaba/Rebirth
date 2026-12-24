import { DEM_SIZE as S, PAGE_SIZE as P } from "../bake/terrarium";

// Lossless Terrarium core (metres at 1/256 m): most lowland tiles fit a 16-bit
// delta. Wide or non-Terrarium elevations stay float32, never quantized. The
// independently mutable border mirrors GPU neighbour patches. A cold query
// decodes four values, not the entire raster and never needs network/GPU readback.
export interface ColdHeightPage {
  base: number;
  core: Uint16Array<ArrayBuffer> | Float32Array<ArrayBuffer>;
  border: Float32Array<ArrayBuffer>;
}
function borderIndex(x:number,y:number):number {
  if(y===0)return x;
  if(y===P-1)return P+x;
  if(x===0)return 2*P+y-1;
  return 2*P+S+y-1;
}
export function packColdHeight(h:Float32Array,min:number,max:number):ColdHeightPage {
  let core:ColdHeightPage["core"]=new Uint16Array(S*S);
  let exact=Number.isFinite(min) && Number.isFinite(max) && (max-min)*256<=65535;
  if(exact)for(let y=1;y<=S&&exact;y++)for(let x=1;x<=S;x++){
    const v=h[y*P+x],n=(v-min)*256;
    if(n<0||n>65535||!Number.isInteger(n)){exact=false;break;}
    core[(y-1)*S+x-1]=n;
  }
  if(!exact){
    core=new Float32Array(S*S);
    for(let y=1;y<=S;y++)core.set(h.subarray(y*P+1,y*P+1+S),(y-1)*S);
  }
  const border=new Float32Array(2*P+2*S);
  border.set(h.subarray(0,P),0);
  border.set(h.subarray((P-1)*P,P*P),P);
  for(let y=1;y<=S;y++){
    border[borderIndex(0,y)]=h[y*P];
    border[borderIndex(P-1,y)]=h[y*P+P-1];
  }
  return {base:min,core,border};
}
function at(p:ColdHeightPage,x:number,y:number):number {
  if(x===0||y===0||x===P-1||y===P-1)return p.border[borderIndex(x,y)];
  const v=p.core[(y-1)*S+x-1];
  return p.core instanceof Uint16Array?p.base+v/256:v;
}
export function setColdBorder(p:ColdHeightPage,x:number,y:number,value:number):void {
  p.border[borderIndex(x,y)]=value;
}
export function sampleColdHeight(p:ColdHeightPage,u:number,v:number):number {
  const px=u*S+.5,py=v*S+.5;
  const x=Math.max(0,Math.min(P-2,Math.floor(px))),y=Math.max(0,Math.min(P-2,Math.floor(py)));
  const fx=Math.max(0,Math.min(1,px-x)),fy=Math.max(0,Math.min(1,py-y));
  return (at(p,x,y)*(1-fx)+at(p,x+1,y)*fx)*(1-fy)+(at(p,x,y+1)*(1-fx)+at(p,x+1,y+1)*fx)*fy;
}
export function unpackColdHeight(p:ColdHeightPage):Float32Array<ArrayBuffer> {
  const data=new Float32Array(P*P);
  for(let y=0;y<P;y++)for(let x=0;x<P;x++)data[y*P+x]=at(p,x,y);
  return data;
}
