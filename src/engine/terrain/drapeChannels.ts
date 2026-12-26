import { supervisedTileWorker, type TileWorkerPort } from "../stream/demStream";
import type { DrapeRequest } from "../bake/drapeWorker";

// Two schedulers, one source-fetch/parse cache. Encode lane in the request's low
// bit so late answers or cancellation in one scheduler can never affect the other.
export function drapeChannels(makeWorker: () => TileWorkerPort): [TileWorkerPort,TileWorkerPort] {
  const worker=supervisedTileWorker(makeWorker);
  const open=new Set([0,1]);
  const running=[new Set<number>(),new Set<number>()];
  const lane=(i:number):TileWorkerPort=>({
    onmessage:null,
    onerror:null,
    postMessage(m:DrapeRequest){
      if(!open.has(i))return;
      if(m.type==="load")running[i].add(m.id);
      else running[i].delete(m.id);
      worker.postMessage({...m,id:m.id*2+i,habitat:i===1});
    },
    terminate(){
      if(!open.delete(i))return;
      for(const id of running[i])worker.postMessage({type:"cancel",id:id*2+i});
      running[i].clear();
      if(!open.size)worker.terminate();
    },
  });
  const ports:[TileWorkerPort,TileWorkerPort]=[lane(0),lane(1)];
  worker.onmessage=e=>{
    const i=e.data.id%2;
    const id=Math.floor(e.data.id/2);
    if(!open.has(i)||!running[i].delete(id))return;
    ports[i].onmessage?.call(worker as Worker,new MessageEvent("message",{data:{...e.data,id}}));
  };
  worker.onerror=e=>{for(const i of open)ports[i].onerror?.call(worker as Worker,e);};
  return ports;
}
