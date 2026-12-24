import { wikiJson, type WikiLang } from "./wiki";

interface HistoryImage {
  src: string;
  width: number;
  height: number;
  file: string;
  credit: string;
  license: string;
  licenseUrl: string;
}

export interface WikiHistory {
  source: string;
  year: number | null;
  designation: string | null;
  owners: string[];
  countries: string[];
  architects: string[];
  buildingTypes: string[];
  image: HistoryImage | null;
}

type Claim = {
  rank?: string;
  mainsnak?: { datavalue?: { value?: unknown } };
  qualifiers?: { P582?: { snaktype?: string }[] };
};
type Entity = { claims?: Record<string, Claim[]>; labels?: Partial<Record<WikiLang, { value?: unknown }>> };
type Entities = { entities?: Record<string, Entity> };
type Article = { id: string; lang: WikiLang; wikidata?: string };

const ENTITY_ID = /^Q[1-9]\d{0,15}$/;
const LABEL_BATCH = 50;
export const COMMONS = "https://commons.wikimedia.org";
const WIKIDATA = "https://www.wikidata.org";
export const requestWiki = (origin: string, params: Record<string, string>) => wikiJson(`${origin}/w/api.php?${new URLSearchParams({ ...params, format: "json", formatversion: "2", origin: "*" })}`);

async function entities(ids: string[], props: "claims" | "labels", languages: string): Promise<Entities["entities"]> {
  const data = (await requestWiki(WIKIDATA, { action: "wbgetentities", ids: ids.join("|"), props, languages })) as Entities | null;
  return data?.entities;
}

function claim(list: Claim[] | undefined): unknown {
  if (!Array.isArray(list)) return;
  return (list.find((c) => c?.rank === "preferred" && c.mainsnak?.datavalue) ?? list.find((c) => c?.rank === "normal" && c.mainsnak?.datavalue))?.mainsnak?.datavalue?.value;
}

function entityId(value: unknown): string | null {
  const id = (value as { id?: unknown } | undefined)?.id;
  return typeof id === "string" && ENTITY_ID.test(id) ? id : null;
}

function currentEntityIds(list: Claim[] | undefined): string[] {
  if (!Array.isArray(list)) return [];
  // A concrete or unknown end time does not establish an ongoing affiliation.
  const current = list.filter((c) => c && !c.qualifiers?.P582?.some((end) => end?.snaktype !== "novalue"));
  const rank = current.some((c) => c.rank === "preferred") ? "preferred" : "normal";
  const ids = new Set<string>();
  for (const c of current) {
    if (c.rank !== rank) continue;
    const id = entityId(c.mainsnak?.datavalue?.value);
    if (id) ids.add(id);
  }
  return [...ids];
}

export function parseClaims(item: Entity | undefined): { year: number | null; designationId: string | null; filename: string | null } {
  const inception = claim(item?.claims?.P571) as { time?: unknown; precision?: number } | undefined;
  const year = typeof inception?.time === "string" && (inception.precision ?? 0) >= 9 ? /^([+-]\d{1,6})-/.exec(inception.time) : null;
  const filename = claim(item?.claims?.P18);
  return {
    year: year ? Number(year[1]) || null : null,
    designationId: entityId(claim(item?.claims?.P1435)),
    filename: typeof filename === "string" && filename.length > 0 && filename.length <= 300 && !filename.includes("|") ? filename : null,
  };
}

async function entityLabels(ids: string[], lang: WikiLang): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  const other = lang === "ru" ? "en" : "ru";
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += LABEL_BATCH) {
    const batch = unique.slice(i, i + LABEL_BATCH);
    const items = await entities(batch, "labels", `${lang}|${other}`).catch(() => undefined);
    for (const id of batch) {
      const localized = items?.[id]?.labels;
      const label = [localized?.[lang]?.value, localized?.[other]?.value].find((text) => typeof text === "string" && text.trim());
      if (typeof label === "string") labels.set(id, label.trim());
    }
  }
  return labels;
}

export interface ImageInfo {
  mime?: unknown;
  thumburl?: unknown;
  thumbwidth?: unknown;
  thumbheight?: unknown;
  descriptionurl?: unknown;
  extmetadata?: Record<string, { value?: string }>;
}

function trustedHttps(value: unknown, hosts: string[], path: string): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && hosts.includes(url.hostname) && url.pathname.startsWith(path) ? url.href : null;
  } catch {
    return null;
  }
}

