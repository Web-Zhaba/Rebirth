import { isEn, L } from "../i18n";
import { WONDERS, type WonderId } from "./wonders";

export interface PlaceHit {
  name: string;
  kind: string; // word for the place type in the game language, may be empty
  where: string; // county, state, country
  lng: number;
  lat: number;
  address?: true;
  wonder?: WonderId;
  bbox?: [number, number, number, number]; // west, south, east, north
}

const API = "https://photon.komoot.io/api/";
const SEARCH_TIMEOUT_MS = 10_000;
const HIT_LIMIT = 8;
export const MIN_QUERY = 2;

const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const addressQuery = (s: string) => /\p{N}/u.test(s);
const wonderIndex = (Object.keys(WONDERS) as WonderId[]).map((id) => {
  const w = WONDERS[id];
  return { id, names: [...w.name, ...w.aliases].map(normalize) };
});

export function wonderHits(query: string): PlaceHit[] {
  const q = normalize(query);
  if (q.length < MIN_QUERY) return [];
  return wonderIndex.filter(({ names }) => names.some((name) => name.includes(q))).map(({ id }) => {
    const w = WONDERS[id];
    return { wonder: id, name: L(w.name[0], w.name[1]), where: L(w.region[0], w.region[1]), kind: L("чудо света", "world wonder"), lng: w.lng, lat: w.lat };
  });
}

export function mergePlaceHits(local: PlaceHit[], remote: PlaceHit[]): PlaceHit[] {
  const hits = [...local];
  for (const hit of remote) {
    const name = normalize(hit.name);
    const radius = hit.address ? 0.0001 : 0.001;
    const duplicate = hits.some((h) => h.address === hit.address && Math.abs(h.lat - hit.lat) < radius && Math.abs(h.lng - hit.lng) < radius &&
      (hit.address ? h.name === hit.name && h.where === hit.where : normalize(h.name) === name || (h.wonder && wonderIndex.find((w) => w.id === h.wonder)?.names.includes(name))));
    if (!duplicate) hits.push(hit);
  }
  return hits;
}

// Biased to the map centre so nearby namesakes come first.
export function searchUrl(q: string, near?: { lng: number; lat: number }, limit = HIT_LIMIT): string {
  const u = new URL(API);
  u.searchParams.set("q", q.trim());
  const address = addressQuery(q);
  if (!address) u.searchParams.set("osm_tag", "place");
  if (isEn) u.searchParams.set("lang", "en");
  else if (address) u.searchParams.set("lang", "default"); // The public server serves local names but has no explicit Russian option.
  u.searchParams.set("limit", String(limit));
  if (near) {
    u.searchParams.set("lat", near.lat.toFixed(3));
    u.searchParams.set("lon", near.lng.toFixed(3));
  }
  return u.toString();
}

const TOWN = L("город", "town");
const FARM = L("хутор", "farmstead");
const DISTRICT = L("район", "district");
const ISLAND = L("остров", "island");
const REGION = L("регион", "region");
export const KIND_LABEL: Record<string, string> = {
  city: TOWN,
  town: TOWN,
  village: L("село", "village"),
  hamlet: L("деревня", "hamlet"),
  isolated_dwelling: FARM,
  farm: FARM,
  locality: L("урочище", "locality"),
  suburb: DISTRICT,
  quarter: DISTRICT,
  neighbourhood: DISTRICT,
  island: ISLAND,
  islet: ISLAND,
  state: REGION,
  region: REGION,
  province: REGION,
  county: L("округ", "county"),
  country: L("страна", "country"),
};

export function parseSearch(json: unknown, query = ""): PlaceHit[] {
  const list = (json as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(list)) return [];
  const term = ` ${normalize(query)} `;
  const mentions = (v: unknown): boolean => {
    const name = typeof v === "string" ? normalize(v) : "";
    return name !== "" && term.includes(` ${name} `);
  };
  const rows: { hit: PlaceHit; rank: number }[] = [];
  for (const f of list as { properties?: Record<string, unknown>; geometry?: { coordinates?: unknown } }[]) {
    const p = f?.properties ?? {};
    const c = f?.geometry?.coordinates;
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) || Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) continue;
    const number = typeof p.housenumber === "string" ? p.housenumber.trim() : "";
    const street = [p.street, p.locality, p.district, p.city].find((v): v is string => typeof v === "string" && v.trim().length > 0)?.trim();
    if (number && street) {
      const where = [...new Set([p.city, p.district, p.county, p.state, p.country].filter((v): v is string => typeof v === "string" && v !== street))].join(", ");
      const hit = { address: true, name: L(`${street}, ${number}`, `${number} ${street}`), kind: L("адрес", "address"), where, lng: c[0], lat: c[1] } as const;
      // A town named in the query matters more than proximity to camera; keep the provider order when names are omitted.
      const rank = mentions(number) ? ([p.city, p.locality, p.district].some(mentions) ? 4 : 2) + Number(mentions(p.street)) : 0;
      rows.push({ hit, rank });
      continue;
    }
    if (typeof p.name !== "string" || !p.name.trim() || (p.osm_key && p.osm_key !== "place" && !KIND_LABEL[String(p.osm_value)])) continue;
    const where = [p.county, p.state, p.country].filter((v): v is string => typeof v === "string" && v !== p.name).join(", ");
    const hit: PlaceHit = { name: p.name, kind: KIND_LABEL[String(p.osm_value)] ?? "", where, lng: c[0], lat: c[1] };
    const e = p.extent; // Photon order: west, north, east, south
    if (Array.isArray(e) && e.length === 4 && e.every((v) => typeof v === "number")) {
      hit.bbox = [Math.min(e[0], e[2]), Math.min(e[1], e[3]), Math.max(e[0], e[2]), Math.max(e[1], e[3])];
    }
    rows.push({ hit, rank: term === ` ${normalize(p.name)} ` ? 6 : 0 });
  }
  return rows.sort((a, b) => b.rank - a.rank).map(({ hit }) => hit);
}

export async function searchPlaces(q: string, near?: { lng: number; lat: number }, signal?: AbortSignal): Promise<PlaceHit[]> {
  const deadline = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
  const r = await fetch(searchUrl(q, near, addressQuery(q) ? 16 : HIT_LIMIT), { signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
  if (!r.ok) throw new Error(`photon ${r.status}`);
  return parseSearch(await r.json(), q).slice(0, HIT_LIMIT);
}
