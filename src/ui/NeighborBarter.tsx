import { decimal, L } from "../i18n";
import { GOOD_INFO } from "../sim/goods";
import type { Region } from "../sim/region";

export function NeighborBarter({region}:{region:Region}) {
  const report=region.barter;
  const receipts=report?.receipts??[];
  const byId=new Map(region.neighbors.map(n=>[n.id,n]));
  const rows=receipts.map(r=>{
    const from=byId.get(r.from),to=byId.get(r.to);
    if (!from || !to) return null;
    const quantity=(g:typeof r.give,q:number)=>`${GOOD_INFO[g].name}: ${decimal(q.toFixed(2))} ${GOOD_INFO[g].unit}`;
    return <div key={r.from+":"+r.to} class="orders-row"><div>
      <strong>{L(...from.name)} / {L(...to.name)}</strong>
      <div class="people-note">{L("Отправитель:","From:")} {L(...from.name)} · {quantity(r.give,r.gave)}</div>
      <div class="people-note">{L("Отправитель:","From:")} {L(...to.name)} · {quantity(r.get,r.got)}</div>
      <div class="people-note">{L("По дороге","By road")}: {decimal((r.metres/1000).toFixed(1))} {L("км","km")}</div>
    </div></div>;
  });
  return <section aria-label={L("Обмен между соседями","Trade between neighbours")}>
    <h3 class="rs-sub">{L("Обмен между соседями","Trade between neighbours")}</h3>
    <p class="people-note">{L("Раз в сутки рынки обменивают избыток на недостающее. С обеих сторон нужны торговцы, место на складах и дорога без разрывов.", "Markets trade surplus for shortages once a day. Both need traders, storage space and an unbroken road.")}</p>
    {receipts.length ? <>
      <div class="people-note">{L("Сделок за прошлые сутки","Trades in the last day")}: {receipts.length}</div>
      {rows.slice(0,2)}
      {rows.length>2 && <details><summary>{L("Остальные сделки","More trades")} ({rows.length-2})</summary>{rows.slice(2)}</details>}
    </> : <p class="people-note">{report ? L("За прошлые сутки сделок не было.","No trades in the last day.") : L("Пока нет отчёта об обмене.","No trade report yet.")}</p>}
  </section>;
}
