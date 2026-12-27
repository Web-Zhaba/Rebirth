import {describe,it,expect} from "vitest";
import {createResourceGame,createLegacyResourceGame,initialResourceWorld,packResourceGame,restoreResourceGame,independentCopy,independentSavePolicy,advanceResourceStep,acceptResourceSurvey} from "./resourceRuntime";
import {foundingPreview,canonicalRegion} from "./worldSeed";
import {regionalCommunityNodes} from "./regionalCommunities";
import {isCanonLand} from "./canon/earth";
import {CANON_VERSION} from "./worldTypes";
import {CULTURE_IDS} from "./cultureCatalog";
import {moneySupply,tradeAccount,householdAccount} from "./marketDomain";
import {parseSaveV5} from "./saveV5";
import {withResourceSessionV5,saveNamespaceV5} from "./saveNamespace";
import {ResourceController} from "./resourceController";
import {VERIFIED_MAPPED_AGGREGATE_PROOFS} from "./aggregateMappedProof";
import {marketContext} from "./resourceMarketRuntime";
import {batchOf} from "./resourceEvents";
import {dispatchOrder,nextOrderSequence} from "./shipmentLedger";
const now=1800000000000,point=[6.7,51.15] as const,dry={lngLat:point,dry:true,buildable:true},request={name:"Independent QA",lngLat:point,canonVersion:CANON_VERSION,clientNonce:"qa.independent"};
const copy=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
const locks={request:async(_name:string,_opts:unknown,f:(lock:unknown)=>Promise<unknown>)=>f({})} as unknown as Pick<LockManager,"request">;
describe("independent campaign release",()=>{
 it("all 19 styles may found at the identical site, no authority or grants tied to a realm",()=>{
  const virgin=initialResourceWorld(),supply=moneySupply(virgin.money);
  expect(Object.keys(virgin.settlements)).toHaveLength(76);
  for(const cultureId of CULTURE_IDS){
   expect(foundingPreview(virgin,cultureId,point)).toMatchObject({allowed:true,cultureId,sponsorId:null});
   const v=createResourceGame({...request,cultureId},now,dry);if(!v.ok)throw Error(v.reason);
   const w=v.runtime.world,id=w.playerSettlementId;
   expect(w.factions).toEqual({});expect(w.territory).toEqual({});expect(Object.values(w.settlements).every(n=>n.ownerId===null)).toBe(true);
   expect(w.settlements[id].cultureId).toBe(cultureId);expect(w.money.balances[tradeAccount(id)]).toBe(10000);expect(w.money.balances[householdAccount(id)]).toBe(0);expect(moneySupply(w.money)).toBe(supply+10000);
   expect(parseSaveV5(packResourceGame(v.runtime),independentSavePolicy)).not.toBeNull();
  }
  expect(foundingPreview(virgin,"culture.jade",[0,0]).allowed).toBe(false);
  expect(foundingPreview(virgin,"culture.jade",virgin.settlements['settlement.lakes.01'].lngLat)).toMatchObject({allowed:false,reason:"occupied"});
  expect(createResourceGame({...request,factionId:"faction.masonry"},now,dry)).toMatchObject({ok:false});
  expect(createResourceGame({...request,cultureId:"culture.jade"},now,{...dry,dry:false})).toMatchObject({ok:false,reason:"water"});
 });
 it("copies an old realm V5, including paid freight in transit; only political accounts and claims change",async()=>{
  const v=createLegacyResourceGame({...request,factionId:"faction.masonry"},now,dry);if(!v.ok)throw Error(v.reason);
  const cert=VERIFIED_MAPPED_AGGREGATE_PROOFS[0],r={...v.runtime,officialMappedCorridors:[cert]};
  const c=marketContext(r),seller=cert.b,buyer=cert.a;
  const lot=batchOf("raw.logs",1000),original=c.world.settlements[seller];if(original.mode!=="aggregate")throw Error("not aggregate");
  const dispatched=dispatchOrder({...c,ports:{...c.ports,[buyer]:{...c.ports[buyer],demand:()=>1000}}},{from:seller,to:buyer,seq:nextOrderSequence(c.world,seller),offer:lot,payment:{mode:"money"}});if(!dispatched.ok)throw Error(dispatched.reason);
  const old=copy(packResourceGame({...r,world:dispatched.ctx.world})),before=JSON.stringify(old),converted=independentCopy(old)!;
  expect(converted).not.toBeNull();expect(JSON.stringify(old)).toBe(before);expect(parseSaveV5(old,independentSavePolicy)).toBeNull();
  expect(converted.sim).not.toBe(old.sim);expect(converted.sim).toEqual(old.sim);expect(converted.city).toEqual(old.city);expect(converted.world.money.escrow).toEqual(old.world.money.escrow);expect(moneySupply(converted.world.money)).toBe(moneySupply(old.world.money));
  for(const [id,n] of Object.entries(old.world.settlements))expect(converted.world.settlements[id]).toEqual({...n,ownerId:null});
  const j=old.world.shipments[dispatched.id],fee=Object.values(old.world.factions).find(f=>f.treasuryAccountId===j.feeAccount)!;
  expect(converted.world.shipments[j.id]).toEqual({...j,feeAccount:tradeAccount(fee.capitalId)});
  expect(converted.world.money.balances[tradeAccount(old.world.playerSettlementId)]).toBe(old.world.money.balances[tradeAccount(old.world.playerSettlementId)]);
  expect(converted.world.market.treaties).toEqual({});expect(converted.world.market.relations).toEqual({});
  expect(independentCopy(converted)).toEqual(converted);
  let raw:unknown=null;const encoded=copy(old),storage={get:async()=>raw,put:async(v:unknown)=>{raw=structuredClone(v)},clear:async()=>{raw=null}};
  await withResourceSessionV5({enabled:true,locks,platform:"standalone",storage,readLegacyRaw:async()=>encoded,policy:independentSavePolicy},async session=>{
   const ctrl=new ResourceController(session);expect(await ctrl.load(now)).toMatchObject({kind:"legacy",legacy:true});
   expect(await ctrl.continueArchive({kind:"continueArchive",now,confirmed:false})).toMatchObject({reply:{ok:false}});expect(raw).toBeNull();
   const done=await ctrl.continueArchive({kind:"continueArchive",now,confirmed:true});expect(done.reply).toEqual({ok:true});expect(done.view).toBeTruthy();
   expect(raw).toEqual(converted);expect(JSON.stringify(encoded)).toBe(before);
   expect((await ctrl.request({kind:"territories"},done.view!)).data).toEqual({ok:false,reason:"unsupported-resource-command"});
   expect((await ctrl.request({kind:"diplomacy"},done.view!)).data).toEqual({ok:false,reason:"unsupported-resource-command"});
  });
  const live=restoreResourceGame(raw,now)!;let after=live;for(let i=0;i<144;i++)after=advanceResourceStep(after,2500);
  expect(after.world.factions).toEqual({});expect(after.world.territory).toEqual({});expect(after.world.market.treaties).toEqual({});expect(moneySupply(after.world.money)).toBe(moneySupply(converted.world.money));
  expect(parseSaveV5(packResourceGame(after),independentSavePolicy)).not.toBeNull();
  expect(saveNamespaceV5("standalone").db).not.toBe(saveNamespaceV5("standalone").deferredDb);
 });
 it("never lets a stale checkpoint erase a newly durable surveyed community",async()=>{
  const created=createResourceGame({...request,cultureId:"culture.jade"},now,dry);if(!created.ok)throw Error(created.reason);
  const r=created.runtime,id=regionalCommunityNodes(r.world)[0].id,base=packResourceGame(r);
  const later=packResourceGame(acceptResourceSurvey(r,{...canonicalRegion(r.world,r.city),communities:[id]}));expect(later.world.settlements[id]).toBeDefined();
  let raw:unknown=null;const storage={get:async()=>raw,put:async(v:unknown)=>{raw=structuredClone(v)},clear:async()=>{raw=null}};
  await withResourceSessionV5({enabled:true,locks,platform:"standalone",storage,readLegacyRaw:async()=>null,policy:independentSavePolicy},async session=>{
   expect((await session.load()).kind).toBe("missing");await session.start(base,true);await session.put(later);
   await expect(session.put(base)).rejects.toThrow("Stale V5 settlement roster");expect(raw).toEqual(later);
  });
  await withResourceSessionV5({enabled:true,locks,platform:"standalone",storage,readLegacyRaw:async()=>null,policy:independentSavePolicy},async session=>{
   const loaded=await session.load();expect(loaded.kind).toBe("loaded");if(loaded.kind!=="loaded")throw Error("reload");expect(loaded.save.world.settlements[id]).toBeDefined();
   await expect(session.put(base)).rejects.toThrow("Stale V5 settlement roster");await session.reset(true);expect((await session.load()).kind).toBe("missing");await session.start(base,true);
  });
 });
 it("allows dry riverbanks masked by the coarse 5.5 km atlas while still rejecting real water and open ocean",async()=>{
  const cherepovets=[37.9,59.13] as const;
  expect(isCanonLand(cherepovets)).toBe(false);
  const virgin=initialResourceWorld();
  expect(foundingPreview(virgin,"culture.veche",cherepovets)).toMatchObject({allowed:true,cultureId:"culture.veche"});
  const created=createResourceGame({...request,name:"Череповец",cultureId:"culture.veche",lngLat:cherepovets},now,{lngLat:cherepovets,dry:true,buildable:true});
  if(!created.ok)throw Error(created.reason);
  const saved=copy(packResourceGame(created.runtime));
  expect(parseSaveV5(saved,independentSavePolicy)).not.toBeNull();
  expect(restoreResourceGame(saved,now)?.world).toEqual(created.runtime.world);
  let surveyCalls=0;
  const session={load:async()=>({kind:"missing" as const}),start:async()=>{},put:async()=>{},reset:async()=>{},exportLegacy:async()=>null,exportCurrent:async()=>null};
  const ctrl=new ResourceController(session,async p=>{surveyCalls++;return p[0]===37.9?{lngLat:p,dry:true,buildable:true}:{lngLat:p,dry:false,buildable:true};});
  expect((await ctrl.request({kind:"preview",cultureId:"culture.veche",lngLat:[0,0]},null)).data).toEqual({allowed:false,reason:"water"});
  expect(surveyCalls).toBe(0);
  expect((await ctrl.request({kind:"preview",cultureId:"culture.veche",lngLat:cherepovets},null)).data).toMatchObject({allowed:true});
  expect((await ctrl.request({kind:"preview",cultureId:"culture.veche",lngLat:[38.25,58.5]},null)).data).toEqual({allowed:false,reason:"water"});
  const steepCtrl=new ResourceController(session,async p=>({lngLat:p,dry:true,buildable:false}));
  expect((await steepCtrl.request({kind:"preview",cultureId:"culture.veche",lngLat:cherepovets},null)).data).toEqual({allowed:false,reason:"restricted"});
  expect((await steepCtrl.found({kind:"found",request:{...request,name:"Череповец",cultureId:"culture.veche",lngLat:cherepovets},confirmed:true,now},async()=>({} as never))).reply).toEqual({ok:false,reason:"restricted"});
 });
 it("refuses an incompatible archive without replacing it or starting a settlement",async()=>{
  const old={version:5,opaque:"unknown-era-save"};let writes=0;
  const session={load:async()=>({kind:"legacy" as const,raw:old}),start:async()=>{writes++;},put:async()=>{writes++;},reset:async()=>{writes++;},exportLegacy:async()=>old,exportCurrent:async()=>null};
  const ctrl=new ResourceController(session);expect(await ctrl.load(now)).toMatchObject({kind:"legacy"});
  expect(await ctrl.continueArchive({kind:"continueArchive",now,confirmed:true})).toEqual({reply:{ok:false,reason:"archive-incompatible"}});expect(writes).toBe(0);expect(await session.exportLegacy()).toEqual(old);
 });
});
