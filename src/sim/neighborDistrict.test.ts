import {it,expect} from "vitest";
import {advanceNeighborTick,buildNeighborLocal} from "./neighborLocal";
import {startNeighborEconomy} from "./neighborEconomy";
import {surveyStreets,finishedStreets,needsStreetSurvey,ANCHORS_PER_SURVEY} from "./neighborDistrict";
import {Handler} from "./handler";
import {makeFrame} from "../world/frame";
import {playerBuildPolicy,playerLandMask} from "./neighborCollision";
import {emptyZones} from "./zones";
import {addRoad,emptyRoads} from "./roads";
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
 const live=saved.sim.region!.neighbors[0];expect(live.surveyedStreets).toBe(finishedStreets(base)+1);expect(finishedStreets(live.local!)).toBe(live.surveyedStreets);
 expect(live.local!.gameMinutes).toBe(saved.sim.gameMinutes);
 expect(Object.keys(live.local!.residents)).toEqual(Object.keys(local.residents));
 expect(live.expansion?.from).not.toEqual(undefined);
 console.info("WORKER FRONTIER",JSON.stringify({calls,finished:live.surveyedStreets,minute:live.local!.gameMinutes,next:live.expansion?.to}));
});

it("searches an older T exit and keeps a bounded continuation for larger flooded networks",async()=>{
 const base=(await buildNeighborLocal(n,flat))!;
 const make=(count:number)=>{let roads=emptyRoads();
  function add(from:[number,number],to:[number,number]){
   const r=addRoad(roads,[from,to],"dirt",1,[90]);if(!r.ok)throw Error(r.reason);
   roads=r.graph;for(const e of Object.values(roads.edges))e.done=e.labor;
  }
  for(let i=0;i<count;i++)add([i*96,0],[(i+1)*96,0]);
  for(let i=1;i<count;i++)add([i*96,0],[i*96,96]);
  return {...base,roads,buildings:{},zones:emptyZones()};
 };
 let polls=0;
 const waterEast=async(x:number)=>{polls++;return {land:x>4?"water" as const:"forest" as const,slope:0,elevation:180};};
 let local=make(2);let out=await surveyStreets(n,local,waterEast);
 expect(out.complete).toBe(true);expect(out.plan?.from).toEqual([0,0]);expect(out.plan?.labor).toBeCloseTo(115.2);
 local=make(12);polls=0;out=await surveyStreets(n,local,waterEast);
 expect(out.plan).toBeUndefined();expect(out.search?.next).toBe(ANCHORS_PER_SURVEY);expect(polls).toBeLessThanOrEqual(ANCHORS_PER_SURVEY*3*25);
 let state:Neighbor={...n,local,surveyedStreets:finishedStreets(local),frontierSearch:out.search};
 expect(needsStreetSurvey(state)).toBe(false);let pages=1;
 while(!out.plan&&out.search!.next>0&&pages<10){
  state={...state,local:{...state.local!,gameMinutes:state.local!.gameMinutes+1440}};expect(needsStreetSurvey(state)).toBe(true);
  out=await surveyStreets(state,state.local!,waterEast);state={...state,frontierSearch:out.search,expansion:out.plan};pages++;
 }
 expect(out.plan?.from).toEqual([0,0]);expect(pages).toBeGreaterThan(1);
 const drowned=async()=>({land:"water" as const,slope:0,elevation:0});
 local=make(2);out=await surveyStreets(n,local,drowned);expect(out.plan).toBeUndefined();
 expect(needsStreetSurvey({...n,local:{...local,gameMinutes:72*1440},surveyedStreets:finishedStreets(local),frontierSearch:out.search})).toBe(false);
 console.info("FRONTIER PAGES",JSON.stringify({pages,oldEndWork:115.2,cap:ANCHORS_PER_SURVEY,drownedGates:out.search?.gates.length}));
});
it("the actual worker wakes once after a player removes a blocking field; reload, unrelated actions and polls do not fetch again",async()=>{
 const city={name:"Home",lng:41.9,lat:56,foundedAt:1800000000000},now=city.foundedAt,origin:[number,number]=[city.lng,city.lat];
 const base=(await buildNeighborLocal(n,flat))!,lf=makeFrame(n.lat,n.lng),hf=makeFrame(city.lat,city.lng);
 const pts=([[ -700,-700],[700,-700],[700,700],[-700,700]] as [number,number][]).map(([x,y])=>hf.toLocal(...lf.toLngLat(x,y)));
 const local={...base,weather:startWeather({lat:n.lat,lng:n.lng,elev:180,phase:0,seed:1},0),wildland:makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true)};
 const home={...base,realTime:now,zones:{...base.zones,fields:[{id:814,pts,area:1960000},{id:815,pts:[[0,220],[20,220],[20,240],[0,240]] as [number,number][],area:400}]}};
 let calls=0,samples=0;const at=async()=>{samples++;return flat();};
 async function checked(prev:Neighbor,player:SimState):Promise<Neighbor>{
  const s=prev.local!,policy=playerBuildPolicy(origin,prev,()=>playerLandMask(player));
  const result=await surveyStreets(prev,s,at,policy);
  return {...prev,local:{...s,zones:{...s.zones,terrain:result.terrain}},surveyedExpansion:true,surveyedStreets:finishedStreets(s),expansion:result.plan,frontierSearch:result.search};
 }
 const first=await checked({...n,local},home);expect(first.expansion).toBeUndefined();expect(first.frontierSearch!.gates.length).toBeGreaterThan(0);expect(samples).toBe(0);
 let saved:SaveV4={version:4,city,sim:{...home,region:{neighbors:[first],origin,networkVersion:2,links:[]}}};
 const io={get:async()=>structuredClone(saved),put:async(v:SaveV4)=>{saved=structuredClone(v);},clear:async()=>{}};
 const worker=()=>new Handler(io,()=>{},undefined,undefined,undefined,undefined,async(_o,r,_m,h)=>{calls++;return {...r!,neighbors:[await checked(r!.neighbors[0],h!)]};},true);
 let h=worker();await h.handle({t:"load",now,legacy:null});await h.idle();expect(calls).toBe(0);
 await h.handle({t:"cmd",id:1,cmd:{type:"removeField",id:815}});await h.idle();expect(calls).toBe(0);
 for(let i=1;i<=1800;i++)h.tick(now+i*250);await h.idle();expect(calls).toBe(0);expect(samples).toBe(0);
 await h.handle({t:"cmd",id:2,cmd:{type:"removeField",id:814}});await h.idle();await h.handle({t:"flush"});
 expect(calls).toBe(1);expect(saved.sim.region!.neighbors[0].expansion).toBeDefined();expect(saved.sim.region!.neighbors[0].frontierSearch).toBeUndefined();
 h=worker();await h.handle({t:"load",now:now+451000,legacy:null});await h.idle();expect(calls).toBe(1);
 console.info("FRONTIER REOPEN",JSON.stringify({calls,blockedSamples:0,openSamples:samples,settlement:saved.sim.region!.neighbors[0].id}));
});

