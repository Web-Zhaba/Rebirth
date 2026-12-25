import type { SimState } from "./types";
import { BUILDINGS } from "./buildings";
import { resourceKnowledgeById, researchResource,stepResourceEra } from "./resourceProgress";
import { researchSpeed } from "./research";
import { consumeService, type ResourceTown } from "./resourceTown";
import { siteAccess } from "./resourceLocal";
import { lotFront } from "./people";
import { dayOf } from "./time";
export function enqueueResourceResearch(s:SimState,id:string):SimState|null{
  const k=resourceKnowledgeById.get(id),p=s.progress;
  if(!k||k.era>p.era||k.requires.some(x=>!p.techs.includes(x))||p.techs.includes(id)||p.research.active?.techId===id||p.research.queue.includes(id)||p.research.queue.length>=3)return null;
  const research=p.research.active?{...p.research,queue:[...p.research.queue,id]}:{...p.research,active:{techId:id,done:0}};
  return {...s,progress:{...p,research}};
}
export const bookResearchMultiplier=(v:ResourceTown):number=>v.economy.activity.books?1.05:1;
export function tickResourceKnowledge(v:ResourceTown,s:SimState,minutes:number){
  if(!(minutes>0)||!Number.isFinite(minutes))return s;let p=s.progress;
  if(!p.research.active){
    const next=p.research.queue.find(k=>{const t=resourceKnowledgeById.get(k);return t&&t.era<=p.era&&!p.techs.includes(k)&&t.requires.every(x=>p.techs.includes(x));});if(!next)return s;
    p={...p,research:{active:{techId:next,done:0},queue:p.research.queue.filter(k=>k!==next)}};
  }
  const id=p.research.active!.techId,knowledge=resourceKnowledgeById.get(id);
  if(!knowledge)return s;
  const domain=knowledge.domain;
  // Existing work-day, literacy, museum and idea contributions; a supplied school helps but is never required.
  const hours=minutes/1440*8*researchSpeed(s,domain)*bookResearchMultiplier(v);
  return {...s,progress:researchResource(p,id,hours)};
}
export function settleResourceCampaign(v:ResourceTown,s:SimState,fedShare:number){
  const day=dayOf(s.gameMinutes);if(day<=v.economy.eraStreak.lastDay)return s;
  const staff=new Set(Object.values(s.residents).flatMap(r=>r.job===null?[]:[r.job]));
  const sites=Object.values(s.buildings).filter(b=>b.state==="active"&&staff.has(b.id));
  const ac=v.economy.activity,gate=stepResourceEra(s.progress,v.economy.eraStreak,{day,population:Object.keys(s.residents).length,fedShare,
    market:sites.some(b=>BUILDINGS[b.template]?.trades),administration:sites.some(b=>BUILDINGS[b.template]?.seat),
    localDeliveries:ac.deliveries,industrialOutput:s.progress.era<4?ac.manufactured>0:ac.mechanized>0,
    poweredSpecialists:ac.generated>0&&sites.some(b=>(v.economy.machineHours[b.id]??0)>0)});
  v.economy.eraStreak=gate.streak;
  const next={deliveries:0,manufactured:0,mechanized:0,generated:0,books:0,care:0,farmBoost:0};
  for(const b of sites){const service=BUILDINGS[b.template]?.resourceService;
    if(!service||s.progress.era<(service==="farm"?5:3))continue;
    if(consumeService(siteAccess(v,s,lotFront(b)),service))service==="school"?next.books++:service==="care"?next.care++:next.farmBoost++;
  }
  v.economy.activity=next;
  return gate.era===s.progress.era?s:{...s,progress:{...s.progress,era:gate.era}};
}

export const startResourceResearch=enqueueResourceResearch;
export const resourceResearchStep=tickResourceKnowledge;

