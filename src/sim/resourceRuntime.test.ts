import {describe,it,expect} from "vitest";
import {advanceResourceTo,createLegacyResourceGame as createResourceGame,initialResourceWorld,packResourceGame,restoreResourceGame,resourceSavePolicy,resourceTownRead,resourceTownSummary,resourceGameView} from "./resourceRuntime";
import {parseSaveV5} from "./saveV5";
import {cellIdAt,influenceAt} from "./worldTerritory";
import {factionForNumber} from "./worldCanon";
import {foundingPreview} from "./worldSeed";
import {CANON_VERSION} from "./worldTypes";
import {tradeAccount,moneySupply} from "./marketDomain";
import {step} from "./clock";
import {toSnapshot} from "./snapshot";
import {snapshotDelta} from "./delta";
import type {FoundRequest} from "./worldTypes";
const now=1800000000000;
const point=[6.7,51.15] as const;
const faction=Array.from({length:19},(_,i)=>factionForNumber(i+1)!).find(id=>foundingPreview(initialResourceWorld(false),id,point).allowed)!;
const request:FoundRequest={canonVersion:CANON_VERSION,name:"QA charter",lngLat:point,factionId:faction,clientNonce:"qa.founding"};
const dry={lngLat:point,dry:true,buildable:true};
describe("Resource V5 actual town + canonical domain",()=>{
 it("restores old saves without moving cities or keeping obsolete continental influence",()=>{
   const founder=createResourceGame(request,now,dry);if(!founder.ok)throw Error(founder.reason);
   const raw=JSON.parse(JSON.stringify(packResourceGame(founder.runtime)));
   const old=[90,60] as const,key=cellIdAt(old);
   raw.world.territory[key]={cellId:key,ownerId:null,sphereId:"faction.veche",contested:false};
   const restored=restoreResourceGame(raw,now)!;
   expect(restored).not.toBeNull();
   expect(restored.world.settlements).toEqual(raw.world.settlements);
   expect(restored.world.money).toEqual(raw.world.money);
   expect(restored.player.ledger).toEqual(raw.sim.ledger);
   expect(influenceAt(old,restored.world).sphereId).toBeNull();
   expect(influenceAt(point,restored.world).ownerId).toBe(faction);
 });
 it("keeps unchanged quiet region geometry out of every snapshot, but observes new canonical rows or survey geometry",()=>{
   const p=[31.2456,-20.41190784910674] as const;
   const founder=createResourceGame({...request,factionId:"faction.hills",lngLat:p},now,{lngLat:p,dry:true,buildable:true});
   if(!founder.ok)throw Error(founder.reason);
   const r=founder.runtime,first=resourceGameView(r),next=resourceGameView({...r,home:{...r.home,realTime:now+10}});
   expect(first.sim.region).toBe(next.sim.region);
   expect(first.sim.region?.neighbors.length).toBeGreaterThan(0);
   const posted={snap:toSnapshot(first.sim),text:{}};
   expect(snapshotDelta(posted,toSnapshot(next.sim))).not.toHaveProperty("region");
   const id=first.sim.region!.neighbors[0].id,old=r.world.settlements[id],pop=old.population+1;
   const changed=resourceGameView({...r,world:{...r.world,settlements:{...r.world.settlements,[id]:{...old,population:pop}}}});
   expect(changed.sim.region).not.toBe(first.sim.region);
   expect(changed.sim.region!.neighbors.find(n=>n.id===id)?.population).toBe(pop);
   const survey=resourceGameView({...r,region:{...r.region!,networkVersion:2}});
   expect(survey.sim.region!.networkVersion).toBe(2);
   expect(first.sim.region!.networkVersion).not.toBe(2);
 });

 it("preserves two distinct scheduled households for a two-family house in a current V5 save",()=>{
   const owner=createResourceGame(request,now,dry);if(!owner.ok)throw Error(owner.reason);
   const r=owner.runtime,house={id:1,template:"izba5",zone:"res" as const,lot:{cx:40,cy:17,angle:0,w:2,d:4},
     side:1 as const,footprint:[[34,3],[46,3],[46,16],[34,16]] as [number,number][],height:7,state:"active" as const,labor:70,done:70,created:0,paid:true,level:2,streak:0};
   const incoming=[{house:1,arrive:300.25},{house:1,arrive:600.75}];
   const raw=JSON.parse(JSON.stringify(packResourceGame({...r,home:{...r.home,buildings:{1:house},nextBuildingId:2,incoming}})));
   const parsed=parseSaveV5(raw,resourceSavePolicy);expect(parsed).not.toBeNull();
   const restored=restoreResourceGame(raw,now)!;expect(restored.home.incoming).toEqual(incoming);
   const invalid=structuredClone(raw);invalid.sim.body.incoming.push({house:1,arrive:700});expect(parseSaveV5(invalid,resourceSavePolicy)).toBeNull();
   const bad=structuredClone(raw);bad.sim.body.incoming[0].house=999;expect(parseSaveV5(bad,resourceSavePolicy)).toBeNull();
   const malformed=structuredClone(raw);malformed.sim.body.incoming[0].arrive=-1;expect(parseSaveV5(malformed,resourceSavePolicy)).toBeNull();
 });
 it("validates the name and worker coordinate evidence before the sponsor purse changes",()=>{
   const base=initialResourceWorld(false);
   assertAllowed();
   expect(createResourceGame({...request,name:"x".repeat(41)},now,dry)).toEqual({ok:false,reason:"bad-request"});
   expect(createResourceGame(request,now,null)).toEqual({ok:false,reason:"unverified-site"});
   expect(createResourceGame(request,now,{...dry,dry:false})).toEqual({ok:false,reason:"water"});
   expect(base.money.balances[base.factions[faction].treasuryAccountId]).toBe(10000);
 });
 it("transfers one grant, contains one physical authority and round trips raw V5 without V4 goods",()=>{
   const base=initialResourceWorld(false),founded=createResourceGame(request,now,dry);
   if(!founded.ok)throw Error(founded.reason);
   const v=founded.runtime,id=v.world.playerSettlementId,save=packResourceGame(v);
   expect(Object.keys(v.world.factions)).toHaveLength(19);
   expect(Object.keys(v.world.settlements)).toHaveLength(77);
   expect(v.world.money.balances[tradeAccount(id)]).toBe(10000);
   expect(v.world.money.balances[v.world.factions[faction].treasuryAccountId]).toBe(0);
   expect(moneySupply(v.world.money)).toBe(moneySupply(base.money));
   expect(Object.hasOwn(save.sim.body,"stock")).toBe(false);expect(Object.hasOwn(save.sim.body,"stores")).toBe(false);
   expect(resourceTownRead(v).stock.rows.find(b=>b.itemId==="food.grain")?.q).toBe(2400000);
   const read=resourceTownRead(v),summary=resourceTownSummary(v);
   expect(summary).toEqual({foodDays:read.foodDays,treasuryMinor:read.treasuryMinor,era:read.era,stock:read.stock});expect(Object.keys(summary).sort()).toEqual(["era","foodDays","stock","treasuryMinor"]);
   const serialized=JSON.parse(JSON.stringify(save));
   expect(parseSaveV5(serialized,resourceSavePolicy)).not.toBeNull();
   const restored=restoreResourceGame(serialized,now+1000)!;
   expect(restored).not.toBeNull();expect(restored.player).toEqual(v.player);
   expect(restored.world).toEqual(v.world);
   for(const bodyKey of ["stock","stores","inventory","region"]){
     const bad=structuredClone(serialized);bad.sim.body[bodyKey]={};
     expect(parseSaveV5(bad,resourceSavePolicy)).toBeNull();
   }
   for(const [key,value] of [["weather",{}],["prod",{}],["finds",{}],["levers",{}],["summary",{}],["incoming",[null]],["events",[null]],["wildlife","bad"]]){
     const broken=structuredClone(serialized);broken.sim.body[key as string]=value;
     expect(parseSaveV5(broken,resourceSavePolicy),String(key)).toBeNull();
   }
   const invented=structuredClone(serialized);invented.sim.regional.officialMappedCorridors=[{kind:"official-mapped-aggregate-v1",id:"fake",open:true,aggregateOnly:true}];
   expect(parseSaveV5(invented,resourceSavePolicy)).toBeNull();
   const bad=structuredClone(serialized);bad.sim.body.residents=null;
   expect(restoreResourceGame(bad,now)).toBeNull();
   const misowned=structuredClone(serialized);misowned.sim.ledger.owners[id+"/store/999"]=[{itemId:"raw.logs",q:1}];
   expect(restoreResourceGame(misowned,now)).toBeNull();
   // Town rules consume and advance the actual physical local clock, not a v4 shadow.
   v.home=step(v.home,false,v.player,v.world.settlements[id]);
   expect(v.player.gameMinutes).toBe(10);expect(v.home.gameMinutes).toBe(10);
   let after=advanceResourceTo(v,v.home.realTime+24*60*1000,{speed:1,offline:true});
   expect(after.world.day).toBe(1);expect(after.world.market.lastDay).toBe(1);
   expect(moneySupply(after.world.money)).toBe(moneySupply(v.world.money));
   expect(parseSaveV5(packResourceGame(after),resourceSavePolicy)).not.toBeNull();
 });
});
function assertAllowed(){expect(faction).toBeTruthy();expect(foundingPreview(initialResourceWorld(false),faction,point).allowed).toBe(true);}
