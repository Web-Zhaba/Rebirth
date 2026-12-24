import type { HeritagePhoto } from "../heritagePhoto";
import { wikiJson, type WikiLang } from "./wiki";
import { COMMONS, commonsFiles, parseHistoryImage, requestWiki, wikiText, type ImageInfo } from "./wikiHistory";

const SEARCH_RADIUS = 1500;
const PASTVU_API = "https://api.pastvu.com/api2";
// PastVu matches by proximity. Keep the notebook gallery around the site's immediate surroundings.
const PASTVU_RADIUS = 150;
const PASTVU_PAGE_SIZE = 30;
const PASTVU_MAX_SKIP = 999;
const PASTVU_DETAILS_BATCH = 8;
const COMMONS_FILES_BATCH = 50;
const PHOTO_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/tiff"]);
const FREE_LICENSE = /^(?:cc by(?:-sa)? \d\.\d|cc0(?: 1\.0)?|public domain(?: mark)?|pdm(?: 1\.0)?)$/i;

function coordinates(lat: unknown, lng: unknown): [number, number] | undefined {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
  return [lng, lat];
}

export function photoYear(title: string, captured: string | undefined): string | undefined {
  // An explicit year in an archive filename can describe the original photograph rather than the digital copy.
  const named = /\b((?:18|19|20)\d\d)\s*(?:г\.?|год|AD|CE)[\s.]*$/iu.exec(title)?.[1];
  return named ?? /^(18\d\d|19\d\d|20\d\d)(?:[-:]\d\d[-:]\d\d(?:[T ].*)?)?$/.exec(captured?.trim() ?? "")?.[1];
}

export function commonsPhoto(file: { title?: string; imageinfo?: ImageInfo[] }, source: "wikipedia" | "archive", text = wikiText): HeritagePhoto | null {
  const info = file.imageinfo?.[0];
  if (typeof info?.mime !== "string" || !PHOTO_MIMES.has(info.mime) || !file.title?.startsWith("File:")) return null;
  const image = parseHistoryImage(info, text);
  if (!image || !FREE_LICENSE.test(image.license)) return null;
  const filename = file.title.slice(5).replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
  const year = photoYear(filename, info.extmetadata?.DateTimeOriginal?.value);
  if (source === "archive" && (!year || Number(year) > 2000)) return null;
  const title = text(info.extmetadata?.ObjectName?.value ?? "") || filename;
  if (!title) return null;
  return { source, title, thumbnail: image.src, url: image.file, credit: image.credit, license: image.license, licenseUrl: image.licenseUrl, ...(year && { year }) };
}

async function siteArchive(lang: WikiLang, fileId: number, leadUrl: string): Promise<HeritagePhoto[]> {
  const json = await requestWiki(COMMONS, { action: "query", prop: "categories", cllimit: "50", pageids: String(fileId) }) as
    { query?: { pages?: { categories?: { title?: string }[] }[] } } | null;
  // Only a category tied to a single heritage identifier qualifies as being about the same site.
  const group = json?.query?.pages?.[0]?.categories?.find((category) => /^Category:Russian heritage ID \d+$/.test(category.title ?? ""))?.title;
  if (!group) return [];
  const files = await commonsFiles(lang, { generator: "categorymembers", gcmtitle: group, gcmtype: "file", gcmlimit: "50" });
  return files.flatMap((file) => {
    const photo = commonsPhoto(file, "archive");
    return photo && photo.url !== leadUrl ? [photo] : [];
  });
}

export async function fetchWikipediaPhotos(lang: WikiLang, pageid: number): Promise<HeritagePhoto[]> {
  if (!Number.isSafeInteger(pageid) || pageid <= 0) return [];
  const json = await requestWiki(`https://${lang}.wikipedia.org`, {
    action: "query", prop: "pageimages", piprop: "name", pilicense: "free", pageids: String(pageid),
  }) as { query?: { pages?: { pageimage?: unknown }[] } } | null;
  const name = json?.query?.pages?.[0]?.pageimage;
  if (typeof name !== "string" || !name || name.length > 300 || name.includes("|")) return [];
  const [file] = await commonsFiles(lang, { titles: `File:${name}` });
  const photo = file && commonsPhoto(file, "wikipedia");
  if (!photo) return [];
  const archive = file.pageid ? await siteArchive(lang, file.pageid, photo.url).catch(() => []) : [];
  return [photo, ...archive];
}

