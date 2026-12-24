import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { L } from "../i18n";
import { externalLinksAllowed } from "../platform";
import { Icon } from "./Icon";
import { SEMANTIC_IDS } from "./semanticIds";
import { notebookArticleFocus } from "./notebookFocus";
import { notebookPhotos } from "./notebookLogic";
import { firstPage, pageForArticle, nextPage, pageKey, searchChronicle, type NotebookTab, type Page } from "./notebookFocusModel";
import { Compass, PHOTOS_PER_PAGE, spreadCount, type Layout } from "./NotebookLeaf";
import { Spread, type BookData } from "./NotebookPages";
import type { OpenPhotoAlbum } from "./HeritagePhotos";
import { NotebookPhotoViewer } from "./NotebookPhotoViewer";
import type { HeritagePhoto } from "../heritagePhoto";
import { play } from "./sound";
import "./notebook.css";

interface NotebookProps extends BookData {
  open: boolean;
  unseen: number;
  onOpenChange: (open: boolean) => void;
}

const title = L("Записная книжка", "Notebook");
const tabs = { finds: L("Находки", "Finds"), chronicle: L("Хроника", "Chronicle") };
const reduce = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function Bookmark({ tab, active, select }: { tab: NotebookTab; active: boolean; select: () => void }) {
  const start = useRef<number | null>(null);
  const release = (e: PointerEvent & { currentTarget: HTMLButtonElement }, cancelled = false) => {
    if (start.current === null) return;
    const pulled = Math.abs(e.clientY - start.current) >= 12;
    start.current = null;
    const el = e.currentTarget;
    el.style.removeProperty("--pull");
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (!cancelled && pulled) select();
  };
  return <button type="button" class="book-ribbon" data-section={tab} aria-pressed={active}
    title={L("Потянуть или нажать", "Pull or click")} onClick={select}
    onPointerDown={e => {
      if (!e.isPrimary || e.button !== 0) return;
      start.current = e.clientY;
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      if (start.current !== null && e.isPrimary) e.currentTarget.style.setProperty("--pull",
        Math.min(20, Math.max(-28, (e.clientY - start.current) * .75)) + "px");
    }}
    onPointerUp={e => release(e)} onPointerCancel={e => release(e, true)} onLostPointerCapture={e => release(e, true)}>
    {tabs[tab]}
  </button>;
}

