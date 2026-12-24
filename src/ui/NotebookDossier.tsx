import { Fragment } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import { L } from "../i18n";
import { externalLinksAllowed } from "../platform";
import { loadWikiHistory, type WikiHistory } from "../world/wikiHistory";
import { articleMapTarget } from "./articleMapModel";
import { Photo, type OpenPhoto, type OpenPhotoAlbum } from "./HeritagePhotos";
import { Icon } from "./Icon";
import { BookLayout, Compass, Leaf } from "./NotebookLeaf";
import { dossierLayout, dossierLeaf } from "./notebookDossierModel";
import type { HeritagePhoto } from "../heritagePhoto";
import type { BookData } from "./NotebookPages";
import { RestoredSketch } from "./RestoredSketch";
import { formatDate, notebookPhotos, type Article } from "./notebookLogic";
import type { NotebookPlace } from "./notebookPlaces";
import type { FindRow } from "./findsModel";
import { articleDomId } from "./notebookFocusModel";

// One lookup per opened article, shared with the outgoing face of a turning page.
const archive = new Map<string, Promise<WikiHistory | null>>();
function historyFor(article: Article, withImage: boolean) {
  const key = [article.id, article.wikidata, withImage].join(":");
  let request = archive.get(key);
  if (!request) {
    request = loadWikiHistory(article, withImage);
    if (archive.size >= 32) archive.delete(archive.keys().next().value!);
    archive.set(key, request);
    const forget = () => { if (archive.get(key) === request) archive.delete(key); };
    request.then(data => { if (!data) forget(); }, forget);
  }
  return request;
}

function ObjectRecord({ row: r, onItem }: { row: FindRow; onItem: BookData["onItem"] }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (action: "return" | "use") => {
    setBusy(true);
    try { setMessage(await onItem(action, r.id)); }
    catch { setMessage(L("Не удалось выполнить действие.", "Action failed.")); }
    finally { setBusy(false); }
  };
  const fate = r.fate === "returned" ? L("на своём месте", "back in its place") :
    r.fate === "used" ? L("пущено в дело", "put to use") :
    r.beyond ? L("место за пределами раскопа", "beyond the dig") : L("найдено", "found");
  return <section class="book-object">
    <strong>{r.name}</strong>
    <div class="book-note">{fate} · {r.source}{r.hall && " · " + r.hall}
      {r.exhibitionComplete && L(", выставка полная", ", exhibition complete")}</div>
    {r.fate === "found" && <>
      {r.hasPlace && <button class="book-link" disabled={busy || !!r.returnWhy} onClick={() => act("return")}>{L("Вернуть на место", "Return to its place")}</button>}
      {r.usable && <button class="book-link" disabled={busy} onClick={() => act("use")}>{L("Пустить в дело", "Put to use")}</button>}
      {(message || r.returnWhy) && <div role="status" class="book-note">{message ?? r.returnWhy}</div>}
    </>}
  </section>;
}

function Facts({ place, data }: { place: NotebookPlace; data: WikiHistory | null | undefined }) {
  const { site } = place;
  const facts = [
    [L("Год появления", "Established"), data?.year && (data.year < 0 ? L(`${-data.year} до н. э.`, `${-data.year} BCE`) : String(data.year))],
    [L("Тип объекта", "Type"), data?.buildingTypes.join(", ") || place.kind],
    [L("Владелец", "Owner"), data?.owners.join(", ")],
    [L("Страна", "Country"), data?.countries.join(", ")],
    [L("Архитектор", "Architect"), data?.architects.join(", ")],
    [L("Охранный статус", "Designation"), data?.designation],
    [L("Фундамент", "Footprint"), site && Math.round(site.area) + L(" м²", " m²")],
    [L("Высота", "Height"), site?.height && Math.round(site.height * 10) / 10 + L(" м", " m")],
  ];
  return <dl class="book-facts">{facts.map(([name, value]) => value ?
    <div key={name}><dt>{name}</dt><dd>{value}</dd></div> : null)}</dl>;
}

