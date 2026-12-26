import type {SaveV5} from "./worldTypes";
import {classifySaveV5,parseSaveV5,type SaveV5Policy,type V5Load} from "./saveV5";
import {SaveQueue} from "./saveQueue";
export interface SaveStorage<S> { get():Promise<unknown>; put(save:S):Promise<void>; clear():Promise<void>; keepOld?(raw:unknown,version:number):Promise<void>; /** Returning a promise means the complete candidate was synchronously captured (IDB put or MessagePort). Undefined means not ready; nothing written. */ putCaptured?(save:S):Promise<void>|undefined }
// Integration G opts in only when all game state can be round-tripped. A never activates the v5 entrypoint.
export const RESOURCE_V5_ENABLED = true;
// Retains the exact v5 slot and the old staged path. Can be disabled without save migration.
export const V5_CAPTURE_CHECKPOINTS = true;
export function saveNamespaceV5(platform:string,swiss=false) {
  const deferredDb=swiss?"rebirth-swiss-pilot-res-v5":"rebirth-res-v5";
  const db=swiss?"rebirth-swiss-pilot-independent-v5":"rebirth-independent-v5";
  // A shared backend needs a shared lock. Only CrazyGames writes to its independent SDK store.
  return {db, store:"save", key:"current", portalKey:"rebirth.town.independent.v5", deferredDb,deferredPortalKey:"rebirth.town.v5", legacyDb:swiss?"rebirth-swiss-pilot-v1":"rebirth",
    legacyPortalKey:"rebirth.town",legacyLocalKey:swiss?"rebirth-swiss-pilot-v1.legacy":"rebirth.save",
    lock:platform==="crazygames"?"rebirth-independent-v5-save:crazygames":db+"-save"} as const;
}
export interface ResourceSession {
  load():Promise<V5Load>; start(candidate:SaveV5,confirmedNewGame:boolean):Promise<void>;
  put(candidate:SaveV5):Promise<void>; /** For ResourceController-owned plain game records, not imported/external data. */ putLive?(candidate:SaveV5):Promise<void>; reset(confirmed:boolean):Promise<void>; exportLegacy():Promise<unknown>; exportCurrent():Promise<unknown>;
}
// Keep the callback pending for the session lifetime. No access retained by a tab after its lock is released.
export async function withResourceSessionV5(opts:{
  enabled:boolean; locks:Pick<LockManager,"request">; platform:string; swiss?:boolean; storage:SaveStorage<SaveV5>;
  readLegacyRaw:()=>Promise<unknown>; policy:SaveV5Policy;
},run:(session:ResourceSession)=>Promise<void>):Promise<"disabled"|"locked"|"closed"> {
  if(!opts.enabled)return "disabled";
  return opts.locks.request(saveNamespaceV5(opts.platform,opts.swiss).lock,{ifAvailable:true},async lock=>{
    if(!lock)return "locked" as const;
    let active=true;let kind:V5Load["kind"]|undefined;
    let persistedTowns:readonly string[]=[];
    const queue=new SaveQueue<SaveV5>(v=>opts.storage.put(v),()=>{});
    let tail:Promise<unknown>=Promise.resolve();
    let pending=0;
    function ordered<T>(task:Promise<T>):Promise<T>{
      pending++;tail=task.then(()=>{pending--;},()=>{pending--;});return task;
    }
    function serial<T>(fn:()=>Promise<T>):Promise<T> {
      if(!active)return Promise.reject(new Error("Session closed"));
      return ordered(tail.then(()=>fn()));
    }
    // Snapshot synchronously on invocation, not when an older queued write finishes.
    // The domain is allowed to create a later candidate before this promise settles.
    function staged(v:SaveV5,fn:(checked:SaveV5)=>Promise<void>):Promise<void> {
      if(!active)return Promise.reject(new Error("Session closed"));
      let copy:SaveV5;
      try{copy=structuredClone(v);}catch(e){return Promise.reject(e);}
      return serial(()=>fn(copy));
    }
    function validate(checked:SaveV5){
      if(!parseSaveV5(checked,opts.policy))throw new Error("Invalid V5 candidate");
      // A town may change owner, population or detail mode, but established IDs are never removed by gameplay.
      // An older asynchronous checkpoint must not replace a newer surveyed roster (including on pagehide).
      if(persistedTowns.some(id=>!Object.hasOwn(checked.world.settlements,id)))throw new Error("Stale V5 settlement roster");
    }
    const write=async(checked:SaveV5)=>{
      validate(checked);
      await queue.write(checked,true);if(queue.hasFailed)throw new Error("V5 save failed");
      persistedTowns=Object.keys(checked.world.settlements);
    };
    const session:ResourceSession={
      load:()=>serial(async()=>{kind=undefined;const raw=await opts.storage.get();const r=classifySaveV5(raw,raw==null?await opts.readLegacyRaw():undefined,opts.policy);kind=r.kind;persistedTowns=r.kind==="loaded"?Object.keys(r.save.world.settlements):[];return r;}),
      start:(v,confirmed)=>staged(v,async checked=>{if(!confirmed||(kind!=="missing"&&kind!=="legacy"))throw new Error("New V5 game not approved or slot occupied");await write(checked);kind="loaded";}),
      put:v=>staged(v,async checked=>{if(kind!=="loaded")throw new Error("No valid V5 session");await write(checked);}),
      putLive:v=>{
        // Never bypass an older command, pending write, reset or export. If the
        // backend cannot synchronously capture the data, keep the old detached
        // staging behavior. The full V5 schema and its cross-town invariants
        // are identical. In the native path IDB / MessagePort *is* the detached
        // snapshot, so no additional giant structuredClone is required.
        if(!V5_CAPTURE_CHECKPOINTS||!active||pending!==0||kind!=="loaded"||!opts.storage.putCaptured)return session.put(v);
        try{
          validate(v);
          const roster=Object.keys(v.world.settlements);
          const writing=opts.storage.putCaptured(v);
          if(!writing)return session.put(v);
          return ordered(writing.then(()=>{persistedTowns=roster;},()=>{throw new Error("V5 save failed");}));
        }catch(e){return Promise.reject(e);}
      },
      reset:confirmed=>serial(async()=>{if(!confirmed||kind===undefined)throw new Error("Reset not confirmed");await opts.storage.clear();persistedTowns=[];kind=undefined;}),
      exportLegacy:()=>serial(opts.readLegacyRaw),exportCurrent:()=>serial(()=>opts.storage.get()),
    };
    try{await run(session);}finally{active=false;await tail;}return "closed" as const;
  });
}
