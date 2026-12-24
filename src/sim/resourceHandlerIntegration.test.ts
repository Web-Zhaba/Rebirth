import {describe,it,expect} from "vitest";
import {Handler} from "./handler";
import {ResourceController} from "./resourceController";
import {resourceSavePolicy,initialResourceWorld} from "./resourceRuntime";
import {withResourceSessionV5} from "./saveNamespace";
import {parseSaveV5} from "./saveV5";
import {CANON_VERSION,type SaveV5,type FoundRequest} from "./worldTypes";
import {canonicalRegion,foundingPreview} from "./worldSeed";
import {factionForNumber} from "./worldCanon";
import {tradeAccount,moneySupply} from "./marketDomain";
import type {FromWorker} from "./protocol";
const now=1800000000000;
const point=[6.7,51.15] as const;
const faction=Array.from({length:19},(_,i)=>factionForNumber(i+1)!).find(id=>foundingPreview(initialResourceWorld(),id,point).allowed)!;
const request:FoundRequest={canonVersion:CANON_VERSION,name:"QA worker",lngLat:point,factionId:faction,clientNonce:"qa.worker"};
const locked={request:async(_name:string,_options:unknown,run:(lock:unknown)=>Promise<unknown>)=>run({})} as unknown as Pick<LockManager,"request">;
describe("V5 Handler authority and recovery",()=>{
 it("uses only the new slot, rejects duplicate grant and preserves old export, then reloads and explicitly resets",async()=>{
   let raw:SaveV5|null=null,v4Writes=0,fail=false;
   const legacy={version:4,city:{name:"Synthetic legacy sentinel"},sim:{opaque:"bytes"}};
   const storage={get:async()=>raw,put:async(s:SaveV5)=>{if(fail)throw Error("QA quota");raw=structuredClone(s);},clear:async()=>{raw=null;}};
   const blocked=async():Promise<never>=>{v4Writes++;throw Error("Unexpected V4 storage");};
   const run=async(body:(h:Handler,m:FromWorker[])=>Promise<void>)=>withResourceSessionV5({
     enabled:true,locks:locked,platform:"standalone",storage,readLegacyRaw:async()=>legacy,policy:resourceSavePolicy,
   },async session=>{
     const messages:FromWorker[]=[];
     const c=new ResourceController(session,async p=>({lngLat:p,dry:true,buildable:true}),async(w,origin)=>canonicalRegion(w,origin),async()=>undefined);
     await body(new Handler({get:blocked,put:blocked,clear:blocked},m=>messages.push(m),undefined,undefined,undefined,undefined,undefined,false,c),messages);
   });
   await run(async(h,m)=>{
     await h.handle({t:"load",legacy:null,now});
     expect(m).toContainEqual({t:"resourceLegacy",present:true});
     await h.handle({t:"resource",id:1,request:{kind:"legacyArchive"}});
     expect(m.at(-1)).toEqual({t:"resourceResult",id:1,ok:true,data:legacy});
     fail=true;
     await h.handle({t:"resource",id:2,request:{kind:"found",request,now,confirmed:true}});
     expect(m.at(-1)).toEqual({t:"resourceResult",id:2,ok:true,data:{ok:false,reason:"save-failed"}});
     expect(raw).toBeNull();
     fail=false;
     await h.handle({t:"resource",id:3,request:{kind:"found",request,now,confirmed:true}});
     await h.idle();
     const save=await storage.get();expect(save).not.toBeNull();expect(parseSaveV5(save,resourceSavePolicy)).not.toBeNull();
     expect(save!.world.money.balances[tradeAccount(save!.world.playerSettlementId)]).toBe(10000);
     await h.handle({t:"resource",id:4,request:{kind:"found",request,now,confirmed:true}});
     expect(m.at(-1)).toEqual({t:"resourceResult",id:4,ok:true,data:{ok:false,reason:"already-founded"}});
     await h.handle({t:"cmd",id:5,cmd:{type:"addRoad",kind:"path",pts:[[0,0],[20,0]],snapTol:1,labor:[4]}});
     expect(m.find(x=>x.t==="cmdResult"&&x.id===5)).toMatchObject({ok:true});
     h.tick(now+10000);await h.handle({t:"speed",speed:0,now:now+10000});
     const changed=await storage.get();expect(changed!.sim.gameMinutes).toBeGreaterThan(0);
     expect(moneySupply(changed!.world.money)).toBe(moneySupply(save!.world.money));
   });
   const saved=await storage.get();
   await run(async(h,m)=>{
     await h.handle({t:"load",legacy:null,now:now+20000});await h.idle();
     expect(m.some(x=>x.t==="loaded"&&!!x.save&&x.save.city.name===request.name)).toBe(true);
     expect((await storage.get())!.sim.ledger).toEqual(saved!.sim.ledger);
     await h.handle({t:"reset",confirmed:false});expect(m.at(-1)).toEqual({t:"resetFailed"});
     expect(await storage.get()).not.toBeNull();
     await h.handle({t:"reset",confirmed:true});expect(m.at(-1)).toEqual({t:"resetDone"});
     expect(await storage.get()).toBeNull();
   });
   expect(legacy.sim.opaque).toBe("bytes");expect(v4Writes).toBe(0);
 });
});
