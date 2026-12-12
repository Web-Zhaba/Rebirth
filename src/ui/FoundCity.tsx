import { useEffect, useRef, useState } from "preact/hooks";
import { FOUND_MPP } from "../view/scale";
import type { View, ViewMarker, ViewPointer } from "../view/view";
import { found as foundCity, foundFailed, foundPending } from "../simClient";
import { sampleSite } from "../world/site";
import { landAt, nearRiver, type Land } from "../world/landcover";
import { terrainAt } from "../world/terrain";
import { biomeAtLocation } from "../world/biomeMap";
import type { Biome, Moisture, Warmth } from "../world/biomeCatalog";
import type { Site } from "../sim/types";
import { Button } from "./kit";
import { canFoundOn, siteNotes, suggestNames } from "./foundModel";
import { FoundingOnboarding } from "./OnboardingGuide";
import { PlaceSearch } from "./PlaceSearch";
import "./journal.css";
import { SEMANTIC_IDS } from "./semanticIds";
import { L } from "../i18n";

interface Point {
  lat: number;
  lng: number;
}

interface Info {
  biome: Biome | null;
  land: Land;
  site: Site;
  elevation: number | null;
  slope: number | null;
  river: boolean;
}

const LAND_RU: Record<Land, string> = {
  water: L("вода", "water"),
  forest: L("лес", "forest"),
  meadow: L("луг", "meadow"),
  wetland: L("болото", "marsh"),
  sand: L("песок", "sand"),
  rock: L("скалы", "rock"),
  ice: L("лёд", "ice"),
};

const SITE_RADIUS = 150; // m around the clicked spot
const WARMTH: Record<Warmth, string> = {
  polar: L("полярный", "polar"), cold: L("холодный", "cold"), cool: L("прохладный", "cool"),
  mild: L("умеренный", "mild"), warm: L("тёплый", "warm"), hot: L("жаркий", "hot"),
};
const MOISTURE: Record<Moisture, string> = {
  arid: L("засушливо", "arid"), dry: L("сухо", "dry"), seasonal: L("сезонные дожди", "seasonal rainfall"),
  moist: L("умеренно влажно", "moderately moist"), wet: L("влажно", "wet"), flooded: L("частые затопления", "flood-prone"),
};
const M_PER_DEG = 111320;
const pct = (v: number) => `${Math.round(v * 100)}%`;

// Land around a spot: the sampler turns local metre offsets into lng/lat.
async function survey({ lat, lng }: Point): Promise<Info> {
  const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
  const sampler = (x: number, y: number) => landAt(lng + x / kx, lat + y / M_PER_DEG);
  const [land, t, river, site, biome] = await Promise.all([
    landAt(lng, lat),
    terrainAt(lng, lat).catch(() => null),
    nearRiver(lng, lat),
    sampleSite(0, 0, SITE_RADIUS, sampler),
    biomeAtLocation(lng, lat).catch(() => null),
  ]);
  return { land, site, elevation: t?.elevation ?? null, slope: t?.slope ?? null, river, biome };
}

