import {withStock} from "./storage";
import {rebalanceJobs} from "./people";
import { startWeather } from "./weather";
import { produceStep } from "./production";
import { homesOf } from "./buildings";
import { parseSave } from "./save";
import {makeWildland,WILD_SIDE} from "./wildland";
import { it,expect } from "vitest";
import { buildNeighborLocal,advanceNeighborLocal,retryNeighborExpansion,neighborSite } from "./neighborLocal";
import { startNeighborEconomy } from "./neighborEconomy";
import type { Neighbor } from "./region";
const seed=(population:number):Neighbor=>{
  const n:Neighbor={id:"ecology",name:["Test","Test"],lat:56,lng:42,population,form:"monarchy"};
  n.economy=startNeighborEconomy(n,"timber");return n;
};
it("uses forest only inside the actual building reach",async()=>{
  const s=await buildNeighborLocal(seed(90),async(x,y)=>({land:Math.hypot(x,y)>=220?"forest":"meadow",slope:0,elevation:200}));
  expect(s).toBeDefined();
  const cutters=Object.values(s!.buildings).filter(b=>b.template==="woodcutter");
  console.log("cutters",cutters.map(b=>({x:b.lot.cx,forest:b.site?.forest})));
  expect(cutters.length).toBeGreaterThan(0);
  for(const b of cutters){expect(Math.hypot(b.lot.cx,b.lot.cy)+150).toBeGreaterThan(220);expect(b.site!.forest).toBeGreaterThanOrEqual(.1);expect(b.site!.forest).toBeLessThan(.5);}
});
it("seeds all integer village sizes 14 through 100 on surveyed dry terrain",async()=>{
  const failures:number[]=[];
  for(let n=14;n<=100;n++){
    const s=await buildNeighborLocal(seed(n),async()=>({land:"meadow",slope:0,elevation:200}));
    if(!s||Object.keys(s.residents).length!==n)failures.push(n);
  }
  console.log("failed sizes",failures);
  expect(failures).toEqual([]);
},60000);

it("runs real seasonal weather with surveyed habitat",async()=>{
  const n=seed(28);
  const local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}),undefined,{
    weather:{lat:n.lat,lng:n.lng,elev:200,seed:123456,phase:0}, wildland:makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true),
  });
  expect(local?.weather.site?.lat).toBe(n.lat);
  let s=local!;const minmax:number[]=[];
  for(let i=0;i<32;i++){s=advanceNeighborLocal(s);minmax.push(s.weather.now.temp);}
  console.log("weather min/max",Math.min(...minmax),Math.max(...minmax),"unique temperatures",new Set(minmax).size);
  expect(new Set(minmax).size).toBeGreaterThan(10);
  expect(Math.max(...minmax)-Math.min(...minmax)).toBeGreaterThan(10);
});

it("retries missing extension terrain without touching the old city",async()=>{
  const n=seed(28),local=await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200}));expect(local).toBeDefined();
  const original=JSON.stringify(local);
  const lost=await retryNeighborExpansion(local!,async()=>{throw new Error("tile unavailable");});
  expect(lost.complete).toBe(false);expect(lost.plan).toBeUndefined();
  const retry=await retryNeighborExpansion(local!,async()=>({land:"forest",slope:0,elevation:200}));
  expect(retry.complete).toBe(true);expect(retry.plan?.labor).toBeGreaterThan(0);
  expect(Object.keys(retry.terrain).length).toBeGreaterThan(Object.keys(local!.zones.terrain).length);
  expect(JSON.stringify(local)).toBe(original);
  const wet=await retryNeighborExpansion(local!,async()=>({land:"water",slope:0,elevation:200}));
  expect(wet.complete).toBe(true);expect(wet.plan).toBeUndefined();
});

