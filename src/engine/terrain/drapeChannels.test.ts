import {describe,expect,it} from "vitest";
import {drapeChannels} from "./drapeChannels";

describe("shared source worker lanes",()=>{
  it("isolates IDs, responses, cancellation and ownership",()=>{
    const sent: any[]=[];
    const physical={postMessage:(m:unknown)=>sent.push(m),onmessage:null as ((e:MessageEvent)=>void)|null,terminate:()=>sent.push("terminated")};
    const [paint,habitat]=drapeChannels(physical as unknown as Worker);
    const results:number[][]=[[],[]];
    paint.onmessage=e=>results[0].push(e.data.id);
    habitat.onmessage=e=>results[1].push(e.data.id);
    paint.postMessage({type:"load",id:12,z:15,x:1,y:2});
    habitat.postMessage({type:"load",id:12,z:15,x:1,y:2});
    habitat.postMessage({type:"cancel",id:12});
    expect(sent.map(m=>[m.id,m.habitat])).toEqual([[24,false],[25,true],[25,true]]);
    physical.onmessage!(new MessageEvent("message",{data:{id:25,ok:true}}));
    expect(results).toEqual([[],[12]]);
    habitat.terminate();expect(sent).toHaveLength(3);
    physical.onmessage!(new MessageEvent("message",{data:{id:24,ok:true}}));
    expect(results).toEqual([[12],[12]]);
    paint.terminate(); expect(sent[3]).toBe("terminated");
  });
});
