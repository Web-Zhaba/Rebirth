import { STOCK_KEYS } from "./goods";
import type { TradeGood } from "./trade";
export const MAX_ROUTE_POINTS=32768; // total vertex budget across an entire region (not per town)
export const HOME="$home";
export const MAX_CARAVANS=64, LOG_LIMIT=16, CARAVAN_SPEED=48; // metres / game minute
export interface Cargo { id:string; from:string; to:string; give:TradeGood; get:TradeGood; gave:number; got:number }
export interface Caravan extends Cargo {
  fromMarket:number; toMarket:number; path:[number,number][]; metres:number;
  departed:number; started:number; progress:number; speed:number; returning:boolean;
  status:"outbound"|"returning"|"blocked"|"unloading"|"refunding";
}
export interface CaravanEvent extends Cargo { minute:number; returned:boolean }
export const caravanProgress=(c:Caravan,now:number)=>Math.max(0,Math.min(1,c.progress+(
  c.status==="outbound"?1:c.status==="returning"?-1:0)*Math.max(0,now-c.started)*c.speed/c.metres));
export const samePair=(c:Cargo,a:string,b:string)=>(c.from===a&&c.to===b)||(c.from===b&&c.to===a);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object";
const finite=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max;
const name=(v:unknown):v is string=>typeof v==="string"&&(v===HOME||/^[a-z0-9][a-z0-9-]{0,47}$/.test(v));
function cargo(v:Record<string,unknown>):Cargo|undefined{
  const {id,from,to,gave,got}=v,give=STOCK_KEYS.find(k=>k===v.give),get=STOCK_KEYS.find(k=>k===v.get);
  if(typeof id==="string" && /^[a-z0-9:$-]{1,130}$/.test(id)&&name(from)&&name(to)&&from!==to&&to!==HOME&&give&&get&&give!==get&&finite(gave,1e-6,1e9)&&finite(got,1e-6,1e9))return {id,from,to,give,get,gave,got};
}
export function readCaravans(v:unknown):Caravan[]|undefined {
  if(!Array.isArray(v)||v.length>MAX_CARAVANS)return;
  const out:Caravan[]=[],ids=new Set<string>();let pointBudget=MAX_ROUTE_POINTS;
  for(const entry of v){if(!object(entry))continue;
    const c=cargo(entry);if(!c||ids.has(c.id)||out.some(p=>samePair(p,c.from,c.to)&&(c.from!==HOME||p.give===c.give&&p.get===c.get)))continue;
    const {fromMarket,toMarket,departed,started,progress,speed,returning,status,path}=entry;
    if(!finite(fromMarket,0,1e9)||!Number.isInteger(fromMarket)||!finite(toMarket,0,1e9)||!Number.isInteger(toMarket)||
       !finite(departed,0,1e12)||!finite(started,departed,1e12)||!finite(progress,0,1)||speed!==CARAVAN_SPEED||typeof returning!=="boolean"||
       !(status==="blocked"||(returning?(status==="returning"||status==="refunding"&&progress===0):(status==="outbound"||status==="unloading"&&progress===1))))continue;
    if(!Array.isArray(path)||path.length<2||path.length>Math.min(16384,pointBudget)||!path.every(p=>Array.isArray(p)&&p.length===2&&p.every(q=>finite(q,-3e7,3e7))))continue;
    const points=path.map(([x,y])=>[x,y] as [number,number]),metres=pathLength(points);
    if(!(metres>0&&metres<=1e8))continue;
    pointBudget-=points.length;out.push({...c,fromMarket,toMarket,departed,started,progress,speed,returning,status:status as Caravan['status'],path:points,metres});ids.add(c.id);
  }return out.length?out:undefined;
}
export function readCaravanLog(v:unknown):CaravanEvent[]|undefined{
  if(!Array.isArray(v))return;
  const out=v.slice(-LOG_LIMIT).flatMap(e=>{if(!object(e))return [];const c=cargo(e);return c&&finite(e.minute,0,1e12)&&typeof e.returned==="boolean"?[{...c,minute:e.minute,returned:e.returned}]:[];});
  return out.length?out:undefined;
}
export function pathLength(path:[number,number][]):number {
  let m=0;for(let i=1;i<path.length;i++)m+=Math.hypot(path[i][0]-path[i-1][0],path[i][1]-path[i-1][1]);return m;
}
