import {describe,it,expect} from "vitest";
import {buildNeighborLocal} from "./neighborLocal";
import {BUILDINGS} from "./buildings";
import {previewBuilding} from "./growth";
import {buildTownModel} from "../map/townModels";
import {facadeDirection} from "../buildings/facade";
import {mappedFrontiers,neighborRoadProfile,type NeighborLayoutMap,type Point,type NeighborSample} from "./neighborLayout";
import {surveyStreets} from "./neighborDistrict";
import {startNeighborEconomy} from "./neighborEconomy";
import {availablePartnerMarkets} from "./trade";
import {parseSave} from "./save";
import {addRoad,emptyRoads,ROAD_KINDS} from "./roads";
import {CELL_SIZE,emptyZones,pointInPolygon,polygonsOverlap,segmentsDistance} from "./zones";
import type {Neighbor} from "./region";
import type {SimState} from "./types";
const village=(population=28):Neighbor=>{
  const n:Neighbor={id:"layout",name:["Layout","Layout"],form:"monarchy",lat:56,lng:42,population};
  n.economy=startNeighborEconomy(n,"timber");return n;
};
const flat:NeighborSample=async()=>({land:"forest",slope:1,elevation:180});
const roads=(s:SimState):[Point,Point][]=>Object.values(s.roads.edges).map(e=>[[s.roads.nodes[e.a].x,s.roads.nodes[e.a].y],[s.roads.nodes[e.b].x,s.roads.nodes[e.b].y]]);
const houses=(s:SimState)=>Object.values(s.buildings).filter(b=>b.zone==="res");
const centre=(p:Point[]):Point=>[p.reduce((sum,v)=>sum+v[0],0)/p.length,p.reduce((sum,v)=>sum+v[1],0)/p.length];
const ring=([x,y]:Point):Point[]=>[[x-4,y-4],[x+4,y-4],[x+4,y+4],[x-4,y+4]];
const dist=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function noCollisions(s:SimState){
  const bs=Object.values(s.buildings);
  for(let i=0;i<bs.length;i++){
    for(let j=i+1;j<bs.length;j++)expect(polygonsOverlap(bs[i].footprint,bs[j].footprint)).toBe(false);
    for(const e of Object.values(s.roads.edges)){
      const a=s.roads.nodes[e.a],b=s.roads.nodes[e.b],fp=bs[i].footprint;
      for(let j=0;j<fp.length;j++)expect(segmentsDistance([a.x,a.y],[b.x,b.y],fp[j],fp[(j+1)%fp.length])).toBeGreaterThanOrEqual(ROAD_KINDS[e.kind].width/2-.0001);
    }
  }
}
function sourceCovered(a:Point,b:Point,map:NeighborLayoutMap){
  return map.streets.some(s=>s.pts.slice(1).some((q,i)=>segmentsDistance(s.pts[i],q,a,a)<.01&&segmentsDistance(s.pts[i],q,b,b)<.01));
}
describe("AI village street layout",()=>{
  it("uses a deterministic branching settlement, distributing dwellings beyond a single road on otherwise empty terrain",async()=>{
    for(const size of [14,28,45,90]){
      const n=village(size),s=(await buildNeighborLocal(n,flat))!,other=(await buildNeighborLocal(n,flat))!;
      expect(s).toBeDefined();expect(s.roads).toEqual(other.roads);expect(s.buildings).toEqual(other.buildings);
      const points=houses(s).map(b=>centre(b.footprint));
      expect(Math.max(...points.map(p=>p[0]))-Math.min(...points.map(p=>p[0]))).toBeGreaterThan(35);
      expect(Math.max(...points.map(p=>p[1]))-Math.min(...points.map(p=>p[1]))).toBeGreaterThan(35);
      const degree=new Map<number,number>();for(const e of Object.values(s.roads.edges))for(const id of [e.a,e.b])degree.set(id,(degree.get(id)??0)+1);
      expect(Math.max(...degree.values())).toBeGreaterThanOrEqual(3);
      expect(availablePartnerMarkets(s).length).toBeGreaterThan(0);
      noCollisions(s);
    }
  });
  it("varies the complete playable geometry across geography, not just a tiny jitter on the east-west axes",async()=>{
    const headings:number[]=[],shapes=new Set<string>();
    for(const [lat,lng] of [[56,42],[15,17],[70,-80],[-33,151],[40,-74]]){
      const n={...village(90),lat,lng},s=(await buildNeighborLocal(n,flat))!;
      const nodes=Object.values(s.roads.nodes),gate=nodes.find(p=>Math.hypot(p.x,p.y)<.01)!;
      const edge=Object.values(s.roads.edges).find(e=>e.a===gate.id||e.b===gate.id)!;
      const next=s.roads.nodes[edge.a===gate.id?edge.b:edge.a];headings.push(Math.atan2(next.y,next.x));
      // Pairwise distances are rotation invariant: distinct signatures imply
      // genuine variation in the internal layout, not merely rotating one cross.
      const distances=nodes.flatMap((p,i)=>nodes.slice(i+1).map(q=>Math.round(Math.hypot(p.x-q.x,p.y-q.y)/8))).sort((a,b)=>a-b);
      shapes.add(distances.join(","));
      const degree=new Map<number,number>();for(const e of Object.values(s.roads.edges))for(const id of [e.a,e.b])degree.set(id,(degree.get(id)??0)+1);
      expect([...degree.values()].filter(d=>d>=3).length).toBeGreaterThanOrEqual(2);
      expect(availablePartnerMarkets(s).length).toBeGreaterThan(0);
    }
    expect(shapes.size).toBeGreaterThanOrEqual(4);
    expect(Math.max(...headings.map(a=>Math.abs(a-headings[0])))).toBeGreaterThan(1.0);
  });
  it("indexes a dense 2km map once and keeps only nearby source candidates",()=>{
    const streets=[{pts:[[0,0],[32,12]] as Point[]},...Array.from({length:2500},(_,i)=>{
      const x=300+(i%50)*20,y=-600+Math.floor(i/50)*24;
      return {pts:[[x,y],[x+11,y+9]] as Point[]};
    })];
    const map:NeighborLayoutMap={streets,foundations:[]};
    const t=performance.now(),index=mappedFrontiers(map);
    expect(mappedFrontiers(map)).toBe(index);expect(index([0,0])).toEqual([[32,12]]);
    for(let i=0;i<200;i++)expect(index([0,i+100])).toHaveLength(0);
    console.info("AI LAYOUT FRONTIER INDEX",JSON.stringify({segments:streets.length,queries:201,elapsedMs:performance.now()-t}));
  });
  it("keeps off-centre angled old streets, builds a surveyed gate connection, and prioritises old building positions",async()=>{
    const n=village(),cross:Point=[24,38];
    const streets=[{pts:[[-110,38],cross,[122,38]] as Point[]},{pts:[cross,[86,158]] as Point[]},{pts:[[700,700],[840,800]] as Point[]}];
    const anchors:Point[]=[[-86,48],[-68,48],[-50,48],[-32,48],[76,48],[94,48],[112,48],[-86,28],[-68,28],[-50,28],[-32,28]];
    const map:NeighborLayoutMap={streets,foundations:anchors.map(p=>({ring:ring(p)}))};
    const s=(await buildNeighborLocal(n,flat,undefined,undefined,undefined,map))!;
    expect(s).toBeDefined();const measured=roads(s).filter(([a,b])=>sourceCovered(a,b,map));
    expect(measured.length).toBeGreaterThanOrEqual(3);
    expect(roads(s).filter(([a,b])=>!sourceCovered(a,b,map)).length).toBe(1);
    expect(roads(s).some(([a,b])=>segmentsDistance(a,b,[0,0],[0,0])<=4)).toBe(true);
    expect(availablePartnerMarkets(s)[0]?.metres).toBeGreaterThan(38);
    const mapped=houses(s).filter(b=>anchors.some(p=>dist(p,centre(b.footprint))<13)).length;
    const unanchored=(await buildNeighborLocal(n,flat,undefined,undefined,undefined,{streets,foundations:[]}))!;
    const without=houses(unanchored).filter(b=>anchors.some(p=>dist(p,centre(b.footprint))<13)).length;
    expect(mapped).toBeGreaterThan(without);expect(mapped).toBeGreaterThanOrEqual(3);
    expect(s.finds?.foundations??[]).toHaveLength(0);noCollisions(s);
    const loaded=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:{...s,region:{neighbors:[{...n,local:s}]}}},1)!;
    const local=loaded.sim.region!.neighbors[0].local!;
    expect(local.roads).toEqual(s.roads);expect(availablePartnerMarkets(local)[0]?.metres).toBeCloseTo(availablePartnerMarkets(s)[0].metres);
    expect(await buildNeighborLocal({...n,local:s},async()=>{throw new Error("never resurvey old layout");},undefined,undefined,undefined,{streets:[],foundations:[]})).toBe(s);
  });
  it("uses the connected historic residential row instead of an equally accessible empty road and verifies its setback",async()=>{
    const n=village(),streets=[{pts:[[0,0],[-180,0]] as Point[]},{pts:[[0,0],[0,84]] as Point[]},{pts:[[0,84],[192,84]] as Point[]}];
    const map:NeighborLayoutMap={streets,foundations:Array.from({length:10},(_,i)=>({ring:ring([24+i*16,104])}))};
    const s=(await buildNeighborLocal(n,flat,undefined,undefined,undefined,map))!;
    expect(s).toBeDefined();
    const onOld=houses(s).filter(b=>map.foundations.some(f=>polygonsOverlap(b.footprint,f.ring)));
    expect(onOld.length).toBeGreaterThanOrEqual(7);
    expect(roads(s).filter(([a,b])=>sourceCovered(a,b,map)).length).toBeGreaterThanOrEqual(2);
    expect(houses(s).filter(b=>b.lot.cx< -30&&Math.abs(b.lot.cy)<32)).toHaveLength(0);
    expect(Object.values(s.buildings).filter(b=>b.zone!=="res"&&map.foundations.some(f=>polygonsOverlap(b.footprint,f.ring))).length).toBeLessThan(onOld.length);
    expect(availablePartnerMarkets(s).length).toBeGreaterThan(0);
    noCollisions(s);
    // Compare the generic rectangle before and after the historically inspired
    // setback. The AI renderer feeds exactly this persisted ring to townModels.
    const shifted=onOld.map(b=>{
      const c=s.zones.cells.find(c=>c.depth===0&&c.side===b.side&&Math.hypot(previewBuilding(BUILDINGS.izba,c).lot.cx-b.lot.cx,previewBuilding(BUILDINGS.izba,c).lot.cy-b.lot.cy)<.001)!;
      return {b,original:previewBuilding(BUILDINGS.izba,c)};
    }).find(({b,original})=>dist(centre(b.footprint),centre(original.footprint))>5)!;
    expect(shifted).toBeDefined();
    const {b,original}=shifted,delta:Point=[centre(b.footprint)[0]-centre(original.footprint)[0],centre(b.footprint)[1]-centre(original.footprint)[1]];
    const {angle,cx,cy,w,d}=b.lot;
    for(const [x,y] of b.footprint){
      const u=(x-cx)*Math.cos(angle)+(y-cy)*Math.sin(angle),v=-(x-cx)*Math.sin(angle)+(y-cy)*Math.cos(angle);
      expect(Math.abs(u)).toBeLessThanOrEqual(w*CELL_SIZE/2);
      expect(Math.abs(v)).toBeLessThanOrEqual(d*CELL_SIZE/2);
    }
    const a=buildTownModel(original.footprint,original.height,original.template,{front:facadeDirection(original),seed:123});
    const rendered=buildTownModel(b.footprint,b.height,b.template,{front:facadeDirection(b),seed:123});
    expect(rendered.positions.length).toBe(a.positions.length);
    for(let i=0;i<rendered.positions.length;i+=3){
      expect(rendered.positions[i]-a.positions[i]).toBeCloseTo(delta[0],4);
      expect(rendered.positions[i+1]-a.positions[i+1]).toBeCloseTo(delta[1],4);
      expect(rendered.positions[i+2]).toBeCloseTo(a.positions[i+2],4);
    }
    const saved=parseSave({version:4,city:{name:"Home",lng:40,lat:56,foundedAt:1},sim:{...s,region:{neighbors:[{...n,local:s}]}}},1)!;
    expect(saved.sim.region!.neighbors[0].local!.buildings[b.id].footprint).toEqual(b.footprint);
    // A wet patch discovered at the shifted ring's actual centre must not
    // survive even if the original legal lot had no wet corner/centre.
    const wet=centre(b.footprint);let sampledWet=false;
    const sampled:NeighborSample=async(x,y)=>{const hit=dist([x,y],wet)<.2;sampledWet||=hit;return {land:hit?"water":"forest",slope:0,elevation:180};};
    const safer=(await buildNeighborLocal(n,sampled,undefined,undefined,undefined,map))!;
    expect(sampledWet).toBe(true);
    expect(houses(safer).some(b=>pointInPolygon(...wet,b.footprint))).toBe(false);
  });
  it("excludes wet, icy, steep and grade-rejected streets (including mapped bridges), and does not seed an inaccessible origin",async()=>{
    const map:NeighborLayoutMap={streets:[
      {pts:[[0,0],[100,0],[220,0]]},{pts:[[100,0],[100,125]],bridge:true},
      {pts:[[100,0],[100,-125]]}
    ],foundations:[]};
    const sample:NeighborSample=async(x,y)=>({land:y>22?"water":x< -35?"ice":"forest",slope:x>175?18:0,elevation:180});
    const s=(await buildNeighborLocal(village(),sample,undefined,undefined,undefined,map))!;
    expect(s).toBeDefined();
    for(const [a,b] of roads(s))for(let i=0;i<=Math.ceil(dist(a,b)/4);i++){
      const n=Math.ceil(dist(a,b)/4),t=await sample(a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n);
      expect(["water","ice","wetland"]).not.toContain(t.land);expect(t.slope).toBeLessThanOrEqual(10);
    }
    for(const b of Object.values(s.buildings))for(const [x,y] of b.footprint){
      const t=await sample(x,y);expect(["water","ice","wetland"]).not.toContain(t.land);expect(t.slope).toBeLessThanOrEqual(10);
    }
    expect(await neighborRoadProfile([0,0],[70,0],async x=>({land:"forest",slope:1,elevation:x*.20}))).not.toHaveProperty("labor");
    expect(await neighborRoadProfile([0,0],[70,0],async()=>({land:"forest",slope:1}))).toEqual({complete:false});
    await expect(buildNeighborLocal(village(),async()=>({land:"forest",slope:0}),undefined,undefined,undefined,map)).rejects.toThrow("unavailable");
    expect(await buildNeighborLocal(village(),async(x,y)=>({land:Math.hypot(x,y)<30?"water":"forest",slope:0,elevation:180}),undefined,undefined,undefined,map)).toBeUndefined();
    await expect(buildNeighborLocal(village(),async()=>{throw Error("tile unknown");},undefined,undefined,undefined,map)).rejects.toThrow("unavailable");
  });
  it("prefers an attached angled mapped continuation only when its whole segment is surveyed and dry",async()=>{
    const n=village(),base=(await buildNeighborLocal(n,flat))!;
    const r=addRoad(emptyRoads(),[[0,0],[96,0]],"dirt",1,[0]);if(!r.ok)throw Error(r.reason);
    const s={...base,roads:r.graph,zones:emptyZones(),buildings:{}};
    const from:Point=[96,0],to:Point=[140,66],map:NeighborLayoutMap={streets:[{pts:[[0,0],from,to]}],foundations:[]};
    const plan=await surveyStreets(n,s,flat,undefined,map);
    expect(plan.plan?.from).toEqual(from);expect(plan.plan?.to).toEqual(to);expect(plan.plan?.labor).toBeGreaterThan(0);
    const cut=await surveyStreets(n,s,async(x,y)=>({land:x>115&&y>20?"water":"forest",slope:0,elevation:180}),undefined,map);
    expect(cut.complete).toBe(true);expect(cut.plan).toBeDefined();expect(cut.plan?.to).not.toEqual(to);
    expect(cut.plan?.alternatives?.some(p=>p.to[0]===to[0]&&p.to[1]===to[1])).toBeFalsy();
  });
});
