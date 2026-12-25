import {createPortal} from "preact/compat";
import {useLayoutEffect,useRef,useState} from "preact/hooks";
import {L,lang} from "../i18n";
import type {Batch,ItemRegistry} from "../sim/itemTypes";
import {Icon} from "./Icon";
import {IconButton} from "./kit";
import {ReadNote} from "./ResourceMarket";
import {useRead} from "./resourceRead";
import type {ResourcePort,ResourceSummary} from "./resourcePort";
import {batchKey,batchName,money,qty,tr} from "./resourceText";
import {hudGroups,hudSidebarRows,hudTotals} from "./resourceHudModel";

export function useResourceSummary(port:ResourcePort|null){
  return useRead(port?"summary":"",()=>port!.summary?port!.summary():port!.town(),port?.revision.value??0);
}
type SummaryRead=ReturnType<typeof useResourceSummary>;
const fmt=(n:number|null)=>n===null?"—":n.toLocaleString(lang,{maximumFractionDigits:3});
const quantity=(r:ItemRegistry,id:string,q:number|null)=>q===null?"—":qty(r,id,q);

function Overview({summary,registry}:{summary:ResourceSummary;registry:ItemRegistry}){
  const total=hudTotals(registry,summary.stock).food;
  return <dl class="rv-stock-overview">
    <div><dt><Icon name="food" size={16}/><span>{L("Еда","Food")}{summary.foodDays!==null&&<small> · {Math.floor(summary.foodDays)} {L("дн.","d")}</small>}</span></dt><dd><b>{total===null?"—":fmt(total)+" "+L("кг","kg")}</b></dd></div>
    <div><dt><Icon name="value" size={16}/>{L("Казна","Treasury")}</dt><dd><b>{money(summary.treasuryMinor)}</b></dd></div>
  </dl>;
}
function StockLines({registry,rows}:{registry:ItemRegistry;rows:readonly Batch[]}) {
  return <ul class="rv-lines">{rows.map((b,i)=><li key={batchKey(b)+":"+i}>
    <span>{batchName(registry,b)}</span><b>{qty(registry,b.itemId,b.q)}</b>
  </li>)}</ul>;
}

