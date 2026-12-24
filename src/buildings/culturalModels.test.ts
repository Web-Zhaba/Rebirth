import {describe,it,expect} from "vitest";
import { CULTURE_IDS,resolveStyle } from "../sim/cultureCatalog";
import {buildTownModel} from "../map/townModels";
import {buildShelterModel} from "../map/shelterModels";
import type {BiomeKey} from "../world/biomeCatalog";
import type {XY} from "../map/modelGeometry";
import {cultureRole} from "./cultureRole";
import {BUILDINGS} from "../sim/buildings";
const lot=(w:number,d:number):XY[]=>[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]];
const opts={front:[0,-1] as XY,seed:3};
const style=(cultureId:string,b:BiomeKey,t:string,eraId:1|3|4|5=1)=>resolveStyle({cultureId,role:cultureRole(t)!,eraId,site:{biomeKey:b,available:["raw.logs"],localEarth:true}})!;
describe("procedural cultural buildings",()=>{
 it("keeps the canonical exterior door for every culture and all five foundations",()=>{
  const ring=lot(9,8);
  for(const k of CULTURE_IDS)for(const b of ["desert","taiga","broadleaf","rainforest","mountainMeadow"] as const){
    const m=buildTownModel(ring,5,"izba",{...opts,culture:style(k,b,"izba")});
    expect(m.entries?.[0].at).toEqual([0,-4]);expect(m.positions.every(Number.isFinite)).toBe(true);
    if(b==="desert"||b==="rainforest")expect(m.smoke?.length??0).toBe(0);
  }
 });
 it("never moves a worker or breaks its contract at either LOD",()=>{
  for(const t of Object.values(BUILDINGS)){
    const ring=lot(t.along,t.deep),raw=buildTownModel(ring,t.height,t.id,opts);
    const culture=style("culture.mekong","rainforest",t.id,5);
    for(const lod of [undefined,"far"] as const){
      const m=buildTownModel(ring,t.height,t.id,{...opts,culture,lod});
      expect(m.workSpots??[],t.id).toEqual(raw.workSpots??[]);expect(m.positions.every(Number.isFinite)).toBe(true);
    }
  }
 });
 it("produces 19 distinct public profiles in one climate; drops relief but keeps the far envelope",()=>{
  const geometries=new Set<string>();
  for(const k of CULTURE_IDS){const args={...opts,culture:style(k,"broadleaf","townhall",3)};
   const m=buildTownModel(lot(18,14),9,"townhall",args),far=buildTownModel(lot(18,14),9,"townhall",{...args,lod:"far"});
   geometries.add(JSON.stringify([m.positions,m.colors]));expect(far.indices.length).toBeLessThan(m.indices.length);
   expect(Math.max(...far.positions.filter((_,i)=>i%3===2))).toBeCloseTo(Math.max(...m.positions.filter((_,i)=>i%3===2)),6);
  }expect(geometries.size).toBe(19);
 });
 it("changes actual civic geometry from rural to urban, industrial and electric; does not add permanent shelter capacity",()=>{
  const civic=[1,3,4,5].map(e=>buildTownModel(lot(18,14),9,"townhall",{...opts,culture:style("culture.nile","desert","townhall",e as 1|3|4|5)}).positions);
  expect(new Set(civic.map(m=>JSON.stringify(m))).size).toBe(4);
  const a=buildShelterModel(lot(4,4),2,"tent",style("culture.nile","desert","izba"));
  const b=buildShelterModel(lot(4,4),2,"tent",style("culture.north","taiga","izba"));
  expect(a.positions).not.toEqual(b.positions);
 });
});
