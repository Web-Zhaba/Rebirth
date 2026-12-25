import type {LngLat} from "./worldTypes";
import {politicalAddress,politicalXY,polityKeys,polityTile,smoothCode,TILE_PIXELS,WORLD_TILES_X,WORLD_TILES_Y} from "./canon/politicalTiles";
import {claimCode,claimLists,eligible,type TerritoryGeometry} from "./territoryGeometry";

// Sparse GPU tile atlas: id/flags encoded as bytes, with a 360×180 RGBA index.
// R=1-based tile slot, G=first local claim, B=number of claims. A is reserved.
export const ATLAS_COLUMNS=32;
export const ATLAS_WIDTH=ATLAS_COLUMNS*TILE_PIXELS;
export function territoryRaster(geometry:TerritoryGeometry){
 const tiles=new Map(Array.from(polityKeys(geometry.legacy),key=>[key,polityTile(key,geometry.legacy)!.slice()]));
 const lists=claimLists(geometry);
 for(const key of lists.keys())if(!tiles.has(key))tiles.set(key,new Uint8Array(TILE_PIXELS*TILE_PIXELS));
 const index=new Uint16Array(WORLD_TILES_X*WORLD_TILES_Y*4),height=Math.max(1,Math.ceil(tiles.size/ATLAS_COLUMNS))*TILE_PIXELS;
 const pixels=new Uint8Array(ATLAS_WIDTH*height),claims:number[]=[];
 let i=0;
 for(const [key,tile] of tiles){
   // Share actual land and the pre-existing founding restrictions with the continuous circle shader.
   // Source mask pitch is 0.05°, aligned to each 5×5 block. The realm contour is smoother, but
   // no resulting claim can cross the physical domain.
   const lon=key%360-180,lat=90-Math.floor(key/360);
   for(let y=0;y<100;y+=5)for(let x=0;x<100;x+=5){
     if(!eligible([lon+(x+2.5)/100,lat-(y+2.5)/100]))continue;
     for(let dy=0;dy<5;dy++)for(let dx=0;dx<5;dx++)tile[(y+dy)*100+x+dx]|=128;
   }
   index[key*4]=i+1;
   const list=lists.get(key);
   if(list){index[key*4+1]=claims.length/4;index[key*4+2]=list.length;
     for(const c of list)claims.push(c.at[0],c.at[1],c.radius,c.code+(c.override?128:0)+(c.player?256:0)+(c.sponsorCode??c.code)*512+(c.legacyCore?16384:0))}
   const x=(i%ATLAS_COLUMNS)*TILE_PIXELS,y=Math.floor(i/ATLAS_COLUMNS)*TILE_PIXELS;
   for(let r=0;r<TILE_PIXELS;r++)pixels.set(tile.subarray(r*TILE_PIXELS,(r+1)*TILE_PIXELS),(y+r)*ATLAS_WIDTH+x);
   i++;
 }
 return {index,pixels,width:ATLAS_WIDTH,height,claims:new Float32Array(claims),lists,capitals:geometry.capitals};
}
function raw(map:ReturnType<typeof territoryRaster>,x:number,y:number){
 const [key,offset]=politicalAddress(x,y),i=map.index[key*4]-1;
 if(i<0)return 0;
 return map.pixels[(Math.floor(i/ATLAS_COLUMNS)*100+Math.floor(offset/100))*map.width+(i%ATLAS_COLUMNS)*100+offset%100];
}
export function sampleTerritory(map:ReturnType<typeof territoryRaster>,p:LngLat){
 const [key]=politicalAddress(...politicalXY(p));
 const land=(q:LngLat)=>!!(raw(map,...politicalXY(q))&128);
 if(!land(p))return 0;
 return claimCode(smoothCode(p,(x,y)=>raw(map,x,y)),p,map.lists.get(key)??[],land);
}
