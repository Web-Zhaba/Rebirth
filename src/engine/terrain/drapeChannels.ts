import type { TileWorkerPort } from "../stream/demStream";
import type { DrapeRequest } from "../bake/drapeWorker";

// Two schedulers, one source-fetch/parse cache. Encode lane in the request's low
// bit so late answers or cancellation in one scheduler can never affect the other.
export function drapeChannels(worker:Worker): [TileWorkerPort,TileWorkerPort] {
  const open=new Set([0,1]);
  const lane=(i:number):TileWorkerPort=>({
    onmessage:null,
    onerror:null,
    postMessage(m:DrapeRequest){
      if(open.has(i))worker.postMessage({...m,id:m.id*2+i,habitat:i===1});
    },
    terminate(){
      open.delete(i);
      if(!open.size)worker.terminate();
    },
  });
  const ports:[TileWorkerPort,TileWorkerPort]=[lane(0),lane(1)];
  worker.onmessage=e=>{
    const i=e.data.id%2;
    if(open.has(i))ports[i].onmessage?.call(worker,new MessageEvent("message",{data:{...e.data,id:Math.floor(e.data.id/2)}}));
  };
  worker.onerror=e=>{for(const i of open)ports[i].onerror?.call(worker,e);};
  return ports;
}
