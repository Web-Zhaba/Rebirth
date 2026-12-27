import {describe,it,expect} from "vitest";
import {CORE_TEST_POLICY,coreFixtureV5,TEST_OWNER} from "./resourceCore.fixture";
import {withResourceSessionV5,type SaveStorage} from "./saveNamespace";
import {parseSaveV5} from "./saveV5";
import {remoteSaveStorage,serveSaveStorage} from "./savePort";
import {crazyGamesStorageV5} from "../platform/crazygamesStorage";
import type {SaveV5} from "./worldTypes";
const locks={request:async(_n:string,_o:unknown,run:(lock:unknown)=>Promise<unknown>)=>run({})} as unknown as Pick<LockManager,"request">;
const save=(q:number)=>{const s=coreFixtureV5();s.sim.ledger.owners[TEST_OWNER]=[{itemId:"food.grain",q}];return s;};
const q=(s:SaveV5)=>s.sim.ledger.owners[TEST_OWNER][0].q;
const opts=(storage:SaveStorage<SaveV5>)=>({enabled:true,locks,platform:"standalone",storage,readLegacyRaw:async()=>null,policy:CORE_TEST_POLICY});
describe("synchronously captured V5 checkpoints",()=>{
 it("captures immediately, preserves all pending barriers and excludes invalid writes",async()=>{
  let raw:SaveV5|null=save(100),captureCount=0,stagedCount=0,fail=false,release!:()=>void;
  const storage:SaveStorage<SaveV5>={get:async()=>structuredClone(raw),put:async v=>{stagedCount++;raw=structuredClone(v);},clear:async()=>{raw=null;},putCaptured:v=>{
   captureCount++;const copy=structuredClone(v);return new Promise<void>((ok,reject)=>{release=()=>{if(fail)reject(Error("quota"));else{raw=copy;ok();}};});
  }};
  await withResourceSessionV5(opts(storage),async session=>{
   expect((await session.load()).kind).toBe("loaded");
   const first=save(200),p=session.putLive!(first);expect(captureCount).toBe(1);first.sim.ledger.owners[TEST_OWNER][0].q=999;
   const second=save(300),next=session.putLive!(second);second.sim.ledger.owners[TEST_OWNER][0].q=998;
   const exported=session.exportCurrent();expect(captureCount).toBe(1);expect(stagedCount).toBe(0);release();await p;await next;expect(q(await exported as SaveV5)).toBe(300);expect(stagedCount).toBe(1);
   fail=true;const badWrite=session.putLive!(save(400));const error=expect(badWrite).rejects.toThrow("V5 save failed");release();await error;expect(q(raw!)).toBe(300);fail=false;
   const malformed=save(0);await expect(session.putLive!(malformed)).rejects.toThrow("Invalid V5 candidate");expect(captureCount).toBe(2);
   const recovered=session.putLive!(save(500));expect(captureCount).toBe(3);release();await recovered;expect(q(raw!)).toBe(500);
   await session.reset(true);await expect(session.putLive!(save(600))).rejects.toThrow("No valid V5 session");expect(raw).toBeNull();
  });
 });
 it("uses defensive snapshot when unavailable; external put always stages",async()=>{
  let raw=save(100),calls=0;const storage={get:async()=>raw,put:async(v:SaveV5)=>{raw=v;},clear:async()=>{},putCaptured:(_v:SaveV5)=>{calls++;return undefined;}};
  await withResourceSessionV5(opts(storage),async session=>{
   await session.load();const a=save(200),p=session.putLive!(a);a.sim.ledger.owners[TEST_OWNER][0].q=987;await p;expect(q(raw)).toBe(200);expect(calls).toBe(1);
   const b=save(300),p2=session.put(b);b.sim.ledger.owners[TEST_OWNER][0].q=986;await p2;expect(q(raw)).toBe(300);expect(calls).toBe(1);
  });
 });
 it("round-trips through actual MessagePort / compressed SDK mock, keeps old exact bytes",async()=>{
  const values=new Map<string,string>([["rebirth.town","legacy-v4"],["rebirth.town.v5","archived-v5"]]);
  const backend=crazyGamesStorageV5({getItem:k=>values.get(k)??null,setItem:(k,v)=>{values.set(k,v);},removeItem:k=>{values.delete(k);}});
  const {port1,port2}=new MessageChannel();serveSaveStorage(port1,backend);const remote=remoteSaveStorage<SaveV5>(port2);
  try{await withResourceSessionV5({...opts(remote),platform:"crazygames",readLegacyRaw:async()=>backend.readLegacyRaw()},async session=>{
   expect((await session.load()).kind).toBe("legacy");await session.start(save(100),true);const live=save(350),written=session.putLive!(live);live.sim.ledger.owners[TEST_OWNER][0].q=999;
   await written;const saved=parseSaveV5(await session.exportCurrent(),CORE_TEST_POLICY)!;expect(q(saved)).toBe(350);expect(values.get("rebirth.town")).toBe("legacy-v4");expect(values.get("rebirth.town.v5")).toBe("archived-v5");
  });}finally{port1.close();port2.close();}
 });
});
