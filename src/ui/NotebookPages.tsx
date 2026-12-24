import { BookLayout, Compass, Leaf, type Layout } from "./NotebookLeaf";
import { L } from "../i18n";
import type { City } from "../sim/types";
import { Icon } from "./Icon";
import type { NotebookPlace } from "./notebookPlaces";
import { searchPlaces, type Page } from "./notebookFocusModel";
import { formatDate, type ChronicleEntry } from "./notebookLogic";
import { Dossier } from "./NotebookDossier";
import type { OpenPhotoAlbum } from "./HeritagePhotos";

export interface BookData {
  places: NotebookPlace[];
  chronicle: ChronicleEntry[];
  city: City;
  onMap: (center: [number, number]) => void;
  onItem: (action: "return" | "use", id: string) => Promise<string | null>;
}

type SpreadProps = BookData & {
  previous?: boolean;
  layout: Layout;
  page: Page;
  query: string;
  entries: ChronicleEntry[];
  search: (q: string) => void;
  go: (n: number) => void;
  onZoom: OpenPhotoAlbum;
};

function Search({ query, search, events }: Pick<SpreadProps, "query" | "search"> & { events?: boolean }) {
  const hint = events ? L("Найти событие", "Find an event") : L("Найти место или предмет", "Find a place or item");
  return <label class="book-search">
    <Icon name="search" size={17} />
    <input type="search" aria-label={hint} placeholder={hint} value={query} onInput={e => search(e.currentTarget.value)} />
    {query && <button type="button" aria-label={L("Очистить поиск", "Clear search")} onClick={() => search("")}><Icon name="close" size={14} /></button>}
  </label>;
}

const nothing = L("Ничего не найдено.", "Nothing found.");

function Index({ city, places, query, search, go }: SpreadProps) {
  const rows = searchPlaces(places, query);
  return <>
    <Leaf side="left">
      <div class="book-frontispiece">
        <h2>{L("Полевой дневник", "Field journal")}</h2>
        <Compass />
        <div class="book-city">{city.name}</div>
        <div class="book-coordinates">{city.lat.toFixed(5)}° &nbsp; {city.lng.toFixed(5)}°</div>
      </div>
    </Leaf>
    <Leaf side="right" header={<>
      <h2>{L("Места и находки", "Places and finds")}</h2>
      {places.length > 0 && <Search query={query} search={search} />}
    </>}>
      <div class="book-index">
        {!rows.length && <p class="book-empty">{query ? nothing :
          L("Заложите раскоп. Здесь появятся записи о местах, описанных в Википедии.",
            "Start a dig. Places covered by Wikipedia will be recorded here.")}</p>}
        {rows.map(({ place, number }) =>
          <button type="button" key={place.id} data-place={place.id} onClick={() => go(number)}>
            <span>{place.title}</span>
            <i /><span>{number}</span>
          </button>)}
      </div>
    </Leaf>
  </>;
}

function Chronicle({ entries, query, search, layout }: SpreadProps) {
  return <>{(["left", "right"] as const).map((side, i) => {
    if (layout.single && i > 0) return null;
    const header = i === 0 && !layout.single ? <h2>{L("Хроника города", "Town chronicle")}</h2> :
      <Search query={query} search={search} events />;
    return <Leaf side={side} key={side} header={header}>
      {entries.map((c, n) =>
        <article class="book-event" key={n}>
          <div class="book-date">{formatDate(c.at)}</div>
          <p>{c.text}</p>
        </article>)}
      {!entries.length && <p class="book-empty">{query ? nothing :
        L("История города только начинается.", "The town’s story is just beginning.")}</p>}
    </Leaf>;
  })}</>;
}

export function Spread(props: SpreadProps) {
  const { page, places, previous, layout } = props;
  const place = page.tab === "finds" && places.find(p => p.id === page.id);
  return <BookLayout.Provider value={layout}>
    <div class={previous ? "book-spread book-old" : "book-spread book-current"} inert={previous} aria-hidden={previous}>
      {page.tab === "chronicle" ? <Chronicle {...props} /> :
        place ? <Dossier {...props} place={place} /> : <Index {...props} />}
    </div>
  </BookLayout.Provider>;
}
