import { lang as gameLang } from "../i18n";
// Wikipedia client: geosearch + intro extracts. Text is CC BY-SA 4.0 (link back to the page).

export type WikiLang = "ru" | "en";
export interface WikiHit {
  pageid: number;
  title: string;
  lat: number;
  lng: number;
  dist: number;
}
export interface WikiExtract {
  title: string;
  extract: string;
  url: string;
  wikidata?: string;
  alternateTitle?: string;
}
export interface WikiArticle extends WikiHit {
  lang: WikiLang;
}

const MIN_RADIUS = 10;
const MAX_RADIUS = 10000;
const BATCH = 20;

const api = (lang: WikiLang) => `https://${lang}.wikipedia.org/w/api.php`;
export const pageUrl = (lang: WikiLang, pageid: number) => `https://${lang}.wikipedia.org/?curid=${pageid}`;

export function geoUrl(lat: number, lng: number, radiusM: number, lang: WikiLang): string {
  const r = Math.round(Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, radiusM)));
  return `${api(lang)}?action=query&list=geosearch&gscoord=${lat}%7C${lng}&gsradius=${r}&gslimit=50&format=json&origin=*`;
}

export function extractsUrl(pageids: number[], lang: WikiLang): string {
  const other = lang === "ru" ? "en" : "ru";
  return `${api(lang)}?action=query&prop=extracts%7Cpageprops%7Clanglinks&ppprop=wikibase_item&lllang=${other}&exintro=1&explaintext=1&exchars=800&pageids=${pageids.join("%7C")}&formatversion=2&format=json&origin=*`;
}

function extractsByTitleUrl(titles: string[], lang: WikiLang): string {
  const u = new URL(extractsUrl([], lang));
  u.searchParams.delete("pageids");
  u.searchParams.set("titles", titles.join("|"));
  return u.href;
}

export function parseGeo(json: unknown): WikiHit[] {
  const list = (json as { query?: { geosearch?: Record<string, unknown>[] } } | null)?.query?.geosearch;
  if (!Array.isArray(list)) return [];
  const out: WikiHit[] = [];
  for (const g of list) {
    if (typeof g.pageid === "number" && typeof g.title === "string" && typeof g.lat === "number" && typeof g.lon === "number")
      out.push({ pageid: g.pageid, title: g.title, lat: g.lat, lng: g.lon, dist: typeof g.dist === "number" ? g.dist : 0 });
  }
  return out;
}

type WikiPage = { pageid?: number; title?: string; extract?: string; pageprops?: { wikibase_item?: unknown }; langlinks?: { lang?: string; title?: unknown }[] };

export function parseExtracts(json: unknown, lang: WikiLang): Map<number, WikiExtract> {
  const pages = (json as { query?: { pages?: Record<string, WikiPage> | WikiPage[] } } | null)?.query?.pages;
  const out = new Map<number, WikiExtract>();
  if (!pages) return out;
  for (const p of Object.values(pages)) {
    if (typeof p.pageid !== "number" || typeof p.title !== "string" || typeof p.extract !== "string" || !p.extract) continue;
    const wikidata = p.pageprops?.wikibase_item;
    const alternateTitle = p.langlinks?.find((l) => l.lang === (lang === "ru" ? "en" : "ru"))?.title;
    out.set(p.pageid, {
      title: p.title, extract: p.extract, url: pageUrl(lang, p.pageid),
      ...(typeof wikidata === "string" && /^Q[1-9]\d{0,15}$/.test(wikidata) ? { wikidata } : {}),
      ...(typeof alternateTitle === "string" && alternateTitle ? { alternateTitle } : {}),
    });
  }
  return out;
}

// Failed requests are dropped from the cache so a later call can retry.
const cache = new Map<string, Promise<unknown>>();
export function wikiJson(url: string): Promise<unknown> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url, { signal: AbortSignal.timeout(12_000) }).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return r.json();
    });
    cache.set(url, p);
    p.catch(() => {
      if (cache.get(url) === p) cache.delete(url);
    });
  }
  return p;
}

export async function geoArticles(lat: number, lng: number, radiusM: number, lang: WikiLang): Promise<WikiHit[]> {
  return parseGeo(await wikiJson(geoUrl(lat, lng, radiusM, lang)));
}

export async function extracts(pageids: number[], lang: WikiLang): Promise<Map<number, WikiExtract>> {
  const ids = [...new Set(pageids)];
  const out = new Map<number, WikiExtract>();
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += BATCH) chunks.push(ids.slice(i, i + BATCH));
  const parts = await Promise.all(chunks.map(async (c) => parseExtracts(await wikiJson(extractsUrl(c, lang)), lang)));
  for (const m of parts) for (const [k, v] of m) out.set(k, v);
  return out;
}

// Existing entries can have a translation even when that page has no coordinates for geosearch.
export async function translationTitles(ids: number[], source: WikiLang, target: WikiLang): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (let i = 0; i < ids.length; i += BATCH) {
    const params = new URLSearchParams({ action: "query", prop: "langlinks", lllang: target, lllimit: "max", pageids: ids.slice(i, i + BATCH).join("|"), formatversion: "2", format: "json", origin: "*" });
    const data = (await wikiJson(`${api(source)}?${params}`)) as { query?: { pages?: WikiPage[] } } | null;
    for (const page of data?.query?.pages ?? []) {
      const title = page.langlinks?.find((l) => l.lang === target)?.title;
      if (typeof page.pageid === "number" && typeof title === "string" && title) out.set(page.pageid, title);
    }
  }
  return out;
}

export async function translatedExtracts(titles: string[], lang: WikiLang): Promise<Map<string, WikiExtract & { pageid: number }>> {
  const ids = [...new Set(titles)];
  const out = new Map<string, WikiExtract & { pageid: number }>();
  for (let i = 0; i < ids.length; i += BATCH) {
    for (const [pageid, entry] of parseExtracts(await wikiJson(extractsByTitleUrl(ids.slice(i, i + BATCH), lang)), lang)) {
      out.set(entry.title, { ...entry, pageid });
    }
  }
  return out;
}

// Only the selected Wikipedia edition. Deduplicated by page id, nearest first.
export async function articlesNear(lat: number, lng: number, radiusM: number, lang: WikiLang = gameLang): Promise<WikiArticle[]> {
  const hits = await geoArticles(lat, lng, radiusM, lang);
  const seen = new Set<number>();
  return hits
    .filter((h) => !seen.has(h.pageid) && !!seen.add(h.pageid))
    .sort((a, b) => a.dist - b.dist)
    .map((h) => ({ ...h, lang }));
}
