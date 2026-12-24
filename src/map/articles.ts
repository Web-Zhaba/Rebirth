import { effect } from "@preact/signals";
import { lang } from "../i18n";
import { articleVersion } from "../sim/articles";
import type { ArticleInput } from "../sim/protocol";
import { articles, digs, frame, sendCmd, visibleArticles } from "../simClient";
import { PHOTO_SOURCES, type HeritagePhoto } from "../heritagePhoto";
import { externalLinksAllowed } from "../platform";
import type { Frame } from "../world/frame";
import type { Disc } from "../world/oldworld";
import { articlesNear, extracts, translatedExtracts, translationTitles, type WikiArticle } from "../world/wiki";
import { fetchArchivePhotos, fetchPastVuPhotos, fetchWikipediaPhotos } from "../world/heritagePhotos";
import { articleId, selectArticleHits, UNLOCK_EXTRA } from "../world/wikiSelect";
import { discsChanged } from "./excavation";

// Wikipedia entries for the notebook: articles whose coordinates fall near a revealed disc.
const SEARCH_EXTRA = UNLOCK_EXTRA; // m added to the disc radius for the geosearch
const EXTRACT_CHARS = 800;
const SEND_BATCH = 50;
const DEBOUNCE_MS = 1000;
const RETRY_MS = 30_000;

const discsOf = (): Disc[] => digs.peek().map((d) => ({ x: d.x, y: d.y, r: d.r }));

// Finds Wikipedia articles near the dig discs and hands new ones to the simulation. Network failures are
// silent: the game goes on and the next disc change (or the retry timer) tries again.
export function attachArticles(): void {
  if (externalLinksAllowed) attachArticlePhotos();
  let applied: Disc[] | null = null;
  let timer = 0;
  let running = false;
  let retryAt = 0;
  let restoredLanguage = false;
  let townFrame: Frame | null = null;
  const inspected = new Set<string>();

  async function submit(payload: ArticleInput[], town: Frame): Promise<void> {
    for (let i = 0; i < payload.length && frame.peek() === town; i += SEND_BATCH) {
      const r = await sendCmd({ type: "addArticles", articles: payload.slice(i, i + SEND_BATCH) });
      if (!r.ok) throw new Error(r.reason);
    }
  }

  async function restoreLanguage(town: Frame): Promise<void> {
    const all = articles.peek();
    const other = lang === "ru" ? "en" : "ru";
    const legacy = all.filter((a) => a.lang === other && !articleVersion(a, all, lang));
    if (legacy.length === 0) return;
    const links = await translationTitles(legacy.filter((a) => !a.alternateTitle).map((a) => Number(a.id.slice(3))), other, lang);
    const byTitle = new Map<string, (typeof legacy)[number]>();
    for (const a of legacy) {
      const title = a.alternateTitle ?? links.get(Number(a.id.slice(3)));
      if (title) byTitle.set(title, a);
    }
    const translated = await translatedExtracts([...byTitle.keys()], lang);
    await submit([...byTitle].flatMap(([title, source]) => {
      const entry = translated.get(title);
      if (!entry) return [];
      const { pageid, ...text } = entry;
      return [{ ...text, alternateTitle: source.title, id: articleId({ lang, pageid }), lang, lat: source.lat, lng: source.lng, x: source.x, y: source.y }];
    }), town);
  }

  async function refresh(): Promise<void> {
    timer = 0;
    const f = frame.peek();
    if (!f || running) return;
    if (townFrame !== f) {
      townFrame = f;
      restoredLanguage = false;
      applied = null;
      retryAt = 0;
      inspected.clear();
    }
    const discs = discsOf();
    if (restoredLanguage && !discsChanged(applied, discs)) return;
    running = true;
    try {
      if (!restoredLanguage) {
        try {
          await restoreLanguage(f);
          restoredLanguage = true;
        } catch {
          retryAt = Date.now() + RETRY_MS;
        }
      }
      if (frame.peek() !== f || !discsChanged(applied, discs)) return;
      const hits: WikiArticle[] = [];
      for (const d of discs) {
        const [lng, lat] = f.toLngLat(d.x, d.y);
        hits.push(...(await articlesNear(lat, lng, d.r + SEARCH_EXTRA)));
      }
      const known = new Set(articles.peek().filter((a) => a.wikidata || inspected.has(a.id)).map((a) => a.id));
      const picked = selectArticleHits(hits, discs, f, known);
      const text = await extracts(picked.map((h) => h.pageid), lang);
      await submit(picked.flatMap((h) => {
        const e = text.get(h.pageid);
        if (!e) return [];
        const [x, y] = f.toLocal(h.lng, h.lat);
        return [{ ...e, id: articleId(h), extract: e.extract.slice(0, EXTRACT_CHARS), lang, lat: h.lat, lng: h.lng, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }];
      }), f);
      for (const h of picked) inspected.add(articleId(h));
      applied = discs;
    } catch {
      retryAt = Date.now() + RETRY_MS;
    } finally {
      running = false;
      schedule();
    }
  }

  function schedule(): void {
    if (timer || running) return;
    const town = frame.peek();
    if (!town || (town === townFrame && restoredLanguage && !discsChanged(applied, discsOf()))) return;
    timer = window.setTimeout(() => void refresh(), town === townFrame ? Math.max(DEBOUNCE_MS, retryAt - Date.now()) : DEBOUNCE_MS);
  }

  effect(() => {
    void digs.value;
    void frame.value;
    schedule();
  });
}

// Up to two articles at once, newest discoveries first. Each provider can finish independently.
function attachArticlePhotos(): void {
  let town: Frame | null = null;
  const requested = new Set<string>();
  const running = new Set<string>();

  function refresh(): void {
    const currentTown = frame.peek();
    if (town !== currentTown) {
      town = currentTown;
      requested.clear();
      running.clear();
    }
    if (!currentTown) return;
    for (const article of [...visibleArticles.peek()].reverse()) {
      if (running.size >= 2) break;
      if (requested.has(article.id) || PHOTO_SOURCES.every((source) => article.photoSources?.includes(source))) continue;
      requested.add(article.id);
      running.add(article.id);
      const { id, lat, lng, lang } = article;
      const sources: Record<HeritagePhoto["source"], () => Promise<HeritagePhoto[]>> = {
        wikipedia: () => fetchWikipediaPhotos(lang, Number(id.slice(3))),
        archive: () => fetchArchivePhotos(lat, lng, lang),
        pastvu: () => fetchPastVuPhotos(lat, lng),
      };
      void Promise.allSettled(PHOTO_SOURCES.filter((source) => !article.photoSources?.includes(source)).map(async (source) => {
        const photos = await sources[source]();
        if (frame.peek() !== currentTown) return;
        const current = articles.peek().find((a) => a.id === id);
        if (current) await sendCmd({ type: "addArticles", articles: [{ ...current, photos, photoSources: [source] }] });
      })).then(() => {
        if (frame.peek() !== currentTown) return;
        running.delete(id);
        refresh();
      });
    }
  }

  effect(() => {
    void visibleArticles.value;
    void frame.value;
    refresh();
  });
}
