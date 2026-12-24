import { describe, expect, it } from "vitest";
import { articlesInLanguage } from "../sim/articles";
import { excavationSite } from "../sim/digging";
import { emptyFinds } from "../sim/excavation";
import type { Building, Finds, FoundFoundation, StoredArticle } from "../sim/types";
import { findsView } from "./findsModel";
import { notebookPlaces } from "./notebookPlaces";

const foundation = (id: string, x: number, patch: Partial<FoundFoundation> = {}): FoundFoundation => ({
  id, ring: [[x - 5, -5], [x + 5, -5], [x + 5, 5], [x - 5, 5]], area: 100, digId: 1, at: 100, ...patch,
});

const article = (id: string, title: string, x: number, patch: Partial<StoredArticle> = {}): StoredArticle => ({
  id, title, x, y: 0, lng: 1, lat: 1, at: 200, lang: "ru", url: "https://ru.wikipedia.org/", extract: "Текст статьи", ...patch,
});

const collection = (finds: Finds, articles: StoredArticle[] = [], buildings: Record<number, Building> = {}) =>
  notebookPlaces({ finds, articles: articlesInLanguage(articles, "ru"), buildings, items: findsView({ finds, articles, buildings }) });

describe("notebook places", () => {
  it("keeps distinct articles, pairs their page by identity and combines their actual named foundation and POI", () => {
    const first = foundation("one", 0, { name: "Читальня", cls: "library", state: "restored" });
    const second = foundation("two", 1000, { name: "Читальня", cls: "library" });
    const nearby = { id: "osm:other", name: "Больница", kind: "hospital", x: 25, y: 0, digId: 1, at: 300 };
    const restored = { ...excavationSite(first, 9, 0), template: "museum", state: "active", asItWas: true } as const;
    const articles = [article("ru:11", first.name!, 1), article("ru:12", second.name!, 1001, { at: 400 }), article("ru:13", first.name!, 2000, { at: 150 })];
    const finds: Finds = {
      ...emptyFinds(),
      foundations: [first, second],
      pois: [
        { id: "osm:1", name: first.name!, kind: "library", x: 0, y: 0, digId: 1, at: 100 },
        { id: "osm:2", name: second.name!, kind: "library", x: 1000, y: 0, digId: 2, at: 100 },
        nearby,
      ],
    };

    const places = collection(finds, articles, { 9: restored });
    expect(places.map((p) => p.id)).toEqual(["article:ru:12", "article:ru:11", "article:ru:13"]);
    expect(places.map((p) => p.items.map((r) => r.id).sort())).toEqual([
      ["obj:osm:2", "page:ru:12"], ["obj:osm:1", "page:ru:11"], [],
    ]);
    expect(places[1]).toMatchObject({ article: articles[0], site: first, building: restored });
    expect(places[0].site).toBe(second);
    expect(places[2].site).toBeUndefined();
  });

  it("lets the translated article keep the archived page's original action ID and returned fate", () => {
    const site = foundation("one", 0, { name: "Читальня", cls: "library" });
    const original = article("en:1", "Reading Room", 0, {
      lang: "en", url: "https://en.wikipedia.org/", alternateTitle: "Читальня", wikidata: "Q101",
    });
    const translation = article("ru:2", "Читальня", 0, { wikidata: "Q101" });
    const finds = { ...emptyFinds(), foundations: [site], fates: { "page:en:1": "returned" as const } };

    const places = collection(finds, [translation, original]);
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({ id: "article:Q101", title: translation.title, article: translation, site });
    expect(places[0].items).toMatchObject([
      { id: "page:en:1", name: `Архивная страница «${translation.title}»`, fate: "returned", source: "Википедия", hasPlace: true, returnWhy: null },
    ]);
  });

  it("omits streets, foundations, named places and loose items without a Wikipedia article", () => {
    const site = foundation("anchor", 0);
    const finds: Finds = {
      ...emptyFinds(),
      foundations: [site],
      revealed: [{ digId: 1, x: 0, y: 0, r: 60 }],
      pois: [{ id: "osm:water", name: "Старый колодец", kind: "drinking_water", x: 20, y: 10, digId: 1, at: 120 }],
      streets: [{ id: "street-id", name: "Мостовая", kind: "street", digId: 1, at: 130, lines: [[[0, 6], [60, 6]]] }],
      features: [
        { id: "osm:water", kind: "sign", name: "Старый колодец", cls: "drinking_water", x: 20, y: 10, digId: 1 },
        { id: "osm:water:well", kind: "bucket", x: 20, y: 10, digId: 1 },
        { id: "mill", kind: "parts", x: 30, y: 25, digId: 1 },
        { id: "works", kind: "parts", x: 31, y: 25, digId: 1 },
        { id: "factory", kind: "parts", x: 32, y: 25, digId: 1 },
      ],
    };
    const museum: Building = { ...excavationSite(site, 5, 0), template: "museum", state: "active", exhibits: ["crafts"] };
    expect(collection(finds, [], { 5: museum })).toEqual([]);
  });

  it("leaves a surveyed outline out of the article dossier until it is excavated", () => {
    const site = foundation("known", 0);
    const ghost = foundation("ghost", 510, { ghost: true, name: "Нераскопанная школа", cls: "school" });
    const finds: Finds = {
      ...emptyFinds(),
      foundations: [site, ghost],
      revealed: [{ digId: 1, x: 0, y: 0, r: 25 }],
      features: [
        { id: "near", kind: "sign", name: "Вокзал", cls: "station", x: 50, y: 0, digId: 1 },
        { id: "far", kind: "sign", name: "Нераскрытая фабрика", x: 500, y: 0, digId: 1 },
      ],
    };
    const wiki = article("ru:1", ghost.name!, 510);
    const places = collection(finds, [wiki], { 7: excavationSite(ghost, 7, 0) });
    expect(places).toEqual([{ id: "article:ru:1", title: wiki.title, article: wiki, at: wiki.at, items: [] }]);
  });
});