it("finds distant forest only within the woodcutter's own work radius and measures actual output",async()=>{
  const n=seed(90);
  const local=await buildNeighborLocal(n,async(x,y)=>({land:Math.hypot(x,y)>=260?"forest":"meadow",slope:0,elevation:200}));
  expect(local).toBeDefined();
  const b=Object.values(local!.buildings).find(b=>b.template==="woodcutter");
  expect(b).toBeDefined();
  const samples=await neighborSite(b!.lot.cx,b!.lot.cy,150,async([x,y])=>({land:Math.hypot(x,y)>=260?"forest":"meadow",slope:0}));
  expect(Math.hypot(b!.lot.cx,b!.lot.cy)+150).toBeGreaterThan(260);
  expect(b!.site?.forest).toBe(samples?.forest);
  expect((await neighborSite(60,0,150,async([x,y])=>({land:Math.hypot(x,y)>=260?"forest":"meadow",slope:0})))?.forest).toBe(0);
  let s=rebalanceJobs(withStock({...local!,levers:{...local!.levers,jobs:{...local!.levers.jobs,materials:3}}},{...local!.stock,logs:0,planks:0})),made=0;
  for(let i=0;i<8;i++){s=advanceNeighborLocal(s);made+=s.prod.yesterday[b!.id]??0;}
  console.log("forest beyond radius 260m",{oldX:60,oldReach:210,actualX:b!.lot.cx,forest:b!.site!.forest,logsMade8days:made});
  expect(made).toBeGreaterThan(0);
});
it("compares actual winter series at 15° and 70° latitude and isolates weather-only production",async()=>{
  const t=24*1440;
  const habitat=makeWildland(new Uint8Array(WILD_SIDE*WILD_SIDE).fill(1),true);
  const flat=async()=>({land:"forest" as const,slope:0,elevation:200});
  const profile=(lat:number)=>({lat,lng:42,elev:200,seed:123456,phase:0});
  const locals=await Promise.all([15,70].map(async lat=>{
    const n=seed(90);n.lat=lat;return (await buildNeighborLocal(n,flat,undefined,{weather:profile(lat),gameMinutes:t,wildland:habitat}))!;
  }));
  const rows=[];
  for(const initial of locals){
    const b=Object.values(initial.buildings).find(b=>b.template==="woodcutter")!;
    let s=rebalanceJobs(withStock({...initial,levers:{...initial.levers,jobs:{...initial.levers.jobs,materials:3}}},{...initial.stock,logs:0,planks:0}));
    const temps:number[]=[],logs:number[]=[];
    for(let i=0;i<8;i++){s=advanceNeighborLocal(s);temps.push(s.weather.now.temp);logs.push(s.prod.yesterday[b.id]??0);}
    rows.push({lat:initial.weather.site!.lat,temps:temps.map(x=>+x.toFixed(2)),logs:logs.map(x=>+x.toFixed(3)),sum:logs.reduce((a,b)=>a+b,0)});
  }
  console.log("winter series",JSON.stringify(rows));
  expect(rows[0].temps.reduce((a,b)=>a+b,0)/8).toBeGreaterThan(rows[1].temps.reduce((a,b)=>a+b,0)/8);
  const seedTown=seed(90);
  let town=(await buildNeighborLocal(seedTown,flat))!;
  for(let i=0;i<8;i++)town=advanceNeighborLocal(town);
  const b=Object.values(town.buildings).find(b=>b.template==="sawpit"&&b.state==="active")!;
  expect(b).toBeDefined();
  const base=rebalanceJobs(withStock({...town,levers:{...town.levers,jobs:{...town.levers.jobs,materials:3}}},{...town.stock,logs:100,planks:0}));
  // The exact same stocked, staffed sawmill at an actual winter morning from
  // each latitude; the climate generator, not a hand-crafted Weather object.
  const comparisons=[];
  expect(Object.values(base.residents).some(r=>r.job===b.id)).toBe(true);
  for(let i=0;i<8;i++){
    const when=t+i*1440;
    const pair=[15,70].map(lat=>{
      const weather=startWeather(profile(lat),when);
      const input={...base,gameMinutes:when,weather};
      const next=produceStep(input,1,1);
      return {lat,temp:weather.now.temp,planks:(next.prod.today[b.id]??0)-(base.prod.today[b.id]??0)};
    });
    comparisons.push(pair);
  }
  console.log("isolated weather",JSON.stringify(comparisons));
  expect(comparisons[0][1].planks/comparisons[0][0].planks).toBeCloseTo(.85); expect(comparisons[7][1].planks).toBeCloseTo(comparisons[7][0].planks);
});
it("seeds all sizes on several geographic seeds, preserves family graph, and grows past 100 on actual ticks",async()=>{
  let cases=0;
  for(const [lat,lng] of [[56,42],[15,17],[70,-80],[-33,151],[40,-74]]){
    for(let size=14;size<=100;size++){
      const n=seed(size);n.lat=lat;n.lng=lng;
      const s=await buildNeighborLocal(n,async()=>({land:"meadow",slope:0,elevation:200}));
      expect(s,`${lat}/${lng} pop ${size}`).toBeDefined();
      expect(Object.keys(s!.residents)).toHaveLength(size);
      const members=new Set<number>(),homes=new Map<number,number>();
      for(const h of Object.values(s!.households)){
        expect(h.home).not.toBeNull();expect(s!.buildings[h.home!]?.zone).toBe("res");
        homes.set(h.home!,1+(homes.get(h.home!)??0));
        for(const id of h.members){
          expect(members.has(id)).toBe(false);members.add(id);
          const r=s!.residents[id];expect(r.household).toBe(h.id);
          if(r.spouse!==null){expect(s!.residents[r.spouse]?.spouse).toBe(id);expect(s!.residents[r.spouse]?.household).toBe(h.id);}
          for(const parent of [r.mother,r.father])if(parent!==undefined){expect(s!.residents[parent]).toBeDefined();expect(s!.residents[parent].household).toBe(h.id);}
        }
      }
      expect(members.size).toBe(size);
      for(const [id,count] of homes)expect(count).toBeLessThanOrEqual(homesOf(s!.buildings[id]));
      cases++;
    }
  }
  const n=seed(90);
  let town=(await buildNeighborLocal(n,async()=>({land:"forest",slope:0,elevation:200})))!;
  let days=0;
  while(Object.keys(town.residents).length<=100&&days<64){town=advanceNeighborLocal(town);days++;}
  const grown=Object.keys(town.residents).length;
  expect(grown).toBeGreaterThan(100);
  const save=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:{...town,region:{neighbors:[{...n,population:grown,local:town}]}}},1);
  expect(Object.keys(save!.sim.region!.neighbors[0].local!.residents)).toHaveLength(grown);
  const next=advanceNeighborLocal(save!.sim.region!.neighbors[0].local!);
  expect(next.gameMinutes).toBe(town.gameMinutes+1440);
  console.log("matrix and grown",{cases,days,grown,reloaded:Object.keys(save!.sim.region!.neighbors[0].local!.residents).length,next:Object.keys(next.residents).length});
},60000);
