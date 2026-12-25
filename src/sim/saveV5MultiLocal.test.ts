import {describe,it,expect} from "vitest";
import {parseSaveV5,classifySaveV5,type SaveV5Policy} from "./saveV5";
import {coreFixtureV5,CORE_TEST_POLICY,TEST_PLAYER,TEST_OWNER} from "./resourceCore.fixture";
import {MAX_LOCAL_DETAILS,type SaveV5,type LocalTownDetail} from "./worldTypes";
import {emptyItemLedger,rec} from "./itemLedger";
import {emptyInventoryV2,readBagV2} from "./inventoryV2";
import {crazyGamesStorageV5} from "../platform/crazygamesStorage";
import {remoteSaveStorage,serveSaveStorage} from "./savePort";
import {withResourceSessionV5} from "./saveNamespace";
import {CANON_NODES,INITIAL_RELATIONS} from "./worldCanon";
import {makeWorld,applyFoundingGeography,canonIdentity,canonRoster,validWorldIdentities} from "./worldSeed";
import {prepareMarketWorld,commitCharter} from "./marketDomain";
import {equipInitialMarkets} from "./worldEconomy";
import {promoteMarketTown} from "./marketMaterialization";
import {validateMarketWorld} from "./worldMarketValidation";
import {ITEM_REGISTRY} from "./goods";
import {emptyResourceEconomy} from "./resourceTown";

const peer="settlement.test.02",ref="detail.test.02",peerOwner=peer+"/store/0",pocket={itemId:"food.grain",q:25};
function fixture(count=1) {
  const local=(id:string,resident:number,revision:number):LocalTownDetail=>({
    settlementId:id, revision, gameMinutes:1000,body:{residents:{[resident]:{id:resident}}},economy:{version:1},
    ledger:{owners:{[id+"/store/0"]:[{itemId:"food.grain",q:200}]},reservations:{}},
    inventory:{version:2,pages:{[Math.floor(resident/256)]:{[resident%256]:{version:2,entries:[{...pocket}]}}}}
  });
  const s=coreFixtureV5();s.sim={...local(TEST_PLAYER,1,0),details:{}};
  for(let i=0;i<count;i++){
    const id=i===0?peer:"settlement.test.extra."+i,r=i===0?ref:"detail.test."+i;
    s.world.settlements[id]={id,ownerId:"faction.test",cultureId:"culture.test",lngLat:[26,50],eraId:1,population:1,mode:"localRef",localRef:r,revision:i};
    s.sim.details![r]=local(id,i===0?0xffffffff:i+1,i);
  }
  return s;
}
const policy:SaveV5Policy={...CORE_TEST_POLICY,
 localRef:(r,id,sim)=>r===TEST_PLAYER?id===sim.settlementId:rec(sim.details)&&rec(sim.details[r])&&sim.details[r].settlementId===id,
 owner:(owner,sim)=>owner===sim.settlementId+"/store/0",
 resident:(id,sim)=>rec(sim.body)&&rec(sim.body.residents)&&Object.hasOwn(sim.body.residents,String(id)),
 localExtension:(v,w)=>rec(v.body)&&rec(v.body.residents)&&rec(v.economy)&&v.economy.version===1&&rec(w.settlements)&&typeof v.settlementId==="string"&&Object.hasOwn(w.settlements,v.settlementId),
};
const d=(s:SaveV5)=>s.sim.details![ref];

