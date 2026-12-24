import type { SimState } from "./types";
import { qpoint } from "./zones";
type Pt=[number,number];
// A mapped exposed-rock sample is evidence for choosing a quarry, not a fictional ore reserve.
// The player's quarry can work any dry lot; the AI intentionally seeks better-supported sites.
const cache=new WeakMap<object,Pt[]>();
export function rockSurvey(terrain:SimState["zones"]["terrain"]):Pt[]{
  let points=cache.get(terrain);
  if(!points){points=Object.entries(terrain).flatMap(([k,t])=>t.land==="rock"?[qpoint(k)]:[]);cache.set(terrain,points);}
  return points;
}
export function atOutcrop(points:Pt[],x:number,y:number){return points.some(([a,b])=>(x-a)**2+(y-b)**2<=32**2);}
export const reserveStone=(population:number)=>Math.max(14,Math.min(45,population*.4));
