import {describe,expect,it} from "vitest";
import {makeWorld,applyFoundingGeography} from "./worldSeed";
import {CANON_FACTIONS,LEGACY_CANON_NODES} from "./worldCanon";
import {influenceAt,recalculateAffectedCells} from "./worldTerritory";
import {sampleTerritory,territoryRaster} from "./territoryRaster";
import {territoryGeometry,PLAYER_CLAIM_KM,claimCode} from "./territoryGeometry";
import {smoothCode} from "./canon/politicalTiles";
import {CANON_VERSION,type LngLat} from "./worldTypes";

const numbers=new Map(CANON_FACTIONS.map(r=>[r.id,r.number]));
function expected(c:ReturnType<typeof influenceAt>){return (numbers.get(c.ownerId??c.sphereId??"")??0)|(c.contested?32:0)|(c.ownerId?64:0)}
function toward(p:LngLat,km:number,angle:number):LngLat{
 const r=Math.PI/180, a=angle*r,d=km/6371,lat=p[1]*r;
 const y=Math.asin(Math.sin(lat)*Math.cos(d)+Math.cos(lat)*Math.sin(d)*Math.cos(a));
 const x=p[0]+Math.atan2(Math.sin(a)*Math.sin(d)*Math.cos(lat),Math.cos(d)-Math.sin(lat)*Math.sin(y))/r;
 return [((x+180)%360+360)%360-180,y/r];
}
function checkWorld(world:ReturnType<typeof makeWorld>){
 const map=territoryRaster(territoryGeometry(world));
 function check(p:LngLat){expect(sampleTerritory(map,p),String(p)).toBe(expected(influenceAt(p,world)))}
 for(let i=0;i<8000;i++)check([((i*177.539)%360)-180,((i*73.6191)%180)-90]);
 for(const node of Object.values(world.settlements)){
   check(node.lngLat);
   for(let a=0;a<360;a+=45)for(const d of [3.99,4.01,12,30,60])check(toward(node.lngLat,d,a));
 }
 for(const lat of [-90,-70.025,0,66.125,90]){check([-180,lat]);check([180,lat]);}
}
describe("One political geometry for the globe, local map and worker",()=>{
 it("matches the worker on both layouts including coasts, sphere boundaries and exact city circles",()=>{
   const world=makeWorld();checkWorld(world);
   for(const node of LEGACY_CANON_NODES)world.settlements[node.id].lngLat=node.lngLat;
   recalculateAffectedCells(world,Object.keys(world.settlements));expect(territoryGeometry(world).legacy).toBe(true);
   checkWorld(world);
 });
 it.each([[10.8214,51.1377],[6.7,51.15]] as const)("gives a neutral or own-realm founding site an 8 km legal circle centred on its full coordinates",(...p)=>{
   const at=p as LngLat,world=makeWorld(),request={name:"Circle",lngLat:at,factionId:"faction.masonry",canonVersion:CANON_VERSION,clientNonce:"circle.test"};
   const found=applyFoundingGeography(world,request,{lngLat:at,dry:true,buildable:true});if(!found.allowed)throw Error(found.reason);
   const map=territoryRaster(territoryGeometry(found.world));
   expect(influenceAt(at,found.world).ownerId).toBe(request.factionId);
   for(let a=0;a<360;a+=15){
     const inner=toward(at,PLAYER_CLAIM_KM-.01,a),outer=toward(at,PLAYER_CLAIM_KM+.01,a);
     expect(influenceAt(inner,found.world).ownerId,String(inner)).toBe(request.factionId);
     expect(influenceAt(outer,found.world).ownerId,String(outer)).toBeNull();
     expect(sampleTerritory(map,inner)).toBe(expected(influenceAt(inner,found.world)));
     expect(sampleTerritory(map,outer)).toBe(expected(influenceAt(outer,found.world)));
   }
 });
 it("does not grow an ordinary circle into another sphere or disputed land; authorized transfers do",()=>{
   const at=[2,49] as const,p=toward(at,2,90),c={id:"town",at,radius:8,code:4,override:false};
   expect(claimCode(6,p,[c],()=>true)).toBe(6);
   expect(claimCode(4|32,p,[c],()=>true)).toBe(4|32);
   expect(claimCode(6,p,[{...c,override:true}],()=>true)).toBe(4|64);
   expect(claimCode(0,p,[c],()=>false)).toBe(0);
 });
 it("uses a continuous interpolated contour instead of snapping to a whole square",()=>{
   const raw=(x:number,y:number)=>x<=18000&&y<=4000?4:0;
   // Both points occupy the same raster cell, but the interpolated rounded corner splits them.
   const a=[.005,49.995] as const,b=[.0099,49.9901] as const;
   expect(smoothCode(a,raw)).toBe(4);expect(smoothCode(b,raw)).toBe(0);
 });
});
