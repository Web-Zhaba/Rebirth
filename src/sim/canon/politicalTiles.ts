import packed from "./polities.v3.json";
import previous from "./polities.legacy.v3.json";
import type {LngLat} from "../worldTypes";
export const POLITY_HASH=packed.hash;
export const TILE_PIXELS=100;
export const WORLD_TILES_X=360, WORLD_TILES_Y=180;
const runs=[packed,previous].map(p=>new Map((p.tiles as [number,string][]).map(([k,s])=>[k,s])));
const decoded=[new Map<number,Uint8Array<ArrayBuffer>>(),new Map<number,Uint8Array<ArrayBuffer>>()];
export const polityKeys=(legacy=false)=>runs[+legacy].keys();
export function polityTile(key:number,legacy=false){
 const encoded=runs[+legacy].get(key);if(!encoded)return undefined;
 let tile=decoded[+legacy].get(key);
 if(!tile){
   const b=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
   tile=new Uint8Array(TILE_PIXELS*TILE_PIXELS);
   let pos=0;
   for(let i=0;i<b.length;i+=3){const end=pos+b[i]+(b[i+1]<<8);tile.fill(b[i+2],pos,end);pos=end}
   if(pos!==tile.length)throw Error("Invalid political tile");
   decoded[+legacy].set(key,tile);
 }
 return tile;
}
export function gridXY(p:LngLat,k:number):[number,number]{
 return [Math.floor((p[0]+180)*k+1e-8)%(360*k),Math.max(0,Math.min(180*k-1,Math.floor((90-p[1])*k+1e-8)))];
}
export const politicalXY=(p:LngLat)=>gridXY(p,TILE_PIXELS);
export function politicalAddress(x:number,y:number):[number,number]{
 x=(x%36000+36000)%36000;y=Math.max(0,Math.min(17999,y));
 return [Math.floor(y/TILE_PIXELS)*WORLD_TILES_X+Math.floor(x/TILE_PIXELS),(y%TILE_PIXELS)*TILE_PIXELS+x%TILE_PIXELS];
}
export function rawPoliticalCode(x:number,y:number,legacy=false){
 const [key,offset]=politicalAddress(x,y);return polityTile(key,legacy)?.[offset]??0;
}
// The ownership contour is the 0.5 iso-line of bilinear realm votes at tile centres.
// Only the discrete code changes, never an ambiguous RGB interpolation of two realms.
export function smoothCode(p:LngLat,raw:(x:number,y:number)=>number){
 const a=(p[0]+180)*100-.5,b=(90-p[1])*100-.5,x=Math.floor(a),y=Math.floor(b),u=a-x,v=b-y;
 const codes=[raw(x,y),raw(x+1,y),raw(x,y+1),raw(x+1,y+1)],weights=[(1-u)*(1-v),u*(1-v),(1-u)*v,u*v];
 let best=0,score=0;
 for(let i=0;i<4;i++){const id=codes[i]&31;let s=0;for(let j=0;j<4;j++)if((codes[j]&31)===id)s+=weights[j];
   if(s>score || s===score&&id<best){best=id;score=s}}
 if(score<.5)return 0;
 const center=raw(...politicalXY(p));
 return best|((center&31)===best?center&32:0);
}
export function politicalCode(p:LngLat,legacy=false){return smoothCode(p,(x,y)=>rawPoliticalCode(x,y,legacy))}
