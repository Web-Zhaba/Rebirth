import { describe, expect, it } from "vitest";
import { articleDomId, firstPage, nextPage, pageForArticle, pageKey, searchChronicle, searchPlaces } from "./notebookFocusModel";
import type { NotebookPlace } from "./notebookPlaces";

const places: NotebookPlace[] = [
  { id: "s1", title: "Сад", items: [], at: 2, article: { id: "ru:124", title: "Сад", url: "", lat: 1, lng: 2, at: 2, lang: "ru", extract: "Городской сад" } },
  { id: "s2", title: "Крепость", items: [], at: 1, article: { id: "ru:123", title: "Крепость", url: "", lat: 1, lng: 2, at: 1, lang: "ru", extract: "Укреплённая башня" } },
];

describe("notebook navigation", () => {
  it("opens the dossier from the map and falls back to the index if the article is missing", () => {
    expect(pageForArticle("ru:123", places)).toEqual({ tab: "finds", id: "s2", index: 0 });
    expect(pageForArticle("en:4", places)).toEqual(firstPage("finds"));
    expect(articleDomId("en:42/foo")).toBe("notebook-article-en_42_foo");
  });
  it("keeps the original spread numbers when searching the index", () => {
    expect(searchPlaces(places, " УКРЕПЛЕННАЯ ")).toEqual([{ place: places[1], number: 2 }]);
  });
  it("orders and filters the chronicle", () => {
    const entries = [{ at: 1, text: "A" }, { at: 2, text: "B" }, { at: 3, text: "A" }];
    expect(searchChronicle(entries, "a").map(entry => entry.at)).toEqual([3, 1]);
  });

  it("turns through the contents and dossiers in reading order", () => {
    const contents = firstPage("finds");
    const contentsEnd = { tab: "finds", index: 1 } as const;
    const first = { tab: "finds", id: "s1", index: 0 } as const;
    const firstEnd = { ...first, index: 1 };
    const second = { tab: "finds", id: "s2", index: 0 } as const;
    expect(nextPage(contents, -1, 2, places)).toBeNull();
    expect(nextPage(contents, 1, 2, places)).toEqual(contentsEnd);
    expect(nextPage(contentsEnd, 1, 2, places)).toEqual(first);
    expect(nextPage(first, 1, 2, places)).toEqual(firstEnd);
    expect(nextPage(firstEnd, 1, 2, places)).toEqual(second);
    expect(nextPage(second, 1, 1, places)).toBeNull();
    expect(nextPage(contents, 1, 1, [])).toBeNull();
  });

  it("returns to the last measured spread when turning back across a dossier boundary", () => {
    const end = Number.MAX_SAFE_INTEGER;
    const first = { tab: "finds", id: "s1", index: 0 } as const;
    const second = { tab: "finds", id: "s2", index: 0 } as const;
    const previous = nextPage(second, -1, 1, places)!;
    expect(previous).toEqual({ ...first, index: end });
    expect(nextPage(previous, -1, 3, places)).toEqual({ ...first, index: 1 });
    expect(nextPage(previous, 1, 3, places)).toEqual(second);
    expect(nextPage(first, -1, 3, places)).toEqual({ tab: "finds", index: end });
  });

  it("keeps chronicle turns within that chapter and accounts for changes in spread count", () => {
    const start = firstPage("chronicle");
    const second = { tab: "chronicle", index: 1 } as const;
    const third = { tab: "chronicle", index: 2 } as const;
    expect(nextPage(start, -1, 3, places)).toBeNull();
    expect(nextPage(start, 1, 3, places)).toEqual(second);
    expect(nextPage(third, 1, 3, places)).toBeNull();
    expect(nextPage(third, -1, 2, places)).toEqual(start);
    expect(nextPage(second, 1, 0, places)).toBeNull();
  });

  it("identifies sections independently of which spread is showing", () => {
    expect(pageKey(firstPage("finds"))).toBe("finds");
    expect(pageKey({ tab: "finds", id: "s1", index: 0 })).toBe("finds:s1");
    expect(pageKey({ tab: "finds", id: "s1", index: 4 })).toBe("finds:s1");
    expect(pageKey({ tab: "chronicle", index: 5 })).toBe("chronicle");
  });
});