type DetailRequest={item?:string;trigger:HTMLElement};
function ResourceDetail({port,summary,request,anchor,close}:{
  port:ResourcePort;summary:ResourceSummary|undefined;request:DetailRequest;anchor:HTMLElement|null;close:(restore:boolean)=>void
}){
  const r=port.registry,read=useRead("town",()=>port.town(),port.revision.value),t=read.value;
  const book=useRef<HTMLElement>(null),body=useRef<HTMLDivElement>(null),jumped=useRef(false);
  const [query,search]=useState("");
  useLayoutEffect(()=>{
    const el=book.current;if(!el)return;
    const position=()=>{
      const a=anchor?.getBoundingClientRect();
      const width=Math.min(410,innerWidth-16),topbar=document.querySelector(".topbar")?.getBoundingClientRect().bottom??0;
      const x=a&&a.right+8+width<=innerWidth-8?a.right+8:8;
      const y=Math.max(topbar+6,Math.min(a?.top??topbar+6,innerHeight-Math.min(250,innerHeight*.55)));
      el.style.setProperty("--rv-detail-x",Math.max(8,Math.min(innerWidth-width-8,x))+"px");
      el.style.setProperty("--rv-detail-y",Math.round(y)+"px");
    };
    position();const observer=new ResizeObserver(position);if(anchor)observer.observe(anchor);
    const topbar=document.querySelector(".topbar");if(topbar)observer.observe(topbar);
    const outside=(e:PointerEvent)=>{if(!el.contains(e.target as Node)&&!anchor?.contains(e.target as Node))close(false)};
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape"&&el.contains(e.target as Node)){e.preventDefault();e.stopPropagation();close(true)}};
    const column=anchor?.closest(".side-col");window.addEventListener("resize",position);column?.addEventListener("scroll",position,{passive:true});
    document.addEventListener("pointerdown",outside);el.addEventListener("keydown",escape);
    el.querySelector<HTMLButtonElement>(".rv-detail-close")?.focus({preventScroll:true});
    return ()=>{observer.disconnect();window.removeEventListener("resize",position);column?.removeEventListener("scroll",position);
      document.removeEventListener("pointerdown",outside);el.removeEventListener("keydown",escape)};
  },[request,anchor]);
  useLayoutEffect(()=>{
    if(!t||!body.current||!request.item||jumped.current)return;
    const target=body.current.querySelector<HTMLElement>('[data-item-id="'+request.item+'"]');
    if(target){const box=body.current.getBoundingClientRect();body.current.scrollTop+=target.getBoundingClientRect().top-box.top-4;jumped.current=true;}
  },[t,request]);
  const stock=summary?.stock??t?.stock,era=summary?.era??t?.era;
  const groups=stock&&era?hudGroups(r,era,stock):[];
  const term=query.trim().toLocaleLowerCase(lang);
  const matched=groups.map(g=>({...g,rows:g.rows.filter(x=>x.d.names[lang].toLocaleLowerCase(lang).includes(term))})).filter(g=>g.rows.length);
  // Group real batches once. The item total and each lot are separate values; don't infer a missing lot.
  const byItem=new Map<string,Array<Batch&{location:readonly [string,string]}>>();
  for(const b of t?.stockDetails??[]){const old=byItem.get(b.itemId);if(old)old.push(b);else byItem.set(b.itemId,[b]);}
  return createPortal(<section id="resource-stock-detail" ref={book} class="rv-stockbook" role="dialog" aria-modal="false" aria-labelledby="rv-stock-title">
    <header class="rv-stock-head"><h2 id="rv-stock-title">{L("Запасы и партии","Stock and batches")}</h2><IconButton icon="close" label={L("Закрыть запасы","Close stock")} class="rv-detail-close" onClick={()=>close(true)}/></header>
    <div class="rv-stock-search"><Icon name="search" size={17}/><input type="search" value={query} onInput={e=>{search(e.currentTarget.value);if(body.current)body.current.scrollTop=0;}}
      aria-label={L("Найти товар","Find goods")} placeholder={L("Найти товар","Find goods")}/><span aria-live="polite">{matched.reduce((n,g)=>n+g.rows.length,0)} / {groups.reduce((n,g)=>n+g.rows.length,0)}</span></div>
    <div ref={body} class="rv-detail-body">
      {!t&&<ReadNote error={read.failed} retry={read.reload}/>}
      {stock?.truncated&&<p class="rv-detail-note">{L("Показана часть запасов.","Showing part of the stock.")}</p>}
      {term&&!matched.length&&<p>{L("Товары не найдены.","No matching goods.")}</p>}
      {matched.map(g=><section class="rv-detail-group" key={g.id}><h3><Icon name={g.icon} size={16}/>{L(g.ru,g.en)}</h3>
        {g.rows.map(({d,q})=><article class={`rv-detail-item${request.item===d.id?" is-selected":""}${q===0?" is-zero":""}`} key={d.id} data-item-id={d.id} data-q={q??undefined}>
          <div class="rv-full-line"><span>{d.names[lang]}</span><b>{quantity(r,d.id,q)}</b></div>
          {byItem.get(d.id)?.map((b,i)=><div class="rv-batch-line" key={batchKey(b)+":"+i}><span>
            {batchName(r,b).split(" · ").slice(1).join(" · ")||tr(b.location)}
            {batchName(r,b).includes(" · ")&&<small>{tr(b.location)}</small>}</span><b>{qty(r,b.itemId,b.q)}</b></div>)}
        </article>)}
      </section>)}
      {t?.stock.truncated&&<p class="rv-detail-note">{L("Список партий неполный.","Some batches are not shown.")}</p>}
      {!term&&t&&<>
        {!!t.supply?.length&&<><h3>{L("Заполнение складов","Storage use")}</h3><dl class="rv-figures">{t.supply.map(s=><div key={s.name[0]}><dt>{tr(s.name)}</dt><dd>{s.used.toLocaleString(lang)} / {s.capacity.toLocaleString(lang)} {tr(s.unit)}</dd></div>)}</dl></>}
        <h3>{L("Поселение","Settlement")}</h3><dl class="rv-figures">
          {t.household&&<div><dt>{L("Быт","Household")}</dt><dd>{tr(t.household)}</dd></div>}
          {t.work&&<div><dt>{L("Готовность к работе","Work readiness")}</dt><dd>{tr(t.work)}</dd></div>}
          <div><dt>{L("Свободная казна","Spendable treasury")}</dt><dd>{money(t.treasuryMinor)}</dd></div>
        </dl><h3>{L("В пути, не на складе","Incoming, not in store")}</h3>
        {t.incoming.length?<StockLines registry={r} rows={t.incoming}/>:<p>{L("Нет поставок.","No shipments.")}</p>}
      </>}
    </div>
  </section>,document.getElementById("ui")??document.body);
}

