import { L } from "../i18n";
import type { EraId } from "./epochDefs";
import { TECHS, ERA_TWO } from "./tech";
import type { ProgressState } from "./types";
export const RESOURCE_ERAS=Object.freeze([L("Поселение","Settlement"),L("Деревня","Village"),L("Город","Town"),L("Индустриализация","Industrialisation"),L("Электрификация","Electrification")]);
interface Knowledge {id:string;era:EraId;requires:readonly string[];hours:number}
export const RESOURCE_KNOWLEDGE:readonly Knowledge[]=Object.freeze([
  ...TECHS.map(t=>({id:t.id,era:t.era,requires:t.requires,hours:t.days*8})),
  {id:"townCraft",era:2,requires:["guildwork","governance","trade"],hours:160},
  {id:"engineering",era:3,requires:["townCraft","stonework","letters"],hours:240},
  {id:"electrification",era:4,requires:["engineering","districts"],hours:300}
]);
const byId=new Map(RESOURCE_KNOWLEDGE.map(t=>[t.id,t]));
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