export async function fetchArchivePhotos(lat: number, lng: number, lang: WikiLang): Promise<HeritagePhoto[]> {
  if (!coordinates(lat, lng)) return [];
  const json = await requestWiki(COMMONS, {
    action: "query", list: "geosearch", gscoord: `${lat.toFixed(5)}|${lng.toFixed(5)}`, gsradius: String(SEARCH_RADIUS),
    gsnamespace: "6", gsglobe: "earth", gsprimary: "all", gslimit: "500",
  }) as { query?: { geosearch?: { pageid?: unknown; lat?: unknown; lon?: unknown }[] } } | null;
  const hits = new Map<number, [number, number]>();
  for (const hit of json?.query?.geosearch ?? []) {
    const point = coordinates(hit.lat, hit.lon);
    if (point && typeof hit.pageid === "number" && Number.isSafeInteger(hit.pageid) && hit.pageid > 0) hits.set(hit.pageid, point);
  }
  if (!hits.size) return [];
  const entries = [...hits];
  const photos: HeritagePhoto[] = [];
  for (let start = 0; start < entries.length; start += COMMONS_FILES_BATCH) {
    const batch = entries.slice(start, start + COMMONS_FILES_BATCH);
    const files = await commonsFiles(lang, { pageids: batch.map(([id]) => id).join("|") });
    const filesById = new Map(files.map((file) => [file.pageid, file]));
    for (const [id, point] of batch) {
      const file = filesById.get(id);
      const photo = file && commonsPhoto(file, "archive");
      if (photo) photos.push({ ...photo, coordinates: point });
    }
  }
  return photos;
}

type PastVuRecord = {
  cid?: unknown; title?: unknown; geo?: unknown; author?: unknown;
  year?: unknown; year2?: unknown; file?: unknown; watersignText?: unknown;
};
const pastvu = (method: string, params: object) =>
  wikiJson(`${PASTVU_API}?${new URLSearchParams({ method, params: JSON.stringify(params) })}`) as Promise<{ code?: unknown; result?: { photos?: PastVuRecord[]; photo?: PastVuRecord } }>;

export function pastVuPhoto(record: PastVuRecord, details?: PastVuRecord, text = wikiText): HeritagePhoto | null {
  const { cid, title, geo } = record;
  if (typeof cid !== "number" || !Number.isSafeInteger(cid) || cid <= 0 || typeof title !== "string" || !title.trim() || !Array.isArray(geo)) return null;
  const point = coordinates(geo[0], geo[1]);
  if (!point) return null;
  const credit = typeof details?.author === "string" ? text(details.author) : "";
  const from = details?.year ?? record.year;
  const to = details?.year2 ?? record.year2;
  const year = typeof from === "number" && Number.isSafeInteger(from) && from >= 1826 && from <= 2000
    ? typeof to === "number" && Number.isSafeInteger(to) && to > from && to <= 2000 ? `${from}–${to}` : String(from) : undefined;
  // PastVu sometimes publishes a public-domain statement as the source's watermark text.
  const publicDomain = typeof details?.watersignText === "string" && /^(?:public domain|общественное достояние)$/iu.test(details.watersignText.trim());
  const file = details?.file ?? record.file;
  const thumbnail = typeof file === "string" && /^(?:[a-z\d]+\/){1,4}[a-z\d]+\.(?:jpg|jpeg|png|webp)$/i.test(file)
    ? `https://img.pastvu.com/d/${file}` : "";
  return {
    source: "pastvu", title: title.trim().slice(0, 300), url: `https://pastvu.com/p/${cid}`, thumbnail, coordinates: point,
    ...(credit && { credit }), ...(year && { year }),
    ...(publicDomain && { license: "Public domain", licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/" }),
  };
}

export async function fetchPastVuPhotos(lat: number, lng: number): Promise<HeritagePhoto[]> {
  if (!coordinates(lat, lng)) return [];
  const geo = [Number(lat.toFixed(5)), Number(lng.toFixed(5))];
  const records = new Map<number, PastVuRecord>();
  for (let skip = 0; ; skip = Math.min(skip + PASTVU_PAGE_SIZE, PASTVU_MAX_SKIP)) {
    const json = await pastvu("photo.giveNearestPhotos", { geo, distance: PASTVU_RADIUS, limit: PASTVU_PAGE_SIZE, skip, type: 1 });
    if (json.code || !Array.isArray(json.result?.photos)) throw new Error("PastVu photo search failed");
    for (const record of json.result.photos) {
      if (typeof record?.cid === "number" && !records.has(record.cid) && pastVuPhoto(record)) records.set(record.cid, record);
    }
    if (json.result.photos.length < PASTVU_PAGE_SIZE || skip === PASTVU_MAX_SKIP) break;
  }
  const entries = [...records];
  const photos: HeritagePhoto[] = [];
  for (let start = 0; start < entries.length; start += PASTVU_DETAILS_BATCH) {
    const batch = entries.slice(start, start + PASTVU_DETAILS_BATCH);
    const results = await Promise.all(batch.map(async ([cid, record]) => {
      const reply = await pastvu("photo.giveForPage", { cid }).catch(() => undefined);
      const details = reply?.result?.photo;
      return pastVuPhoto(record, details?.cid === cid ? details : undefined);
    }));
    photos.push(...results.filter((photo) => photo !== null));
  }
  return photos;
}