describe("multi-local physical save ownership",()=>{
 it("binds each marker to exactly one detail, runs owner/resident policy on that town, and reads only occupied pages",()=>{
   const save=fixture();
   expect(parseSaveV5(save,policy)).toEqual(save);
   expect(parseSaveV5(JSON.parse(JSON.stringify(save)),policy)).toEqual(save);
   expect(parseSaveV5(structuredClone(save),policy)).toEqual(save);
   expect(readBagV2(d(save).inventory,0xffffffff).entries).toEqual([pocket]);
   expect(readBagV2(save.sim.inventory,0xffffffff).entries).toEqual([]);
   expect(parseSaveV5(fixture(MAX_LOCAL_DETAILS),policy)).not.toBeNull();
   expect(parseSaveV5(fixture(MAX_LOCAL_DETAILS+1),policy)).toBeNull();
 });
 it("refuses phantom, duplicate, stale and disguised local authorities even with permissive callbacks",()=>{
   const corrupt:((s:SaveV5)=>void)[]=[
     s=>{delete s.sim.details![ref];},
     s=>{s.sim.details!.orphan=structuredClone(d(s));},
     s=>{s.sim.details![TEST_PLAYER]=structuredClone(d(s));},
     s=>{d(s).settlementId=TEST_PLAYER;},
     s=>{d(s).revision++;},
     s=>{Object.assign(s.world.settlements[peer],{revision:2});},
     s=>{Object.assign(s.world.settlements[peer],{localRef:TEST_PLAYER});},
     s=>{Object.assign(s.world.settlements[peer],{mode:"aggregate",batches:[]});},
     s=>{Object.assign(s.world.settlements[peer],{ledger:d(s).ledger});},
     s=>{Object.assign(s.world.settlements[peer],{inventory:d(s).inventory});},
     s=>{Object.assign(d(s),{details:{}});},
     s=>{Object.assign(d(s),{stock:{food:1}});},
     s=>{Object.assign(d(s).body as object,{stores:{0:{food:1}}});},
     s=>{Object.assign(d(s).body as object,{region:{neighbors:[{local:saveLikeTown()}]}});},
     s=>{Object.assign(d(s).body as object,{inventory:d(s).inventory});},
     s=>{d(s).body=null;},s=>{d(s).economy=null;},
     s=>{d(s).ledger.owners[TEST_OWNER]=[{itemId:"food.grain",q:2}];},
     s=>{d(s).ledger.owners[peer+"/cargo/shipment"]= [{itemId:"food.grain",q:2}];},
     s=>{d(s).ledger.reservations.a={id:"a",source:{owner:TEST_OWNER,itemId:"food.grain"},q:1};},
     s=>{d(s).ledger.reservations.a={id:"a",source:{owner:peerOwner,itemId:"food.grain"},q:201};},
     s=>{d(s).ledger.owners[peerOwner]=[{itemId:"food.missing",q:2}];},
     s=>{d(s).ledger.owners[peerOwner]=[{itemId:"food.grain",q:2.5}];},
     s=>{d(s).inventory=saveLikeTown().inventory;s.sim.inventory=d(s).inventory;},
     s=>{d(s).inventory.pages["0"]=s.sim.inventory.pages["0"];},
     s=>{d(s).ledger.owners[peerOwner]=s.sim.ledger.owners[TEST_OWNER];},
     s=>{d(s).ledger.reservations=s.sim.ledger.reservations;},
   ];
   const permissive={...policy,localRef:()=>true,owner:()=>true,resident:()=>true,localExtension:()=>true};
   for(const alter of corrupt){const save=fixture();alter(save);expect(parseSaveV5(save,permissive),String(alter)).toBeNull();}
   const forged=fixture();d(forged).inventory.pages["0"]={7:{version:2,entries:[pocket]}};
   expect(parseSaveV5(forged,policy)).toBeNull();
   expect(classifySaveV5(forged,null,policy)).toEqual({kind:"invalid",raw:forged});
 });
 it("persists one canonical cargo + every town ledger and bag through compressed SaveV5, then refuses malformed save without erasing old bytes",async()=>{
   const saved=fixture();saved.world.money.balances.buyer=100;
   saved.world.shipments.trip={id:"trip",from:peer,to:TEST_PLAYER,cargo:[{itemId:"food.grain",q:150}],payment:"money",quoteMinor:30,status:"outbound",remainingMinutes:10};
   saved.world.money.escrow.trip={payer:"buyer",payee:"account.test",minor:30};
   d(saved).ledger.owners[peerOwner][0].q=50;
   d(saved).inventory.pages[Math.floor(0xffffffff/256)][255].worn={tool:{itemId:"gear.tool.field.iron",quality:"sturdy",state:"used",serviceRemaining:75}};
   const keys=new Map([["rebirth.town","previous-V4-exact"]]),storage=crazyGamesStorageV5({getItem:k=>keys.get(k)??null,setItem:(k,v)=>{keys.set(k,v);},removeItem:k=>{keys.delete(k);}});
   const {port1,port2}=new MessageChannel();serveSaveStorage(port1,storage);const remote=remoteSaveStorage<SaveV5>(port2);
   const locks={request:async(_name:string,_opts:unknown,f:(lock:unknown)=>Promise<unknown>)=>f({})} as unknown as Pick<LockManager,"request">;
   const opts={enabled:true,locks,platform:"crazygames",storage:remote,readLegacyRaw:async()=>storage.readLegacyRaw(),policy};
   try{
     await withResourceSessionV5(opts,async session=>{expect((await session.load()).kind).toBe("legacy");await session.start(saved,true);});
     const bytes=keys.get("rebirth.town.independent.v5");
     await withResourceSessionV5(opts,async session=>{
       const loaded=await session.load();expect(loaded.kind).toBe("loaded");if(loaded.kind!=="loaded")throw Error("load rejected");
       expect(loaded.save).toEqual(saved);expect(readBagV2(d(loaded.save).inventory,0xffffffff).worn?.tool?.serviceRemaining).toBe(75);
       expect(loaded.save.world.shipments.trip.cargo[0].q+d(loaded.save).ledger.owners[peerOwner][0].q).toBe(200);
       const forged=structuredClone(loaded.save);d(forged).ledger.owners[TEST_OWNER]=[{itemId:"food.grain",q:1}];
       await expect(session.put(forged)).rejects.toThrow("Invalid V5 candidate");expect(keys.get("rebirth.town.independent.v5")).toBe(bytes);
     });
     expect(keys.get("rebirth.town")).toBe("previous-V4-exact");
   }finally{port1.close();port2.close();}
 });
 it("accepts actual B goods, C canonical identities and D promotion without duplicating the former aggregate batches",()=>{
   const roles=Object.fromEntries(CANON_NODES.map(n=>[n.id,n.role])),before=equipInitialMarkets(prepareMarketWorld(makeWorld(),INITIAL_RELATIONS),id=>roles[id]),lngLat=[6.7,51.15] as const;
   const founded=applyFoundingGeography(before,{name:"QA",lngLat,factionId:"faction.masonry",clientNonce:"test",canonVersion:before.canonVersion},{lngLat,dry:true});
   if(!founded.allowed)throw Error(founded.reason);const world=commitCharter(before,founded.world)!,homeId=world.playerSettlementId;
   const source=CANON_NODES.find(n=>world.settlements[n.id].mode==="aggregate")!.id,old=world.settlements[source];if(old.mode!=="aggregate")throw Error("source");
   const localRef="detail.pilot",promoted=promoteMarketTown({world,locals:{}},source,localRef,()=>true,id=>id)!;
   expect(promoted.world.settlements[source].mode).toBe("localRef");expect("batches" in promoted.world.settlements[source]).toBe(false);
   const market=promoted.locals[localRef],raw:SaveV5={version:5,city:{name:"QA",lng:lngLat[0],lat:lngLat[1],foundedAt:1},world:promoted.world,
     sim:{settlementId:homeId,gameMinutes:0,inventory:emptyInventoryV2(),ledger:emptyItemLedger(),details:{[localRef]:{...market,body:{residents:{}},economy:emptyResourceEconomy(),gameMinutes:0}}}};
   const real:SaveV5Policy={items:ITEM_REGISTRY,canon:canonIdentity,roster:canonRoster,owner:(owner,sim)=>owner===sim.settlementId+"/store/market",resident:()=>false,localRef:(r,id,sim)=>r===homeId?id===homeId:rec(sim.details)&&rec(sim.details[r])&&sim.details[r].settlementId===id,
     worldExtension:w=>validWorldIdentities(w as unknown as SaveV5["world"])&&validateMarketWorld(w),localExtension:()=>true};
   const loaded=parseSaveV5(JSON.parse(JSON.stringify(raw)),real);
   expect(loaded?.sim.details?.[localRef].ledger.owners[source+"/store/market"]??[]).toEqual(old.batches);
   expect(loaded?.world).toEqual(promoted.world);expect(loaded).not.toBeNull();
 });
});
function saveLikeTown(){return {inventory:emptyInventoryV2(),ledger:emptyItemLedger()};}
