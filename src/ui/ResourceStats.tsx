import {useEffect,useRef,useState} from "preact/hooks";
import {L,lang} from "../i18n";
import type {Batch,ItemRegistry} from "../sim/itemTypes";
import {Icon} from "./Icon";
import {Stat} from "./kit";
import {ReadNote} from "./ResourceMarket";
import {useRead} from "./resourceRead";
import type {ResourcePort,ResourceSummary,TownRead} from "./resourcePort";
import {batchKey,batchName,money,qty,tr} from "./resourceText";

const categories = [
  ["food", "food", "Еда", "Food"], ["consumer", "wares", "Быт", "Household"],
  ["gear", "toolbox", "Экипировка", "Equipment"], ["raw", "planks", "Материалы", "Materials"],
] as const;
function StockLines({registry,rows}:{registry:ItemRegistry;rows:readonly (Batch & {location?:readonly [string,string]})[]}) {
  return <ul class="rv-lines">{rows.map((b,i)=><li key={batchKey(b)+":"+i}>
    <span>{batchName(registry,b)}{b.location&&<small>{tr(b.location)}</small>}</span><b>{qty(registry,b.itemId,b.q)}</b>
  </li>)}</ul>;
}

export function ResourceStats({port}:{port:ResourcePort}) {
  const [open,setOpen]=useState(false),last=useRef<ResourceSummary|null>(null),root=useRef<HTMLDetailsElement>(null);
  const compact=!open&&!!port.summary;
  const d=useRead<ResourceSummary|TownRead>(compact?"summary":"town",()=>compact?port.summary!():port.town(),port.revision.value),r=port.registry;
  if(d.value)last.current={foodDays:d.value.foodDays,treasuryMinor:d.value.treasuryMinor};
  const summary=last.current,t=d.value&&"stock" in d.value?d.value:null;
  const days=summary?.foodDays==null?L("Без расхода","No demand"):Math.floor(summary.foodDays)+L(" дн."," d");
  // An anchored note, not a blocking dialog: leave the map available and return keyboard focus on Escape.
  useEffect(()=>{
    const el=root.current;if(!el||!open)return;
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"&&el.contains(e.target as Node)){e.preventDefault();e.stopPropagation();el.open=false;el.querySelector("summary")?.focus()}};
    const outside=(e:PointerEvent)=>{if(!el.contains(e.target as Node))el.open=false};
    const place=()=>el.style.setProperty("--rv-anchor",el.getBoundingClientRect().left+"px");
    place();const observer=new ResizeObserver(place);observer.observe(el.parentElement??el);
    window.addEventListener("resize",place);document.addEventListener("pointerdown",outside);el.addEventListener("keydown",escape);
    return ()=>{observer.disconnect();window.removeEventListener("resize",place);document.removeEventListener("pointerdown",outside);el.removeEventListener("keydown",escape)};
  },[open]);
  return <details ref={root} class="stats rv-summary" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary class="rv-trigger">
      <span class="rv-title"><Icon name="notebook" size={18}/>{L("Снабжение","Supplies")}</span>
      {summary&&<><span class="bar-stat" title={L("Запас еды","Food supply")}><Stat icon="food" value={days} caption={L("Запас еды","Food supply")}/></span>
      <span class="bar-stat" title={L("Свободная казна","Spendable treasury")}><Stat icon="value" value={money(summary.treasuryMinor)} caption={L("Свободная казна","Spendable treasury")}/></span></>}
      {!summary&&d.failed&&L("Нет данных","Unavailable")}<Icon name="caretDown" size={13}/>
    </summary>
    {open&&<div class="rv-book rv-stockbook"><header class="rv-stock-head"><Icon name="notebook" size={20}/><h3>{L("Ведомость запасов","Stores ledger")}</h3></header>
      {!t?<ReadNote error={d.failed} retry={d.reload}/>:<>
        {categories.map(([id,icon,ru,en])=>{
          const rows=t.stock.rows.filter(b=>{const c=r[b.itemId]?.category;return c===id||(id==="raw"&&c==="intermediate")});
          return <details class="rv-chapter" key={id}><summary><Icon name={icon} size={17}/><span>{L(ru,en)}</span><b>{rows.length}</b><Icon name="caretDown" size={12}/></summary>
            {rows.length?<StockLines registry={r} rows={rows}/>:<p>{L("Нет на складе.","Nothing in store.")}</p>}</details>;
        })}
        {!!t.stockDetails?.length&&<details class="rv-chapter"><summary><Icon name="layers" size={17}/><span>{L("Партии и хранение","Batches and storage")}</span><b>{t.stockDetails.length}</b><Icon name="caretDown" size={12}/></summary><StockLines registry={r} rows={t.stockDetails}/></details>}
        {t.stock.truncated&&<p>{L("Показана часть запасов.","Showing part of the stock.")}</p>}
        {!!t.supply?.length&&<><h4>{L("Заполнение складов","Storage use")}</h4><dl class="rv-figures">{t.supply.map(s=><div key={s.name[0]}><dt>{tr(s.name)}</dt><dd>{s.used.toLocaleString(lang)} / {s.capacity.toLocaleString(lang)} {tr(s.unit)}</dd></div>)}</dl></>}
        <h4>{L("Поселение","Settlement")}</h4><dl class="rv-figures">
          {t.household&&<div><dt>{L("Быт","Household")}</dt><dd>{tr(t.household)}</dd></div>}
          {t.work&&<div><dt>{L("Готовность к работе","Work readiness")}</dt><dd>{tr(t.work)}</dd></div>}
          <div><dt>{L("Свободная казна","Spendable treasury")}</dt><dd>{money(t.treasuryMinor)}</dd></div>
        </dl><h4>{L("В пути, не на складе","Incoming, not in store")}</h4>
        {t.incoming.length?<StockLines registry={r} rows={t.incoming}/>:<p>{L("Нет поставок.","No shipments.")}</p>}
      </>}
    </div>}
  </details>;
}
