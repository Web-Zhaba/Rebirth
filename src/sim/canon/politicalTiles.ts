import packed from "./polities.v2.json";
import type {LngLat} from "../worldTypes";

// 1° chunks, each containing 100×100 political cells. Empty chunks are neutral.
// RLE bytes are the sole base authority; no online polygon inference.
export const POLITY_HASH=packed.hash;
export const TILE_PIXELS=100;
export const WORLD_TILES_X=360, WORLD_TILES_Y=180;
const runs=new Map((packed.tiles as [number,string][]).map(([k,s])=>[k,s]));
const decoded=new Map<number,Uint8Array<ArrayBuffer>>();
export const polityKeys=()=>runs.keys();
export function polityTile(key:number){
 const encoded=runs.get(key);if(!encoded)return undefined;
 let tile=decoded.get(key);
 if(!tile){
   const b=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
   tile=new Uint8Array(TILE_PIXELS*TILE_PIXELS);
   let pos=0;
   for(let i=0;i<b.length;i+=3){const end=pos+b[i]+(b[i+1]<<8);tile.fill(b[i+2],pos,end);pos=end}
   if(pos!==tile.length)throw Error("Invalid political tile");
   decoded.set(key,tile);
 }
 return tile;
}
// A decimal boundary such as 104.9 must resolve identically at each nested resolution.
export function gridXY(p:LngLat,k:number):[number,number]{
 return [Math.floor((p[0]+180)*k+1e-8)%(360*k),Math.max(0,Math.min(180*k-1,Math.floor((90-p[1])*k+1e-8)))];
}
export const politicalXY=(p:LngLat)=>gridXY(p,TILE_PIXELS);
export function politicalAddress(x:number,y:number):[number,number]{
 return [Math.floor(y/TILE_PIXELS)*WORLD_TILES_X+Math.floor(x/TILE_PIXELS),(y%TILE_PIXELS)*TILE_PIXELS+x%TILE_PIXELS];
}
export function politicalCode(p:LngLat){
 const [key,offset]=politicalAddress(...politicalXY(p));return polityTile(key)?.[offset]??0;
}
