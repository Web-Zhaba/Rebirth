import {describe,it,expect} from "vitest";
import type {Caravan} from "../../sim/caravanTypes";
import {CaravanMotion,PARTY_CAP} from "./caravanMotion";
import {CaravanSurface,deckLift} from "./caravanSurface";
import {makeFrame} from "../../world/frame";
const job:Caravan={id:"a:1",from:"$home",to:"b",fromMarket:1,toMarket:2,give:"logs",get:"tools",gave:7,got:2,path:[[0,0],[0,30],[40,30]],metres:70,departed:0,started:0,progress:0,speed:1,returning:false,status:"outbound"};
describe("physical trade carts",()=>{
 it("follows road chainage, not the chord; cargo and return parties face their own way",()=>{
  const m=new CaravanMotion(),view:[number,number]=[0,0],out=m.nearby([job],10,view).sort((a,b)=>a.side-b.side);
  expect(out[0].at).toEqual([0,10]);expect(out[1].at[0]).toBeCloseTo(30);expect(out[1].at[1]).toBe(30);expect(out[0].dir[1]).toBe(1);expect(out[1].dir[0]).toBe(-1);
  const back={...job,returning:true,status:"returning" as const,started:10,progress:10/70};
  expect(m.nearby([back],12,view)[0].at[1]).toBeCloseTo(8);expect(m.nearby([back],12,view)[0].dir[1]).toBe(-1);
  const wait={...job,progress:.25,status:"blocked" as const};
  expect(m.nearby([wait],30,view)).toEqual(m.nearby([wait],300,view));
 });
 it("indexes incrementally, culls far jobs, caps geometry, drops old paths",()=>{
  const m=new CaravanMotion(),jobs=Array.from({length:64},(_,i)=>({...job,id:"a:"+i}));expect(m.nearby([job],0,[0,0],1)).toEqual([]);
  expect(m.nearby([job],0,[0,0],1)).toHaveLength(2);expect(m.nearby(jobs,0,[10000,0])).toEqual([]);
  expect(m.nearby(jobs,0,[0,0])).toHaveLength(PARTY_CAP);expect(m.nearby([],0,[0,0])).toEqual([]);
  const dup={...job,path:[[0,0],[0,0],[3,0],[3,0]] as [number,number][],metres:3};
  expect(m.nearby([dup],0,[0,0]).map(p=>p.at)).toEqual([[0,0],[3,0]]);
 });
 it("seats a verified bridge on its two banks, never on a submerged bed; no guessed height for an absent terrain sample or unmodelled deck",()=>{
   const f=makeFrame(58,26),surface=new CaravanSurface();
   const r={neighbors:[],links:[{from:"a",to:"b",level:"dirt" as const,source:"generated" as const,sections:[{bridge:true,points:[[0,0],[20,0]].map(([x,y])=>f.toLngLat(x,y))}]}]};
   const height=(p:[number,number])=>Math.abs(p[0]-10)<4?-15:6;
   expect(surface.height([10,0],f,r,[],height)).toBeCloseTo(6+1.8+.12);
   expect(surface.height([10,0],f,r,[],()=>null)).toBeNull();
   expect(surface.height([10,0],f,{...r,links:[{...r.links[0],source:undefined}]},[],height)).toBeNull();
   expect(surface.height([10,4],f,r,[],height)).toBeCloseTo(-15+.12);
   expect(deckLift("footbridge",10,20)).toBeCloseTo(.55);expect(deckLift("stonebridge",10,20)).toBeCloseTo(3.2);
 });
});