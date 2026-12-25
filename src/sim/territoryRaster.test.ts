import {describe,expect,it} from "vitest";
import {makeWorld} from "./worldSeed";
import {CANON_FACTIONS} from "./worldCanon";
import {influenceAt} from "./worldTerritory";
import {sampleTerritory,territoryRaster} from "./territoryRaster";
import type {LngLat} from "./worldTypes";

describe("Political surface and click share the M2 map",()=>{
 it("matches the authoritative point query across coastlines, contested regions, date line and administered cells",()=>{
   const world=makeWorld(), map=territoryRaster(Object.values(world.territory));
   const numbers=new Map(CANON_FACTIONS.map(r=>[r.id,r.number]));
   function check(p:LngLat){
     const c=influenceAt(p,world);
     const id=numbers.get(c.ownerId??c.sphereId??"")??0;
     const expected=id|(c.contested?32:0)|(c.ownerId?64:0);
     expect(sampleTerritory(map,p),String(p)).toBe(expected);
   }
   for(let i=0;i<8000;i++)check([((i*177.539)%360)-180,((i*73.6191)%180)-90]);
   for(const node of Object.values(world.settlements))check(node.lngLat);
   for(const lat of [-90,-70.025,0,66.125,90]){check([-180,lat]);check([180,lat]);}
   const [key,cell]=Object.entries(world.territory).find(([,c])=>c.ownerId)!;
   const now={...cell,ownerId:"faction.nile",sphereId:"faction.nile"};
   const modified=territoryRaster([now]),p=Object.values(world.settlements).find(n=>influenceAt(n.lngLat,world).cellId===key)!.lngLat;
   expect(sampleTerritory(modified,p)&31).toBe(numbers.get("faction.nile"));
 });
});
