import type {SaveV5} from "./worldTypes";
import {rec} from "./itemLedger";

// Roads, zones and certified survey evidence are snapshots. Domain edits produce
// new graph/zone objects through copy-on-write. Mark only plain, deeply sealed
// trees created by the runtime, so identity can never hide edits or invalid data.
// A weak cache neither pins the previous map nor trusts an external revision.
const sealed=new WeakSet<object>();
function seal(value:unknown,visiting:WeakSet<object>):boolean{
  if(value===null||typeof value!=="object")return typeof value!=="function"&&typeof value!=="symbol";
  if(sealed.has(value))return true;
  if(visiting.has(value))return false;
  const proto=Object.getPrototypeOf(value);
  if(proto!==Object.prototype&&proto!==null&&proto!==Array.prototype)return false;
  visiting.add(value);
  for(const key of Reflect.ownKeys(value)){
    const d=Object.getOwnPropertyDescriptor(value,key)!;
    if(typeof key!=="string"||!("value" in d)||!seal(d.value,visiting)){visiting.delete(value);return false;}
  }
  visiting.delete(value);Object.freeze(value);sealed.add(value);return true;
}
export function isSealedCheckpointTree(v:unknown):v is object {return v!==null&&typeof v==="object"&&sealed.has(v);}
// Do not clone or touch dynamic residents, ledgers, economies, shipments or weather.
// Even freshly sealed data is fully validated once before it can enter the cache.
export function sealCheckpointGeometry(save:SaveV5):void{
  function town(v:unknown){
    if(!rec(v)||!rec(v.body))return;
    for(const tree of [v.body.roads,v.body.zones])seal(tree,new WeakSet());
  }
  town(save.sim);
  for(const detail of Object.values(save.sim.details??{}))town(detail);
  const regional=(save.sim as {regional?:unknown}).regional;
  if(rec(regional))for(const proof of (Array.isArray(regional.officialMappedCorridors)?regional.officialMappedCorridors:[]))seal(proof,new WeakSet());
}
export function validatedCheckpointTree(check:(v:unknown)=>boolean):(v:unknown)=>boolean {
  const valid=new WeakSet<object>();
  return value=>{
    if(!isSealedCheckpointTree(value))return check(value);
    if(valid.has(value))return true;
    if(!check(value))return false;
    valid.add(value);return true;
  };
}
