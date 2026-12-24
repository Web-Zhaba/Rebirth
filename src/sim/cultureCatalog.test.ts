import { describe,it,expect } from "vitest";
import { BIOMES,type BiomeKey } from "../world/biomeCatalog";
import { ERA_IDS } from "./epochDefs";
import { CULTURE_IDS,STYLE_ROLES,ROLE_NAMES,resolveStyle,styleFromId,climateAt,cultureSummary,CLIMATE_NAMES } from "./cultureCatalog";
import { planLocalStyle,stampPaidStyle,isStyleStamp } from "./cultureStamp";
const site=(biomeKey:BiomeKey)=>({biomeKey,localEarth:true,available:["raw.logs","raw.stone","mat.planks","mat.brick"]});
const cases=[["taiga","cold"],["broadleaf","temperate"],["desert","dry-hot"],["rainforest","humid-hot"],["mountainMeadow","mountain-coast"]] as const;
describe("frozen local architecture v1",()=>{
 it("covers every canonical culture in five climates, every era and every role deterministically",()=>{
  expect(new Set(CULTURE_IDS).size).toBe(19);const ids=new Set<string>();
  for(const cultureId of CULTURE_IDS)for(const [biomeKey,climate] of cases)for(const eraId of ERA_IDS)for(const role of STYLE_ROLES){
    const c={cultureId,role,eraId,site:site(biomeKey)};const s=resolveStyle(c)!;
    expect(s.climate).toBe(climate);expect(s.id).toBe(resolveStyle(c)!.id);expect(styleFromId(s.id)?.token).toEqual(s.token);
    expect(s.materials.options.includes("mat.brick")).toBe(eraId>=3);ids.add(s.id);
  }
  expect(ids.size).toBe(19*5*5*8);expect(Object.values(ROLE_NAMES).every(n=>n.length===2&&n[0]!==n[1])).toBe(true);
 });
 it("refuses phantom material, allows labour on a verified earth site in every supported biome",()=>{
  for(const b of BIOMES){
   const c={cultureId:"culture.veche",role:"dwelling" as const,eraId:1 as const,site:{...site(b.key),available:["mat.brick","stock.fake"]}};
   const s=resolveStyle(c)!;expect(s.materialProfileId).toBe("earth");expect(s.materials.options).toEqual([]);
   expect(stampPaidStyle(s,"raw.logs")).toBeNull();expect(stampPaidStyle(s,"mat.brick")).toBeNull();
   expect(resolveStyle({...c,site:{...c.site,localEarth:false}})).toBeNull();
  }
 });
 it("freezes the paid material and preserves the building through accession, technology, reload",()=>{
  const town={ownerId:"faction.north",cultureId:"culture.veche",eraId:3 as const,lngLat:[44,56] as const};
  const plan=planLocalStyle(town,"dwelling",site("taiga"))!;
  const b={...stampPaidStyle(plan,"raw.stone")!};expect(plan.materialProfileId).toBe("brick");
  town.ownerId="faction.jade";const next={...town,eraId:5 as const};
  expect(planLocalStyle(next,"dwelling",site("taiga"))?.cultureId).toBe("culture.veche");
  const restored=JSON.parse(JSON.stringify(b));expect(isStyleStamp(restored)).toBe(true);
  expect(styleFromId(restored.styleId)).toMatchObject({cultureId:"culture.veche",materialProfileId:"stone",eraBand:3});
  expect(isStyleStamp({...restored,materialProfileId:"timber"})).toBe(false);
 });
 it("differentiates local grammars within broad cultures independently of ownership",()=>{
  for(const [key,a,b,ba,bb] of [
   ["east_ports",[135,35],[129,35],"broadleaf","broadleaf"],["solstice",[-72,-13],[-60,-3],"mountainMeadow","rainforest"],
   ["swahili",[39,-7],[36,-1],"savanna","mountainMeadow"],["two_coasts",[-99,19],[-70,18],"desert","rainforest"],
   ["pacific",[151,-34],[-178,-18],"broadleaf","rainforest"],
  ] as const){
    const c={cultureId:"culture."+key,eraId:3 as const,role:"civic" as const};
    const x=resolveStyle({...c,lngLat:a,site:site(ba)})!,y=resolveStyle({...c,lngLat:b,site:site(bb)})!;
    expect(x.regionVariantId).not.toBe(y.regionVariantId);expect(x.token.motif).not.toBe(y.token.motif);
  }
 });
 it("treats a breezy cool coast differently from a humid floodplain or snowy site",()=>{
  expect(climateAt({...site("broadleaf"),exposedCoast:true})).toBe("mountain-coast");
  expect(climateAt({...site("floodedForest"),exposedCoast:true})).toBe("humid-hot");
  expect(climateAt({...site("broadleaf"),elevationM:1800})).toBe("mountain-coast");
  expect(climateAt({...site("coldDesert")})).toBe("cold");
 });
 it("does not imply a surveyed material or site climate before founding",()=>{
  const snap=cultureSummary("culture.east_ports",[129,35]);expect(snap?.climate).toBeNull();expect(snap?.regionVariantId).toBeNull();
  const korean=cultureSummary("culture.east_ports",[129,35],"temperate")!;
  expect(korean.regionVariantId).toBe("peninsula");expect(korean.token.name[1]).toBe("Peninsula courtyard");
  expect(Object.keys(CLIMATE_NAMES)).toHaveLength(5);expect(cultureSummary("faction.north")).toBeNull();
 });
 it("rejects malformed or unknown IDs rather than applying a neighbour's palette",()=>{
  for(const id of [null,{},9,"__proto__","cs1/toString/local/cold/3/work/stone","cs1/north/local/cold/1/work/brick","cs1/east_ports/fake/cold/3/work/stone","cs1/north/local/cold/03/work/stone"])expect(styleFromId(id)).toBeNull();
 });
});
