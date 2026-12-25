import {describe,it,expect} from "vitest";
import {createResourceGame,acceptResourceSurvey,packResourceGame,restoreResourceGame,resourceGameView} from "./resourceRuntime";
import {regionalCommunityNodes,stageRegionalCommunities,regionalCommunityId} from "./regionalCommunities";
import {canonicalRegion,validWorldIdentities} from "./worldSeed";
import {moneySupply,tradeAccount} from "./marketDomain";
import {CANON_VERSION} from "./worldTypes";
const now=1800000000000,lngLat=[6.7,51.15] as const;
describe("surveyed V5 independent regional communities",()=>{
 it("registers up to 3 genuine independent economies, no duplicate funding, round-trips and rejects forged anchors",()=>{
  const created=createResourceGame({name:"QA",factionId:"faction.masonry",clientNonce:"qa.region",canonVersion:CANON_VERSION,lngLat},now,{lngLat,dry:true,buildable:true});
  if(!created.ok)throw Error(created.reason);
  const a=created.runtime,candidates=regionalCommunityNodes(a.world),ids=candidates.map(n=>n.id),staged=stageRegionalCommunities(a.world,ids);
  expect(ids.length).toBeGreaterThanOrEqual(3);
  const survey={...canonicalRegion(staged,a.city),communities:ids};
  const b=acceptResourceSurvey(a,survey),independent=Object.values(b.world.settlements).filter(n=>regionalCommunityId(n.id));
  expect(independent).toHaveLength(3);expect(validWorldIdentities(b.world)).toBe(true);
  expect(moneySupply(b.world.money)).toBe(moneySupply(a.world.money));
  for(const n of independent){
   expect(n.ownerId).toBeNull();expect(n.mode).toBe("aggregate");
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
});
