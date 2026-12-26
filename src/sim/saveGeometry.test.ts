import {describe,it,expect} from "vitest";
import {coreFixtureV5} from "./resourceCore.fixture";
import {sealCheckpointGeometry,validatedCheckpointTree,isSealedCheckpointTree} from "./saveGeometry";
import {emptyZones} from "./zones";
import {emptyRoads} from "./roads";
import {parseZones} from "./save";
import {VERIFIED_MAPPED_AGGREGATE_PROOFS,verifiedMappedAggregateProof} from "./aggregateMappedProof";
import {includeIndependentCommunities,makeWorld} from "./worldSeed";
const checkpoint=(zones:unknown,proof?:unknown)=>{const s=coreFixtureV5();Object.assign(s.sim,{body:{zones,roads:emptyRoads()},regional:{officialMappedCorridors:proof?[proof]:[]}});return s;};
describe("sealed runtime geometry validation",()=>{
 it("caches only truly sealed, previously valid subtrees and never trusts a shallow revision",()=>{
  const z=emptyZones();z.terrain={"0,0":{land:"forest",slope:2}};const old=checkpoint(z);let calls=0;
  const valid=validatedCheckpointTree(v=>{calls++;return !!parseZones(v);});
  expect(valid(z)).toBe(true);expect(valid(z)).toBe(true);expect(calls).toBe(2);
  sealCheckpointGeometry(old);expect(isSealedCheckpointTree(z)).toBe(true);expect(Object.isFrozen(z.terrain["0,0"])).toBe(true);
  expect(valid(z)).toBe(true);expect(valid(z)).toBe(true);expect(calls).toBe(3);
  expect(()=>{z.terrain["0,0"].slope=Infinity;}).toThrow();
  const changed={...z,terrain:{...z.terrain,"0,0":{...z.terrain["0,0"],slope:Infinity}}};sealCheckpointGeometry(checkpoint(changed));
  expect(valid(changed)).toBe(false);expect(valid(changed)).toBe(false);expect(calls).toBe(5);
  const clone=structuredClone(z);clone.terrain["0,0"].slope=Infinity;expect(valid(clone)).toBe(false);
 });
 it("rechecks canonical endpoints with cached official geometry and rejects changed proof values",()=>{
  const world=includeIndependentCommunities(makeWorld()),proof=structuredClone(VERIFIED_MAPPED_AGGREGATE_PROOFS[0]);
  sealCheckpointGeometry(checkpoint(emptyZones(),proof));
  expect(verifiedMappedAggregateProof(world,proof)).toBe(true);expect(verifiedMappedAggregateProof(world,proof)).toBe(true);
  const invalid=structuredClone(world);invalid.settlements[proof.a].lngLat=[0,0];expect(verifiedMappedAggregateProof(invalid,proof)).toBe(false);
  const changed=structuredClone(proof);changed.source.observedAt="2026-12-24T17:00:00Z";sealCheckpointGeometry(checkpoint(emptyZones(),changed));
  expect(verifiedMappedAggregateProof(world,changed)).toBe(false);
 });
});
