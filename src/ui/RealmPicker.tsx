import {createPortal} from "preact/compat";
import {useEffect,useState} from "preact/hooks";
import {L} from "../i18n";
import {STARTING_FUND_MINOR} from "../sim/worldTypes";
import {setBordersShown,bordersShown} from "./PoliticalSurface";
import {attachPoliticalAtlas} from "../view/politicalAtlas";
import type {View} from "../view/view";
import type {ResourcePort,TownRead} from "./resourcePort";
import {money,roman,sku,tr} from "./resourceText";
import {Button,Dialog} from "./kit";
import "./resourceExperience.css";
export function RealmPicker({port,view,value,choose,post=false,pickPoint,back}:{port:ResourcePort;view:View;value:string;choose:(id:string)=>void;post?:boolean;back?:()=>void;pickPoint?:(p:[number,number])=>void}){
 const [open,setOpen]=useState(false),[search,setSearch]=useState(""),[candidate,setCandidate]=useState(value);
 const [detail,setDetail]=useState<string|null>(null),[liveTown,setLiveTown]=useState<TownRead|null>(null);
 const [lat,setLat]=useState(""),[lng,setLng]=useState("");
 const number=(s:string)=>/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(s.trim())?Number(s.trim().replace(",",".")):NaN;
 const xy:[number,number]=[number(lng),number(lat)],validXY=Math.abs(xy[0])<=180&&Math.abs(xy[1])<=90;
 const roster=port.roster,realm=roster.find(r=>r.id===value),card=roster.find(r=>r.id===candidate)??realm;
 const named=roster.flatMap(f=>f.nodes),worldNode=liveTown?.world.markers.find(m=>m.id===detail);
 const owner=worldNode&&roster.find(f=>f.id===worldNode.ownerId),culture=worldNode&&roster.find(f=>f.cultureId===worldNode.cultureId);
 const shown=roster.filter(r=>(tr(r.name)+" "+tr(r.region)).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).sort((a,b)=>a.number-b.number);
 const overlay=post&&bordersShown.value;
 const atlasRev=port.atlasRevision?.value??0;
 useEffect(()=>{if(!overlay&&!(post&&open))return;let active=true,off:(()=>void)|undefined;
 const place=(rows?:Awaited<ReturnType<ResourcePort["town"]>>)=>{if(!active)return;
 if(rows)setLiveTown(rows);
 if(!overlay)return;
 const marks=roster.flatMap(r=>r.nodes.map(n=>{const live=rows?.world.markers.find(m=>m.id===n.id);const owner=live?roster.find(f=>f.id===live.ownerId):r;
 return {id:n.id,at:live?.lngLat??n.lngLat,name:tr(n.name),color:owner?.color??"#6d756e",number:owner?.number??0,factionId:owner?.id??null,selected:owner?.id===value,capital:n.id===r.capitalId}}));
 if(rows)for(const m of rows.world.markers){if(named.some(n=>n.id===m.id))continue;const o=roster.find(f=>f.id===m.ownerId);const name=m.id===rows.world.playerSettlementId?L("Ваше поселение","Your settlement"):L("Свободная община","Independent community");
 marks.push({id:m.id,at:m.lngLat,name,color:o?.color??"#6d756e",number:o?.number??0,factionId:o?.id??null,selected:!!o&&o.id===value,capital:false})}
 off=attachPoliticalAtlas(view,marks,value,port.atlas?.bind(port),id=>{const m=rows?.world.markers.find(m=>m.id===id),r=m?roster.find(f=>f.id===(m.ownerId??"")||!m.ownerId&&f.cultureId===m.cultureId):roster.find(r=>r.nodes.some(n=>n.id===id));setCandidate(r?.id??"");setDetail(id);setOpen(true)})};
 if(post)void port.town().then(place,()=>{});else place();return ()=>{active=false;off?.()}
 },[view,port,overlay,value,atlasRev,post,open]);
 return <><div class={post?"rv-atlas-inline":"rv-picker-trigger"}><Button onClick={()=>{setCandidate(value);setDetail(null);setSearch("");setOpen(true)}}>{post?L("Атлас держав","Realm atlas"):realm?tr(realm.name):L("Список держав","Realm list")}</Button>
 {!post&&back&&<Button onClick={back}>{L("Сменить державу","Change realm")}</Button>}</div>
 {open&&createPortal(<Dialog title={L("Державы Возрождения","Realms of Rebirth")} onClose={()=>setOpen(false)} class="rv-atlas-dialog"><div class="rv-atlas-grid"><div><label>{L("Поиск по державе или региону","Search by realm or region")}<input type="search" value={search} onInput={e=>setSearch(e.currentTarget.value)}/></label>
 <div class="rv-realm-list">{!shown.length&&<p role="status">{L("Держава не найдена.","No realms found.")}</p>}{shown.map(r=><button type="button" key={r.id} aria-pressed={candidate===r.id} onClick={()=>{setCandidate(r.id);setDetail(null)}}><span style={{"--realm":r.color}}>{r.number}</span>{tr(r.name)}</button>)}</div></div>
 {card?<article class="rv-card"><small>{tr(card.region)} · №{card.number}</small><h3>{tr(card.name)}</h3><p>{tr(card.symbol)} · {tr(card.leader)}</p><p>{tr(card.policy)}</p>
 {worldNode&&<p>{L("Поселение","Settlement")}: {tr(named.find(n=>n.id===detail)?.name??[L("Община","Community"),"Community"])} · {worldNode.population} {L("жителей","residents")} · {roman(worldNode.eraId)} · {owner?tr(owner.name):L("независимое","independent")}{culture&&" · "+tr(culture.cultureName??culture.name)}</p>}
 <dl><dt>{L("Культура","Culture")}</dt><dd>{tr(card.cultureName??card.name)}</dd><dt>{L("Столица","Capital")}</dt><dd>{tr(card.nodes[0].name)} · {roman(card.nodes[0].eraId)}</dd>{!!card.priorities?.length&&<><dt>{L("Торговля","Trade")}</dt><dd>{card.priorities.map(id=>sku(port.registry,id)).join(", ")}</dd></>}</dl>
 <ul>{card.nodes.map(n=><li key={n.id}><button type="button" class="link" aria-pressed={detail===n.id} onClick={()=>{setDetail(n.id);if(!post)choose(card.id);view.flyTo({center:[...(post?liveTown?.world.markers.find(m=>m.id===n.id)?.lngLat??n.lngLat:n.lngLat)],mpp:300});setOpen(false)}}>{tr(n.name)}</button> · {roman(n.eraId)}</li>)}</ul>
 {post&&<Button onClick={()=>{choose(card.id);setBordersShown(true);view.flyTo({center:[...(liveTown?.world.markers.find(m=>m.id===card.capitalId)?.lngLat??card.nodes[0].lngLat)],mpp:900});setOpen(false)}}>{L("Выделить на глобусе","Highlight on globe")}</Button>}
 {!post&&<><p>{L("Фонд хартии","Charter fund")}: <b>{money(STARTING_FUND_MINOR)}</b>. {L("Припасы выдаются отдельно.","Supplies are issued separately.")}</p><Button variant="primary" onClick={()=>{choose(card.id);setOpen(false)}}>{L("Выбрать державу","Choose this realm")}</Button></>}
 {!post&&pickPoint&&<details class="rv-coordinates"><summary>{L("Указать координаты","Enter coordinates")}</summary><div class="rv-controls">
 <label>{L("Широта","Latitude")}<input type="text" inputMode="decimal" value={lat} onInput={e=>setLat(e.currentTarget.value)}/></label>
 <label>{L("Долгота","Longitude")}<input type="text" inputMode="decimal" value={lng} onInput={e=>setLng(e.currentTarget.value)}/></label></div>
 <Button disabled={!validXY} onClick={()=>{choose(card.id);setOpen(false);pickPoint(xy)}}>{L("Проверить участок","Check site")}</Button></details>}
 </article>:<p>{L("Выберите державу из списка.","Select a realm from the list.")}</p>}</div><p class="rv-legend">{L("Цвет — сфера влияния городов, штриховка — спорный участок. Свободная земля без цвета доступна любой державе при пригодности для поселения.","Color shows urban influence; hatching marks disputed land. Uncolored free land is available to any realm if suitable for settlement.")}</p></Dialog>,document.body)}</>
}
