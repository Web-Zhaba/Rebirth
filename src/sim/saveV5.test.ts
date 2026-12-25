import {describe,it,expect,vi} from "vitest";
import {CORE_TEST_POLICY as policy,coreFixtureV5,TEST_OWNER,TEST_PLAYER} from "./resourceCore.fixture";
import {parseSaveV5,classifySaveV5} from "./saveV5";
import {withResourceSessionV5,saveNamespaceV5,type ResourceSession} from "./saveNamespace";
import {crazyGamesStorageV5} from "../platform/crazygamesStorage";
import {remoteSaveStorage,serveSaveStorage} from "./savePort";
import type {SaveV5} from "./worldTypes";
// Pure fixture only; a real founding requires the canon agent's complete roster.
const store=()=>{
  const keys=new Map<string,string>();keys.set("rebirth.town","preserved-before-v5");
  const s=crazyGamesStorageV5({getItem:k=>keys.get(k)??null,setItem:(k,v)=>{keys.set(k,v);},removeItem:k=>{keys.delete(k);}});
  return {s,keys};
};
describe("validated resource save domain",()=>{
 it("roundtrips data and classifies old, future, corrupt and missing distinctly",()=>{
   const save=coreFixtureV5();save.sim.ledger.owners[TEST_OWNER]=[{itemId:"food.grain",q:200}];
   for(const v of [structuredClone(save),JSON.parse(JSON.stringify(save))])expect(parseSaveV5(v,policy)).toEqual(save);
   expect(classifySaveV5(null,"original",policy)).toEqual({kind:"legacy",raw:"original"});
   expect(classifySaveV5(undefined,null,policy)).toEqual({kind:"missing"});
   expect(classifySaveV5({version:6},null,policy)).toEqual({kind:"future",raw:{version:6}});
   expect(classifySaveV5({version:4},null,policy).kind).toBe("invalid");
 });
 it("rejects orphan money/cargo, bad references, duplicate physical stores and unknown goods",()=>{
   const bad:((s:SaveV5)=>void)[]=[
      s=>{s.world.money.balances.other=Number.MAX_SAFE_INTEGER;},
      s=>{s.city.lng=28;}, s=>{s.world.canonVersion="unknown" as never;}, s=>{s.world.money.escrow.phantom={payer:"a",payee:"b",minor:1};},
      s=>{s.world.settlements[TEST_PLAYER].ownerId="faction.ghost";},
      s=>{s.sim.ledger.owners[TEST_PLAYER+"/cargo/trip"]=[{itemId:"food.grain",q:1}];},
      s=>{s.sim.ledger.owners[TEST_OWNER]=[{itemId:"food.missing",q:1}];},
      s=>{s.sim.ledger.reservations.a={id:"a",source:{owner:TEST_OWNER,itemId:"food.grain"},q:1};},
      s=>{Object.assign(s.world.settlements[TEST_PLAYER],{batches:[]});},
      s=>{Object.assign(s.sim,{stock:{food:1}});},s=>{Object.assign(s.world,{unreviewedWorld:{}});},
   ];
   for(const corrupt of bad){const s=coreFixtureV5();corrupt(s);expect(parseSaveV5(s,policy)).toBeNull();}
 });
 it("preserves reviewed world extensions and rejects extensions without owner validation",()=>{
   const s=Object.assign(coreFixtureV5(),{});Object.assign(s.world,{market:{seq:125}});
   expect(parseSaveV5(s,policy)).toBeNull();
   expect(parseSaveV5(s,{...policy,worldExtension:w=>typeof w.market==="object"})).toEqual(s);
 });
});
describe("private portal v5 slot",()=>{
 it("saves/loads/clears over the actual message port and retains the old exact bytes",async()=>{
   const {keys,s}=store();const {port1,port2}=new MessageChannel();serveSaveStorage(port1,s);const remote=remoteSaveStorage<SaveV5>(port2);
   try{const save=coreFixtureV5();await remote.put(save);expect(await remote.get()).toEqual(save);
     const encoded=keys.get("rebirth.town.independent.v5")!;expect(encoded.length).toBeGreaterThan(1);expect(s.readLegacyRaw()).toBe("preserved-before-v5");
     keys.set("rebirth.town.v5","archived-realm-exact");expect(s.readLegacyRaw()).toBe("archived-realm-exact");
     keys.set("rebirth.town","x".repeat(1024*1024-700));
     const large=structuredClone(save);large.city.name=Array.from(crypto.getRandomValues(new Uint8Array(10000))).join(",");
     await expect(remote.put(large)).rejects.toThrow(/limit/);expect(keys.get("rebirth.town.independent.v5")).toBe(encoded);expect(keys.get("rebirth.town")?.length).toBe(1024*1024-700);
     await remote.clear();expect(await remote.get()).toBeNull();expect(keys.has("rebirth.town")).toBe(true);expect(keys.get("rebirth.town.v5")).toBe("archived-realm-exact");
   }finally{port1.close();port2.close();}
 });
 it("blocks writes before recovery/confirmation and rejects stale session references",async()=>{
   const {s}=store(),readLegacyRaw=vi.fn(async()=>s.readLegacyRaw());
   const locks={request:vi.fn(async(_name:string,_options:unknown,run:(lock:unknown)=>Promise<unknown>)=>run({}))} as unknown as Pick<LockManager,"request">;
   const opts={enabled:true,locks,platform:"crazygames",storage:s,readLegacyRaw,policy};
   await expect(withResourceSessionV5({...opts,enabled:false},async()=>{throw Error();})).resolves.toBe("disabled");
   let prior:ResourceSession|undefined;
   await withResourceSessionV5(opts,async session=>{
     prior=session;const save=coreFixtureV5();expect((await session.load()).kind).toBe("legacy");
     await expect(session.put(save)).rejects.toThrow();await expect(session.start(save,false)).rejects.toThrow();
     await session.start(save,true);expect(await session.load()).toEqual({kind:"loaded",save});
     await expect(session.start(save,true)).rejects.toThrow();await expect(session.reset(false)).rejects.toThrow();
     await session.reset(true);expect((await session.load()).kind).toBe("legacy");expect(await session.exportLegacy()).toBe("preserved-before-v5");
   });
   await expect(prior!.reset(true)).rejects.toThrow(/closed/);
   expect(saveNamespaceV5("standalone").lock).toBe(saveNamespaceV5("y8").lock);
   expect(saveNamespaceV5("standalone",true).lock).not.toBe(saveNamespaceV5("standalone").lock);
   expect(saveNamespaceV5("crazygames").lock).not.toBe(saveNamespaceV5("standalone").lock);
 });
});
