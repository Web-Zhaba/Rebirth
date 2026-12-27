import {L,lang} from "../i18n";
import type {ItemRegistry,BatchKey,Unit} from "../sim/itemTypes";
import type {Pair} from "./resourcePort";
export const tr=(p:Pair)=>L(...p);
export const roman=(n:number)=>["","I","II","III","IV","V"][n]??String(n);
const numbers={ru:new Intl.NumberFormat("ru",{maximumFractionDigits:3}),en:new Intl.NumberFormat("en",{maximumFractionDigits:3})};
const rules={ru:new Intl.PluralRules("ru"),en:new Intl.PluralRules("en")};
export function money(minor:number,locale=lang){
 if(!Number.isSafeInteger(minor))return "…";const whole=BigInt(minor)/100n,tail=Math.abs(minor%100),cls=tail?"other":rules[locale].select(Number(whole));
 const value=(minor<0&&whole===0n?"-":"")+numbers[locale].format(whole)+(tail?(locale==="ru"?",":".")+String(tail).padStart(2,"0").replace(/0$/,""):"");
 return value+" "+(locale==="en"?(cls==="one"?"thaler":"thalers"):cls==="one"?"талер":cls==="few"||cls==="other"?"талера":"талеров")
}
export function amountQ(s:string,scale:number):number|null{
 const m=/^(\d{1,10})(?:[.,](\d{1,3}))?$/.exec(s.trim());if(!m||!Number.isSafeInteger(scale)||scale<1)return null;
 const milli=Number(m[1])*1000+Number((m[2]??"").padEnd(3,"0")),q=milli*scale/1000;
 return Number.isSafeInteger(milli*scale)&&Number.isSafeInteger(q)&&q>0?q:null
}
export const batchKey=(b:BatchKey)=>JSON.stringify([b.itemId,b.quality??"",b.state??""]);
export const unit=(u:Unit)=>({kg:L("кг","kg"),m3:L("м³","m³"),t:L("т","t"),piece:L("шт.","pcs")})[u];
export const sku=(r:ItemRegistry,id:string)=>r[id]?.names[lang]??L("Неизвестный предмет","Unknown item");
export function qty(r:ItemRegistry,id:string,q:number){const d=r[id];return d?numbers[lang].format(q/d.quantaPerUnit)+" "+unit(d.unit):"…"}
export function batchName(r:ItemRegistry,b:BatchKey){return [sku(r,b.itemId),b.quality&&({normal:L("обычное","normal"),sturdy:L("прочное","sturdy"),masterwork:L("мастерское","masterwork")})[b.quality],b.state&&({fresh:L("свежее","fresh"),aging:L("теряет свежесть","aging"),new:L("новое","new"),used:L("в употреблении","used"),worn:L("изношено","worn")})[b.state]].filter(Boolean).join(" · ")}
const reasons:Record<string,Pair>={"unknown-culture":["Выберите архитектурный стиль.","Choose an architectural style."],"archive-incompatible":["Эту версию нельзя безопасно перенести. Оригинал сохранён; его можно скачать.","This version cannot be safely transferred. The original is preserved and can be downloaded."],"save-failed":["Не удалось записать копию. Старое сохранение не изменено.","Could not save the copy. The earlier save is unchanged."],"quote-changed":["Условия заказа изменились. Рассчитайте заказ заново и подтвердите новую накладную.","The order has changed. Request a new quote and confirm the new waybill."],"bad-request":["Проверьте название и координаты.","Check the name and coordinates."],"unknown-canon":["Несовместимая версия мира.","Incompatible world version."],"already-founded":["Поселение уже основано.","The settlement already exists."],"unknown-faction":["Неизвестная держава.","Unknown realm."],"invalid-coordinate":["Недопустимые координаты.","Invalid coordinates."],"foreign-control":["Участок под чужим управлением.","This site is under foreign control."],"foreign-sphere":["Участок в сфере другой державы.","This site lies in another realm's sphere."],disputed:["Спорная зона: выберите другой участок.","Contested zone: select a different site."],"unverified-site":["Участок ещё не обследован.","The site has not been verified."],water:["Здесь вода.","This is water."],restricted:["Здесь нельзя основать поселение.","This land is restricted."],occupied:["Участок уже занят.","This site is occupied."],foreign:["Участок под чужим управлением.","This site is under foreign control."],faction:["Выберите державу.","Select a realm."],version:["Версия мира изменилась. Перезагрузите страницу.","World version changed. Reload this page."],site:["Не удалось подтвердить сухую площадку.","Dry land has not been confirmed."],route:["Нет проходимого торгового пути.","No usable trade route."],market:["Нужен действующий рынок с работниками.","A staffed market is required."],busy:["Все перевозчики заняты.","No carrier is free."],stock:["Не хватает товара на складе.","Not enough stock in store."],demand:["Партнёру не нужен этот объём.","The partner does not need this amount."],capacity:["Недостаточно места.","Not enough space."],funds:["Недостаточно свободных талеров.","Insufficient spendable funds."],price:["Условия обмена не приняты.","Exchange terms were not accepted."],access:["Нет разрешения на операцию.","This action is not permitted."],order:["Проверьте параметры заказа.","Check the order details."]};
export const reason=(code:string)=>reasons[code]?tr(reasons[code]):L("Действие отклонено: ","Action declined: ")+code;
export const unavailable=()=>L("Нет ответа поселения. Повторите попытку.","No response from the settlement. Retry.");
