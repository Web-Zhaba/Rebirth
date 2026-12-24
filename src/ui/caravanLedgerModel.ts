import {caravanProgress, HOME, type Caravan} from "../sim/caravanTypes";
import {L} from "../i18n";

export function caravanRow(c:Caravan,now:number) {
  const at=caravanProgress(c,now),back=c.returning;
  const moving=c.status==="outbound"||c.status==="returning";
  const remaining=Math.max(0,(back?at:1-at)*c.metres);
  const title=c.status==="blocked"?L("Путь перекрыт","Route blocked")
    :c.status==="unloading"?L("Ждёт разгрузки","Waiting to unload")
    :c.status==="refunding"?L("Ждёт места на складе","Waiting for storage")
    :back?L("Возвращается","Returning"):L("В пути","On the road");
  return {at,title,moving,remaining,eta:moving&&c.speed>0?Math.ceil(remaining/c.speed):null,
    recall:c.from===HOME&&!back};
}
export function etaText(minutes:number){
  const n=Math.max(0,Math.ceil(minutes)),h=Math.floor(n/60),m=n%60;
  if(!h)return L(`${m} мин`,`${m} min`);
  return L(`${h} ч${m?' '+m+' мин':''}`,`${h} h${m?' '+m+' min':''}`);
}
