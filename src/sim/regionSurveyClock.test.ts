import { recoverSurveyJournal } from "./surveyJournal";
import { expect, it, vi } from "vitest";
import { Handler } from "./handler";
import { buildNeighborLocal } from "./neighborLocal";
import { startNeighborEconomy } from "./neighborEconomy";
import type { Region, Neighbor } from "./region";
import type { SaveV4 } from "./types";
const now=1800000000000, city={lng:42,lat:56,name:"Home",foundedAt:now};
const n:Neighbor={id:"test",name:["test","test"],lat:56,lng:42.13,population:28,form:"republic"};
n.economy=startNeighborEconomy(n,"timber");
it("an asynchronous survey preserves tick, speed and command ordering at x4",async()=>{
  const local=(await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})))!;
  async function run(slow:boolean){
    let raw:SaveV4|undefined;
    let done!:(r:Region)=>void;
    const survey=()=>new Promise<Region>(resolve=>{done=resolve;});
    const h=new Handler({get:async()=>raw,put:async r=>{raw=structuredClone(r);},clear:async()=>{}},()=>{},undefined,undefined,undefined,undefined,survey,true);
    const region={neighbors:[{...n,local:structuredClone(local)}]};
    await h.handle({t:"found",city,now,elevation:200});
    if(!slow){done(region);await h.idle();}
    await h.handle({t:"speed",speed:4,now});
    for(let i=1;i<=40;i++)h.tick(now+i*250);
    if(slow){done(region);await h.idle();}
    await h.handle({t:"flush"});
    return raw!;
  }
  const quick=await run(false),late=await run(true);
  console.info("survey x4: home / early / late",late.sim.gameMinutes,quick.sim.region!.neighbors[0].local!.gameMinutes,late.sim.region!.neighbors[0].local!.gameMinutes);
  expect(late.sim.gameMinutes).toBe(160);
  expect(late.sim.region!.neighbors[0].local!.gameMinutes).toBe(160);
  expect(late).toEqual(quick);
});

it("accepts a survey after 30 seconds; flush journals an unacknowledged road across tab close",async()=>{
 const local=(await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})))!;
 const road={t:"cmd" as const,id:8,cmd:{type:"addRoad" as const,kind:"dirt" as const,pts:[[0,0],[120,0]] as [number,number][],snapTol:1,labor:[0]}};
 const region=()=>({neighbors:[{...n,local:structuredClone(local)}]});
 let raw:SaveV4|undefined;const messages:string[]=[];
 const storage={get:async()=>structuredClone(raw),put:async(r:SaveV4)=>{raw=structuredClone(r);},clear:async()=>{}};
 let done!:(r:Region)=>void;
 const worker=()=>new Handler(storage,m=>messages.push(m.t+("pending" in m?":"+m.pending:"")),undefined,undefined,undefined,undefined,()=>new Promise<Region>(ok=>{done=ok;}),true);
 vi.useFakeTimers();
 try{
   const first=worker();await first.handle({t:"found",city,now,elevation:200});
   await first.handle({t:"speed",speed:4,now});await first.handle(road);
   for(let ms=250;ms<=31000;ms+=250)first.tick(now+ms);
   await vi.advanceTimersByTimeAsync(31000);
   expect(messages).not.toContain("regionSurvey:false");
   await first.handle({t:"flush"});
   const checkpoint=structuredClone(raw)!;
   expect(Object.values(checkpoint.sim.roads.edges)).toHaveLength(0);
   done(region());await first.idle();
   expect(raw!.sim.region!.neighbors[0].local!.gameMinutes).toBe(490);
   expect(Object.values(raw!.sim.roads.edges)).toHaveLength(1);
   const completed=structuredClone(raw)!;
   // A fresh worker reads exactly the durable checkpoint captured at pagehide.
   raw=checkpoint;
   const second=worker();await second.handle({t:"load",now:now+86400000,legacy:null});
   done(region());await second.idle();
   expect(raw!.sim.gameMinutes).toBe(completed.sim.gameMinutes);
   expect(raw!.sim.roads).toEqual(completed.sim.roads);
   expect(raw!.sim.region).toEqual(completed.sim.region);
   expect(raw).not.toHaveProperty("regionJournal");
 }finally{vi.useRealTimers();}
});

it("coalesces waiting survey commands, pins flush clocks and replays each road once", async () => {
  const saved: SaveV4[] = [];
  let release!: () => void;
  const gate = new Promise<void>((ok) => { release = ok; });
  let collecting = false;
  const ack: number[] = [];
  const h = new Handler({
    get: async () => null,
    put: async (s) => {
      if (!collecting) return;
      saved.push(structuredClone(s));
      if (saved.length === 1) await gate;
    },
    clear: async () => {},
  }, (m) => { if (m.t === "cmdResult" && m.ok) ack.push(m.id); },
  undefined, undefined, undefined, undefined, () => new Promise<Region>(() => {}));
  await h.handle({ t: "found", city, now, elevation: 0 });
  collecting = true;
  const road = (id: number) => h.handle({ t: "cmd", id, cmd: {
    type: "addRoad", kind: "path", pts: [[(id - 1) * 50, 0], [id * 50, 0]], snapTol: 5, labor: [10],
  } });
  const first = road(1);
  await Promise.resolve();
  const waiting = [first, road(2), road(3)];
  h.tick(now + 250);
  const flush = h.handle({ t: "flush" });
  h.tick(now + 500); // replaces the last clock block in the live journal
  waiting.push(flush, road(4), road(5));
  expect(ack).toEqual([]);
  release();
  await Promise.all(waiting);
  const logs = saved.map((s) => recoverSurveyJournal(s, now + 500)!.inputs.slice(0, -2));
  expect(logs.map((xs) => xs.filter((x) => x.t === "cmd").length)).toEqual([1, 3, 3, 5]);
  expect(logs.map((xs) => xs.find((x) => x.t === "clocks")?.count)).toEqual([undefined, undefined, 1, 2]);
  expect(ack).toEqual([]);
  await h.handle({ t: "skipRegionSurvey" });
  await h.idle();
  expect(ack).toEqual([1, 2, 3, 4, 5]);
  expect(Object.keys(saved.at(-1)!.sim.roads.edges)).toHaveLength(5);
  expect(saved.at(-1)).not.toHaveProperty("regionJournal");
});
