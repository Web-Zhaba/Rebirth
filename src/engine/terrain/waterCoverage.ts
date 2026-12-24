// Exact CPU copy of the visual water mask for collision, picking and wildlife. Most drape
// pages are uniform or have just a handful of shore crossings per row. Do not silently drop
// a still-visible fine mask in favour of an unrelated mask from a much coarser ancestor.
export type WaterCoverage = number | Uint8Array | { ends: Uint16Array; values: Uint8Array };

export function encodeWater(rgba: Uint8Array): WaterCoverage {
  const size = rgba.length / 4;
  let runs = 1;
  for (let i=7;i<rgba.length;i+=4) if (rgba[i] !== rgba[i-4]) runs++;
  if (runs===1) return rgba[3];
  if (runs*3 >= size) {
    const data=new Uint8Array(size);
    for(let i=0;i<size;i++) data[i]=rgba[4*i+3];
    return data;
  }
  const ends=new Uint16Array(runs), values=new Uint8Array(runs);
  let r=0;
  for(let i=0;i<size;i++) {
    const v=rgba[4*i+3];
    if(i===size-1 || v!==rgba[4*i+7]) { ends[r]=i;values[r++]=v; }
  }
  return {ends,values};
}

export function readWater(mask:WaterCoverage, i:number):number {
  if(typeof mask==="number") return mask;
  if(mask instanceof Uint8Array) return mask[i];
  let lo=0, hi=mask.ends.length-1;
  while(lo<hi) {const mid=(lo+hi)>>>1;if(i>mask.ends[mid]) lo=mid+1; else hi=mid;}
  return mask.values[lo];
}
