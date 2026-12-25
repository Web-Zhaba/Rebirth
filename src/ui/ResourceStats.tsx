import {useLayoutEffect,useRef,useState} from "preact/hooks";
import {L,lang} from "../i18n";
import type {Batch,ItemRegistry} from "../sim/itemTypes";
import {Icon} from "./Icon";
import {Stat,Tooltip} from "./kit";
import {ReadNote} from "./ResourceMarket";
import {useRead} from "./resourceRead";
import type {ResourcePort,ResourceSummary} from "./resourcePort";
import {batchKey,batchName,money,qty,tr} from "./resourceText";
import {hudGroups,hudTotals} from "./resourceHudModel";
import {LOW_FOOD_DAYS} from "./topbarModel";

export function useResourceSummary(port:ResourcePort|null){
  return useRead(port?"summary":"",()=>port!.summary?port!.summary():port!.town(),port?.revision.value??0);
}
type SummaryRead=ReturnType<typeof useResourceSummary>;
const fmt=(n:number|null)=>n===null?"—":n.toLocaleString(lang,{maximumFractionDigits:3});
export function ResourceHudChips({registry,summary}:{registry:ItemRegistry;summary:ResourceSummary|undefined}){
  const values=summary&&hudTotals(registry,summary.stock);
  const titleFood=L("Еда","Food"),titleCash=L("Свободная казна","Spendable treasury");
  const quantities=(id:string,q:number|null|undefined)=>q==null?"—":qty(registry,id,q);
  const chips=[
    {icon:"food",title:titleFood,value:values?.food==null?"—":fmt(values.food)+" "+L("кг","kg"),tip:summary?.foodDays==null?L("Расхода нет","No food demand"):L("Запас на ","Lasts ")+Math.floor(summary.foodDays)+L(" дн."," d")},
    {icon:"log",title:L("Брёвна","Logs"),value:quantities("raw.logs",values?.logs)},
    {icon:"planks",title:L("Доски","Planks"),value:quantities("mat.planks",values?.planks)},
    {icon:"stone",title:L("Камень","Stone"),value:quantities("raw.stone",values?.stone)},
    {icon:"wares",title:L("Быт и оснащение","Goods and gear"),value:values?.pieces==null?"—":fmt(values.pieces)+" "+L("шт.","pcs")},
    {icon:"value",title:titleCash,value:summary?money(summary.treasuryMinor):"—"},
  ] as const;
  return <>{chips.map(c=><Tooltip key={c.icon} text={<><b class="tip-title">{c.title}</b><span>{c.value}</span>{"tip" in c&&summary&&<span class="tip-note">{c.tip}</span>}</>}>
    <span class="bar-stat" tabIndex={0} role="group" aria-label={c.title}><Stat icon={c.icon} value={c.value} caption={c.title} {...(c.icon==="food"&&summary?.foodDays!=null?{delta:Math.floor(summary.foodDays)+L(" дн."," d"),tone:summary.foodDays<1?"bad":summary.foodDays<LOW_FOOD_DAYS?"warn":undefined}:{})}/></span>
  </Tooltip>)}</>;
}
function StockLines({registry,rows}:{registry:ItemRegistry;rows:readonly (Batch & {location?:readonly [string,string]})[]}) {
  return <ul class="rv-lines">{rows.map((b,i)=><li key={batchKey(b)+":"+i}>
    <span>{batchName(registry,b)}{b.location&&<small>{tr(b.location)}</small>}</span><b>{qty(registry,b.itemId,b.q)}</b>
  </li>)}</ul>;
}
function BatchDetails({port}:{port:ResourcePort}){
  const [open,setOpen]=useState(false),root=useRef<HTMLDetailsElement>(null);
  const d=useRead(open?"town":"",()=>port.town(),port.revision.value),t=d.value,r=port.registry;
  useLayoutEffect(()=>{
    const el=root.current;if(!el||!open)return;
    const outside=(e:PointerEvent)=>{if(!el.contains(e.target as Node))el.open=false};
    const place=()=>el.style.setProperty("--rv-anchor",el.getBoundingClientRect().left+"px");
    place();const observer=new ResizeObserver(place);observer.observe(el.parentElement??el);
    window.addEventListener("resize",place);document.addEventListener("pointerdown",outside);
    return ()=>{observer.disconnect();window.removeEventListener("resize",place);document.removeEventListener("pointerdown",outside)};
  },[open]);
  return <details ref={root} class="rv-summary rv-more" onToggle={e=>setOpen(e.currentTarget.open)} onKeyDown={e=>{
    if(e.key==="Escape"&&e.currentTarget.open){e.preventDefault();e.stopPropagation();e.currentTarget.open=false;e.currentTarget.querySelector("summary")?.focus()}
  }}>
    <summary class="rv-trigger" title={L("Партии, качество и заполнение складов","Batches, quality and storage use")}>
      <Icon name="notebook" size={18}/><span>{L("Партии","Lots")}</span><Icon name="caretDown" size={12}/>
    </summary>
    {open&&<div class="rv-book rv-stockbook"><header class="rv-stock-head"><Icon name="notebook" size={20}/><h3>{L("Партии и хранение","Batches and storage")}</h3></header>
      {!t?<ReadNote error={d.failed} retry={d.reload}/>:<>
        {!!t.stockDetails?.length?<StockLines registry={r} rows={t.stockDetails}/>:<p>{L("Нет на складе.","Nothing in store.")}</p>}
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

/** All discovered-era items (including zeroes) are directly readable. The note is only for batches and quality. */
export function ResourceStocks({port,read}:{port:ResourcePort;read:SummaryRead}){
  const s=read.value,r=port.registry;
  const groups=s?hudGroups(r,s.era,s.stock):[];
  const scroll=useRef<HTMLDivElement>(null),[sides,setSides]=useState({left:false,right:false});
  useLayoutEffect(()=>{
    const el=scroll.current;if(!el)return;
    const update=()=>{const left=el.scrollLeft>1,right=el.scrollLeft+el.clientWidth<el.scrollWidth-1;setSides(old=>old.left===left&&old.right===right?old:{left,right})};
    update();const observer=new ResizeObserver(update);observer.observe(el);for(const section of el.children)observer.observe(section);
    el.addEventListener("scroll",update,{passive:true});return ()=>{observer.disconnect();el.removeEventListener("scroll",update)};
  },[s]);
  const slide=(dir:number)=>{const el=scroll.current;if(el)el.scrollBy({left:dir*Math.max(60,el.clientWidth-24),behavior:"instant"})};
  return <section class="rv-strip" aria-label={L("Товары на складах","Goods in store")}>
    <div ref={scroll} id="resource-strip-scroll" class="rv-strip-scroll" tabIndex={0} role="region" aria-label={L("Товары на складах. Прокрутка по горизонтали","Goods in store. Scroll horizontally")}>
      {s?groups.map(g=><section class="rv-stock-group" key={g.id} aria-label={L(g.ru,g.en)}>
        <h3><Icon name={g.icon} size={16}/>{L(g.ru,g.en)}</h3>
        <dl>{g.rows.map(({d,q})=><div key={d.id} data-item-id={d.id} data-q={q??undefined} class={q===0?"is-zero":""}><dt>{d.names[lang]}</dt><dd><b>{q===null?"—":qty(r,d.id,q)}</b></dd></div>)}</dl>
      </section>):<div class="rv-strip-note">{read.failed?<button class="tb-btn" type="button" onClick={read.reload}>{L("Нет данных · Повторить","Unavailable · Retry")}</button>:L("Читаем запасы…","Reading stores…")}</div>}
      {s?.stock.truncated&&<span class="rv-strip-note">{L("Не все запасы доступны","Partial stock data")}</span>}
    </div>
    <div class="rv-strip-tools"><BatchDetails port={port}/>
      {(sides.left||sides.right)&&<div class="rv-scroll-controls">
        <button type="button" disabled={!sides.left} title={L("Предыдущие товары","Previous goods")} aria-label={L("Предыдущие товары","Previous goods")} aria-controls="resource-strip-scroll" onClick={()=>slide(-1)}><Icon name="arrowRight" size={14}/></button>
        <button type="button" disabled={!sides.right} title={L("Следующие товары","Next goods")} aria-label={L("Следующие товары","Next goods")} aria-controls="resource-strip-scroll" onClick={()=>slide(1)}><Icon name="arrowRight" size={14}/></button>
      </div>}
    </div>
  </section>;
}
