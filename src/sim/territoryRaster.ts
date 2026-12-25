import type {TerritoryCell,LngLat} from "./worldTypes";
import {bakedCode,isCanonLand} from "./canon/earth";
import {politicalAddress,politicalXY,polityKeys,polityTile,TILE_PIXELS,WORLD_TILES_X,WORLD_TILES_Y} from "./canon/politicalTiles";
import {CANON_FACTIONS} from "./worldCanon";

// Sparse GPU tile atlas: id/flags encoded as bytes, with a 360×180 1-based tile index.
// No continent-sized rectangle, and no political data for the ocean.
export const ATLAS_COLUMNS=32;
export const ATLAS_WIDTH=ATLAS_COLUMNS*TILE_PIXELS;
const numbers=new Map(CANON_FACTIONS.map(r=>[r.id,r.number]));
export function territoryRaster(cells:readonly TerritoryCell[]){
 const tiles=new Map(Array.from(polityKeys(),key=>[key,polityTile(key)!.slice()]));
 for(const c of cells){
   const [,x,y]=c.cellId.split(":").map(Number);
   if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=3600||y>=1800)continue;
   const [key]=politicalAddress(x*10,y*10);
   let tile=tiles.get(key);
   if(!tile){tile=new Uint8Array(TILE_PIXELS*TILE_PIXELS);tiles.set(key,tile)}
   const code=(numbers.get(c.ownerId??c.sphereId??"")??0)|(c.contested?32:0)|(c.ownerId?64:0);
   for(let dy=0;dy<10;dy++)for(let dx=0;dx<10;dx++){
     const px=x*10+dx,py=y*10+dy,p:LngLat=[(px+.5)/100-180,90-(py+.5)/100];
     // Same physical and sparse administration rules as influenceAt. Never paint water.
     if(!isCanonLand(p)||bakedCode(p)<=1)continue;
     tile[politicalAddress(px,py)[1]]=code;
   }
 }
 const index=new Uint16Array(WORLD_TILES_X*WORLD_TILES_Y),height=Math.max(1,Math.ceil(tiles.size/ATLAS_COLUMNS))*TILE_PIXELS;
 const pixels=new Uint8Array(ATLAS_WIDTH*height);
 let i=0;
 for(const [key,tile] of tiles){
   index[key]=i+1;
   const x=(i%ATLAS_COLUMNS)*TILE_PIXELS,y=Math.floor(i/ATLAS_COLUMNS)*TILE_PIXELS;
   for(let r=0;r<TILE_PIXELS;r++)pixels.set(tile.subarray(r*TILE_PIXELS,(r+1)*TILE_PIXELS),(y+r)*ATLAS_WIDTH+x);
   i++;
 }
 return {index,pixels,width:ATLAS_WIDTH,height};
}
export function sampleTerritory(map:ReturnType<typeof territoryRaster>,p:LngLat){
 const [key,offset]=politicalAddress(...politicalXY(p)),i=map.index[key]-1;
 if(i<0)return 0;
 const x=(i%ATLAS_COLUMNS)*TILE_PIXELS+(offset%TILE_PIXELS),y=Math.floor(i/ATLAS_COLUMNS)*TILE_PIXELS+Math.floor(offset/TILE_PIXELS);
 return map.pixels[y*map.width+x];
}
