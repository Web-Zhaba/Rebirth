import {cleanId,rec,uint} from "./itemLedger";
import {validRowsV2} from "./inventoryV2";
import {ITEM_REGISTRY} from "./goods";
import {MAX_CARAVANS,MAX_ROUTE_POINTS} from "./caravanTypes";
import {moneySupply,own,tradeAccount,householdAccount,type MarketWorld,type Route} from "./marketDomain";
import {treatyKinds} from "./politics";
import {validRoute} from "./shipmentLedger";
const objectTable=(v:unknown,cap:number,check:(k:string,x:unknown)=>boolean)=>rec(v)&&Object.keys(v).length<=cap&&Object.entries(v).every(([k,x])=>check(k,x));
const intRange=(x:unknown,a:number,b:number):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=a&&x<=b;
const known=(o:object,v:unknown)=>typeof v==="string"&&Object.hasOwn(o,v);
const keys=(o:Record<string,unknown>,fields:string)=>Object.keys(o).every(k=>fields.split(" ").includes(k));
// Extension hook AFTER A structural V5 validation; no repair by dropping bad cargo or clearing escrow.
export function validateMarketWorld(raw:Record<string,unknown>):boolean{
 if(!rec(raw.market)||!rec(raw.money)||!rec(raw.money.balances)||!rec(raw.money.escrow)||!rec(raw.factions)||!rec(raw.settlements)||!rec(raw.shipments))return false;
 if(!Object.values(raw.settlements).every(n=>rec(n)&&(n.mode!=="aggregate"||validRowsV2(n.batches,ITEM_REGISTRY,1024))))return false;
 const w=raw as unknown as MarketWorld,m=raw.market;
 if(!keys(raw,"canonVersion seed day playerSettlementId money settlements shipments territory factions market")||
 !keys(m,"version supply serial lastDay sequences ratios relations treaties disputes lastOffer funded endowed assets workCarry turnover")||m.version!==1||m.funded!==w.playerSettlementId||m.lastDay!==w.day||!uint(m.serial)||!uint(m.supply)||!(m.endowed===true||m.endowed===undefined))return false;
 try{if(moneySupply(w.money)!==m.supply)return false;}catch{return false;}
 const accounts=new Set([...Object.values(w.factions).map(f=>f.treasuryAccountId),...Object.keys(w.settlements).map(tradeAccount)]);
 for(const town of Object.keys(w.settlements)){const households=householdAccount(town);if(own(w.money.balances,households)!==undefined)accounts.add(households);}
 if(accounts.size!==Object.keys(w.money.balances).length||[...accounts].some(k=>!uint(own(w.money.balances,k))))return false;
 if(!objectTable(m.assets,4096,(k,v)=>known(w.settlements,k)&&rec(v)&&keys(v,"plots fieldCrew joiners carts")&&[v.plots,v.fieldCrew,v.joiners,v.carts].every(n=>intRange(n,0,1000000000))))return false;
 const validPair=(k:string)=>{const a=k.split("|");return a.length===2&&a[0]<a[1]&&a.every(id=>known(w.factions,id)||known(w.settlements,id));};
 if(!objectTable(m.sequences,32768,(k,x)=>cleanId(k)&&uint(x))||!objectTable(m.ratios,32768,(k,x)=>cleanId(k)&&intRange(x,7500,15000))||
 !objectTable(m.workCarry,65536,(k,x)=>cleanId(k)&&typeof x==="number"&&Number.isFinite(x)&&x>=0&&x<1e6)||
 !objectTable(m.relations,4096,(k,x)=>validPair(k)&&intRange(x,-100,100))||!objectTable(m.lastOffer,4096,(k,x)=>validPair(k)&&uint(x)&&x<=w.day))return false;
 if(!objectTable(m.turnover,4096,(k,v)=>known(w.settlements,k)&&rec(v)&&keys(v,"net streak")&&Number.isSafeInteger(v.net)&&uint(v.streak)))return false;
 let vertices=0;
 if(!objectTable(w.shipments,MAX_CARAVANS,(id,v)=>{
  if(!rec(v)||!keys(v,"id from to cargo returnCargo payment quoteMinor status remainingMinutes route duration travelled recalling feeMinor fromAccount toAccount feeAccount seq goodsMinor")||!known(w.settlements,v.from)||!known(w.settlements,v.to)||v.from===v.to||!uint(v.seq)||!v.seq||id!==v.from+"/shipment/"+v.seq||v.id!==id)return false;
  const j=w.shipments[id],route=v.route;
  if(!rec(route)||!["road","network"].includes(String(route.kind))||!validRoute(route as unknown as Route)||!uint(j.duration)||j.duration!==Math.max(1,Math.ceil(j.route.metres/48))||!uint(j.travelled)||j.travelled>j.duration||
  typeof j.recalling!=="boolean"||j.remainingMinutes!==(j.recalling?j.travelled:j.duration-j.travelled)||!(j.status==="blocked"||j.status===(j.recalling?"returning":"outbound"))||
   !uint(j.feeMinor)||!uint(j.goodsMinor)||!uint(j.quoteMinor)||j.quoteMinor!==j.feeMinor+j.goodsMinor||j.toAccount!==tradeAccount(j.to)||j.fromAccount!==tradeAccount(j.from)||!accounts.has(j.feeAccount)||
   !validRowsV2(j.cargo,ITEM_REGISTRY,1)||j.cargo.length!==1||!validRowsV2(j.returnCargo,ITEM_REGISTRY,1)||(j.seq>(own(w.market.sequences,j.from+"/dispatch")??0)))return false;
  if(j.route.kind==="road"&&(vertices+=j.route.path.length)>MAX_ROUTE_POINTS)return false;
  const e=own(w.money.escrow,id);
  return j.payment==="money"?j.returnCargo.length===0&&j.goodsMinor>0&&j.feeMinor>0&&e?.minor===j.quoteMinor&&e.payer===j.toAccount&&e.payee===j.fromAccount:
   j.payment==="barter"&&j.returnCargo.length===1&&j.cargo[0].itemId!==j.returnCargo[0].itemId&&j.quoteMinor===0&&!e;
 }))return false;
 if(Object.keys(w.money.escrow).some(id=>!own(w.shipments,id)))return false;
 if(!objectTable(m.treaties,256,(id,v)=>{
  if(!rec(v)||!keys(v,"id kind from to town autonomy contributionBps createdDay reviewDay score status cause")||v.id!==id||!/^treaty\.[1-9]\d*$/.test(id)||Number(id.slice(7))>w.market.serial||!treatyKinds.some(k=>k===v.kind)||v.from===v.to||!known(w.factions,v.from))return false;
  const land=v.kind==="accession"||v.kind==="secession";
  return (known(w.factions,v.to)||v.kind==="accession"&&v.town===v.to&&known(w.settlements,v.town))&&
   (land?known(w.settlements,v.town):v.town===undefined)&&intRange(v.autonomy,0,100)&&intRange(v.contributionBps,0,1000)&&uint(v.createdDay)&&v.createdDay<=w.day&&uint(v.reviewDay)&&v.reviewDay>=v.createdDay&&
   intRange(v.score,-100,100)&&["offered","accepted","refused","expired"].some(s=>s===v.status)&&["tradeGain","selfRule","neutralTransit","peace"].some(s=>s===v.cause);
 }))return false;
 return objectTable(m.disputes,4096,(k,v)=>rec(v)&&v.town===k&&known(w.settlements,k)&&known(w.factions,v.owner)&&known(w.factions,v.claimant)&&v.owner!==v.claimant&&
   intRange(v.support,0,100)&&uint(v.start)&&v.start<=w.day&&typeof v.end==="number"&&v.end===v.start+30&&["talks","settled","withdrawn"].some(s=>s===v.status));
}
