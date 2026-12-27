import {describe,it,expect} from "vitest";
import {createResourceGame,acceptResourceSurvey,packResourceGame,restoreResourceGame,resourceGameView} from "./resourceRuntime";
import {MIN_REGIONAL_COMMUNITIES,MAX_REGIONAL_COMMUNITIES,regionalCommunityNodes,regionalCommunityTarget,stageRegionalCommunities,regionalCommunityId} from "./regionalCommunities";
import {canonicalRegion,validWorldIdentities} from "./worldSeed";
import {moneySupply,tradeAccount} from "./marketDomain";
import {distanceKm,isCanonLand} from "./canon/earth";
import {CANON_VERSION} from "./worldTypes";
const now=1800000000000,lngLat=[6.7,51.15] as const;
describe("surveyed V5 independent regional communities",()=>{
 it("registers a deterministic 5-7 independent economies per anchor, no duplicate funding, round-trips and rejects forged anchors",()=>{
  const counts=new Set<number>();
  for(let lng=-10;lng<=40;lng+=5)for(let lat=35;lat<=60;lat+=5){
   const n=regionalCommunityTarget([lng,lat]);
   expect(n).toBeGreaterThanOrEqual(MIN_REGIONAL_COMMUNITIES);
   expect(n).toBeLessThanOrEqual(MAX_REGIONAL_COMMUNITIES);
   expect(regionalCommunityTarget([lng,lat])).toBe(n);
   counts.add(n);
  }
  expect(counts).toEqual(new Set([5,6,7]));
  const target=regionalCommunityTarget(lngLat);
  const created=createResourceGame({name:"QA",cultureId:"culture.masonry",clientNonce:"qa.region",canonVersion:CANON_VERSION,lngLat},now,{lngLat,dry:true,buildable:true});
  if(!created.ok)throw Error(created.reason);
  const a=created.runtime,candidates=regionalCommunityNodes(a.world),ids=candidates.map(n=>n.id),staged=stageRegionalCommunities(a.world,ids);
  expect(ids.length).toBeGreaterThanOrEqual(MAX_REGIONAL_COMMUNITIES);
  const survey={...canonicalRegion(staged,a.city),communities:ids};
  const b=acceptResourceSurvey(a,survey),independent=Object.values(b.world.settlements).filter(n=>regionalCommunityId(n.id));
  expect(independent).toHaveLength(target);expect(validWorldIdentities(b.world)).toBe(true);
  expect(moneySupply(b.world.money)).toBe(moneySupply(a.world.money));
  for(const n of independent){
   expect(n.ownerId).toBeNull();expect(n.mode).toBe("aggregate");
   expect(n.eraId).toBe(2);expect(n.population).toBeGreaterThanOrEqual(160);expect(n.population).toBeLessThanOrEqual(420);
   expect(b.world.money.balances[tradeAccount(n.id)]).toBe(0);
   expect(b.world.market.assets[n.id].fieldCrew).toBeGreaterThan(0);
   expect(n.mode==="aggregate"&&n.batches.length).toBeGreaterThan(0);
   expect(resourceGameView(b).sim.region?.worldScenes?.some(m=>m.id===n.id)).toBe(true);
  }
  expect(acceptResourceSurvey(b,survey).world).toBe(b.world);
  const raw=JSON.parse(JSON.stringify(packResourceGame(b)));
  expect(restoreResourceGame(raw,now)?.world).toEqual(b.world);
  raw.world.settlements[independent[0].id].lngLat[0]+=.001;
  expect(restoreResourceGame(raw,now)).toBeNull();
 });
 it("keeps nearby 8 km candidates around riverbanks masked by the coarse 5.5 km atlas",()=>{
  const cherepovets=[37.9,59.13] as const;
  expect(isCanonLand(cherepovets)).toBe(false);
  const created=createResourceGame({name:"Череповец",cultureId:"culture.veche",clientNonce:"qa.cherepovets",canonVersion:CANON_VERSION,lngLat:cherepovets},now,{lngLat:cherepovets,dry:true,buildable:true});
  if(!created.ok)throw Error(created.reason);
  const candidates=regionalCommunityNodes(created.runtime.world);
  const near=candidates.filter(c=>distanceKm(cherepovets,c.lngLat)<10);
  expect(near).toHaveLength(4);
  const staged=stageRegionalCommunities(created.runtime.world,near.slice(0,3).map(c=>c.id));
  const accepted=acceptResourceSurvey(created.runtime,{...canonicalRegion(staged,created.runtime.city),communities:near.slice(0,3).map(c=>c.id)});
  expect(Object.values(accepted.world.settlements).filter(n=>regionalCommunityId(n.id))).toHaveLength(3);
  expect(validWorldIdentities(accepted.world)).toBe(true);
  const raw=JSON.parse(JSON.stringify(packResourceGame(accepted)));
  expect(restoreResourceGame(raw,now)?.world).toEqual(accepted.world);
 });
});
