import { beyondSurvey, foundIds, returnBlocker, type Item } from "../sim/items";
import { archiveArticle, archivePageName } from "../sim/articles";
import { halls, themes } from "../sim/museum";
import type { SimState, StoredArticle } from "../sim/types";
import { L } from "../i18n";

// Pure view model of the notebook's finds: the finds found so far, by theme, with
// what can be done with each, and where a theme is shown.

export interface FindRow {
  id: string;
  name: string;
  source: string; // attribution of the data it comes from
  fate: "found" | "returned" | "used";
  hasPlace: boolean; // it has a place to go back to: its building, its street, a well
  returnWhy: string | null; // why it cannot go back to its place now (null: it can)
  usable: boolean;
  beyond: boolean; // it lies beyond the survey: it points to a place not open yet
  item: Pick<Item, "kind" | "x" | "y" | "place" | "street">;
  article?: StoredArticle; // the displayed translation; id remains the original action id
  hall: string | null;
  exhibitionComplete: boolean;
}

export interface FindGroup {
  theme: string;
  name: string;
  rows: FindRow[];
  unfound: number; // finds of the theme not found yet
  hall: string | null; // where it is shown
  complete: boolean;
}

export function findsView(s: Pick<SimState, "finds" | "buildings"> & { articles?: SimState["articles"] }): FindGroup[] {
  const found = foundIds(s);
  const shownAt = new Map<string, string>();
  for (const h of halls(s)) if (h.theme) shownAt.set(h.theme.key, L(`зал ${h.index + 1} музея`, `hall ${h.index + 1} of the museum`));
  return themes(s).map((t): FindGroup => {
    const hall = shownAt.get(t.key) ?? null;
    const rows = t.items.filter((i) => found.has(i.id)).flatMap((i): FindRow[] => {
      const article = i.kind === "page" ? archiveArticle(i.id, s.articles) : undefined;
      if (i.kind === "page" && !article) return [];
      const fate: FindRow["fate"] = (s.finds.fates[i.id] as FindRow["fate"] | undefined) ?? "found";
      return [{
        id: i.id,
        name: article ? archivePageName(article.title) : i.name,
        source: i.source === "OSM" ? "OpenStreetMap" : L("Википедия", "Wikipedia"),
        fate,
        hasPlace: !!i.place || !!i.street || i.kind === "bucket",
        returnWhy: fate === "found" ? returnBlocker(s, i) : null,
        usable: fate === "found" && i.usable,
        beyond: beyondSurvey(s.finds, i),
        item: i,
        article,
        hall: fate === "found" ? hall : null,
        exhibitionComplete: fate === "found" && hall !== null && t.complete,
      }];
    });
    const unfound = t.items.filter((i) => !found.has(i.id) && (i.kind !== "page" || archiveArticle(i.id, s.articles))).length;
    return { theme: t.key, name: t.name, rows, unfound, hall, complete: t.complete };
  }).filter((t) => t.rows.length > 0).sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name));
}

export const foundCount = (groups: readonly FindGroup[]): number => groups.reduce((n, g) => n + g.rows.length, 0);
