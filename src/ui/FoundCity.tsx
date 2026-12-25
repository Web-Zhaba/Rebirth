import { useEffect, useRef, useState } from "preact/hooks";
import { FOUND_MPP } from "../view/scale";
import type { View, ViewMarker, ViewPointer } from "../view/view";
import { found as foundCity, foundFailed, foundPending } from "../simClient";
import { sampleSite } from "../world/site";
import { landAt, nearRiver, type Land } from "../world/landcover";
import { terrainAt } from "../world/terrain";
import { biomeAtLocation } from "../world/biomeMap";
import type { Biome, Moisture, Warmth } from "../world/biomeCatalog";
import type { Site } from "../sim/types";
import { Button } from "./kit";
import { canFoundOn, siteNotes, suggestNames } from "./foundModel";
import { FoundingOnboarding } from "./OnboardingGuide";
import { PlaceSearch } from "./PlaceSearch";
import "./journal.css";
import {resourcePort} from "./resourcePort";
import {useRead,useAction} from "./resourceRead";
import {reason,money,unavailable} from "./resourceText";
import {CANON_VERSION,STARTING_FUND_MINOR} from "../sim/worldTypes";
import {useTerritoryMap} from "./PoliticalSurface";
import {RealmPicker} from "./RealmPicker";
import { SEMANTIC_IDS } from "./semanticIds";
import { L } from "../i18n";

interface Point {
  lat: number;
  lng: number;
}

interface Info {
  biome: Biome | null;
  land: Land;
  site: Site;
  elevation: number | null;
  slope: number | null;
  river: boolean;
}

const LAND_RU: Record<Land, string> = {
  water: L("вода", "water"),
  forest: L("лес", "forest"),
  meadow: L("луг", "meadow"),
  wetland: L("болото", "marsh"),
  sand: L("песок", "sand"),
  rock: L("скалы", "rock"),
  ice: L("лёд", "ice"),
};

const SITE_RADIUS = 150; // m around the clicked spot
const WARMTH: Record<Warmth, string> = {
  polar: L("полярный", "polar"), cold: L("холодный", "cold"), cool: L("прохладный", "cool"),
  mild: L("умеренный", "mild"), warm: L("тёплый", "warm"), hot: L("жаркий", "hot"),
};
const MOISTURE: Record<Moisture, string> = {
  arid: L("засушливо", "arid"), dry: L("сухо", "dry"), seasonal: L("сезонные дожди", "seasonal rainfall"),
  moist: L("умеренно влажно", "moderately moist"), wet: L("влажно", "wet"), flooded: L("частые затопления", "flood-prone"),
};
const M_PER_DEG = 111320;
const pct = (v: number) => `${Math.round(v * 100)}%`;

// Land around a spot: the sampler turns local metre offsets into lng/lat.
async function survey({ lat, lng }: Point): Promise<Info> {
  const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
  const sampler = (x: number, y: number) => landAt(lng + x / kx, lat + y / M_PER_DEG);
  const [land, t, river, site, biome] = await Promise.all([
    landAt(lng, lat),
    terrainAt(lng, lat).catch(() => null),
    nearRiver(lng, lat),
    sampleSite(0, 0, SITE_RADIUS, sampler),
    biomeAtLocation(lng, lat).catch(() => null),
  ]);
  return { land, site, elevation: t?.elevation ?? null, slope: t?.slope ?? null, river, biome };
}

