import type {WorldState} from "./worldTypes";
import {uint} from "./itemLedger";
import {own,relationKey,transfer,tradeAccount,type MarketWorld,type TreatyTerms,type Treaty,type Dispute} from "./marketDomain";

export type UpdateCells=(world:WorldState,ids:readonly string[])=>unknown;
export interface TradeBenefit {shortageCovered:number;surplusSold:number} // physical quantities as shares [0,1]
export const treatyKinds=["trade","transit","association","nonaggression","accession","secession"] as const;
const bound=(n:number)=>Math.max(-100,Math.min(100,n));
const relative=(n:number)=>Number.isFinite(n)?Math.min(1,Math.max(0,n)):0;
export function relation(w:MarketWorld,a:string,b:string){return a===b?100:own(w.market.relations,relationKey(a,b))??0;}
export function activePact(w:MarketWorld,a:string,b:string,k:Treaty["kind"]){return Object.values(w.market.treaties).some(t=>t.status==="accepted"&&t.kind===k&&relationKey(t.from,t.to)===relationKey(a,b));}
export function tradeAccess(w:MarketWorld,from:string,to:string){
 const a=w.settlements[from]?.ownerId,b=w.settlements[to]?.ownerId;
 return !a||!b||a===b||relation(w,a,b)>=-40||activePact(w,a,b,"trade")||activePact(w,a,b,"transit");
}
export function offerTreaty(w:MarketWorld,t:TreatyTerms,benefit:TradeBenefit={shortageCovered:0,surplusSold:0}):MarketWorld|null{
 const independent=t.kind==="accession"&&t.town===t.to&&own(w.settlements,t.to)?.ownerId===null;
 if(t.from===t.to||!own(w.factions,t.from)||!own(w.factions,t.to)&&!independent||!treatyKinds.includes(t.kind)||!uint(t.autonomy)||t.autonomy>100||!uint(t.contributionBps)||t.contributionBps>1000)return null;
 const land=t.kind==="accession"||t.kind==="secession";
 if(land){const town=t.town&&own(w.settlements,t.town);
  if(!town||town.ownerId!==(independent?null:t.to)||Object.values(w.factions).some(f=>f.capitalId===town.id))return null;
 }else if(t.town!==undefined)return null;
 const key=relationKey(t.from,t.to),last=own(w.market.lastOffer,key);
 if(last!==undefined&&w.day-last<30||Object.keys(w.market.treaties).length>=256)return null;
 if(Object.values(w.market.treaties).some(x=>(x.status==="offered"||x.status==="accepted")&&x.kind===t.kind&&x.town===t.town&&relationKey(x.from,x.to)===key))return null;
 const serial=w.market.serial+1;if(!uint(serial))return null;
 const score=bound(Math.round(relation(w,t.from,t.to)*.5+relative(benefit.shortageCovered)*30+relative(benefit.surplusSold)*15+(land?t.autonomy*.4-t.contributionBps*.04-20:0)));
 const id="treaty."+serial,deal:Treaty={...t,id,createdDay:w.day,reviewDay:w.day+30,score,status:"offered",cause:land?"selfRule":t.kind==="trade"?"tradeGain":t.kind==="transit"?"neutralTransit":"peace"};
 return {...w,market:{...w.market,serial,treaties:{...w.market.treaties,[id]:deal},lastOffer:{...w.market.lastOffer,[key]:w.day}}};
}
function moveTown(w:MarketWorld,id:string,owner:string|null,update:UpdateCells):MarketWorld {
 const town=w.settlements[id],next={...w,settlements:{...w.settlements,[id]:{...town,ownerId:owner}},territory:{...w.territory}};
 update(next,[id]);return next;
}
export function decideTreaty(w:MarketWorld,id:string,actor:string,accept:boolean,update:UpdateCells):MarketWorld|null{
 const t=own(w.market.treaties,id);if(!t||t.to!==actor||t.status!=="offered"||t.reviewDay<=w.day||typeof accept!=="boolean")return null;
 if(t.town&&w.settlements[t.town]?.ownerId!==(t.to===t.town?null:t.to))return null;
 const key=relationKey(t.from,t.to),status=accept?"accepted":"refused";
 let next:MarketWorld={...w,market:{...w.market,treaties:{...w.market.treaties,[id]:{...t,status,reviewDay:w.day+(accept?365:30)}},relations:{...w.market.relations,[key]:bound(relation(w,t.from,t.to)+(accept?12:-2))}}};
 if(accept&&t.town){const treaties={...next.market.treaties};for(const old of Object.values(treaties))if(old.id!==id&&old.town===t.town&&old.status==="accepted"&&(old.kind==="accession"||old.kind==="secession"))treaties[old.id]={...old,status:"expired",reviewDay:w.day+30};
  next=moveTown({...next,market:{...next.market,treaties}},t.town,t.kind==="secession"?null:t.from,update);}
 return next;
}
export function openDispute(w:MarketWorld,townId:string,claimant:string,support:number):MarketWorld|null{
 const n=own(w.settlements,townId),owner=n?.ownerId;
 if(!n||!owner||claimant===owner||!own(w.factions,claimant)||!uint(support)||support>100||n.id===w.playerSettlementId&&w.day<90||
   Object.values(w.factions).some(f=>f.capitalId===n.id)||own(w.market.disputes,townId)||relation(w,owner,claimant)>-20||
   activePact(w,owner,claimant,"nonaggression"))return null;
 const d:Dispute={town:townId,claimant,owner,start:w.day,end:w.day+30,support,status:"talks"};
 return {...w,market:{...w.market,disputes:{...w.market.disputes,[townId]:d}}};
}
// A civil council score, NOT combat. Player ownership can change only on an explicit response.
export function resolveDispute(w:MarketWorld,townId:string,update:UpdateCells,playerConsent=false):MarketWorld|null{
 const d=own(w.market.disputes,townId);if(!d||d.status!=="talks"||d.end>w.day)return null;
 const town=w.settlements[townId],claim=w.factions[d.claimant];if(!town||!claim)return null;
 const budget=own(w.money.balances,claim.treasuryAccountId)??0;
 const settled=town.ownerId===d.owner&&d.support>=70&&budget>=1000&&(townId!==w.playerSettlementId||playerConsent);
 const next:MarketWorld={...w,market:{...w.market,disputes:{...w.market.disputes,[townId]:{...d,status:settled?"settled":"withdrawn"}}}};
 return settled?moveTown(next,townId,d.claimant,update):next;
}
export function advancePolitics(w:MarketWorld,update:UpdateCells,pressure:Readonly<Record<string,number>>={}):MarketWorld{
 let next=w;
 for(const t of Object.values(w.market.treaties).sort((a,b)=>a.createdDay-b.createdDay||a.id.localeCompare(b.id,"en"))){
  if(t.reviewDay<=w.day){
   if(t.status==="accepted"&&(t.kind==="accession"||t.kind==="secession"))continue;
   const treaties={...next.market.treaties};delete treaties[t.id];
   next={...next,market:{...next.market,treaties}};
  }else if(t.status==="offered"&&w.day>t.createdDay&&t.town!==w.playerSettlementId&&t.to!==w.settlements[w.playerSettlementId]?.ownerId){
   next=decideTreaty(next,t.id,t.to,t.score>=10,update)??next;
  }
 }
 for(const d of Object.values(next.market.disputes)){
  if(d.status==="talks")next=resolveDispute(next,d.town,update)??next;
  else if(w.day-d.end>=60){const disputes={...next.market.disputes};delete disputes[d.town];next={...next,market:{...next.market,disputes}};}
 }
 if(w.day>0&&w.day%360===0){const factions={...next.factions};for(const f of Object.values(factions)){
  const term=Math.floor(w.day/360),suffix=String(1+term%7).padStart(2,"0"),lid=f.leaderId.replace(/\.\d+$/,"."+suffix);
  factions[f.id]={...f,leaderId:lid,doctrine:{...f.doctrine,reserve:Math.round(100*relative(pressure[f.id]??0)),trade:50+(term%3)*10}};
 }next={...next,factions};}
 return next;
}
export function collectContribution(w:MarketWorld,townId:string,regularSurplusMinor:number,regularDays:number):MarketWorld{
 const t=own(w.settlements,townId),f=t?.ownerId?own(w.factions,t.ownerId):undefined;
 if(!f||!t||t.eraId<2||!uint(regularDays)||regularDays<30||!uint(regularSurplusMinor))return w;
 const pact=Object.values(w.market.treaties).find(x=>x.town===townId&&x.kind==="accession"&&x.status==="accepted"&&x.from===f.id);
 const bps=Math.min(pact?.contributionBps??300,300),amount=Number(BigInt(regularSurplusMinor)*BigInt(bps)/10000n);
 const key=tradeAccount(townId)+"/contribution",last=own(w.market.sequences,key+"/day");
 if(!amount||last===w.day)return w;
 const n=transfer(w,tradeAccount(townId),f.treasuryAccountId,amount,"contribution",1+(own(w.market.sequences,key)??0));if(!n)return w;
 return {...n,market:{...n.market,sequences:{...n.market.sequences,[key+"/day"]:w.day}}};
}
