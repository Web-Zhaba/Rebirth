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
  image: HistoryImage | null;
}

type Claim = { rank?: string; mainsnak?: { datavalue?: { value?: unknown } } };
type Entity = { claims?: Record<string, Claim[]>; labels?: Partial<Record<WikiLang, { value?: string }>> };
type Entities = { entities?: Record<string, Entity> };
type Article = { id: string; lang: WikiLang; wikidata?: string };

const ENTITY_ID = /^Q[1-9]\d{0,15}$/;
const COMMONS = "https://commons.wikimedia.org";
const WIKIDATA = "https://www.wikidata.org";
const request = (origin: string, params: Record<string, string>) => wikiJson(`${origin}/w/api.php?${new URLSearchParams({ ...params, format: "json", formatversion: "2", origin: "*" })}`);

async function entity(id: string, props: "claims" | "labels", lang: WikiLang): Promise<Entity | undefined> {
  const data = (await request(WIKIDATA, { action: "wbgetentities", ids: id, props, languages: lang })) as Entities;
  return data?.entities?.[id];
}

function claim(list: Claim[] | undefined): unknown {
  return (list?.find((c) => c.rank === "preferred" && c.mainsnak?.datavalue) ?? list?.find((c) => c.rank === "normal" && c.mainsnak?.datavalue))?.mainsnak?.datavalue?.value;
}

export function parseClaims(item: Entity | undefined): { year: number | null; designationId: string | null; filename: string | null } {
  const inception = claim(item?.claims?.P571) as { time?: unknown; precision?: number } | undefined;
  const year = typeof inception?.time === "string" && (inception.precision ?? 0) >= 9 ? /^([+-]\d{1,6})-/.exec(inception.time) : null;
  const heritage = claim(item?.claims?.P1435) as { id?: unknown } | undefined;
  const filename = claim(item?.claims?.P18);
  return {
    year: year ? Number(year[1]) || null : null,
    designationId: typeof heritage?.id === "string" && ENTITY_ID.test(heritage.id) ? heritage.id : null,
    filename: typeof filename === "string" && filename.length > 0 && filename.length <= 300 && !filename.includes("|") ? filename : null,
  };
}

interface ImageInfo {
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

async function image(filename: string, lang: WikiLang): Promise<HistoryImage | null> {
  const data = (await request(COMMONS, {
    action: "query", prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "480", iiurlheight: "480", iiextmetadatalanguage: lang,
    iiextmetadatafilter: "Attribution|Artist|LicenseShortName|LicenseUrl|License", titles: `File:${filename}`, redirects: "1",
  })) as { query?: { pages?: { imageinfo?: ImageInfo[] }[] } } | null;
  const text = (html: string): string => {
    // Parse attribution in an inert template and render only its text.
    const t = document.createElement("template");
    t.innerHTML = html;
    return (t.content.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  };
  return parseHistoryImage(data?.query?.pages?.[0]?.imageinfo?.[0], text);
}

export async function loadWikiHistory(article: Article, withImage: boolean): Promise<WikiHistory | null> {
  let id = article.wikidata;
  if (!id) {
    const data = (await request(`https://${article.lang}.wikipedia.org`, {
      action: "query", prop: "pageprops", ppprop: "wikibase_item", pageids: article.id.slice(3),
    })) as { query?: { pages?: { pageprops?: { wikibase_item?: string } }[] } } | null;
    id = data?.query?.pages?.[0]?.pageprops?.wikibase_item;
  }
  if (!id || !ENTITY_ID.test(id)) return null;
  const { year, designationId, filename } = parseClaims(await entity(id, "claims", article.lang));
  const [designation, thumbnail] = await Promise.all([
    designationId ? entity(designationId, "labels", article.lang).then((e) => e?.labels?.[article.lang]?.value || null, () => null) : null,
    filename && withImage ? image(filename, article.lang).catch(() => null) : null,
  ]);
  return year !== null || designation || thumbnail ? { source: `${WIKIDATA}/wiki/${id}`, year, designation, image: thumbnail } : null;
}