function Corner({ forward, turn }: { forward: boolean; turn: () => void }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const title = forward ? L("Перелистнуть вперёд", "Turn forward") : L("Перелистнуть назад", "Turn back");
  return <button type="button" class={"book-corner " + (forward ? "book-next" : "book-prev")} aria-label={title} title={title}
    onPointerDown={e => {
      if (e.button || !e.isPrimary) return;
      start.current = { x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      if (!start.current || !e.isPrimary) return;
      const dx = (start.current.x - e.clientX) * (forward ? 1 : -1);
      const dy = start.current.y - e.clientY;
      e.currentTarget.style.setProperty("--lift", Math.max(0, Math.min(60, (dx + dy) * .6)) + "px");
    }}
    onLostPointerCapture={e => {
      start.current = null;
      e.currentTarget.style.removeProperty("--lift");
    }}
    onClick={turn} />;
}

const narrow = "(max-width: 760px), (max-aspect-ratio: 1/1)";
function Reader(props: NotebookProps) {
  const { places, chronicle, onOpenChange } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<{ photos: readonly HeritagePhoto[]; index: number; origin: HTMLImageElement } | null>(null);
  const [page, setPage] = useState<Page>(() => pageForArticle(notebookArticleFocus.peek(), places));
  const [outgoing, setOutgoing] = useState<{ page: Page; query: string; layout: Layout; forward: boolean } | null>(null);
  const [single, setSingle] = useState(() => matchMedia(narrow).matches);
  const [columns, setColumns] = useState({ left: 1, right: 1 });
  const placeIndex = page.tab === "finds" ? places.findIndex(p => p.id === page.id) : -1;
  const { gallery } = notebookPhotos(externalLinksAllowed ? places[placeIndex]?.article.photos : undefined);
  const galleryPages = Math.ceil(gallery.length / PHOTOS_PER_PAGE);
  const layout: Layout = { ...columns, single, galleryPages, chronicle: page.tab === "chronicle", index: page.index };
  const count = spreadCount(layout);
  layout.index = Math.min(page.index, count - 1);
  layout.measure = (side, n) => setColumns(prev => prev[side] === n ? prev : { ...prev, [side]: n });
  const prev = nextPage(page, -1, count, places);
  const next = nextPage(page, 1, count, places);
  useEffect(() => {
    const media = matchMedia(narrow);
    const resize = () => setSingle(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const [opening, setOpening] = useState(() => !reduce());
  const [closing, setClosing] = useState(false);
  const entries = useMemo(() => searchChronicle(chronicle, page.tab === "chronicle" ? query : ""), [chronicle, query, page.tab]);
  const number = placeIndex + 1;
  const focused = notebookArticleFocus.value;

  useLayoutEffect(() => {
    const el = dialog.current!;
    const opener = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (!focused) return;
    setPage(pageForArticle(focused, places));
    setQuery("");
    notebookArticleFocus.value = null;
  }, [focused, places]);
  useEffect(() => {
    if (!opening && !outgoing && !closing) return;
    const id = window.setTimeout(() => {
      if (closing) onOpenChange(false);
      else if (outgoing) setOutgoing(null);
      else setOpening(false);
    }, closing ? 385 : outgoing ? 500 : 920);
    return () => clearTimeout(id);
  }, [opening, outgoing, closing]);

  const close = () => {
    if (reduce() || opening) return onOpenChange(false);
    setOutgoing(null);
    setClosing(true);
  };
  const turn = (target: Page | null, forward: boolean, reset = false) => {
    if (!target || closing) return;
    if (reset) setQuery("");
    if (pageKey(target) === pageKey(page) && target.index === layout.index) return;
    setOpening(false);
    setOutgoing(reduce() ? null : { page, query, layout: { ...layout, measure: undefined }, forward });
    if (pageKey(target) !== pageKey(page)) setColumns({ left: 1, right: 1 });
    setPage(target);
    play("page");
    if (dialog.current?.querySelector(".book-current")?.contains(document.activeElement)) dialog.current.focus({ preventScroll: true });
  };
  const go = (n: number) => turn({ tab: "finds", id: places[n - 1]?.id, index: 0 }, true);
  const search = (value: string) => {
    setQuery(value);
    setPage({ ...page, index: single && !layout.chronicle ? layout.left : 0 });
  };
  const onZoom: OpenPhotoAlbum = (photos, index, origin) => {
    if (index >= 0) setPreview({ photos, index, origin });
  };
  const state = closing ? "closing" : opening ? "opening" : outgoing ? (outgoing.forward ? "forward" : "backward") : "still";
  return <dialog ref={dialog} class="book-dialog" id={SEMANTIC_IDS.notebookPanel} aria-label={title} data-motion={state}
    onClick={e => { if (e.target === e.currentTarget) close(); }}
    onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.target instanceof HTMLInputElement || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); turn(next, true); }
      if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); turn(prev, false); }
      if (e.key === "Home") { e.preventDefault(); turn(firstPage(page.tab), false, true); }
    }}>
    <div class="book-stage">
      <nav class="book-tabs" aria-label={L("Разделы записной книжки", "Notebook sections")}>
        {(["finds", "chronicle"] as const).map(tab => <Bookmark key={tab} tab={tab} active={page.tab === tab}
          select={() => turn(firstPage(tab), tab !== page.tab && tab === "chronicle", true)} />)}
      </nav>
      <button class="book-close" type="button" onClick={close} title={L("Закрыть", "Close")} aria-label={L("Закрыть записную книжку", "Close the notebook")}><Icon name="close" size={21} /></button>
      {outgoing && <Spread key={"old:" + pageKey(outgoing.page)} {...props} layout={outgoing.layout} previous page={outgoing.page} query={outgoing.query}
        entries={searchChronicle(chronicle, outgoing.query)} search={search} go={go} onZoom={onZoom} />}
      <Spread key={pageKey(page)} {...props} layout={layout} page={page} query={query} entries={entries} search={search} go={go} onZoom={onZoom} />
      <div class="book-foot" aria-live="polite">
        {number > 0 && <span>{L("Запись №", "Entry no. ")}{number}</span>}
        {count > 1 && <span>{layout.index + 1} / {count}</span>}
      </div>
      {prev && <Corner forward={false} turn={() => turn(prev, false)} />}
      {next && <Corner forward turn={() => turn(next, true)} />}
      {(opening || closing) && <div class="book-cover" aria-hidden="true"><Compass /></div>}
    </div>
    {preview && <NotebookPhotoViewer {...preview} onClose={() => setPreview(null)} />}
  </dialog>;
}

export function Notebook(props: NotebookProps) {
  return <aside class="notebook" aria-label={title}>
    <button class="notebook-toggle" title={title} aria-label={title} aria-expanded={props.open} aria-haspopup="dialog"
      aria-controls={SEMANTIC_IDS.notebookPanel} onClick={() => props.onOpenChange(true)}>
      <Icon name="notebook" size={23} />
      {props.unseen > 0 && !props.open && <span class="notebook-badge">{props.unseen > 99 ? "99+" : props.unseen}</span>}
    </button>
    {props.open && <Reader {...props} />}
  </aside>;
}