export function parseHistoryImage(info: ImageInfo | undefined, plainText: (html: string) => string): HistoryImage | null {
  if (!info) return null;
  const src = trustedHttps(info.thumburl, ["upload.wikimedia.org", "thumb.wikimedia.org"], "/wikipedia/commons/");
  const file = trustedHttps(info.descriptionurl, ["commons.wikimedia.org"], "/wiki/File:");
  const width = info.thumbwidth;
  const height = info.thumbheight;
  if (!src || !file || typeof width !== "number" || typeof height !== "number" || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
  const meta = info.extmetadata;
  const credit = plainText(meta?.Attribution?.value || meta?.Artist?.value || "");
  const license = plainText(meta?.LicenseShortName?.value ?? "");
  const licenseUrl = trustedHttps(meta?.LicenseUrl?.value, ["creativecommons.org", "www.creativecommons.org", "www.gnu.org", "commons.wikimedia.org"], "/")
    ?? (meta?.License?.value === "pd" || license === "Public domain" ? `${COMMONS}/wiki/Help:Public_domain` : null);
  if (!credit || !license || !licenseUrl) return null;
  return { src, file, width, height, credit, license, licenseUrl };
}

export function wikiText(html: string): string {
  // Parse attribution in an inert template and render only its text.
  const t = document.createElement("template");
  t.innerHTML = html;
  return (t.content.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
}

type FileQuery = { titles: string } | { pageids: string } | { generator: "categorymembers"; gcmtitle: string; gcmtype: "file"; gcmlimit: string };

type CommonsFile = { pageid?: number; title?: string; imageinfo?: ImageInfo[] };
type FilesResponse = { query?: { pages?: CommonsFile[] }; continue?: Record<string, string> };

export async function commonsFiles(lang: WikiLang, pages: FileQuery): Promise<CommonsFile[]> {
  const files: CommonsFile[] = [];
  let continuation: FilesResponse["continue"];
  do {
    const data = (await requestWiki(COMMONS, {
      action: "query", prop: "imageinfo", iiprop: "url|extmetadata|mime", iiurlwidth: "480", iiurlheight: "480", iiextmetadatalanguage: lang,
      iiextmetadatafilter: "Attribution|Artist|LicenseShortName|LicenseUrl|License|ObjectName|DateTimeOriginal", ...pages, redirects: "1", ...continuation,
    })) as FilesResponse | null;
    files.push(...(data?.query?.pages ?? []));
    continuation = data?.continue;
  } while (continuation);
  return files;
}

async function image(filename: string, lang: WikiLang): Promise<HistoryImage | null> {
  const [file] = await commonsFiles(lang, { titles: `File:${filename}` });
  return parseHistoryImage(file?.imageinfo?.[0], wikiText);
}

export async function loadWikiHistory(article: Article, withImage: boolean): Promise<WikiHistory | null> {
  let id = article.wikidata;
  if (!id) {
    const data = (await requestWiki(`https://${article.lang}.wikipedia.org`, {
      action: "query", prop: "pageprops", ppprop: "wikibase_item", pageids: article.id.slice(3),
    })) as { query?: { pages?: { pageprops?: { wikibase_item?: string } }[] } } | null;
    id = data?.query?.pages?.[0]?.pageprops?.wikibase_item;
  }
  if (typeof id !== "string" || !ENTITY_ID.test(id)) return null;
  const item = (await entities([id], "claims", article.lang))?.[id];
  const { year, designationId, filename } = parseClaims(item);
  const ownerIds = currentEntityIds(item?.claims?.P127);
  const countryIds = currentEntityIds(item?.claims?.P17);
  const architectIds = currentEntityIds(item?.claims?.P84);
  const buildingTypeIds = currentEntityIds(item?.claims?.P31);
  const [labels, thumbnail] = await Promise.all([
    entityLabels([...(designationId ? [designationId] : []), ...ownerIds, ...countryIds, ...architectIds, ...buildingTypeIds], article.lang),
    filename && withImage ? image(filename, article.lang).catch(() => null) : null,
  ]);
  const designation = designationId ? labels.get(designationId) ?? null : null;
  if (year === null && !labels.size && !thumbnail) return null;
  const names = (ids: string[]) => ids.flatMap((id) => labels.get(id) ?? []);
  return {
    source: `${WIKIDATA}/wiki/${id}`, year, designation, image: thumbnail,
    owners: names(ownerIds), countries: names(countryIds), architects: names(architectIds), buildingTypes: names(buildingTypeIds),
  };
}