// A plan is an alternative illustration when the historical record has no photograph.
function Plan({ place }: { place: NotebookPlace }) {
  const ring = place.site?.ring;
  if (!ring?.length) return <div class="book-rose"><Compass /></div>;
  const xs = ring.map(p => p[0]), ys = ring.map(p => -p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  const w = Math.max(...xs) - x, h = Math.max(...ys) - y;
  const step = Math.max(w, h, 1) / 12;
  return <figure class="book-plan">
    <svg viewBox={[-step * 2, -step * 2, w + step * 4, h + step * 4].join(" ")} aria-hidden="true">
      <g stroke="currentColor" strokeWidth={step * .023} opacity=".42">
        {Array.from({ length: 15 }, (_, i) => <g key={i}>
          <line x1={(i - 1) * w / 12} x2={(i - 1) * w / 12} y1={-step} y2={h + step} />
          <line y1={(i - 1) * h / 12} y2={(i - 1) * h / 12} x1={-step} x2={w + step} />
        </g>)}
      </g>
      <polygon points={ring.map(([a,b]) => [a - x, -b - y].join(",")).join(" ")}
        fill="currentColor" fillOpacity=".1" stroke="currentColor" strokeWidth={step * .11} />
    </svg>
    <figcaption>{L("План фундамента", "Foundation plan")}</figcaption>
  </figure>;
}

function Gallery({ side, photos, onZoom }: {
  side: "left" | "right"; photos: readonly HeritagePhoto[]; onZoom: OpenPhoto;
}) {
  return <section class={"book-leaf book-" + side}>
    <div class="book-content book-gallery">
      {photos.map(photo => <div class="book-print" key={photo.url}><Photo photo={photo} onZoom={onZoom} eager /></div>)}
    </div>
  </section>;
}

export function Dossier({ place, onMap, onItem, previous, onZoom }: BookData & {
  place: NotebookPlace; previous?: boolean; onZoom: OpenPhotoAlbum;
}) {
  const { article: a, site, building } = place;
  const [data, setData] = useState<WikiHistory | null | undefined>();
  const [failed, setFailed] = useState(false);
  const { cover, gallery } = notebookPhotos(externalLinksAllowed ? a.photos : undefined);
  const layout = useContext(BookLayout);
  const pages = dossierLayout(layout.right, gallery.length, layout.single);
  const withImage = externalLinksAllowed && !cover;
  useEffect(() => {
    let active = true;
    historyFor(a, withImage).then(result => { if (active) setData(result); },
      () => { if (active) { setFailed(true); setData(null); } });
    return () => { active = false; };
  }, [a.id, a.wikidata, withImage]);

  const image = data?.image;
  const primary = cover ?? (withImage && image ? {
    thumbnail: image.src, title: a.title, url: image.file, source: "wikipedia" as const,
    credit: image.credit, license: image.license, licenseUrl: image.licenseUrl,
  } : undefined);
  const album = [
    ...(primary?.thumbnail ? [primary] : []),
    ...gallery.filter(photo => photo.thumbnail && photo.url !== primary?.url),
  ];
  const openPhoto: OpenPhoto = (photo, origin) =>
    onZoom(album, album.findIndex(candidate => candidate.url === photo.url), origin);
  const target = articleMapTarget(a);
  const restored = site?.state === "restored";
  const map = () => { if (target) onMap(target); };

  const title = <section class="book-leaf book-left">
    <div class="book-content book-title-page">
      <h2 class="book-place" id={!previous ? articleDomId(a.id) : undefined}>{place.title}</h2>
      <div class="book-title-illustrations">
        {primary ? <div class="book-print"><Photo key={primary.url} photo={primary} onZoom={openPhoto} eager /></div> :
          !(restored && building) && <Plan place={place} />}
        {restored && <div class="book-restored">
          {building && <RestoredSketch site={site} building={building} />}
          <span class="book-stamp">{L("Восстановлено", "Restored")}</span>
        </div>}
      </div>
      {site?.state === "restoring" && <div class="book-date">{L("Идёт восстановление", "Restoration in progress")}</div>}
      {site?.state === "lost" && <div class="book-date">{L("Здание утрачено", "Building lost")}</div>}
      {target && <button class="book-locate book-link" onClick={map}>
        <Icon name="locate" size={18} /> {L("Показать на карте", "Show on map")}
        <small>{target[1].toFixed(5)}° &nbsp; {target[0].toFixed(5)}°</small>
      </button>}
    </div>
  </section>;
  const sides = layout.single ? ["left"] as const : ["left", "right"] as const;
  return <>{sides.map((side, slot) => {
    const leaf = dossierLeaf(pages, layout.index * sides.length + slot);
    // Keep an identical measuring text flow in each slot even when displaying a title or a photo.
    // The last slot measures once; the other tracks the same column width without publishing a count.
    return <Fragment key={side}>
      {leaf.kind === "title" && title}
      <Leaf side={side} columnIndex={leaf.kind === "text" ? leaf.column : 0} covered={leaf.kind !== "text"}
        measureSide={slot === sides.length - 1 ? "right" : null}>
          <div class="book-date">{formatDate(place.at)}</div>
          {a.extract && <p class="book-description">{a.extract}</p>}
          <Facts data={data} place={place} />
          {data === undefined && <div class="book-note" role="status">{L("Поиск в архиве…", "Searching the archive…")}</div>}
          {failed && <div class="book-note" role="status">{L("Архив пока недоступен.", "Archive unavailable.")}</div>}
          <div class="book-sources">
            {externalLinksAllowed ? <a href={a.url} target="_blank" rel="noopener noreferrer" lang={a.lang}>{L("Википедия", "Wikipedia")}</a> : L("Википедия", "Wikipedia")} · CC BY-SA 4.0
            {data && <> · {externalLinksAllowed ? <a href={data.source} target="_blank" rel="noopener noreferrer">{L("Викиданные", "Wikidata")}</a> : L("Викиданные", "Wikidata")}</>}
            {site && <> · OpenStreetMap</>}
          </div>
          {place.items.length > 0 && <><h3>{L("Находки", "Finds")}</h3>
            {place.items.map(row => <ObjectRecord key={row.id} row={row} onItem={onItem} />)}
          </>}
      </Leaf>
      {leaf.kind === "gallery" && <Gallery side={side}
        photos={gallery.slice(leaf.start, leaf.start + leaf.count)} onZoom={openPhoto} />}
    </Fragment>;
  })}</>;
}
