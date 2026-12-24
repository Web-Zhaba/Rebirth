import { L } from "../i18n";
import { sameTopic } from "../sim/articles";
import { BUILDINGS } from "../sim/buildings";
import { KIND_NAME, normName } from "../sim/heritage";
import type { Building, Finds, FoundFoundation, StoredArticle } from "../sim/types";
import type { FindGroup, FindRow } from "./findsModel";
import { newestFirst } from "./notebookLogic";

export interface NotebookPlace {
  id: string;
  title: string;
  at: number;
  article: StoredArticle;
  site?: FoundFoundation;
  building?: Building;
  items: FindRow[];
  kind?: string;
}

interface NotebookPlacesInput {
  finds: Finds | null;
  articles: readonly StoredArticle[];
  buildings: Readonly<Record<number, Building>> | null;
  items: readonly FindGroup[];
}

const foundationLabel = L("Фундамент", "Foundation");

export function notebookPlaces({ finds, articles, buildings, items }: NotebookPlacesInput): NotebookPlace[] {
  const places = new Map<string, NotebookPlace>();
  const articlePlaces = new Map<string, NotebookPlace>();
  for (const article of articles) {
    const id = `article:${article.wikidata ?? article.id}`;
    let place = places.get(id);
    if (!place) {
      place = { id, title: article.title, at: article.at, article, items: [] };
      places.set(id, place);
    }
    articlePlaces.set(article.id, place);
  }
  if (!finds) return newestFirst([...places.values()]);

  const rows = new Map<string, FindRow>();
  for (const group of items) for (const row of group.rows) if (!rows.has(row.id)) rows.set(row.id, row);

  const occupants = new Map<string, Building>();
  for (const b of Object.values(buildings ?? {})) {
    if (b.foundationId && !BUILDINGS[b.template]?.workSite) occupants.set(b.foundationId, b);
  }
  const sites = new Map<string, FoundFoundation>();
  for (const f of finds.foundations) if (!f.ghost) sites.set(f.id, f);
  const sitePlaces = new Map<string, NotebookPlace>();
  for (const row of rows.values()) {
    const article = row.article;
    if (!article) continue;
    const displayed = articlePlaces.get(article.id)
      ?? [...places.values()].find((place) => sameTopic(place.article, article));
    if (!displayed) continue;
    displayed.items.push(row);
    rows.delete(row.id);
    const site = row.item.place ? sites.get(row.item.place) : undefined;
    if (!site || displayed.site) continue;
    displayed.site = site;
    displayed.building = occupants.get(site.id);
    displayed.kind = site.cls && Object.hasOwn(KIND_NAME, site.cls) ? KIND_NAME[site.cls] : foundationLabel;
    // Two distinct articles can document one foundation. Only one spread holds its other finds.
    if (!sitePlaces.has(site.id)) sitePlaces.set(site.id, displayed);
  }

  const poiPlaces = new Map<string, NotebookPlace>();
  for (const poi of finds.pois) {
    const link = rows.get(`obj:${poi.id}`) ?? rows.get(`sign:${poi.id}`);
    const site = link?.item.place ? sites.get(link.item.place) : undefined;
    const shared = site?.name && normName(site.name) === normName(poi.name) ? sitePlaces.get(site.id) : undefined;
    if (shared) poiPlaces.set(poi.id, shared);
    else if (link) rows.delete(link.id);
  }

  for (const row of rows.values()) {
    const { kind, place: foundationId } = row.item;
    // A named drinking-water POI also produces the bucket with the same OSM key plus ':well'.
    const well = kind === "bucket" && row.id.endsWith(":well") ? poiPlaces.get(row.id.slice("feat:".length, -":well".length)) : undefined;
    const target = well ?? (foundationId ? sitePlaces.get(foundationId) : undefined);
    target?.items.push(row);
  }
  return newestFirst([...places.values()]);
}