it("a published plan remains valid until its last free corridor is occupied; paid road work is never replaced",async()=>{
 const city={name:"Home",lng:41.9,lat:56,foundedAt:1800000000000},origin:[number,number]=[city.lng,city.lat],now=city.foundedAt;
 const base=(await buildNeighborLocal(n,flat))!,lf=makeFrame(n.lat,n.lng),hf=makeFrame(city.lat,city.lng);
 let roads=emptyRoads();
 for(const ps of [[[0,0],[96,0]],[[96,0],[192,0]],[[96,0],[96,96]]]){
  const r=addRoad(roads,ps as [number,number][],"dirt",1,[90]);if(!r.ok)throw Error(r.reason);
  roads=r.graph;for(const e of Object.values(roads.edges))e.done=e.labor;
 }
 const local={...base,roads,zones:emptyZones(),buildings:{},weather:startWeather({lat:n.lat,lng:n.lng,elev:180,phase:0,seed:1},0),wildland:makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true)};
 const first=(await surveyStreets(n,local,flat)).plan!,plans=[first,...(first.alternatives??[])];expect(plans.length).toBe(6);
 const initial:Neighbor={...n,local,surveyedExpansion:true,surveyedLocal:true,surveyedStreets:finishedStreets(local),expansion:first};
 const paidRoad=addRoad(roads,[first.from,first.to],"dirt",1,[first.labor]);if(!paidRoad.ok)throw Error(paidRoad.reason);
 paidRoad.graph.edges[paidRoad.added[0]].done=first.labor*.5;
 const paid={...initial,local:{...local,roads:paidRoad.graph}},paidJSON=JSON.stringify(paid.local.roads),deny={building:()=>true,roads:()=>true};
 expect(needsStreetSurvey(paid,deny)).toBe(false);expect(JSON.stringify(paid.local.roads)).toBe(paidJSON);

 const home={...base,realTime:now};let saved:SaveV4={version:4,city,sim:{...home,region:{neighbors:[initial],origin,networkVersion:2,links:[]}}};
 const results:boolean[]=[],bursts:number[]=[];let calls=0,samples=0;
 const io={get:async()=>structuredClone(saved),put:async(v:SaveV4)=>{saved=structuredClone(v);},clear:async()=>{}};
 const worker=()=>new Handler(io,m=>{if(m.t==="cmdResult")results.push(m.ok);},undefined,undefined,undefined,undefined,async(_origin,r,_m,h)=>{
  calls++;const prev=r!.neighbors[0],s=prev.local!,policy=playerBuildPolicy(origin,prev,()=>playerLandMask(h!));
  const q=await surveyStreets(prev,s,async()=>{samples++;return flat();},policy);return {...r!,neighbors:[{...prev,expansion:q.plan,frontierSearch:q.search}]};
 },true);
 let h=worker();await h.handle({t:"load",now,legacy:null});await h.idle();expect(calls).toBe(0);
 async function field(id:number,x:number,y:number){
  const pts=([[-12,-12],[12,-12],[12,12],[-12,12]] as [number,number][]).map(([dx,dy])=>hf.toLocal(...lf.toLngLat(x+dx,y+dy)));
  await h.handle({t:"cmd",id,cmd:{type:"addField",pts}});await h.idle();expect(results.at(-1)).toBe(true);bursts.push(calls);
 }
 await field(90,900,900);expect(samples).toBe(0);
 for(let i=0;i<plans.length;i++){const p=plans[i];await field(i+1,(p.from[0]+p.to[0])/2,(p.from[1]+p.to[1])/2);if(i+1<plans.length)expect(samples).toBe(0);}
 await h.handle({t:"flush"});expect(bursts).toEqual([0,0,0,0,0,0,1]);expect(samples).toBeGreaterThan(0);
 const updated=saved.sim.region!.neighbors[0];expect(updated.expansion?.to).toEqual([-96,0]);expect(Object.keys(updated.local!.roads.edges)).toEqual(Object.keys(roads.edges));
 h=worker();await h.handle({t:"load",now,legacy:null});await h.idle();expect(calls).toBe(1);
 const committed=structuredClone(saved);committed.sim.region!.neighbors[0]=paid;saved=committed;
 h=worker();await h.handle({t:"load",now,legacy:null});await h.idle();await h.handle({t:"flush"});expect(calls).toBe(1);
 const restored=saved.sim.region!.neighbors[0].local!.roads.edges[paidRoad.added[0]];expect(restored.done).toBeCloseTo(first.labor*.5);expect(restored.labor).toBeCloseTo(first.labor);
 console.info("LATE CORRIDOR",JSON.stringify({bursts,calls,samples,next:updated.expansion?.to,paidHours:restored.done}));
});