export function FoundCity({ view }: { view: View }) {
  const [point, setPoint] = useState<Point | null>(null);
  const [surveyed, setSurveyed] = useState<{ point: Point; info: Info | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const marker = useRef<ViewMarker | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onClick = (e: ViewPointer) => {
      if (foundPending.peek()) return;
      if (view.isWaterAt(e.point)) {
        setPoint(null);
        marker.current?.remove();
        marker.current = null;
        setMsg(L("Здесь вода — выберите сушу", "This is water — pick dry land"));
        return;
      }
      setMsg("");
      const [lng, lat] = e.lngLat;
      if (marker.current) marker.current.setLngLat(e.lngLat);
      else marker.current = view.addMarker({ color: "#c07a22" }, e.lngLat);
      view.flyTo({ center: e.lngLat, mpp: FOUND_MPP });
      setPoint({ lat, lng });
    };
    const off = view.on("click", onClick);
    return () => {
      off();
      marker.current?.remove();
      marker.current = null;
    };
  }, [view]);

  // Survey the land under the marker; a newer click drops the older answer.
  useEffect(() => {
    if (!point) return;
    let stale = false;
    survey(point).then(
      (info) => !stale && setSurveyed({ point, info }),
      () => !stale && setSurveyed({ point, info: null }),
    );
    return () => {
      stale = true;
    };
  }, [point, attempt]);

  const hasPoint = point !== null;
  useEffect(() => {
    if (hasPoint) input.current?.focus();
  }, [hasPoint]);

  const trimmed = name.trim();
  const result = surveyed?.point === point ? surveyed : null;
  const info = result?.info ?? null;
  const pending = foundPending.value;
  const valid = canFoundOn(trimmed, info?.land ?? null);
  const names = point ? suggestNames(point.lat, point.lng) : [];
  const notes = info ? siteNotes(info.site, info.slope, info.river) : [];

  const found = () => {
    if (!point || !info || !valid || pending) return;
    foundCity({ name: trimmed, lat: point.lat, lng: point.lng, foundedAt: Date.now() }, info.elevation ?? 0);
  };

  return (
    <>
      <div class="found-vignette" aria-hidden="true" />
      <div class="logo-mark found-mark" role="img" aria-label="Rebirth" />
      <PlaceSearch view={view} />
      <div class="found-task" role="status" aria-live="polite">
        {msg || L("Выберите место для нового поселения", "Choose a site for the new settlement")}
      </div>
      <FoundingOnboarding hasPoint={hasPoint} />
      {point && (
        <section class="found" aria-labelledby={SEMANTIC_IDS.foundCityTitle}>
          <div class="found-sheet">
            <div class="found-seal" aria-hidden="true">
              {L("ЗЕМЛЯ", "LAND")}
            </div>
            <form
              class="found-form"
              onSubmit={(e) => {
                e.preventDefault();
                found();
              }}
            >
              <h2 id={SEMANTIC_IDS.foundCityTitle}>{L("Основать поселение", "Found a settlement")}</h2>
              <div class="coords">
                {point.lat.toFixed(4)}, {point.lng.toFixed(4)}
              </div>
              <div class="found-rule" aria-hidden="true" />
              <div class="found-land" aria-live="polite">
                {result && !info && (
                  <div class="found-note">
                    <p>{L("Не удалось осмотреть землю.", "Could not survey the land.")}</p>
                    <Button onClick={() => { setSurveyed(null); setAttempt((n) => n + 1); }}>{L("Повторить", "Retry")}</Button>
                  </div>
                )}
                {!result && <div class="found-note">{L("Осматриваем землю…", "Surveying the land…")}</div>}
                {info?.land === "water" && <div class="found-note">{L("Здесь вода — выберите сушу", "This is water — pick dry land")}</div>}
                {info && (
                  <>
                    <dl class="found-facts">
                      {info.biome && info.land !== "water" && <>
                        <dt>{L("Биом", "Biome")}</dt>
                        <dd>{L(...info.biome.name)}</dd>
                        <dt>{L("Климат", "Climate")}</dt>
                        <dd>{WARMTH[info.biome.warmth]} · {MOISTURE[info.biome.moisture]}</dd>
                      </>}
                      <dt>{L("Под лагерем", "Under the camp")}</dt>
                      <dd>{LAND_RU[info.land]}</dd>
                      <dt>{L("Высота", "Elevation")}</dt>
                      <dd>{info.elevation === null ? "—" : `${Math.round(info.elevation)} ${L("м", "m")}`}</dd>
                      <dt>{L("Уклон", "Slope")}</dt>
                      <dd>{info.slope === null ? "—" : `${Math.round(info.slope)}°`}</dd>
                      <dt>{L("Лес вокруг", "Forest around")}</dt>
                      <dd>{pct(info.site.forest)}</dd>
                      <dt>{L("Вода вокруг", "Water around")}</dt>
                      <dd>{pct(info.site.water)}</dd>
                      <dt>{L("Камень, песок", "Stone, sand")}</dt>
                      <dd>{pct(info.site.rock)}</dd>
                    </dl>
                    {notes.length > 0 && (
                      <ul class="found-notes">
                        {notes.map((n) => (
                          <li key={n}>{n}</li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
              <div class="found-names" role="group" aria-label={L("Подходящие названия", "Suggested names")}>
                {names.map((n) => (
                  <button
                    key={n}
                    type="button"
                    class="chip-btn"
                    aria-pressed={trimmed === n}
                    onClick={() => {
                      setName(n);
                      input.current?.focus();
                    }}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <input
                ref={input}
                type="text"
                maxLength={40}
                aria-label={L("Название поселения", "Settlement name")}
                placeholder={L("Название поселения", "Settlement name")}
                value={name}
                onInput={(e) => setName((e.target as HTMLInputElement).value)}
              />
              {foundFailed.value && <p role="alert">{L("Не удалось основать поселение. Повторите попытку.", "Could not found the settlement. Try again.")}</p>}
              <Button type="submit" variant="primary" disabled={!valid || pending}>
                {pending ? L("Основываем…", "Founding…") : L("Основать", "Found")}
              </Button>
            </form>
          </div>
        </section>
      )}
    </>
  );
}
