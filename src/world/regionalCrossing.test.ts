import type { VectorTile } from "@mapbox/vector-tile";
import { describe,expect,it,vi } from "vitest";
import { makeFrame } from "./frame";
import { lngLatToTile, tileToLngLat } from "./mercator";
import { regionalSurveyCrossings } from "./regionalSurveyCrossings";
import { classifySurveyedLeg as leg, isBridgeableRiver, wetShape, type XY } from "./regionalCrossing";
import { savedRegion } from "../sim/saveMigrations";
import { neighborReach } from "../sim/tradeRoutes";


const ring=(x:number,y:number,w:number,h:number):XY[]=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const rect=(x:number,y:number,w:number,h:number,river=false)=>wetShape([ring(x,y,w,h)],true,river)!;
const riverLine=(a:XY,b:XY)=>wetShape([[a,b]],false,true)!;
const a:XY=[-150,0],b:XY=[150,0];
describe("water evidence for a new regional route",()=>{
 it.each(["lake","reservoir","sea","ocean","","lagoon","tidal","unknown"])("blocks a %s polygon, including a coincident river line",cls=>{
  const water=rect(-20,-80,40,160,isBridgeableRiver({class:cls},true));
  expect(leg(a,b,"stone",[water,riverLine([0,-90],[0,90])]).kind).toBe("blocked");
 });
 it("keeps a dry verge beside the lake; a sub-metre inlet cannot disappear between samples",()=>{
  const lake=rect(-15,-30,30,60);
  expect(leg([-200,36],[200,36],"path",[lake]).kind).toBe("land");
  expect(leg([-200,34],[200,34],"path",[lake]).kind).toBe("blocked");
  expect(leg([-510,0],[510,0],"stone",[rect(146.1,-40,0.2,90)]).kind).toBe("blocked");
 });
 it("uses actual wet span and produces dry, directional bank anchors on a long route",()=>{
  for(const [w,level,kind] of [[22,"path","footbridge"],[28,"dirt","bridge"],[50,"stone","stonebridge"]] as const){
   const water=rect(-w/2,-80,w,200,true);
   const p=leg(a,b,level,[water]),q=leg(b,a,level,[water]);expect(p.kind).toBe("bridge");
   if(p.kind!=="bridge"||q.kind!=="bridge")throw Error("missing bridge");
   expect(p.model).toBe(kind);expect(p.entry[0]).toBeCloseTo(-w/2-5.05,4);
   expect(p.entry[0]).toBeCloseTo(q.exit[0],4);expect(leg(a,p.entry,level,[water]).kind).toBe("land");
   expect(leg(p.exit,b,level,[water]).kind).toBe("land");
  }
  expect(leg(a,b,"path",[rect(-14,-80,28,160,true)]).kind).toBe("blocked");
  expect(leg(a,b,"stone",[rect(-31,-80,62,160,true)]).kind).toBe("blocked");
 });
 it("handles holes, close banks, tangency, ambiguous crossings, and disconnected rivers conservatively",()=>{
  const island=wetShape([ring(-200,-200,400,400),ring(-80,-80,160,160)],true,false)!;
  expect(leg([-60,0],[60,0],"path",[island]).kind).toBe("land");
  expect(leg([-76,0],[60,0],"path",[island]).kind).toBe("blocked");
  expect(leg(a,b,"path",[riverLine([0,-50],[0,50])])).toMatchObject({kind:"bridge",model:"footbridge"});
  expect(leg(a,b,"stone",[riverLine([0,5],[0,50])]).kind).toBe("blocked");
  expect(leg(a,b,"stone",[riverLine([-100,-1],[100,1])]).kind).toBe("blocked");
  expect(leg(a,b,"stone",[riverLine([-15,-60],[-15,60]),riverLine([15,-60],[15,60])]).kind).toBe("blocked");
  expect(leg([1,0],b,"path",[rect(-3,-90,6,180,true)]).kind).toBe("blocked");
  expect(isBridgeableRiver({class:"river",water:"reservoir"},true)).toBe(false);
  expect(isBridgeableRiver({class:"water",water:"river"},true)).toBe(true);
 });

 const o=tileToLngLat(12,2060.432,2040.427),frame=makeFrame(o[1],o[0]);
 const baseAt=lngLatToTile(...o,12);
 const data=(layers:Record<string,unknown>)=>({layers}) as unknown as VectorTile;
 const dry=data({transportation:{extent:4096,length:0}});
 const base={x:Math.floor(baseAt.x),y:Math.floor(baseAt.y),data:dry};
 const fine=lngLatToTile(...o,14),x=(fine.x%1)*4096,y=(fine.y%1)*4096;
 const stream=data({waterway:{length:1,extent:4096,feature:()=>({type:2,properties:{class:"stream"},loadGeometry:()=>[[{x,y:y-200},{x,y:y+200}]]})}});
 it("refines the same route at z14, reuses tiles, and never promotes absent, broken, or unloaded data",async()=>{
  const load=vi.fn(async()=>stream);
  const s=regionalSurveyCrossings(frame,12,[base],load);
  expect(s.crossing(a,b,"path").kind).toBe("land");
  const checked=await s.refineCrossing([[a,b]]);expect(checked(a,b,"path").kind).toBe("bridge");
  const before=load.mock.calls.length;await s.refineCrossing([[a,b]]);expect(load.mock.calls.length).toBe(before);
  const [shapes]=await s.fineDeckShapes([[a,b]]);expect(shapes?.some(s=>s.river)).toBe(true);expect(load.mock.calls.length).toBe(before);
  for(const d of [null,data({}),data({waterway:{length:1,extent:0}})]){
   const failed=regionalSurveyCrossings(frame,12,[base],async()=>d);
   expect((await failed.refineCrossing([[a,b]]))(a,b,"stone").kind).toBe("blocked");
   expect(await failed.fineDeckShapes([[a,b]])).toEqual([null]);
  }
  expect(regionalSurveyCrossings(frame,12,[]).crossing(a,b,"stone").kind).toBe("blocked");
 });
 it("requires the adjacent tile even if only the road verge overhangs its core",()=>{
  const seam=frame.toLocal(...tileToLngLat(12,base.x+1,base.y+.35));
  expect(regionalSurveyCrossings(frame,12,[base]).crossing([seam[0]-2,seam[1]-30],[seam[0]-2,seam[1]+30],"stone").kind).toBe("blocked");
 });
 it("preserves generated-model provenance on reload and rejects ambiguous gaps without touching legacy data",()=>{
  const [lng,lat]=o,n=(id:string,pt:XY)=>{const [x,y]=frame.toLngLat(...pt);return {id,lng:x,lat:y,name:[id,id],form:"monarchy",population:28};};
  const result=leg(a,b,"dirt",[riverLine([0,-80],[0,80])]);if(result.kind!=="bridge")throw Error();
  const segments=[{bridge:false,points:[a,result.entry]}, {bridge:true,points:[result.entry,result.exit]}, {bridge:false,points:[result.exit,b]}].map(s=>({...s,points:s.points.map(p=>frame.toLngLat(...p))}));
  const obj={origin:o,neighbors:[n("a",a),n("b",b)],links:[{from:"a",to:"b",source:"generated",level:"dirt",sections:segments}]};
  const read=(object:unknown)=>savedRegion(JSON.parse(JSON.stringify(object)));
  expect(read(obj)?.links).toEqual(obj.links);
  expect(neighborReach(read(obj)!)("a").get("b")?.metres).toBeCloseTo(300);
  const old={...obj,links:[{...obj.links[0],source:undefined}]};expect(read(old)?.links?.[0].source).toBeUndefined();
  segments[1].points[0]=[lng+.001,lat];expect(read(obj)?.links).toEqual([]);
  expect(neighborReach(read(obj)!)("a").has("b")).toBe(false);
  expect(read(old)?.links).toHaveLength(1);
 });
});
