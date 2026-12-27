import {describe,it,expect} from "vitest";
import { ARCH_STYLE_IDS,CULTURE_IDS,resolveStyle } from "../sim/cultureCatalog";
import {buildTownModel} from "../map/townModels";
import {buildShelterModel} from "../map/shelterModels";
import type {BiomeKey} from "../world/biomeCatalog";
import type {XY} from "../map/modelGeometry";
import {cultureRole} from "./cultureRole";
import {MODELS} from "./models";
import {BUILDINGS} from "../sim/buildings";
import {auditModelConnectivity} from "../map/meshAudit";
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
 it("gives the 9 curated architectural traditions distinct 3D silhouettes across dwellings, wells and shelters",()=>{
  expect(ARCH_STYLE_IDS).toHaveLength(9);
  for(const id of ARCH_STYLE_IDS)expect(CULTURE_IDS).toContain(id);
  const izbas=new Set<string>(),wells=new Set<string>(),shelters=new Set<string>();
  for(const id of ARCH_STYLE_IDS){
    const izba=buildTownModel(lot(9,8),5,"izba",{...opts,culture:style(id,"broadleaf","izba")});
    const far=buildTownModel(lot(9,8),5,"izba",{...opts,culture:style(id,"broadleaf","izba"),lod:"far"});
    const well=buildTownModel(lot(4,4),3,"well",{...opts,culture:style(id,"broadleaf","well")});
    const shelter=buildShelterModel(lot(4,4),2,"tent",style(id,"broadleaf","izba"));
    expect(far.indices.length,id).toBeLessThan(izba.indices.length);
    expect(Math.max(...far.positions.filter((_,i)=>i%3===2)),id).toBeCloseTo(Math.max(...izba.positions.filter((_,i)=>i%3===2)),5);
    izbas.add(JSON.stringify(izba.positions));
    wells.add(JSON.stringify(well.positions));
    shelters.add(JSON.stringify(shelter.positions));
  }
  expect(izbas.size).toBe(9);
  expect(wells.size).toBe(9);
  expect(shelters.size).toBe(9);
 });
 it("fits every style cleanly onto complex real-world foundations (L, U, T, trapezoid, hexagon, rotated)",()=>{
  const shapes: Record<string,XY[]> = {
    L: [[-7,-6],[7,-6],[7,-1],[0,-1],[0,6],[-7,6]],
    U: [[-8,-6],[8,-6],[8,6],[3,6],[3,0],[-3,0],[-3,6],[-8,6]],
    T: [[-8,-6],[8,-6],[8,-1],[3,-1],[3,6],[-3,6],[-3,-1],[-8,-1]],
    trapezoid: [[-6,-5],[7,-4],[5,5],[-7,4]],
    hexagon: Array.from({length:6},(_,k):XY=>[Math.cos(k*Math.PI/3)*7,Math.sin(k*Math.PI/3)*6]),
    narrow: [[-10,-2.6],[10,-2.6],[10,2.6],[-10,2.6]],
  };
  const turn=(ring:XY[],a:number):XY[]=>ring.map(([x,y])=>[x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a)]);
  for(const id of ARCH_STYLE_IDS){
    for(const [name,ring] of Object.entries(shapes)){
      const s=style(id,"broadleaf","izba",3);
      const m=buildTownModel(ring,6,"izba",{front:[0,-1],seed:7,culture:s});
      const far=buildTownModel(ring,6,"izba",{front:[0,-1],seed:7,culture:s,lod:"far"});
      expect(m.positions.length,`${id}/${name}`).toBeGreaterThan(0);
      expect(m.positions.every(Number.isFinite),`${id}/${name} finite`).toBe(true);
      expect(m.normals.every(Number.isFinite),`${id}/${name} normals`).toBe(true);
      expect(m.indices.every(idx=>idx>=0&&idx<m.positions.length/3),`${id}/${name} indices`).toBe(true);
      expect(far.indices.length,`${id}/${name} far`).toBeLessThanOrEqual(m.indices.length);
      expect(Math.max(...far.positions.filter((_,i)=>i%3===2)),`${id}/${name} maxZ`).toBeCloseTo(Math.max(...m.positions.filter((_,i)=>i%3===2)),5);
      // Every vertex stays within a sane bounding envelope around the foundation (no runaway offsets).
      const xs=ring.map(p=>p[0]),ys=ring.map(p=>p[1]);
      const x0=Math.min(...xs)-3.5,x1=Math.max(...xs)+3.5,y0=Math.min(...ys)-3.5,y1=Math.max(...ys)+3.5;
      for(let i=0;i<m.positions.length;i+=3){
        expect(m.positions[i],`${id}/${name} x`).toBeGreaterThanOrEqual(x0);
        expect(m.positions[i],`${id}/${name} x`).toBeLessThanOrEqual(x1);
        expect(m.positions[i+1],`${id}/${name} y`).toBeGreaterThanOrEqual(y0);
        expect(m.positions[i+1],`${id}/${name} y`).toBeLessThanOrEqual(y1);
      }
    }
    const rot=turn(shapes.L,0.65);
    const rm=buildTownModel(rot,6,"townhall",{front:[Math.sin(0.65),-Math.cos(0.65)],seed:7,culture:style(id,"broadleaf","townhall",3)});
    expect(rm.positions.every(Number.isFinite),`${id}/rotL`).toBe(true);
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
 it("gives all 33 player-buildable templates 9 distinct, connected, LOD-consistent cultural models",()=>{
  const templates=Object.keys(MODELS).filter(id=>MODELS[id as keyof typeof MODELS]!==null);
  expect(templates).toHaveLength(33);
  const floats:string[]=[];
  const maxZOf=(pos:number[])=>{let z=-Infinity;for(let i=2;i<pos.length;i+=3)if(pos[i]>z)z=pos[i];return z;};
  for(const id of templates){
    const t=BUILDINGS[id];
    const ring=lot(t.along,t.deep);
    const raw=buildTownModel(ring,t.height,id,opts);
    const seen=new Set<string>();
    for(const cid of ARCH_STYLE_IDS){
      const s=style(cid,"broadleaf",id);
      const m=buildTownModel(ring,t.height,id,{...opts,culture:s});
      const far=buildTownModel(ring,t.height,id,{...opts,culture:s,lod:"far"});
      const tag=`${id}/${cid}`;
      expect(m.positions.length,tag).toBeGreaterThan(0);
      expect(m.positions.every(Number.isFinite),`${tag} pos`).toBe(true);
      expect(m.normals.every(Number.isFinite),`${tag} norm`).toBe(true);
      const nv=m.positions.length/3;
      expect(m.indices.every(idx=>idx>=0&&idx<nv),`${tag} idx`).toBe(true);
      expect(m.workSpots??[],`${tag} workSpots`).toEqual(raw.workSpots??[]);
      expect(far.indices.length,`${tag} far idx`).toBeLessThanOrEqual(m.indices.length);
      expect(Math.abs(maxZOf(far.positions)-maxZOf(m.positions)),`${tag} far maxZ`).toBeLessThanOrEqual(0.05);
      seen.add(JSON.stringify(m.positions));
      for(const c of auditModelConnectivity(m).floating){
        floats.push(`${tag}: tris=${c.triCount} z=[${c.min[2].toFixed(2)},${c.max[2].toFixed(2)}]`);
      }
    }
    expect(seen.size,`${id} distinct silhouettes`).toBe(9);
  }
  expect(floats).toEqual([]);
 });
 it("keeps izba, izba5, townhall and chapel connected and valid on an L foundation across all 9 styles",()=>{
  const L:XY[]=[[-7,-6],[7,-6],[7,-1],[0,-1],[0,6],[-7,6]];
  const maxZOf=(pos:number[])=>{let z=-Infinity;for(let i=2;i<pos.length;i+=3)if(pos[i]>z)z=pos[i];return z;};
  const floats:string[]=[];
  for(const id of ["izba","izba5","townhall","chapel"] as const){
    const h=BUILDINGS[id].height;
    for(const cid of ARCH_STYLE_IDS){
      const s=style(cid,"broadleaf",id,3);
      const m=buildTownModel(L,h,id,{front:[0,-1],seed:7,culture:s});
      const far=buildTownModel(L,h,id,{front:[0,-1],seed:7,culture:s,lod:"far"});
      const tag=`${id}/${cid}/L`;
      expect(m.positions.every(Number.isFinite),`${tag} pos`).toBe(true);
      expect(m.normals.every(Number.isFinite),`${tag} norm`).toBe(true);
      const nv=m.positions.length/3;
      expect(m.indices.every(idx=>idx>=0&&idx<nv),`${tag} idx`).toBe(true);
      expect(far.indices.length,`${tag} far idx`).toBeLessThanOrEqual(m.indices.length);
      expect(Math.abs(maxZOf(far.positions)-maxZOf(m.positions)),`${tag} far maxZ`).toBeLessThanOrEqual(0.05);
      for(const c of auditModelConnectivity(m).floating){
        floats.push(`${tag}: tris=${c.triCount} z=[${c.min[2].toFixed(2)},${c.max[2].toFixed(2)}]`);
      }
    }
  }
  expect(floats).toEqual([]);
 });
});
