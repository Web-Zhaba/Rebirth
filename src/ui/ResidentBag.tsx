import { useState } from "preact/hooks";
import { L } from "../i18n";
import { GOOD_INFO } from "../sim/goods";
import { FITS, POCKETS, SCALE, SLOTS, stockPocket, validQuanta, type GearSlot, type InventoryView, type Pocket } from "../sim/residentInventory";
import type { InventoryOp } from "../sim/inventoryActions";
import { queryResident, sendCmd } from "../simClient";
import { followed, followInfo } from "./follow";
import "./residentBag.css";
const itemName=(k:Pocket)=>stockPocket(k)?GOOD_INFO[k].label:k==="armor"?L("Доспех","Armor"):L("Оружие","Weapon");
const unit=(k:Pocket)=>stockPocket(k)?GOOD_INFO[k].unit:L("шт","pcs");
const slotName=(s:GearSlot)=>({clothing:L("Одежда","Clothing"),armor:L("Броня","Armor"),tool:L("Инструмент","Tool"),weapon:L("Оружие","Weapon")})[s];
const denom=(k:Pocket)=>stockPocket(k)?SCALE[k]:1;
const fmt=(n:number)=>String(n).replace(".",L(",","."));
// Read a decimal amount exactly (don't accept a rounded or partial item).
export function parseQuanta(raw:string,scale:number):number|null{
  const m=/^(\d{1,10})(?:[.,](\d{1,3}))?$/.exec(raw.trim());if(!m)return null;
  const milli=Number(m[1])*1000+Number((m[2]??"").padEnd(3,"0"));
  const q=milli/(1000/scale);return validQuanta(q)?q:null;
}
export function ResidentBag({id,bag}:{id:number;bag:InventoryView}){
  const [picked,pick]=useState<Pocket>("food"),[amount,setAmount]=useState("1"),[recipient,setRecipient]=useState("");
  const [busy,setBusy]=useState(false),[note,setNote]=useState("");
  const q=parseQuanta(amount,denom(picked));
  const nonempty=POCKETS.filter(k=>bag.pockets[k]);
  async function act(op:InventoryOp){
    if(busy||followed.peek()?.id!==id)return;
    setBusy(true);setNote("");
    try {
      const r=await sendCmd({type:"inventory",op});
      if(followed.peek()?.id!==id)return;
      if(!r.ok){setNote(r.reason??L("Не удалось.","Action failed."));return;}
      const fresh=await queryResident(id);
      if(followed.peek()?.id===id){followInfo.value=fresh;setNote(L("Готово.","Done."));}
    } catch {setNote(L("Нет ответа поселения.","Town did not respond."));} finally {setBusy(false);}
  }
  return <details class="resident-bag"><summary>{L("Инвентарь","Inventory")} <small>№{id} · {nonempty.length}/{POCKETS.length}</small></summary>
    {nonempty.length?<ul>{nonempty.map(k=><li key={k}>{itemName(k)} <b>{fmt(bag.pockets[k]!/denom(k))} {unit(k)}</b></li>)}</ul>:<p>{L("В сумке пока пусто.","The bag is empty.")}</p>}
    <div class="bag-gear">{SLOTS.map(s=><div key={s}><span>{slotName(s)}</span>
      <button type="button" class={bag.gear[s]?"is-equipped":""} disabled={busy||(!bag.gear[s]&&!bag.pockets[FITS[s]])} title={bag.gear[s]?L("Снять","Unequip"):L("Надеть из сумки","Equip from bag")} onClick={()=>void act({kind:bag.gear[s]?"unequip":"equip",id,slot:s})}>{bag.gear[s]?itemName(FITS[s]):bag.pockets[FITS[s]]?L("Надеть","Equip"):L("Пусто","Empty")}</button></div>)}</div>
    <div class="bag-field"><select aria-label={L("Предмет","Item")} value={picked} onChange={e=>{pick(e.currentTarget.value as Pocket);setNote("");}}>{POCKETS.filter(k=>stockPocket(k)||bag.pockets[k]).map(k=><option key={k} value={k}>{itemName(k)}</option>)}</select>
      <input aria-label={L("Количество","Amount")} inputMode="decimal" value={amount} onInput={e=>setAmount(e.currentTarget.value)}/><small>{unit(picked)}</small></div>
    {stockPocket(picked)&&<div class="bag-ops"><button type="button" disabled={busy||q===null} onClick={()=>q&&void act({kind:"issue",id,pocket:picked,quanta:q})}>{L("Выдать со склада","Issue from stores")}</button><button type="button" disabled={busy||q===null||q>(bag.pockets[picked]??0)} onClick={()=>q&&void act({kind:"return",id,pocket:picked,quanta:q})}>{L("Вернуть","Return")}</button></div>}
    <details class="bag-transfer"><summary>{L("Передать жителю","Give to resident")}</summary><div class="bag-field"><input aria-label={L("Номер получателя","Recipient number")} placeholder={L("№ жителя","Resident #")} inputMode="numeric" value={recipient} onInput={e=>setRecipient(e.currentTarget.value)}/><button type="button" disabled={busy||!/^\d{1,10}$/.test(recipient)||!q||q>(bag.pockets[picked]??0)||Number(recipient)===id} onClick={()=>q&&void act({kind:"transfer",id,to:Number(recipient),pocket:picked,quanta:q})}>{L("Передать","Give")}</button></div></details>
    {note&&<p role="status">{note}</p>}
  </details>;
}
