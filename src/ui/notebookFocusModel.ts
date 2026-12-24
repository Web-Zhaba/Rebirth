import type { NotebookPlace } from "./notebookPlaces";
import { formatDate, newestFirst, type ChronicleEntry } from "./notebookLogic";

export type NotebookTab = "finds" | "chronicle";
export type Page = { tab: "finds"; id?: string; index: number } | { tab: "chronicle"; index: number };

export function firstPage(tab: NotebookTab): Page {
  return { tab, index: 0 };
}

export function pageForArticle(articleId: string | null, places: readonly NotebookPlace[]): Page {
  const place = places.find(p => p.article.id === articleId);
  return place ? { tab: "finds", id: place.id, index: 0 } : firstPage("finds");
}

export function articleDomId(id: string): string {
  return `notebook-article-${id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

const norm = (value: string) => value.toLocaleLowerCase().replace(/ё/g, "е").trim();

export function searchPlaces(places: readonly NotebookPlace[], query: string) {
  const q = norm(query);
  return places.map((place, i) => ({ place, number: i + 1 })).filter(({ place: p }) =>
    !q || [p.title, p.kind, p.article.extract, p.article.alternateTitle, formatDate(p.at),
      ...p.items.map(r => r.name)].some(v => v && norm(v).includes(q)));
}

export function searchChronicle(entries: readonly ChronicleEntry[], query: string) {
  const q = norm(query);
  return newestFirst(entries.filter(c => !q || norm(c.text + " " + formatDate(c.at)).includes(q)));
}

export function pageKey(page: Page): string {
  return page.tab === "finds" && page.id !== undefined ? `${page.tab}:${page.id}` : page.tab;
}

export function nextPage(page: Page, delta: -1 | 1, count: number, places: readonly NotebookPlace[]): Page | null {
  const last = Math.max(0, count - 1);
  const index = Math.max(0, Math.min(last, page.index)) + delta;
  if (index >= 0 && index <= last) return { ...page, index };
  if (page.tab === "chronicle") return null;

  const position = places.findIndex(place => place.id === page.id);
  const neighbor = places[position + delta];
  // The receiving section resolves the backward turn against its measured spread count.
  if (neighbor) return { tab: "finds", id: neighbor.id, index: delta === 1 ? 0 : Number.MAX_SAFE_INTEGER };
  return position === 0 && delta === -1 ? { tab: "finds", index: Number.MAX_SAFE_INTEGER } : null;
}
