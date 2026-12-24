import {L} from "../i18n";
import {GOOD_INFO} from "../sim/goods";
import {HOME,type Cargo} from "../sim/caravanTypes";
import type {Region} from "../sim/region";
import {city,gameClock} from "../simClient";
import {act,num} from "./InspectorParts";
import {Button} from "./kit";
import {caravanRow,etaText} from "./caravanLedgerModel";
import "./CaravanLedger.css";

function goods(c:Cargo,reverse:boolean){
  const key=reverse?c.get:c.give,g=GOOD_INFO[key];
  return `${num(reverse?c.got:c.gave)} ${g.unit} · ${g.label}`;
}
export function CaravanLedger({region}:{region?:Region}){
  const now=gameClock.value,active=region?.caravans??[],log=region?.caravanLog??[];
  const name=(id:string)=>{
    if(id===HOME)return city.value?.name||L("Наш город","Our town");
    const n=region?.neighbors.find(n=>n.id===id);
    return n?L(...n.name):L("Поселение","Settlement");
  };
  return <section class="cv-ledger" aria-label={L("Караваны","Caravans")}>
    <div class="cv-ledger-head"><h3>{L("Караваны в пути","Caravans on the road")}</h3><span>{active.length}</span></div>
    {!active.length&&<p class="cv-empty">{L("Сейчас в пути никого нет. Когда два рынка отправят товары, здесь появятся маршрут и время прибытия.","No caravans on the road. Once two markets dispatch their goods, their route and arrival time will appear here.")}</p>}
    <ul class="cv-trips">{active.map(c=>{
      const r=caravanRow(c,now),a=name(c.from),b=name(c.to),fraction=r.at;
      return <li class="cv-card" key={c.id}>
        <div class="cv-head"><strong>{a} / {b}</strong><span class={r.moving?"cv-status":"cv-status cv-wait"}>{r.title}</span></div>
        <div class="cv-goods"><span>{goods(c,false)} · {L("в", "to")} {c.returning?a:b}</span><span>{goods(c,true)} · {L("в", "to")} {c.returning?b:a}</span></div>
        <div class="cv-road" aria-hidden="true"><i style={{left:`${fraction*100}%`}}/><b style={{left:`${(1-fraction)*100}%`}}/></div>
        <div class="cv-tail"><span>{r.eta===null
          ?c.status==="blocked"?L("Ждёт восстановления дороги","Waiting for the route to reopen"):L("Груз ещё не зачислен","Cargo has not been credited")
          :L(`До прибытия: ${etaText(r.eta)} игрового времени`,`Arrival in ${etaText(r.eta)} of game time`)}</span>
          {r.recall&&<Button variant="ghost" onClick={()=>act({type:"recallCaravan",id:c.id})}>{L("Вернуть груз","Recall shipment")}</Button>}</div>
      </li>;
    })}</ul>
    <div class="cv-ledger-head"><h3>{L("Журнал доставки","Delivery log")}</h3></div>
    {!log.length?<p class="cv-empty">{L("Завершённых рейсов пока нет.","No completed trips yet.")}</p>:<ul class="cv-log">{[...log].sort((a,b)=>b.minute-a.minute).map(item=><li key={item.id}>
      <strong>{name(item.from)} / {name(item.to)}</strong> · {item.returned?L("Груз возвращён","Cargo returned"):L("Доставлено","Delivered")}
      <small>{goods(item,false)} / {goods(item,true)}</small>
    </li>)}</ul>}
  </section>;
}
