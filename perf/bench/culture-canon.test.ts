// Run after C joins, or point REBIRTH_CANON_ROOT at its checkout. Uses no external network.
import {it,expect} from "vitest";
import {existsSync,readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import { BIOMES } from "../../src/world/biomeCatalog";
import {decodeBiomeMap,biomeAt} from "../../src/world/biomeMap";
import { CULTURE_IDS,resolveStyle } from "../../src/sim/cultureCatalog";
const dir=resolve(process.env.REBIRTH_CANON_ROOT??".","src/sim/canon");
it.runIf(existsSync(resolve(dir,"earth.v1.json")))("audits all canonical pads on the production biome map",async()=>{
 const atlas=await decodeBiomeMap(readFileSync("src/world/biomes.png"));
 const earth=JSON.parse(readFileSync(resolve(dir,"earth.v1.json"),"utf8")) as {hash:string;pads:Record<string,[number,number]>};
 const factions=JSON.parse(readFileSync(resolve(dir,"factions.v1.json"),"utf8")) as {key:string;capitalEra:1|2|3}[];
 expect(factions.map(f=>"culture."+f.key).sort()).toEqual([...CULTURE_IDS].sort());
 const rows=factions.flatMap(f=>[1,2,3].map(n=>{
   const id=f.key+".0"+n,p=earth.pads[id],biome=BIOMES[biomeAt(atlas,...p)-1];
   const s=biome&&resolveStyle({cultureId:"culture."+f.key,eraId:n===1?f.capitalEra:n===2?2:1,role:"dwelling",lngLat:p,site:{biomeKey:biome.key,localEarth:true,available:[]}});
   return {id,p,biome:biome?.key??null,style:s?.id??null};
 }));
 mkdirSync("dist/culture-qa",{recursive:true});writeFileSync("dist/culture-qa/canon-pads.json",JSON.stringify({hash:earth.hash,rows},null,2));
 expect(rows.length).toBe(57);expect(rows.filter(row=>!row.style)).toEqual([]);
});
