import {useLayoutEffect,useRef,useState} from "preact/hooks";
import {L,lang} from "../i18n";
import type {Batch,ItemRegistry} from "../sim/itemTypes";
import {Button,IconButton} from "./kit";
import {closePanel} from "./panels";
import type {MarketRead,Offer,Order,Quote,ResourcePort} from "./resourcePort";
import {useMarketModal} from "./resourceMarketModal";
import {useAction,useRead} from "./resourceRead";
import {amountQ,batchKey,batchName,money,qty,reason,tr,unavailable} from "./resourceText";
export function ReadNote({error,retry}:{error:boolean;retry:()=>void}){return <p role="status">{error?<>{unavailable()} <Button onClick={retry}>{L("Повторить","Retry")}</Button></>:L("Получаем сведения…","Loading…")}</p>}
export function selectedOffer(rows:readonly Batch[],key:string,amount:string,r:ItemRegistry):Offer|null{
 const b=rows.find(x=>batchKey(x)===key);if(!b)return null;const q=amountQ(amount,r[b.itemId]?.quantaPerUnit??0);
 return q===null||q>b.q?null:{itemId:b.itemId,q,...(b.quality?{quality:b.quality}:{}),...(b.state?{state:b.state}:{})}
}
function CargoField({rows,registry,selection,onSelect,title,amount,onAmount,disabled}:{rows:readonly Batch[],registry:ItemRegistry,selection:string,onSelect:(s:string)=>void,title:string,amount:string,onAmount:(s:string)=>void,disabled:boolean}){
 const chosen=rows.find(b=>batchKey(b)===selection),scale=chosen?registry[chosen.itemId]?.quantaPerUnit:undefined,number=amountQ(amount,scale??0);
 return <fieldset disabled={disabled}><legend>{title}</legend><div class="rv-controls"><label>{L("Предмет","Item")}<select value={selection} onChange={e=>onSelect(e.currentTarget.value)}><option value="">{L("Выбрать предмет","Select item")}</option>{rows.map(b=><option key={batchKey(b)} value={batchKey(b)}>{batchName(registry,b)} · {qty(registry,b.itemId,b.q)}</option>)}</select></label><label>{L("Количество","Amount")}<input type="text" inputMode="decimal" value={amount} onInput={e=>onAmount(e.currentTarget.value)}/></label></div>{chosen&&<small class="rv-hint">{number===null?L("Введите положительное количество в единицах этого товара.","Enter a positive amount in this item's units."):number>chosen.q?L("Запрошено больше, чем есть на складе.","The requested amount exceeds stock."):L("На складе","In store")}: {qty(registry,chosen.itemId,chosen.q)}</small>}</fieldset>
}
function Invoice({port,partner,data,reload}:{port:ResourcePort;partner:string;data:MarketRead;reload:()=>void}){
 const [buy,dir]=useState(true),[mode,pay]=useState<"money"|"barter">("money"),[item,pick]=useState(""),[other,give]=useState(""),[amount,count]=useState("1"),[amount2,counter]=useState("1"),[request,ask]=useState<{id:number;order:Order}|null>(null),[sent,setSent]=useState(false),[stale,setStale]=useState<number|null>(null);
 const next=useRef(0),form=useRef<HTMLDivElement>(null);
 const stock=buy?data.available:data.local,back=buy?data.local:data.available;
 const primary=selectedOffer(stock,item,amount,port.registry),barter=selectedOffer(back,other,amount2,port.registry);
 const order:Order|null=primary&&(mode==="money"||barter)?{from:buy?partner:data.playerId,to:buy?data.playerId:partner,offer:primary,payment:mode==="money"?{mode}:{mode,offer:barter!}}:null;
 // A quote belongs to one explicit request, not the general simulation revision.
 // Keep the accepted snapshot while market rows refresh; a changed input starts a new request.
 const receipt=useRead(request?String(request.id):"",()=>port.quote!(request!.order));
 const act=useAction(),q=receipt.value;
 const refreshRequired=!!request&&stale===request.id,available=!!order&&!!request&&JSON.stringify(order)===JSON.stringify(request.order);
 const invalidate=()=>{ask(null);setSent(false)};
 const requestQuote=()=>{if(order&&!act.busy){setSent(false);ask({id:++next.current,order})}};
 const submit=(accepted:Extract<Quote,{ok:true}>)=>{if(!request||!available||refreshRequired)return;const {id,order}=request;void act.run(async()=>{
   try{const r=await port.dispatch!(order,accepted);if(!r.ok)setStale(id);return r}
   catch(e){setStale(id);throw e}
 },()=>{setSent(true);ask(null);reload()})};
 // When dispatch becomes disabled or disappears, leave the keyboard at the explicit quote action.
 useLayoutEffect(()=>{if(!act.busy&&(refreshRequired||sent))form.current?.querySelector<HTMLButtonElement>("[data-quote-action]")?.focus({preventScroll:true})},[act.busy,refreshRequired,sent]);
 return <div ref={form} class="rv-order"><div class="rv-controls"><label>{L("Направление","Direction")}<select disabled={act.busy} value={buy?"buy":"sell"} onChange={e=>{dir(e.currentTarget.value==="buy");pick("");give("");invalidate()}}><option value="buy">{L("Купить","Buy")}</option><option value="sell">{L("Продать","Sell")}</option></select></label>
 <label>{L("Оплата","Payment")}<select disabled={act.busy} value={mode} onChange={e=>{pay(e.currentTarget.value==="barter"?"barter":"money");invalidate()}}><option value="money">{L("Талеры","Thalers")}</option><option value="barter">{L("Бартер","Barter")}</option></select></label></div>
 <CargoField title={L("Груз продавца","Seller’s cargo")} rows={stock} registry={port.registry} selection={item} onSelect={s=>{pick(s);invalidate()}} amount={amount} onAmount={s=>{count(s);invalidate()}} disabled={act.busy}/>
 {mode==="barter"&&<CargoField title={L("Встречный груз","Return cargo")} rows={back} registry={port.registry} selection={other} onSelect={s=>{give(s);invalidate()}} amount={amount2} onAmount={s=>{counter(s);invalidate()}} disabled={act.busy}/>}
 <Button data-quote-action="" disabled={!order||act.busy||!port.quote} onClick={requestQuote}>{L("Рассчитать заказ","Get quote")}</Button>
 {request&&(!q?<ReadNote error={receipt.failed} retry={receipt.reload}/>:!q.ok?<p role="status">{reason(q.reason)}</p>:<div class="rv-quote"><h3>{L("Накладная","Waybill")}</h3>{request.order.payment.mode==="barter"&&<p>{L("Встречный груз","Return cargo")}: {batchName(port.registry,request.order.payment.offer)} · {qty(port.registry,request.order.payment.offer.itemId,request.order.payment.offer.q)}</p>}<dl>
 <dt>{L("Товары","Goods")}</dt><dd>{money(q.goodsMinor)}</dd><dt>{L("Перевозка","Carriage")}</dt><dd>{money(q.feeMinor)}</dd><dt class="rv-total">{request.order.payment.mode==="barter"?L("Платёж деньгами","Cash due"):L("Итого","Total")}</dt><dd>{money(q.quoteMinor)}</dd><dt>{L("Маршрут","Route")}</dt><dd>{(q.metres/1000).toLocaleString(lang,{maximumFractionDigits:2})} {L("км","km")} · {q.duration} {L("игр. мин","game min")}</dd></dl>
 {!available&&<p role="status">{L("Доступность груза изменилась. Уточните заказ и рассчитайте его заново.","Cargo availability has changed. Review the order and request a new quote.")}</p>}
 {port.dispatch&&<Button variant="primary" disabled={act.busy||refreshRequired||!available} onClick={()=>submit(q)}>{L("Отправить караван","Dispatch caravan")}</Button>}</div>)}
 {sent&&<p role="status">{L("Караван отправлен. Груз попадёт на склад после доставки.","Caravan dispatched. Goods enter storage on delivery.")}</p>}{refreshRequired&&act.message&&<p role="alert">{act.message}</p>}</div>
}
const states={outbound:()=>L("В пути","Outbound"),blocked:()=>L("Путь перекрыт","Route blocked"),returning:()=>L("Возвращается","Returning"),delivered:()=>L("Разгружен","Delivered"),refunded:()=>L("Возвращён","Refunded")};
export function ResourceMarket({port}:{port:ResourcePort}){
 const modal=useMarketModal();const [partner,setPartner]=useState(""),[ledger,tab]=useState(false);const read=useRead("market:"+partner,()=>port.market!(partner||undefined),port.revision.value),a=useAction(),d=read.value;
 return <dialog ref={modal} class="mk-screen mk-market rv-market-dialog" aria-modal="true" aria-label={L("Рынок","Market")} onCancel={e=>{e.preventDefault();closePanel()}}><div class="mk-sheet rv-sheet"><header class="mk-head"><div class="mk-title-block"><h2 class="mk-title">{L("Рынок","Market")}</h2><span class="mk-sub">{ledger?L("Книга караванов","Caravan register"):L("Торговый заказ","Trading order")}</span></div><div class="cv-tabs"><Button aria-pressed={!ledger} onClick={()=>tab(false)}>{L("Заказ","Order")}</Button><Button aria-pressed={ledger} onClick={()=>tab(true)}>{L("Караваны","Caravans")}</Button></div><IconButton icon="close" label={L("Закрыть","Close")} onClick={closePanel}/></header>
 <section class="rv-book">{!d?<ReadNote error={read.failed} retry={read.reload}/>:ledger?<><p>{L("Средства в резерве","Funds in escrow")}: <b>{money(d.reserveMinor)}</b></p>{!d.deliveries.length?<p>{L("Поставок нет.","No shipments.")}</p>:<ul>{d.deliveries.map(s=><li key={s.id}><b>{states[s.status]()}</b> · {s.cargo.map(b=>batchName(port.registry,b)+" "+qty(port.registry,b.itemId,b.q)).join(", ")} · {s.payment==="money"?money(s.quoteMinor):L("Бартер","Barter")}
 {s.canRecall&&port.recall&&<Button disabled={a.busy} onClick={()=>void a.run(()=>port.recall!(s.id),read.reload)}>{L("Отозвать","Recall")}</Button>}</li>)}</ul>}{a.message&&<p role="alert">{a.message}</p>}</>:<><label>{L("Торговый партнёр","Trading partner")}<select value={partner} onChange={e=>setPartner(e.currentTarget.value)}><option value="">{L("Выбрать поселение","Select a settlement")}</option>{d.partners.map(p=><option key={p.id} value={p.id}>{tr(p.name)}</option>)}</select></label>{!d.partners.length&&<p>{L("Нет доступных партнёров.","No trading partners are available.")}</p>}{partner&&d.partners.some(p=>p.id===partner)&&<Invoice key={partner} port={port} partner={partner} data={d} reload={read.reload}/>}</>}</section></div></dialog>
}
