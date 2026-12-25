import {useState} from "preact/hooks";
import {L} from "../i18n";
import type {ResourcePort} from "./resourcePort";
import {useRead,useAction} from "./resourceRead";
import {money,sku,tr} from "./resourceText";
import {requisitionOrder} from "./resourceSupplyModel";
import {ReadNote} from "./ResourceMarket";
import {Button} from "./kit";
/** Abstract local institutional supply classes, no added crafting or authoritative values. */
export function ResourceSupply({port}:{port:ResourcePort}){
 const d=useRead(port.supply&&port.requisition?"town-supply":"",()=>port.supply!(),port.revision.value),a=useAction();
 const [item,setItem]=useState(""),[quantity,setQuantity]=useState("1");
 if(!port.supply||!port.requisition)return null;
 if(!d.value?.length)return d.failed?<ReadNote error retry={d.reload}/>:null;
 const rows=d.value,row=rows.find(x=>x.itemId===item),order=requisitionOrder(row,quantity);
 return <details class="rv-book"><summary>{L("Снабжение через ратушу","Town hall supplies")}</summary>
 <p>{L("Доступность зависит от работы ратуши, местного бюджета и склада.","Availability depends on the staffed town hall, local budget and storage.")}</p>
 <div class="rv-controls"><label>{L("Предмет","Item")}<select value={item} onInput={e=>{setItem(e.currentTarget.value);setQuantity("1")}}><option value="">{L("Выбрать","Choose")}</option>{rows.map(x=><option key={x.itemId} value={x.itemId}>{sku(port.registry,x.itemId)}</option>)}</select></label>
 <label>{L("Количество","Amount")}<input type="text" inputMode="numeric" value={quantity} onInput={e=>setQuantity(e.currentTarget.value)}/></label></div>
 {row&&<><p>{L("Цена за единицу","Unit price")}: {money(row.priceMinor)} · {L("Доступно","Available")}: {row.maxQty}</p>{row.reason&&<p role="status">{tr(row.reason)}</p>}
 {order&&<p>{L("Итого","Total")}: {money(order.q*row.priceMinor)}</p>}
 <Button disabled={!order||a.busy} onClick={()=>{if(order)void a.run(async()=>{try{return await port.requisition!(order.itemId,order.q,order.sequence)}finally{d.reload()}})}}>{L("Запросить","Request")}</Button></>}
 {a.message&&<p role="alert">{a.message}</p>}</details>;
}