export function FoundCity({ view }: { view: View }) {
  const [point, setPoint] = useState<Point | null>(null);
  const [surveyed, setSurveyed] = useState<{ point: Point; info: Info | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const port=resourcePort.value,[sponsor,setSponsor]=useState("");
  const choice=port?.roster.find(r=>r.id===sponsor);
  const pre=useRead(port&&sponsor&&point?JSON.stringify([sponsor,point.lng,point.lat]):"",()=>port!.preview(sponsor,[point!.lng,point!.lat]));
  const charter=useAction(),nonce=useRef({key:"",value:""}),foundLock=useRef(false);
  const [name, setName] = useState(""),[signed,setSigned]=useState(false);
  const [msg, setMsg] = useState("");
  const marker = useRef<ViewMarker | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const map=useTerritoryMap(port,view,!!port,sponsor,(id,at)=>chooseRealm(id,[...at]));
  const [hover,setHover]=useState("");
  const pickState=useRef({port,sponsor,map});pickState.current={port,sponsor,map};
  function chooseRealm(id:string,at?:[number,number]){
    if(foundLock.current||foundPending.peek())return;
    const r=port?.roster.find(x=>x.id===id);if(!r)return;
    marker.current?.remove();marker.current=null;setPoint(null);setSurveyed(null);setMsg("");setHover("");setSponsor(id);
    view.flyTo({center:at??[...r.nodes[0].lngLat],mpp:220,heading:0,pitch:0});
  }
  function returnToGlobe(){
    if(foundLock.current||foundPending.peek())return;
    marker.current?.remove();marker.current=null;setPoint(null);setSurveyed(null);setSponsor("");setHover("");setMsg("");
    view.flyTo({distance:12_000_000,heading:0,pitch:0});
  }
  useEffect(()=>{
    if(port&&!sponsor&&view.camera().distance<2_000_000)view.jumpTo({distance:12_000_000,heading:0,pitch:0});
  },[port]); // Fresh founding opens at political scale even after visiting a close-up dev URL.
  useEffect(()=>{
    if(!port||sponsor)return;
    const off=view.on("pointermove",e=>{const r=pickState.current.map.at(e.lngLat);setHover(r?L(...r.name):"")});
    const leave=()=>setHover("");view.canvas.addEventListener("pointerleave",leave);
    return ()=>{off();view.canvas.removeEventListener("pointerleave",leave)};
  },[port,sponsor,view]);
  function pickExact(at:[number,number]){
    if(foundLock.current||foundPending.peek())return;
    setMsg("");if(marker.current)marker.current.setLngLat(at);else marker.current=view.addMarker({color:"#c07a22"},at);
    view.flyTo({center:at,mpp:FOUND_MPP});setPoint({lng:at[0],lat:at[1]});
  }
  useEffect(() => {
    const onClick = (e: ViewPointer) => {
      if (foundPending.peek() || foundLock.current) return;
      const current=pickState.current;
      if(current.port){
        if(!current.map.ready)return;
        const r=current.map.at(e.lngLat);
        // A foreign colored tile is a realm selection, never a site for the old charter.
        if(r&&r.id!==current.sponsor){chooseRealm(r.id,e.lngLat);return}
        if(!current.sponsor){
          setMsg(L("Сначала выберите державу. Затем можно основать поселение на свободной земле.","Choose a realm first. Then you can found a settlement on free land."));
          return;
        }
      }
      if (view.isWaterAt(e.point) && !resourcePort.peek()) {
        setPoint(null);
        marker.current?.remove();
        marker.current = null;
        setMsg(L("Здесь вода — выберите сушу", "This is water — pick dry land"));
        return;
      }
      pickExact(e.lngLat);
    };
    const off = view.on("click", onClick);
    return () => {
      off();
      marker.current?.remove();
      marker.current = null;
    };
  }, [view,port]);

  // Survey the land under the marker; a newer click drops the older answer.
  useEffect(() => {
    if (!point) return;
    let stale = false;
    survey(point).then(
      (info) => !stale && setSurveyed({ point, info }),
      () => !stale && setSurveyed({ point, info: null }),
    );
    return () => {
      stale = true;
    };
  }, [point, attempt]);

  const hasPoint = point !== null;
  useEffect(() => {
    if (hasPoint) input.current?.focus();
  }, [hasPoint]);

  const trimmed = name.trim();
  const result = surveyed?.point === point ? surveyed : null;
  const info = result?.info ?? null;
  const pending = foundPending.value || charter.busy || signed;
  const valid = port ? !!trimmed && info?.land!=="water" && !!pre.value?.allowed : canFoundOn(trimmed, info?.land ?? null);
  const names = point ? suggestNames(point.lat, point.lng) : [];
  const notes = info ? siteNotes(info.site, info.slope, info.river) : [];

  const found = () => {
    if (!point || !valid || pending) return;
    if(port){
      if(!pre.value?.allowed || !choice || foundLock.current)return;
      const key=JSON.stringify([sponsor,point.lng,point.lat,trimmed]);
      if(nonce.current.key!==key)nonce.current={key,value:crypto.randomUUID()};
      foundLock.current=true;
      void charter.run(()=>port.found({name:trimmed,factionId:sponsor,canonVersion:CANON_VERSION,lngLat:[point.lng,point.lat],clientNonce:nonce.current.value}),()=>setSigned(true)).finally(()=>{foundLock.current=false});
      return;
    }
    if(!info)return;
    foundCity({ name: trimmed, lat: point.lat, lng: point.lng, foundedAt: Date.now() }, info.elevation ?? 0);
  };

  return (
    <>
      <div class="found-vignette" aria-hidden="true" />
      <div class="logo-mark found-mark" role="img" aria-label="Rebirth" />
      {(!port||sponsor)&&<PlaceSearch view={view} />}
      <div class="found-task" role="status" aria-live="polite">
        {msg || (port&&!sponsor ? map.failed?L("Не удалось открыть карту держав.","Could not load the realm map."):!map.ready?L("Открываем карту держав…","Loading the realm map…"):L("1. Нажмите на территорию державы","1. Click a realm’s territory")+(hover?" · "+hover:"") : (port?"2. ":"")+(port?L("Выберите место в своей державе или на свободной земле","Choose a site in your realm or on free land"):L("Выберите место для нового поселения", "Choose a site for the new settlement")))}
      </div>
      {map.failed&&!sponsor&&<Button class="rv-picker-retry" onClick={map.retry}>{L("Повторить","Retry")}</Button>}
      {port&&!point&&<RealmPicker port={port} view={view} value={sponsor} choose={chooseRealm} back={sponsor?returnToGlobe:undefined} pickPoint={pickExact}/>}
      {(!port||sponsor)&&<FoundingOnboarding hasPoint={hasPoint} />}
      {point && (
        <section class="found" aria-labelledby={SEMANTIC_IDS.foundCityTitle}>
          <div class="found-sheet">
            <div class="found-seal" aria-hidden="true">
              {L("ЗЕМЛЯ", "LAND")}
            </div>
            <form
              class="found-form"
              onSubmit={(e) => {
                e.preventDefault();
                found();
              }}
            >
              <h2 id={SEMANTIC_IDS.foundCityTitle}>{L("Основать поселение", "Found a settlement")}</h2>
              <div class="coords">
                {point.lat.toFixed(4)}, {point.lng.toFixed(4)}
              </div>
              <div class="found-rule" aria-hidden="true" />
              <div class="found-land" aria-live="polite">
                {port&&<div class="rv-charter">
                  <RealmPicker port={port} view={view} value={sponsor} choose={chooseRealm} back={returnToGlobe} pickPoint={pickExact}/>
                  {choice&&<p>{L("Хартия","Charter")}: {L(...choice.name)} · {money(STARTING_FUND_MINOR)}. {L("Припасы отдельно. Самоуправление сохраняется; условия взносов задаются договорами.","Supplies are separate. Local government is retained; treaties set any future contributions.")}</p>}
                  {choice&&!pre.value&&!pre.failed&&<p>{L("Проверяем участок…","Checking the site…")}</p>}
                  {pre.failed&&<p>{unavailable()} <Button onClick={pre.reload}>{L("Повторить","Retry")}</Button></p>}
                  {pre.value&&!pre.value.allowed&&<p role="status">{reason(pre.value.reason)}</p>}
                  {pre.value?.allowed&&<p>{pre.value.styleName&&L(...pre.value.styleName)} {pre.value.accessibility==="remote"?L("Удалённый участок: торговый путь не гарантирован.","Remote site: a trade route is not guaranteed."):L("Соседнее поселение в пределах досягаемости. Дорогу проверит рынок.","A settlement is within reach. The market will check the road.")}</p>}
                  {port.legacyArchive&&<p>{L("Старое поселение останется в прежнем слоте.","Your old settlement stays in its original slot.")} <Button onClick={()=>void port.legacyArchive!().catch(()=>setMsg(unavailable()))}>{L("Скачать старое сохранение","Download old save")}</Button></p>}
                </div>}
                {result && !info && (
                  <div class="found-note">
                    <p>{port?L("Подробности ландшафта недоступны. Перед выдачей хартии поселение отдельно проверит участок.","Local terrain details are unavailable. The settlement will verify the site before issuing a charter."):L("Не удалось осмотреть землю.", "Could not survey the land.")}</p>
                    <Button onClick={() => { setSurveyed(null); setAttempt((n) => n + 1); }}>{L("Повторить", "Retry")}</Button>
                  </div>
                )}
                {!result && <div class="found-note">{L("Осматриваем землю…", "Surveying the land…")}</div>}
                {info?.land === "water" && <div class="found-note">{L("Здесь вода — выберите сушу", "This is water — pick dry land")}</div>}
                {info && (
                  <>
                    <dl class="found-facts">
                      {info.biome && info.land !== "water" && <>
                        <dt>{L("Биом", "Biome")}</dt>
                        <dd>{L(...info.biome.name)}</dd>
                        <dt>{L("Климат", "Climate")}</dt>
                        <dd>{WARMTH[info.biome.warmth]} · {MOISTURE[info.biome.moisture]}</dd>
                      </>}
                      <dt>{L("Под лагерем", "Under the camp")}</dt>
                      <dd>{LAND_RU[info.land]}</dd>
                      <dt>{L("Высота", "Elevation")}</dt>
                      <dd>{info.elevation === null ? "—" : `${Math.round(info.elevation)} ${L("м", "m")}`}</dd>
                      <dt>{L("Уклон", "Slope")}</dt>
                      <dd>{info.slope === null ? "—" : `${Math.round(info.slope)}°`}</dd>
                      <dt>{L("Лес вокруг", "Forest around")}</dt>
                      <dd>{pct(info.site.forest)}</dd>
                      <dt>{L("Вода вокруг", "Water around")}</dt>
                      <dd>{pct(info.site.water)}</dd>
                      <dt>{L("Камень, песок", "Stone, sand")}</dt>
                      <dd>{pct(info.site.rock)}</dd>
                    </dl>
                    {notes.length > 0 && (
                      <ul class="found-notes">
                        {notes.map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
              <div class="found-names" role="group" aria-label={L("Подходящие названия", "Suggested names")}>
                {names.map((n) => (
                  <button
                    key={n}
                    type="button"
                    class="chip-btn"
                    aria-pressed={trimmed === n}
                    onClick={() => {
                      setName(n);
                      input.current?.focus();
                    }}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <input
                ref={input}
                type="text"
                maxLength={40}
                aria-label={L("Название поселения", "Settlement name")}
                placeholder={L("Название поселения", "Settlement name")}
                disabled={pending}
                value={name}
                onInput={(e) => setName((e.target as HTMLInputElement).value)}
              />
              {charter.message && <p role="alert">{charter.message}</p>}
              {foundFailed.value && <p role="alert">{L("Не удалось основать поселение. Повторите попытку.", "Could not found the settlement. Try again.")}</p>}
              <Button type="submit" variant="primary" disabled={!valid || pending || (!!port&&!pre.value?.allowed)}>
                {signed?L("Хартия подтверждена","Charter confirmed"):pending ? L("Основываем…", "Founding…") : L("Основать", "Found")}
              </Button>
            </form>
          </div>
        </section>
      )}
    </>
  );
}
