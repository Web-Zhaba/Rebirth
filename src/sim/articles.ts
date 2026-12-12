import { addChronicle } from "./chronicle";
import type { ArticleInput } from "./protocol";
import type { SimState, StoredArticle } from "./types";
import { L, lang as gameLang, type Lang } from "../i18n";
import type { ChronicleEntry } from "./types";

// Wikipedia articles unlocked by digs.
export const ARTICLE_CAP = 500;
export const EXTRACT_MAX = 800;
const BATCH_MAX = 100;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const ID = /^(ru|en):[1-9]\d{0,11}$/;

// One article record as sent or saved (without `at`); null when malformed. The extract is trimmed to the cap.
function clean(v: unknown): Omit<StoredArticle, "at"> | null {
  if (!isRec(v) || !isStr(v.id, 40) || !ID.test(v.id) || !isStr(v.title, 300) || typeof v.extract !== "string" || v.extract.length === 0) return null;
  if (v.lang !== "ru" && v.lang !== "en") return null;
  if (!v.id.startsWith(`${v.lang}:`)) return null;
  if (!isStr(v.url, 300) || !v.url.startsWith(`https://${v.lang}.wikipedia.org/`)) return null;
  if (!finite(v.lat) || !finite(v.lng) || Math.abs(v.lat) > 90 || Math.abs(v.lng) > 180) return null;
  const local = finite(v.x) && finite(v.y) && Math.abs(v.x) <= 1e6 && Math.abs(v.y) <= 1e6 ? { x: v.x, y: v.y } : {};
  const identity = {
    ...(typeof v.wikidata === "string" && /^Q[1-9]\d{0,15}$/.test(v.wikidata) ? { wikidata: v.wikidata } : {}),
    ...(isStr(v.alternateTitle, 300) ? { alternateTitle: v.alternateTitle } : {}),
  };
  return { id: v.id, title: v.title, extract: v.extract.slice(0, EXTRACT_MAX), url: v.url, lang: v.lang, lat: v.lat, lng: v.lng, ...local, ...identity };
}

type ArticleIdentity = Pick<StoredArticle, "id" | "lang" | "title" | "wikidata" | "alternateTitle">;

export function sameTopic(a: ArticleIdentity, b: ArticleIdentity): boolean {
  if (a.id === b.id) return true;
  if (a.wikidata && b.wikidata) return a.wikidata === b.wikidata;
  return a.lang !== b.lang && (a.alternateTitle === b.title || b.alternateTitle === a.title);
}

export function articleVersion(source: ArticleIdentity, all: readonly StoredArticle[], lang: Lang): StoredArticle | undefined {
  return all.find((a) => a.lang === lang && sameTopic(source, a));
}

export function archiveArticle(id: string, all: readonly StoredArticle[] = [], lang: Lang = gameLang): StoredArticle | undefined {
  const source = all.find((a) => a.id === id.slice("page:".length));
  return source && articleVersion(source, all, lang);
}

export const archivePageName = (title: string): string => L(`Архивная страница «${title}»`, `Archive page “${title}”`);

export function articlesInLanguage(all: readonly StoredArticle[], lang: Lang): StoredArticle[] {
  const seen = new Set<string>();
  return all.filter((a) => {
    const key = a.wikidata ?? a.id;
    return a.lang === lang && !seen.has(key) && !!seen.add(key);
  });
}

const articleText = (title: string, lang: Lang): string => lang === "ru" ? `В записной книжке: «${title}»` : `In the notebook: “${title}”`;

export function chronicleInLanguage(list: readonly ChronicleEntry[], all: readonly StoredArticle[], lang: Lang): ChronicleEntry[] {
  const byId = new Map(all.map((a) => [a.id, a]));
  // Legacy saves wrote only localized text, with no article id in the event key.
  const legacy = new Map(all.flatMap((a) => ([`${a.at}|${articleText(a.title, "ru")}`, `${a.at}|${articleText(a.title, "en")}`]).map((key) => [key, a] as const)));
  const seen = new Set<string>();
  return list.flatMap((entry) => {
    const { kind, text, at } = entry;
    if (kind !== "article" && !kind.startsWith("article:")) return [entry];
    const source = kind === "article" ? legacy.get(`${at}|${text}`) : byId.get(kind.slice("article:".length));
    const current = source && articleVersion(source, all, lang);
    const key = current?.wikidata ?? current?.id;
    if (!current || !key || seen.has(key)) return [];
    seen.add(key);
    return [{ ...entry, text: articleText(current.title, lang) }];
  });
}

export type ArticlesResult = { ok: true; sim: SimState } | { ok: false; reason: string };

// Stores translations for display, preserving the original discovery and its date.
export function addArticles(s: SimState, cmd: { articles: ArticleInput[] }): ArticlesResult {
  if (!isRec(cmd) || !Array.isArray(cmd.articles) || cmd.articles.length > BATCH_MAX) return { ok: false, reason: L("Некорректные статьи", "Invalid articles") };
  const list: Omit<StoredArticle, "at">[] = [];
  for (const a of cmd.articles) {
    const c = clean(a);
    if (!c) return { ok: false, reason: L("Некорректная статья", "Invalid article") };
    list.push(c);
  }
  const at = s.gameMinutes;
  const have = new Map(s.articles.map((a) => [a.id, a]));
  const counts = { ru: s.articles.filter((a) => a.lang === "ru").length, en: s.articles.filter((a) => a.lang === "en").length };
  let changed = false;
  let chronicle = s.chronicle;
  for (const a of list) {
    const existing = have.get(a.id);
    if (existing) {
      const { wikidata = existing.wikidata, alternateTitle = existing.alternateTitle } = a;
      if (wikidata === existing.wikidata && alternateTitle === existing.alternateTitle) continue;
      have.set(a.id, { ...existing, wikidata, alternateTitle });
      changed = true;
      continue;
    }
    if (counts[a.lang] >= ARTICLE_CAP) continue;
    const original = [...have.values()].find((known) => sameTopic(a, known));
    have.set(a.id, { ...a, at: original?.at ?? at });
    counts[a.lang]++;
    changed = true;
    if (!original) chronicle = addChronicle(chronicle, at, `article:${a.id}`, L(articleText(a.title, "ru"), articleText(a.title, "en")));
  }
  return { ok: true, sim: changed ? { ...s, articles: [...have.values()], chronicle } : s };
}

// Broken records are dropped one by one; a broken articles record is an empty list, never a lost town.
export function parseArticles(v: unknown): StoredArticle[] {
  if (!Array.isArray(v)) return [];
  const out: StoredArticle[] = [];
  const seen = new Set<string>();
  const counts = { ru: 0, en: 0 };
  for (const r of v) {
    const c = clean(r);
    if (!c || counts[c.lang] >= ARTICLE_CAP || seen.has(c.id) || !isRec(r) || !finite(r.at)) continue;
    seen.add(c.id);
    out.push({ ...c, at: r.at });
    counts[c.lang]++;
    if (out.length >= ARTICLE_CAP * 2) break;
  }
  return out;
}
