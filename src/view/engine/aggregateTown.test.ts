import {describe,it,expect} from "vitest";
import {aggregateTownLayout} from "./aggregateTown";
import {CANON_NODES} from "../../sim/worldCanon";
import {styleFromId} from "../../sim/cultureCatalog";
import type {WorldSceneMarker} from "../../sim/region";
import type {StyleSite} from "../../sim/cultureCatalog";
const site:StyleSite={biomeKey:"broadleaf",localEarth:true,available:["raw.logs","raw.stone"]};
const c=CANON_NODES.find(n=>n.population===5200)!;
const marker:WorldSceneMarker={id:c.id,name:[...c.name],lng:c.lngLat[0],lat:c.lngLat[1],population:c.population,eraId:c.eraId,cultureId:c.cultureId,mode:"aggregate"};
describe("aggregate settlement projection",()=>{
 it("shows a real building district for every resident, deterministic and culture-specific",()=>{
  const plan=aggregateTownLayout(marker,site,()=>100);
  expect(plan.homes).toBeGreaterThanOrEqual(650);expect(plan.homes).toBeLessThan(850);expect(plan.residentsRepresented).toBe(marker.population);
  expect(plan.roadSegments).toBeGreaterThan(80);
  expect(plan.items.filter(i=>i.style==="town").every(i=>styleFromId(i.styleId)?.cultureId===marker.cultureId)).toBe(true);
  expect(aggregateTownLayout(marker,site,()=>100)).toEqual(plan);
  expect(aggregateTownLayout({...marker,mode:"localRef"},site,()=>100).items).toEqual([]);
  const homes=plan.items.filter(i=>i.style==="town");
  const bounds=homes.map(b=>{const [a,c]=[b.ring[0],b.ring[2]],x=(a[0]+c[0])/2,y=(a[1]+c[1])/2;return {x,y,r:Math.hypot(x-a[0],y-a[1])};});
  for(let i=0;i<bounds.length;i++)for(let j=0;j<i;j++){
   const a=bounds[i],b=bounds[j];if(Math.hypot(a.x-b.x,a.y-b.y)<a.r+b.r-1e-5)throw Error("overlapping lots");
  }
 });
 it("does not leave an isolated road or lay wet/steep ground with houses",()=>{
  const land=(x:number,y:number)=>x>80&&x<155?null:10;
  const plan=aggregateTownLayout({...marker,population:300},site,land);
  expect(plan.homes).toBeGreaterThan(5);
  for(const item of plan.items)for(const p of item.ring)expect(land(...p)).not.toBeNull();
  const roads=plan.items.filter(i=>i.style==="road"),seen=new Set<string>();
  seen.add(roads[0].ring[0].join(":"));
  for(let i=0;i<roads.length;i++)for(const r of roads)if(r.ring.some(p=>seen.has(p.join(":"))))r.ring.forEach(p=>seen.add(p.join(":")));
  expect(roads.every(r=>r.ring.every(p=>seen.has(p.join(":"))))).toBe(true);
  expect(aggregateTownLayout(marker,site,()=>null).items).toEqual([]);
 });
});
