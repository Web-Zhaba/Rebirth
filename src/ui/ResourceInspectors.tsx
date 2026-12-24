import {useRef,useState} from "preact/hooks";
import {L} from "../i18n";
import type {Batch,ItemRegistry,SlotId} from "../sim/itemTypes";
import {Button} from "./kit";
import {ReadNote,selectedOffer} from "./ResourceMarket";
import {useRead,useAction} from "./resourceRead";
import type {GearOp,ResourcePort,ResourceSummary,TownRead} from "./resourcePort";
import {batchKey,batchName,money,qty,roman,tr} from "./resourceText";
const list=(r:ItemRegistry,rows:readonly Batch[])=>rows.map(b=>batchName(r,b)+" "+qty(r,b.itemId,b.q)).join(", ");
const cat=(s:string)=>s==="food"?L("Еда","Food"):s==="gear"?L("Экипировка","Equipment"):s==="consumer"?L("Быт","Household"):L("Материалы","Materials");
export function ResourceStats({port}:{port:ResourcePort}){
 const [open,setOpen]=useState(false),last=useRef<ResourceSummary|null>(null);
 const compact=!open&&!!port.summary;
 const d=useRead<ResourceSummary|TownRead>(compact?"summary":"town",()=>compact?port.summary!():port.town(),port.revision.value),r=port.registry;
 if(d.value)last.current={foodDays:d.value.foodDays,treasuryMinor:d.value.treasuryMinor};
 const summary=last.current,t=d.value&&"stock" in d.value?d.value:null;
 const ids=["food","consumer","gear","raw"] as const;
 return <details class="rv-summary" onToggle={e=>setOpen(e.currentTarget.open)}><summary>{L("Снабжение","Supplies")}{summary&&" · "+(summary.foodDays===null?L("еда не требуется","no food demand"):L("еды на ","food for ")+Math.floor(summary.foodDays)+L(" дн."," d"))+" · "+money(summary.treasuryMinor)}{!summary&&d.failed&&L(" · Нет данных"," · Unavailable")}</summary>{open&&<div class="rv-book">{!t?<ReadNote error={d.failed} retry={d.reload}/>:<>
 {ids.map(k=>{const rows=t.stock.rows.filter(x=>{const c=r[x.itemId]?.category;return k==="raw"?c==="raw"||c==="intermediate":c===k});return <details key={k}><summary>{cat(k)} · {rows.length}</summary>{rows.length?<ul>{rows.map(b=><li key={b.itemId}>{list(r,[b])}</li>)}</ul>:<p>{L("Нет на складе.","Nothing in store.")}</p>}</details>})}
 {t.household&&<p>{L("Быт","Household")}: {tr(t.household)}</p>}{t.work&&<p>{L("Готовность к работе","Work readiness")}: {tr(t.work)}</p>}
 {!!t.supply?.length&&<p>{t.supply.map(s=>tr(s.name)+": "+s.used+"/"+s.capacity+" "+tr(s.unit)).join(" · ")}</p>}
 {!!t.stockDetails?.length&&<details><summary>{L("Партии и хранение","Batches and storage")}</summary><ul>{t.stockDetails.map((b,i)=><li key={i}>{list(r,[b])} · {tr(b.location)}</li>)}</ul></details>}
 {t.stock.truncated&&<p>{L("Показана часть запасов.","Showing part of the stock.")}</p>}
 <p>{L("В пути, не на складе","Incoming, not in store")}: {t.incoming.length?list(r,t.incoming):L("нет","none")}</p><p>{L("Свободная казна","Spendable treasury")}: {money(t.treasuryMinor)}</p></>}</div>}</details>
}
export function Diplomacy({port}:{port:ResourcePort}){
 const d=useRead(port.diplomacy?"diplomacy":"",()=>port.diplomacy!(),port.revision.value),a=useAction(),v=d.value;
 if(!port.diplomacy)return null;if(!v)return <ReadNote error={d.failed} retry={d.reload}/>;
 return <section class="rv-book"><h3>{L("Держава и договоры","Realm and treaties")}</h3><p><b>{v.owner?tr(v.owner):L("Независимый город","Independent town")}</b>{v.leader&&" · "+tr(v.leader)}</p><p>{L("Культура","Culture")}: {tr(v.culture)}</p>{v.grace&&<p>{tr(v.grace)}</p>}
 {v.relations.length>0&&<details><summary>{L("Отношения","Relations")} · {v.relations.length}</summary><ul>{v.relations.map(x=><li key={x.id}><b>{tr(x.name)}</b>: {tr(x.standing)} · {tr(x.cause)}</li>)}</ul></details>}
 {v.treaties.map(x=><div key={x.id}><b>{tr(x.name)}</b> · {tr(x.status)}<p>{tr(x.terms)}</p>{x.canDecide&&port.decide&&<div class="rv-controls">{[true,false].map(accept=><Button key={String(accept)} disabled={a.busy} onClick={()=>void a.run(()=>port.decide!(x.id,accept),d.reload)}>{accept?L("Принять","Accept"):L("Отклонить","Decline")}</Button>)}</div>}</div>)}
 {!!v.offers.length&&port.offer&&<details><summary>{L("Предложения","Available proposals")}</summary>{v.offers.map((x,i)=><div key={i}>{tr(x.name)}: {tr(x.terms)} <Button disabled={a.busy} onClick={()=>void a.run(()=>port.offer!(x.offer),d.reload)}>{L("Предложить","Propose")}</Button></div>)}</details>}{a.message&&<p role="alert">{a.message}</p>}</section>
}
const slotNames=()=>({clothing:L("Одежда","Clothing"),armor:L("Броня","Armor"),tool:L("Инструмент","Tool"),weapon:L("Оружие","Weapon")});
export function ResourceBag({port,id}:{port:ResourcePort;id:number}){
 const [open,setOpen]=useState(false),[selected,select]=useState(""),[n,count]=useState("1"),[dest,setDest]=useState("");
 const d=useRead(open&&port.bag?"bag:"+id:"",()=>port.bag!(id),port.revision.value),a=useAction(),v=d.value,r=port.registry;
 const go=(op:GearOp)=>port.gear&&void a.run(()=>port.gear!(op),d.reload),able=(k:GearOp["kind"])=>!!v?.allowed.includes(k)&&!!port.gear;
 const fromBag=v?selectedOffer(v.bag.entries,selected,n,r):null,fromStore=v?selectedOffer(v.issuer,selected,n,r):null;
 const options=v?[...new Map([...v.bag.entries,...v.issuer].map(b=>[batchKey(b),b])).values()]:[];
 const slot=fromBag&&r[fromBag.itemId]?.slot,recipient=/^[1-9]\d{0,9}$/.test(dest)?Number(dest):null;
 if(!port.bag)return null;return <details class="resident-bag rv-book" onToggle={e=>setOpen(e.currentTarget.open)}><summary>{L("Инвентарь","Inventory")} · №{id}</summary>{open&&(v===null?<p role="status">{L("Житель больше недоступен.","This resident is no longer available.")}</p>:!v?<ReadNote error={d.failed} retry={d.reload}/>:<><p>{tr(v.owner)}</p>{v.bag.entries.length?<ul>{v.bag.entries.map(b=><li key={batchKey(b)}>{list(r,[b])}</li>)}</ul>:<p>{L("Сумка пуста.","The bag is empty.")}</p>}
 <div class="bag-gear">{(Object.keys(slotNames()) as SlotId[]).map(s=>{const worn=v.bag.worn?.[s];return <div key={s}><b>{slotNames()[s]}</b> {worn?<>{batchName(r,worn)} · {L("остаток службы","service left")}: {worn.serviceRemaining} {able("unequip")&&<Button disabled={a.busy} onClick={()=>go({kind:"unequip",id,slot:s})}>{L("Снять","Unequip")}</Button>}</>:L("Пусто","Empty")}</div>})}</div>
 {v.allowed.length>0&&<><div class="rv-controls"><label>{L("Предмет","Item")}<select value={selected} onChange={e=>select(e.currentTarget.value)}><option value="">{L("Выбрать","Choose")}</option>{options.map(b=><option key={batchKey(b)} value={batchKey(b)}>{batchName(r,b)}</option>)}</select></label><label>{L("Количество","Amount")}<input inputMode="decimal" value={n} onInput={e=>count(e.currentTarget.value)}/></label></div>
 {able("issue")&&<Button disabled={!fromStore||a.busy} onClick={()=>fromStore&&go({kind:"issue",id,item:fromStore})}>{L("Выдать со склада","Issue from stores")}</Button>}{able("return")&&<Button disabled={!fromBag||a.busy} onClick={()=>fromBag&&go({kind:"return",id,item:fromBag})}>{L("Вернуть на склад","Return to stores")}</Button>}{slot&&able("equip")&&<Button disabled={a.busy||!!v.bag.worn?.[slot]} onClick={()=>fromBag&&go({kind:"equip",id,slot,item:{itemId:fromBag.itemId,quality:fromBag.quality,state:fromBag.state}})}>{L("Надеть","Equip")}</Button>}
 {able("transfer")&&<div class="rv-controls"><label>{L("Получатель №","Recipient #")}<input inputMode="numeric" value={dest} onInput={e=>setDest(e.currentTarget.value)}/></label><Button disabled={a.busy||!fromBag||!recipient||recipient===id||recipient>0xffffffff} onClick={()=>fromBag&&recipient&&go({kind:"transfer",id,to:recipient,item:fromBag})}>{L("Передать","Transfer")}</Button></div>}</>}{a.message&&<p role="alert">{a.message}</p>}</>)}</details>
}
export function Workshop({port,id}:{port:ResourcePort;id:number}){
 const d=useRead(port.workplace?"work:"+id:"",()=>port.workplace!(id),port.revision.value),a=useAction(),v=d.value;
 if(!port.workplace||v===null)return null;if(!v)return <ReadNote error={d.failed} retry={d.reload}/>;
 return <details class="rv-book"><summary>{L("Режим мастерской","Workshop mode")}</summary>{v.current&&v.choices.some(c=>c.id===v.current)&&<p>{L("Текущий рецепт","Current recipe")}: {tr(v.choices.find(c=>c.id===v.current)!.name)}</p>}{[v.machine,v.energy,v.maintenance,v.fallback].map((p,i)=>p&&<p key={i}>{tr(p)}</p>)}{v.choices.map((c,i)=><div key={i}><b>{tr(c.name)}</b>{c.mode&&" · "+({hand:L("вручную","manual"),manufacture:L("мануфактура","manufacture"),mechanical:L("механический","mechanical"),electric:L("электрический","electric")} as Record<string,string>)[c.mode]}{c.quality&&" · "+({normal:L("обычное","normal"),sturdy:L("прочное","sturdy"),masterwork:L("мастерское","masterwork")})[c.quality]} · {c.hours} {L("ч","h")}<p>{list(port.registry,c.inputs)} / {list(port.registry,c.outputs)}</p>{c.reason&&<p>{tr(c.reason)}</p>}{port.setWork&&<Button disabled={a.busy||!!c.reason} onClick={()=>void a.run(()=>port.setWork!(id,c.id,c.quality,c.mode),d.reload)}>{L("Назначить","Assign")}</Button>}</div>)}{a.message&&<p role="alert">{a.message}</p>}</details>
}
export function ResourceEra({port}:{port:ResourcePort}){
 const d=useRead("eras",()=>port.technology!(),port.revision.value),a=useAction(),v=d.value,[selected,select]=useState(0);
 if(!v)return <ReadNote error={d.failed} retry={d.reload}/>;
 const e=v.eras.find(e=>e.id===(selected||v.current))??v.eras[0];
 const status=(id:number)=>id===v.current?L("Текущая эпоха","Current era"):id>v.current?L("Закрыта","Locked"):L("Пройдена","Reached");
 // entryGate is the worker's entry requirement. gate on the current era describes the NEXT transition and real streak.
 const entry=e&&(e as typeof e&{entryGate?:readonly [string,string]}).entryGate;
 return <section class="rv-book"><div class="rv-controls">{v.eras.map(x=><Button key={x.id} aria-pressed={x.id===e?.id} aria-current={x.id===v.current?"step":undefined} onClick={()=>select(x.id)}>{roman(x.id)} · {tr(x.name)} <small>· {status(x.id)}</small></Button>)}</div>
 {e&&<><h3>{roman(e.id)} · {tr(e.name)}</h3><p><b>{status(e.id)}</b>{e.id>v.current&&" · "+L("Сначала завершите предыдущие эпохи.","Complete earlier eras first.")}</p>
 {entry&&<p><b>{e.id>v.current?L("Условия перехода в эту эпоху","Entry requirements"):L("Условия, выполненные при переходе","Requirements met at entry")}</b>: {tr(entry)}</p>}
 {e.gate&&e.id===v.current&&<p><b>{L("Переход к следующей эпохе","Next era requirements")}</b>: {tr(e.gate)}</p>}
 {e.knowledge.length?<ul>{e.knowledge.map(k=><li key={k.id}><b>{tr(k.name)}</b> · {tr(k.status)} {e.id<=v.current&&k.canStart&&port.research&&<Button disabled={a.busy} onClick={()=>void a.run(()=>port.research!(k.id),d.reload)}>{L("Исследовать","Research")}</Button>}</li>)}</ul>:<p>{e.id>v.current?L("Отдельных исследований здесь нет. Доступ определяется условиями перехода.","There is no separate research here. Access depends on the entry requirements."):L("Дополнительных исследований в этой эпохе нет.","There is no additional research in this era.")}</p>}</>}
 {a.message&&<p role="alert">{a.message}</p>}</section>
}
