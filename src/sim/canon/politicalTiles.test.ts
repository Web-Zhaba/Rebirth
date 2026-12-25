import {describe,it,expect} from "vitest";
import {POLITY_HASH,polityKeys,polityTile,TILE_PIXELS,politicalCode} from "./politicalTiles";
import {CANON_NODES,CANON_FACTIONS} from "../worldCanon";
import {isCanonLand,distanceKm} from "./earth";
import {makeWorld,foundingPreview} from "../worldSeed";
import {influenceAt} from "../worldTerritory";

describe("Compact, reproducible political map",()=>{
 it("pins the bake digest, each existing anchor, every claimed tile's land and area",()=>{
   expect(POLITY_HASH).toBe("bb20e9367cf228b555298e9c5145870811683bac20dd6cf543cf64398be61771");
   for(const node of CANON_NODES)expect(politicalCode(node.lngLat)&31,node.id).toBe(CANON_FACTIONS.find(f=>f.id===node.ownerId)?.number);
   let area=0;const byRealm=new Map<number,number>();
   for(const key of polityKeys()){
     const tile=polityTile(key)!,lng0=key%360-180,lat0=90-Math.floor(key/360);
     for(let i=0;i<tile.length;i++){
       const id=tile[i]&31;if(!id)continue;
       const p=[lng0+(i%TILE_PIXELS+.5)/TILE_PIXELS,lat0-(Math.floor(i/TILE_PIXELS)+.5)/TILE_PIXELS] as const;
       if(!isCanonLand(p))throw Error("Claim in water: "+p);
       const cell=(111.195/TILE_PIXELS)**2*Math.cos(p[1]*Math.PI/180);
       area+=cell;byRealm.set(id,(byRealm.get(id)??0)+cell);
     }
   }
   expect(area).toBeGreaterThan(900_000);expect(area).toBeLessThan(1_200_000);
   expect(byRealm.size).toBe(19);expect(Math.max(...byRealm.values())).toBeLessThan(140_000);
 });
 it("leaves remote harsh climates and inland neutral land independent; worker accepts free charters of all factions",()=>{
   const world=makeWorld();
   for(const p of [[90,60],[120,63],[100,67],[-110,63],[20,25],[133,-25],[-60,-12],[9,46]] as const){
     expect(influenceAt(p,world).sphereId, String(p)).toBeNull();
   }
   const neutral=[90,60] as const;
   for(const f of CANON_FACTIONS)expect(foundingPreview(world,f.id,neutral)).toMatchObject({allowed:true});
   const claimed=[6.7,51.15] as const;
   expect(foundingPreview(world,"faction.masonry",claimed)).toMatchObject({allowed:true});
   expect(foundingPreview(world,"faction.nile",claimed)).toEqual({allowed:false,reason:"foreign-sphere"});
   expect(distanceKm(claimed,CANON_NODES.find(n=>n.id==="settlement.masonry.01")!.lngLat)).toBeLessThan(40);
 });
});