/** Quiet on-map rail. Holdings and key stockouts need no click; all other SKUs and lots need just one. */
export function ResourceStocks({port,read}:{port:ResourcePort;read:SummaryRead}){
  const s=read.value,r=port.registry,panel=useRef<HTMLElement>(null),[request,setRequest]=useState<DetailRequest|null>(null);
  const rows=s?hudSidebarRows(r,s.era,s.stock):[];
  const total=s?hudGroups(r,s.era,s.stock).reduce((n,g)=>n+g.rows.length,0):null;
  const show=(item:string|undefined,trigger:HTMLElement)=>setRequest(old=>old?.trigger===trigger?null:{item,trigger});
  const close=(restore:boolean)=>{const trigger=request?.trigger;setRequest(null);if(restore&&trigger?.isConnected)trigger.focus({preventScroll:true});};
  return <section ref={panel} class="rv-stock-sidebar" aria-label={L("Ресурсы на складах","Resources in store")}>
    <header class="rv-sidebar-head"><h2>{L("Ресурсы","Resources")}</h2>
      <button type="button" class="rv-all" aria-controls={request?"resource-stock-detail":undefined} aria-expanded={!!request}
        onClick={e=>show(undefined,e.currentTarget)}>{total!==null?L("Все ","All ")+total:L("Подробнее","Details")}<Icon name="caretDown" size={13}/></button>
    </header>
    {s?<><Overview summary={s} registry={r}/>
      <div class="rv-stock-list" role="region" aria-label={L("Запасы. Прокрутка по вертикали","Stocks. Scroll vertically")} tabIndex={0}>
        {rows.map(({d,q,icon})=><button type="button" class={`rv-stock-row${q===0?" is-zero":""}`} key={d.id} data-item-id={d.id} data-q={q??undefined}
          aria-expanded={request?.item===d.id} aria-controls={request?.item===d.id?"resource-stock-detail":undefined}
          onClick={e=>show(d.id,e.currentTarget)}><Icon name={icon} size={15}/><span>{d.names[lang]}</span><b>{quantity(r,d.id,q)}</b></button>)}
      </div>
      {s.stock.truncated&&<p class="rv-sidebar-note">{L("Показана часть запасов.","Partial stock data.")}</p>}
    </>:<div class="rv-sidebar-note">{read.failed?<button type="button" class="rv-all" onClick={read.reload}>{L("Нет данных · Повторить","Unavailable · Retry")}</button>:L("Читаем запасы…","Reading stores…")}</div>}
    {request&&<ResourceDetail key={request.item??"all"} port={port} summary={s} request={request} anchor={panel.current} close={close}/>}
  </section>;
}
