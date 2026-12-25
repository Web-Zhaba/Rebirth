import { L } from "../i18n";
import { eraNames } from "./resourceEraText";
import type { DomainId } from "./domains";
import type { EraId } from "./epochDefs";
import { TECHS, ERA_TWO } from "./tech";
import type { ProgressState } from "./types";
export const RESOURCE_ERAS=Object.freeze(eraNames.map(name=>L(...name)));
export interface Knowledge {domain:DomainId;id:string;era:EraId;requires:readonly string[];hours:number}
export const RESOURCE_KNOWLEDGE:readonly Knowledge[]=Object.freeze([
  ...TECHS.map(t=>({id:t.id,era:t.era,domain:t.domain,requires:t.requires,hours:t.days*8})),
  {id:"townCraft",domain:"craft",era:2,requires:["guildwork","governance","trade"],hours:160},
  {id:"engineering",domain:"learn",era:3,requires:["townCraft","stonework","letters"],hours:240},
  {id:"electrification",domain:"learn",era:4,requires:["engineering","districts"],hours:300}
]);
const byId=new Map(RESOURCE_KNOWLEDGE.map(t=>[t.id,t]));
export const resourceKnowledgeById:ReadonlyMap<string, Knowledge>=byId;
export function researchResource(p:ProgressState,id:string,hours:number):ProgressState{
  const def=byId.get(id);
  if(!def||def.era>p.era||p.techs.includes(id)||def.requires.some(k=>!p.techs.includes(k))||!Number.isFinite(hours)||hours<0)return p;
  const active=p.research.active;if(active&&active.techId!==id)return p;
  const done=(active?.done??0)+hours/8;
  return done*8>=def.hours?{...p,techs:[...p.techs,id],research:{active:null,queue:p.research.queue.filter(k=>k!==id)}}:
    {...p,research:{...p.research,active:{techId:id,done}}};
}
export interface Stability {lastDay:number;days:number}
export interface EraEvidence {day:number;population:number;fedShare:number;market:boolean;administration:boolean;localDeliveries:number;industrialOutput:boolean;poweredSpecialists:boolean}
export function stepResourceEra(p:ProgressState,streak:Stability,e:EraEvidence):{era:EraId;streak:Stability}{
  const old=p.era as EraId;if(e.day<=streak.lastDay||old===5)return {era:old,streak};
  const known=new Set(p.techs);const ready=e.fedShare>=.95&&(old===1?e.population>=ERA_TWO.pop&&TECHS.filter(t=>t.era===1&&known.has(t.id)).length>=ERA_TWO.techs:
    old===2?known.has("townCraft")&&e.market&&e.administration&&e.localDeliveries>0:
    old===3?known.has("engineering")&&e.localDeliveries>0&&e.industrialOutput:
    known.has("electrification")&&e.industrialOutput&&e.poweredSpecialists);
  const days=ready?(e.day===streak.lastDay+1?streak.days+1:1):0,needed=old<=2?7:10;
  return days>=needed?{era:(old+1) as EraId,streak:{lastDay:e.day,days:0}}:{era:old,streak:{lastDay:e.day,days}};
}

export function validResourceProgress(v:unknown):v is ProgressState{
  if(!v||typeof v!=="object"||Array.isArray(v))return false;
  const x:Record<string,unknown>={...v};const int=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0;
  if(!int(x.era)||x.era<1||x.era>5||!Array.isArray(x.techs)||x.techs.length>RESOURCE_KNOWLEDGE.length||!x.techs.every((id:unknown)=>typeof id==="string"&&byId.has(id)&&byId.get(id)!.era<=Number(x.era))||new Set(x.techs).size!==x.techs.length)return false;
  const known=new Set<string>(x.techs);
  if(!x.techs.every((id:string)=>byId.get(id)!.requires.every(k=>known.has(k))))return false;
  if(!x.research||typeof x.research!=="object"||Array.isArray(x.research))return false;
  const r=x.research as Record<string,unknown>,can=(k:unknown):k is string=>typeof k==="string"&&byId.has(k)&&!known.has(k)&&byId.get(k)!.era<=Number(x.era);
  if(!Array.isArray(r.queue)||r.queue.length>3||!r.queue.every(can)||new Set(r.queue).size!==r.queue.length)return false;
  if(r.active!==null){if(!r.active||typeof r.active!=="object"||Array.isArray(r.active))return false;const a=r.active as Record<string,unknown>;
    if(!can(a.techId)||r.queue.includes(a.techId)||!byId.get(a.techId)!.requires.every(k=>known.has(k))||typeof a.done!=="number"||!Number.isFinite(a.done)||a.done<0||a.done*8>=byId.get(a.techId)!.hours)return false;}
  const domains=["farm","build","craft","trade","care","learn"];
  const values=(o:unknown,keys:readonly string[],max:number)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.entries(o).every(([k,n])=>keys.includes(k)&&typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=max);
  return Array.isArray(x.insights)&&x.insights.length<=128&&x.insights.every((z:unknown)=>typeof z==="string"&&z.length<=80)&&values(x.restored,domains,1000)&&
    (x.exhibits===undefined||values(x.exhibits,domains,100))&&(x.seeds===undefined||int(x.seeds)&&x.seeds<=1000)&&
    (x.museumPull===undefined||typeof x.museumPull==="number"&&x.museumPull>=0&&x.museumPull<=1)&&
    (x.recognised===undefined||!!x.recognised&&typeof x.recognised==="object"&&!Array.isArray(x.recognised)&&Object.entries(x.recognised).length<=65536&&Object.entries(x.recognised).every(([k,n])=>String(Number(k))===k&&int(Number(k))&&int(n)&&n>=1&&n<=4));
}

