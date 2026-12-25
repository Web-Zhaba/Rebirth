import type { Storage } from "./handler";
import type { SaveV4 } from "./types";
import {saveNamespaceV5,type SaveStorage} from "./saveNamespace";
import type {SaveV5} from "./worldTypes";

const STORE="save", KEY="current";
function open(name:string):Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(name,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
async function run<T>(name:string,mode:IDBTransactionMode,fn:(s:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await open(name);
  try{return await new Promise<T>((resolve,reject)=>{
    const tx=db.transaction(STORE,mode),req=fn(tx.objectStore(STORE));
    tx.oncomplete=()=>resolve(req.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
}
function slot<S>(name:string):SaveStorage<S>{
  return {get:()=>run(name,"readonly",s=>s.get(KEY)),put:async v=>{await run(name,"readwrite",s=>s.put(v,KEY));},
    clear:async()=>{await run(name,"readwrite",s=>s.delete(KEY));}};
}
// The original v4 path and migration checkpoints stay unchanged.
const oldDb=import.meta.env.MODE==="swiss-pilot"?"rebirth-swiss-pilot-v1":"rebirth";
export const idbStorage:Storage={...slot<SaveV4>(oldDb),keepOld:async(raw,version)=>{
  const key=`before-v${version+1}`;
  if((await run(oldDb,"readonly",s=>s.getKey(key)))===undefined)await run(oldDb,"readwrite",s=>s.put(raw,key));
}};
export function idbStorageV5(swiss=false):SaveStorage<SaveV5> {return slot(saveNamespaceV5("",swiss).db);}
// Never create an empty old DB for an archive lookup. Abort on first creation even on browsers lacking databases().
export async function readLegacyIdbV5(swiss=false):Promise<unknown>{
  const ns=saveNamespaceV5("",swiss);
  return (await readExisting(ns.deferredDb))??readExisting(ns.legacyDb);
}
async function readExisting(name:string):Promise<unknown>{
  if(indexedDB.databases&&!(await indexedDB.databases()).some(db=>db.name===name))return undefined;
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(name);let absent=false;
    req.onupgradeneeded=()=>{absent=true;req.transaction!.abort();};
    req.onerror=()=>absent?resolve(undefined):reject(req.error);
    req.onsuccess=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains(STORE)){db.close();resolve(undefined);return;}
      const tx=db.transaction(STORE,"readonly"),r=tx.objectStore(STORE).get(KEY);
      tx.oncomplete=()=>{db.close();resolve(r.result);};tx.onabort=tx.onerror=()=>{db.close();reject(tx.error);};
    };
  });
}
