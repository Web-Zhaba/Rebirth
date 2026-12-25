import type {TerritoryCell,LngLat} from "./worldTypes";
import {canonRaster, bakedCode} from "./canon/earth";
import {CANON_FACTIONS} from "./worldCanon";

// One texel per 0.1° administrative cell. Bits 8–11 preserve its four independent 0.05° land samples.
// Low five bits are a realm number, 32 = disputed, 64 = administered. No world ownership is inferred.
export const TERRITORY_WIDTH=3600, TERRITORY_HEIGHT=1800;
const numbers=new Map(CANON_FACTIONS.map(r=>[r.id,r.number]));
export function territoryRaster(cells:readonly TerritoryCell[]){
 const map=canonRaster();
 for(const c of cells){
   const [,x,y]=c.cellId.split(":").map(Number), i=y*TERRITORY_WIDTH+x;
   const code=bakedCode([(x+.5)/10-180,90-(y+.5)/10]);
   if(code<=1)continue;
   const n=numbers.get(c.ownerId??c.sphereId??"")??0;
   map[i]=(map[i]&0xf00)|n|(c.contested?32:0)|(c.ownerId?64:0);
 }
 return map;
}
export function sampleTerritory(map:Uint16Array,p:LngLat){
 const x=Math.floor((p[0]+180)*20)%7200,y=Math.min(3599,Math.floor((90-p[1])*20));
 const v=map[(y>>1)*3600+(x>>1)],bit=8+(x%2)+(y%2)*2;
 return v&(1<<bit)?v&127:0;
}
