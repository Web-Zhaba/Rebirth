import {it,expect} from "vitest";
import {advanceNeighborTick,buildNeighborLocal} from "./neighborLocal";
import {startNeighborEconomy} from "./neighborEconomy";
import {surveyStreets,finishedStreets,needsStreetSurvey} from "./neighborDistrict";
import {Handler} from "./handler";
import {addRoad} from "./roads";
import {regenerateCells} from "./zones";
import {makeWildland,WILD_SIDE} from "./wildland";
import {startWeather} from "./weather";
import type {Neighbor,Region} from "./region";
import type {SaveV4,SimState} from "./types";
import {parseSave} from "./save";
const n:Neighbor={id:"frontier",name:["Frontier","Frontier"],lat:56,lng:42,population:36,form:"monarchy"};n.economy=startNeighborEconomy(n,"timber");
const flat=async()=>({land:"forest" as const,slope:0,elevation:180});
async function scan(n:Neighbor):Promise<Neighbor>{
 const local=n.local!;const out=await surveyStreets(n,local,flat);expect(out.complete).toBe(true);
 return {...n,local:{...local,zones:{...local.zones,terrain:out.terrain}},surveyedStreets:finishedStreets(local),surveyedExpansion:true,expansion:out.plan};
}
it("pays for multiple demand-led streets, renews surveys, and inhabits the additions",async()=>{
 const initial=(await buildNeighborLocal(n,flat))!;
 let village=await scan({...n,local:initial});
 const roadEvents:{day:number;edges:number;population:number;buildings:number}[]=[];
 const hours:number[]=[];
 for(let i=0;i<100*144;i++){
  const prev=village.local!,local=advanceNeighborTick(prev,village.expansion);
  village={...village,local,population:Object.keys(local.residents).length};
  const e=Object.values(local.roads.edges).find(r=>!prev.roads.edges[r.id]);
  if(e){expect(e.done).toBeLessThan(e.labor);hours.push(e.labor);}
  if(finishedStreets(local)>finishedStreets(prev)){
   roadEvents.push({day:Math.floor(local.gameMinutes/1440)+1,edges:finishedStreets(local),population:village.population,buildings:Object.keys(local.buildings).length});
   expect(needsStreetSurvey(village)).toBe(true);village=await scan(village);
  }
  if(roadEvents.length>=3&&Object.values(local.buildings).some(b=>b.state==="active"&&b.created>0&&Math.abs(b.lot.cy)>55))break;
 }
 console.info("DISTRICT GROWTH",JSON.stringify({roadEvents,hours,pop:village.population,buildings:Object.keys(village.local!.buildings).length,nodes:village.local!.roads.nodes,stock:village.local!.stock}));
 expect(roadEvents.length).toBeGreaterThanOrEqual(2);
 const degree=new Map<number,number>();for(const e of Object.values(village.local!.roads.edges)){degree.set(e.a,(degree.get(e.a)??0)+1);degree.set(e.b,(degree.get(e.b)??0)+1);}
 expect(Math.max(...degree.values())).toBeGreaterThanOrEqual(3);
 expect(hours.every(x=>x>0)).toBe(true);
 expect(Object.values(village.local!.buildings).some(b=>b.state==="active"&&b.created>0&&(b.lot.cx<0||b.lot.cx>240||Math.abs(b.lot.cy)>55))).toBe(true);
 const home={...initial,region:{neighbors:[village]}};
 const loaded=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:home},1)!;
 expect(loaded.sim.region!.neighbors[0].surveyedStreets).toBe(village.surveyedStreets);
 expect(loaded.sim.region!.neighbors[0].expansion).toEqual(village.expansion);
},20000);

it("the live worker renews the frontier on road completion without a reload or rebuilding the roster",async()=>{
 const city={name:"Home",lng:40,lat:56,foundedAt:1800000000000},now=city.foundedAt;
 const base=(await buildNeighborLocal(n,flat))!,env={lat:n.lat,lng:n.lng,elev:180,seed:42,phase:0};
 let seed=await scan({...n,local:{...base,weather:startWeather(env,0),wildland:makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true)}});
 const plan=seed.expansion!,local=seed.local!;
 const road=addRoad(local.roads,[plan.from,plan.to],"dirt",1,[plan.labor]);expect(road.ok).toBe(true);
 if(!road.ok)throw Error(road.reason);
 const edge=road.graph.edges[road.added[0]];edge.done=edge.labor-.01;
 local.roads=road.graph;local.zones={...local.zones,cells:regenerateCells(local.roads,[],local.zones.terrain)};
 let saved:SaveV4={version:4,city,sim:{...base,realTime:now,region:{neighbors:[seed],networkVersion:2,links:[],origin:[40,56]}}};
 let calls=0;
 const h=new Handler({get:async()=>structuredClone(saved),put:async v=>{saved=structuredClone(v);},clear:async()=>{}},()=>{},undefined,undefined,undefined,undefined,async(_origin,r)=>{
  calls++;return {...r!,neighbors:await Promise.all(r!.neighbors.map(scan))};
 },true);
 await h.handle({t:"load",now,legacy:null});await h.idle();expect(calls).toBe(0);
 await h.handle({t:"speed",speed:4,now});
 for(let i=1;i<=180 && !calls;i++){h.tick(now+250*i);await h.idle();}
 await h.handle({t:"flush"});expect(calls).toBe(1);
 const live=saved.sim.region!.neighbors[0];expect(live.surveyedStreets).toBe(2);expect(finishedStreets(live.local!)).toBe(2);
 expect(live.local!.gameMinutes).toBe(saved.sim.gameMinutes);
 expect(Object.keys(live.local!.residents)).toEqual(Object.keys(local.residents));
 expect(live.expansion?.from).not.toEqual(undefined);
 console.info("WORKER FRONTIER",JSON.stringify({calls,finished:live.surveyedStreets,minute:live.local!.gameMinutes,next:live.expansion?.to}));
});
