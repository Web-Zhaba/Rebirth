import {describe,expect,it} from "vitest";
import {CANON_FACTIONS,CANON_NODES,LEGACY_CANON_NODES,INDEPENDENT_NODES,cityNodesFor,usesLegacyCityPads,validCityPads} from "./worldCanon";
import {applyFoundingGeography,canonicalRegion,includeIndependentCommunities,makeWorld,validWorldIdentities} from "./worldSeed";
import {distanceKm,isCanonLand,bakedCode} from "./canon/earth";
import {regionalCommunityCandidates,regionalCommunityNodes,stageRegionalCommunities} from "./regionalCommunities";
import {CANON_VERSION} from "./worldTypes";
import {canonicalCorridorCandidates} from "./canonRegionSurvey";
import {VERIFIED_MAPPED_AGGREGATE_PROOFS,availableMappedAggregateProof} from "./aggregateMappedProof";
const available=(w:ReturnType<typeof makeWorld>)=>VERIFIED_MAPPED_AGGREGATE_PROOFS.filter(v=>availableMappedAggregateProof(w,v));

describe("compact canonical settlements",()=>{
 it("places 19 dry three-city groups inside the actual 65 km regional road survey radius of their capital",()=>{
  expect(CANON_NODES).toHaveLength(57);
  for(const f of CANON_FACTIONS){
   const [cap,...satellites]=f.nodes;
   for(const n of f.nodes){
    expect(isCanonLand(n.lngLat),n.id).toBe(true);
    expect(bakedCode(n.lngLat),n.id).toBeGreaterThan(1);
    expect([...CANON_NODES,...INDEPENDENT_NODES].every(c=>c.id===n.id||distanceKm(c.lngLat,n.lngLat)>=3),n.id).toBe(true);
   }
   for(const n of satellites){
    expect(distanceKm(cap.lngLat,n.lngLat),n.id).toBeLessThanOrEqual(65);
    expect(distanceKm(cap.lngLat,n.lngLat),n.id).toBeGreaterThan(10);
   }
  }
  expect(usesLegacyCityPads(makeWorld())).toBe(false);
  expect(validCityPads(makeWorld())).toBe(true);
  for(const f of CANON_FACTIONS){
   const [a,b,c]=LEGACY_CANON_NODES.filter(n=>n.ownerId===f.id);
   const oldWidth=Math.max(distanceKm(a.lngLat,b.lngLat),distanceKm(a.lngLat,c.lngLat),distanceKm(b.lngLat,c.lngLat));
   const [p,q,r]=f.nodes, width=Math.max(distanceKm(p.lngLat,q.lngLat),distanceKm(p.lngLat,r.lngLat),distanceKm(q.lngLat,r.lngLat));
   expect(width).toBeLessThan(oldWidth);
  }
  // Survey candidates are not a physical route or sea connection.
  for(const f of CANON_FACTIONS){
   const edges=canonicalCorridorCandidates(makeWorld()).filter(c=>c.a===f.capitalId||c.b===f.capitalId);
   for(const sat of f.nodes.slice(1))expect(edges.some(c=>c.a===sat.id||c.b===sat.id)).toBe(true);
  }
 });
 it("accepts only a complete known placement and resolves existing legacy positions and independent candidates",()=>{
  const base=includeIndependentCommunities(makeWorld()),p=[6.7,51.15] as const;
  const r=applyFoundingGeography(base,{name:"Compact QA",factionId:"faction.masonry",lngLat:p,canonVersion:CANON_VERSION,clientNonce:"compact:test"},{lngLat:p,dry:true,buildable:true});
  if(!r.allowed)throw Error(r.reason);
  const w=r.world;expect(validWorldIdentities(w)).toBe(true);
  const legacy=structuredClone(w);
  for(const n of LEGACY_CANON_NODES)legacy.settlements[n.id].lngLat=[...n.lngLat];
  expect(usesLegacyCityPads(legacy)).toBe(true);
  expect(cityNodesFor(legacy)).toEqual(LEGACY_CANON_NODES);
  const regional=regionalCommunityCandidates(p,true);
  const staged=stageRegionalCommunities(legacy,regional.slice(0,3).map(n=>n.id));
  expect(validWorldIdentities(staged)).toBe(true);
  expect(regionalCommunityNodes(staged)).toEqual(regional);
  const n=LEGACY_CANON_NODES.find(n=>n.id==="settlement.pacific.02")!;
  expect(canonicalRegion(staged,{lng:n.lngLat[0],lat:n.lngLat[1]},1).neighbors.map(v=>v.id)).toContain(n.id);
  expect(canonicalRegion(w,{lng:n.lngLat[0],lat:n.lngLat[1]},1).neighbors.map(v=>v.id)).not.toContain(n.id);
  const mixed=structuredClone(staged);
  mixed.settlements[n.id].lngLat=[...CANON_NODES.find(c=>c.id===n.id)!.lngLat];
  expect(validWorldIdentities(mixed)).toBe(false);
 });
 it("keeps the existing exact, independently measured Lakes corridor usable on both layouts",()=>{
  const w=includeIndependentCommunities(makeWorld());
  const old=structuredClone(w);
  for(const n of LEGACY_CANON_NODES)old.settlements[n.id].lngLat=[...n.lngLat];
  expect(available(w)).toEqual(available(old));
  expect(available(w)).toHaveLength(1);
 });
});
