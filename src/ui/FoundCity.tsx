import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { L } from "../i18n";
import { ARRIVAL_DURATION_MS } from "../map/foundingAnim";
import { prefersReducedMotion } from "../map/motion";
import { ARCH_STYLE_IDS, ARCH_STYLE_META, CLIMATE_NAMES, cultureSummary, type ArchStyle } from "../sim/cultureCatalog";
import { DEFAULT_FLAG, type FlagDesign } from "../sim/heraldry";
import { resolveStarterStyle } from "../sim/starterSettlement";
import type { Site } from "../sim/types";
import { CANON_VERSION, STARTING_FUND_MINOR } from "../sim/worldTypes";
import { city, found as foundCity, foundFailed, foundPending } from "../simClient";
import {
  clearFoundingStaging,
  finishFoundingArrival,
  foundingCue,
  foundingHandoffPending,
  hitFoundingFlag,
  retractFoundingStaging,
  startFoundingStaging,
  updateFoundingFlag,
  updateFoundingStyle,
  updateFoundingSurvey,
} from "../view/foundingScene";
import { plazaFlight, plazaGoal, surveyFlight } from "../view/foundingFlight";
import { FOUND_MPP } from "../view/scale";
import type { View, ViewMarker, ViewPointer } from "../view/view";
import { biomeByKey, type Biome, type BiomeKey, type Moisture, type Warmth } from "../world/biomeCatalog";
import { biomeAtLocation } from "../world/biomeMap";
import { landAt, nearRiver, type Land } from "../world/landcover";
import { sampleSite } from "../world/site";
import { terrainAt } from "../world/terrain";
import { FoundFlagEditor } from "./FoundFlagEditor";
import {
  canFoundOn,
  defaultCultureFor,
  foundBlockReason,
  siteNotes,
  stepCultureId,
  suggestNames,
} from "./foundModel";
import { Icon } from "./Icon";
import { Button, IconButton } from "./kit";
import { FoundingOnboarding } from "./OnboardingGuide";
import { PlaceSearch } from "./PlaceSearch";
import { resourcePort } from "./resourcePort";
import { useAction, useRead } from "./resourceRead";
import { money, reason, unavailable } from "./resourceText";
import { SEMANTIC_IDS } from "./semanticIds";
import { play } from "./sound";
import "./journal.css";
import "./resourceExperience.css";
import "./independentStart.css";
import "./founding.css";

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

type Stage = "browse" | "pin" | "staging";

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
  polar: L("полярный", "polar"),
  cold: L("холодный", "cold"),
  cool: L("прохладный", "cool"),
  mild: L("умеренный", "mild"),
  warm: L("тёплый", "warm"),
  hot: L("жаркий", "hot"),
};
const MOISTURE: Record<Moisture, string> = {
  arid: L("засушливо", "arid"),
  dry: L("сухо", "dry"),
  seasonal: L("сезонные дожди", "seasonal rainfall"),
  moist: L("умеренно влажно", "moderately moist"),
  wet: L("влажно", "wet"),
  flooded: L("частые затопления", "flood-prone"),
};
const M_PER_DEG = 111320;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const asBiomeKey = (b: Biome | null | undefined): BiomeKey | undefined =>
  b && biomeByKey.has(b.key as BiomeKey) ? (b.key as BiomeKey) : undefined;

function StyleGlyph({ arch, roof, wall, accent }: { arch: ArchStyle; roof: string; wall: string; accent: string }) {
  const stroke = "rgba(18, 22, 17, 0.85)";
  return (
    <svg class="found-style-glyph" viewBox="0 0 28 22" width="28" height="22" aria-hidden="true">
      {arch === "russian" && (
        <>
          <rect x="6" y="16.5" width="16" height="3.5" fill={accent} stroke={stroke} strokeWidth="0.9" />
          <rect x="6" y="10.5" width="16" height="6" fill={wall} stroke={stroke} strokeWidth="1" />
          <line x1="6" y1="13.5" x2="22" y2="13.5" stroke={stroke} strokeWidth="0.45" strokeOpacity="0.45" />
          <polygon points="3,11.5 5.5,9.5 14,2.5 22.5,9.5 25,11.5" fill={roof} stroke={stroke} strokeWidth="1" strokeLinejoin="round" />
          <line x1="14" y1="1.2" x2="14" y2="3" stroke={wall} strokeWidth="1.1" />
          <rect x="12" y="13.5" width="4" height="6.5" fill="#463a2f" stroke={stroke} strokeWidth="0.7" />
          <rect x="8" y="12.2" width="2.4" height="2.4" fill="#322a22" stroke={accent} strokeWidth="0.6" />
          <rect x="17.6" y="12.2" width="2.4" height="2.4" fill="#322a22" stroke={accent} strokeWidth="0.6" />
        </>
      )}
      {arch === "nordic" && (
        <>
          <rect x="6" y="12" width="16" height="8" fill={wall} stroke={stroke} strokeWidth="1" />
          <polygon points="3,13 14,3 25,13" fill={roof} stroke={stroke} strokeWidth="1" />
          <rect x="18" y="4" width="3" height="5" fill={accent} stroke={stroke} strokeWidth="0.8" />
          <line x1="12" y1="2" x2="16" y2="5" stroke={accent} strokeWidth="1.2" />
          <line x1="16" y1="2" x2="12" y2="5" stroke={accent} strokeWidth="1.2" />
          <rect x="10" y="15" width="8" height="5" fill={accent} stroke={stroke} strokeWidth="0.8" />
        </>
      )}
      {arch === "timberframe" && (
        <>
          <rect x="7" y="14" width="14" height="6" fill={wall} stroke={stroke} strokeWidth="1" />
          <rect x="5" y="9" width="18" height="6" fill={wall} stroke={stroke} strokeWidth="1" />
          <polygon points="4,9 8,3 20,3 24,9" fill={roof} stroke={stroke} strokeWidth="1" />
          <line x1="5" y1="12" x2="23" y2="12" stroke={accent} strokeWidth="1" />
          <line x1="10" y1="9" x2="10" y2="15" stroke={accent} strokeWidth="1" />
          <line x1="18" y1="9" x2="18" y2="15" stroke={accent} strokeWidth="1" />
          <polygon points="11,9 14,4 17,9" fill={wall} stroke={stroke} strokeWidth="0.8" />
        </>
      )}
      {arch === "pagoda" && (
        <>
          <rect x="4" y="18" width="20" height="2" fill={accent} stroke={stroke} strokeWidth="0.8" />
          <rect x="7" y="12" width="14" height="6" fill={wall} stroke={stroke} strokeWidth="1" />
          <path d="M1,12 Q8,10 14,4 Q20,10 27,12 L24,13 L4,13 Z" fill={roof} stroke={stroke} strokeWidth="0.9" />
          <line x1="9" y1="4" x2="19" y2="4" stroke={accent} strokeWidth="1.3" />
          <line x1="5" y1="12" x2="5" y2="18" stroke={accent} strokeWidth="1" />
          <line x1="23" y1="12" x2="23" y2="18" stroke={accent} strokeWidth="1" />
        </>
      )}
      {arch === "stilt" && (
        <>
          <line x1="7" y1="15" x2="7" y2="21" stroke={accent} strokeWidth="1.3" />
          <line x1="21" y1="15" x2="21" y2="21" stroke={accent} strokeWidth="1.3" />
          <line x1="7" y1="20" x2="14" y2="15" stroke={accent} strokeWidth="0.8" />
          <line x1="14" y1="20" x2="21" y2="15" stroke={accent} strokeWidth="0.8" />
          <rect x="6" y="10" width="16" height="5" fill={wall} stroke={stroke} strokeWidth="1" />
          <path d="M2,11 Q14,8 26,11 L24,4 Q14,6 4,4 Z" fill={roof} stroke={stroke} strokeWidth="0.9" />
        </>
      )}
      {arch === "courtyard" && (
        <>
          <rect x="19" y="3" width="5" height="9" fill={wall} stroke={stroke} strokeWidth="0.9" />
          <line x1="21.5" y1="5" x2="21.5" y2="9" stroke={accent} strokeWidth="1.2" />
          <rect x="4" y="10" width="20" height="10" fill={wall} stroke={stroke} strokeWidth="1" />
          <rect x="4" y="8" width="4" height="2" fill={wall} stroke={stroke} strokeWidth="0.8" />
          <rect x="10" y="8" width="4" height="2" fill={wall} stroke={stroke} strokeWidth="0.8" />
          <path d="M6,20 L6,15 Q8,13 10,15 L10,20 Z M12,20 L12,15 Q14,13 16,15 L16,20 Z M18,20 L18,15 Q20,13 22,15 L22,20 Z" fill={accent} />
        </>
      )}
      {arch === "sahel" && (
        <>
          <rect x="5" y="10" width="18" height="10" fill={wall} stroke={stroke} strokeWidth="1" />
          <polygon points="4,10 6,3 8,10" fill={roof} stroke={stroke} strokeWidth="0.8" />
          <polygon points="12,10 14,2 16,10" fill={roof} stroke={stroke} strokeWidth="0.8" />
          <polygon points="20,10 22,3 24,10" fill={roof} stroke={stroke} strokeWidth="0.8" />
          <line x1="4" y1="13" x2="24" y2="13" stroke={accent} strokeWidth="1.1" strokeDasharray="1.5 2.5" />
          <line x1="4" y1="16" x2="24" y2="16" stroke={accent} strokeWidth="1.1" strokeDasharray="1.5 2.5" />
        </>
      )}
      {arch === "rondavel" && (
        <>
          <rect x="6" y="12" width="16" height="8" rx="1" fill={wall} stroke={stroke} strokeWidth="1" />
          <rect x="6" y="17" width="16" height="3" fill={accent} />
          <path d="M2,13 Q14,1 26,13 Z" fill={roof} stroke={stroke} strokeWidth="1" />
          <line x1="14" y1="1" x2="14" y2="4" stroke={accent} strokeWidth="1.2" />
          <line x1="4" y1="13" x2="4" y2="20" stroke={accent} strokeWidth="1" />
          <line x1="24" y1="13" x2="24" y2="20" stroke={accent} strokeWidth="1" />
        </>
      )}
      {arch === "terrace" && (
        <>
          <rect x="2" y="17" width="24" height="3" fill={accent} stroke={stroke} strokeWidth="0.9" />
          <rect x="4" y="14" width="20" height="3" fill={wall} stroke={stroke} strokeWidth="0.9" />
          <rect x="6" y="8" width="16" height="6" fill={wall} stroke={stroke} strokeWidth="0.9" />
          <polygon points="4,9 14,5 24,9" fill={roof} stroke={stroke} strokeWidth="0.9" />
          <rect x="10" y="3" width="8" height="3" fill={wall} stroke={stroke} strokeWidth="0.8" />
        </>
      )}
    </svg>
  );
}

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
  const [stage, setStage] = useState<Stage>("browse");
  const [point, setPoint] = useState<Point | null>(null);
  const [surveyed, setSurveyed] = useState<{ point: Point; info: Info | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const port = resourcePort.value;
  const [culture, setCulture] = useState<string>(ARCH_STYLE_IDS[0]);
  const [culturePickedByUser, setCulturePickedByUser] = useState(false);
  const [flag, setFlag] = useState<FlagDesign>(DEFAULT_FLAG);
  const [flagOpen, setFlagOpen] = useState(false);
  const arriving = stage === "staging" && foundingCue.value !== "ready";
  const [surveyOpen, setSurveyOpen] = useState(false);

  const [latText, setLatText] = useState("");
  const [lngText, setLngText] = useState("");
  const coord = (v: string) => (/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(v.trim()) ? Number(v.trim().replace(",", ".")) : NaN);
  const xy: [number, number] = [coord(lngText), coord(latText)];
  const validXY = Math.abs(xy[0]) <= 180 && Math.abs(xy[1]) <= 90;

  const archive = useAction();
  const charter = useAction();
  const nonce = useRef({ key: "", value: "" });
  const foundLock = useRef(false);
  const [name, setName] = useState("");
  const [signed, setSigned] = useState(false);
  const [msg, setMsg] = useState("");

  const marker = useRef<ViewMarker | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const styleStrip = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage>(stage);
  const pointRef = useRef<Point | null>(point);
  const flagOpenRef = useRef<boolean>(flagOpen);
  stageRef.current = stage;
  pointRef.current = point;
  flagOpenRef.current = flagOpen;

  // Site eligibility depends on coordinates (all styles are valid on any buildable site),
  // so key preview by coordinates only — switching architectural styles never flickers the Found button.
  const pre = useRead(
    port && point ? JSON.stringify([point.lng, point.lat]) : "",
    () => port!.preview(ARCH_STYLE_IDS[0], [point!.lng, point!.lat]),
  );

  const landed = stage === "staging" && foundingCue.value !== "approach";
  useEffect(() => {
    if (landed) play("flagDrop");
  }, [landed]);

  const setPinMarker = (at: [number, number] | null) => {
    if (!at) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (marker.current) marker.current.setLngLat(at);
    else marker.current = view.addMarker({ color: "#c07a22" }, at);
  };

  function pickExact(at: [number, number]) {
    if (foundLock.current || foundPending.peek()) return;
    setMsg("");
    setSurveyOpen(false);
    setFlagOpen(false);
    clearFoundingStaging();
    setPinMarker(at);
    const curMpp = view.metersPerPixel();
    const mpp = Math.min(curMpp, FOUND_MPP);
    view.flyTo({ center: at, mpp, pitch: 31, heading: curMpp > FOUND_MPP * 8 ? 18 : view.camera().heading },
      surveyFlight(curMpp, mpp));
    setPoint({ lng: at[0], lat: at[1] });
    setStage("pin");
    play("pin");
  }

  // Handle canvas clicks across all three stages cleanly.
  useEffect(() => {
    const onClick = (e: ViewPointer) => {
      if (foundPending.peek() || foundLock.current) return;
      if (stageRef.current === "staging") {
        if (foundingCue.peek() !== "ready") return;
        const p = pointRef.current;
        if (p && hitFoundingFlag(view, [p.lng, p.lat], e.point)) {
          setFlagOpen((was) => !was);
          play("click");
        } else if (flagOpenRef.current) {
          setFlagOpen(false);
        }
        return;
      }
      if (view.isWaterAt(e.point) && !resourcePort.peek()) {
        setPoint(null);
        setStage("browse");
        setPinMarker(null);
        setMsg(L("Здесь вода — выберите сушу", "This is water — pick dry land"));
        return;
      }
      pickExact(e.lngLat);
    };
    const off = view.on("click", onClick);
    return () => {
      off();
      marker.current?.remove();
      marker.current = null;
      if (!foundingHandoffPending.peek()) clearFoundingStaging();
    };
  }, [view, port]);

  // Survey the land under the picked spot; a newer click drops the older answer.
  useEffect(() => {
    if (!point) return;
    let stale = false;
    survey(point).then(
      (info) => {
        if (stale) return;
        setSurveyed({ point, info });
        if (!culturePickedByUser) {
          setCulture(defaultCultureFor(point.lat, point.lng, info.biome));
        }
        updateFoundingSurvey(asBiomeKey(info.biome), info.elevation ?? undefined);
      },
      () => {
        if (!stale) setSurveyed({ point, info: null });
      },
    );
    return () => {
      stale = true;
    };
  }, [point, attempt]);

  const result = surveyed?.point === point ? surveyed : null;
  const info = result?.info ?? null;

  // Enter Stage 3: epic 3D sky-drop flag + road + well + starter houses animation.
  const confirmSpot = () => {
    if (!point || pending) return;
    const chosenCulture = culturePickedByUser ? culture : defaultCultureFor(point.lat, point.lng, info?.biome);
    setCulture(chosenCulture);
    setPinMarker(null);
    setFlagOpen(false);
    setSurveyOpen(false);
    setStage("staging");
    const clock = startFoundingStaging({
      lngLat: [point.lng, point.lat],
      cultureId: chosenCulture,
      biomeKey: asBiomeKey(info?.biome),
      elevationM: info?.elevation ?? undefined,
      flag,
    });
    if (prefersReducedMotion()) finishFoundingArrival();
    view.flyTo(plazaGoal([point.lng, point.lat], view.size()), {
      duration: ARRIVAL_DURATION_MS, profile: plazaFlight, elapsed: clock.elapsed,
    });
  };

  const skipArrival = () => {
    if (!point) return;
    finishFoundingArrival();
    view.jumpTo(plazaGoal([point.lng, point.lat], view.size()));
  };

  // Cancel Stage 3 smoothly back to Stage 2 so the player can reposition or pick another spot.
  const cancelStaging = (keepCamera = false) => {
    if (pending) return;
    setFlagOpen(false);
    retractFoundingStaging();
    if (point) {
      setPinMarker([point.lng, point.lat]);
      if (!keepCamera) {
        view.flyTo({ center: [point.lng, point.lat], mpp: FOUND_MPP, pitch: 26, heading: 0 }, { duration: 860 });
      }
      setStage("pin");
    } else {
      setStage("browse");
    }
    play("unpin");
  };

  const resetPin = () => {
    if (pending) return;
    setPinMarker(null);
    clearFoundingStaging();
    setPoint(null);
    setStage("browse");
    setSurveyOpen(false);
    setFlagOpen(false);
    view.flyTo({ pitch: 0, heading: 0 }, { duration: 600 });
  };

  // Accept Escape as soon as the first frame of the approach is visible.
  useLayoutEffect(() => {
    if (stage !== "staging") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || city.peek()) return;
      const active = document.activeElement;
      if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
      if (flagOpenRef.current) {
        e.preventDefault();
        setFlagOpen(false);
      } else {
        e.preventDefault();
        cancelStaging();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage, point]);

  const selectCulture = (nextId: string) => {
    if (pending || nextId === culture) return;
    setCulture(nextId);
    setCulturePickedByUser(true);
    updateFoundingStyle(nextId);
    play("rebuild");
    // Keep the chosen tile smoothly visible in the horizontal strip.
    requestAnimationFrame(() => {
      const btn = styleStrip.current?.querySelector<HTMLElement>(`[data-culture="${nextId}"]`);
      btn?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", inline: "center", block: "nearest" });
    });
  };

  const handleFlagChange = (nextFlag: FlagDesign) => {
    setFlag(nextFlag);
    updateFoundingFlag(nextFlag);
  };

  const trimmed = name.trim();
  const choice = cultureSummary(culture, point ? [point.lng, point.lat] : undefined);
  const adapted = point ? resolveStarterStyle(culture, "dwelling", [point.lng, point.lat], asBiomeKey(info?.biome), info?.elevation ?? undefined) : null;
  const pending = foundPending.value || charter.busy || archive.busy || signed;
  const siteBlockedByWater = info?.land === "water";
  const deniedMessage = port && pre.value && !pre.value.allowed ? reason(pre.value.reason) : null;
  const checkingSite = !!port && !!point && !pre.value && !pre.failed;
  const canConfirmSpot = !!point && !siteBlockedByWater && !pending && (port ? !!pre.value?.allowed : info !== null);
  const valid = port
    ? !!trimmed && !siteBlockedByWater && !!pre.value?.allowed && !!choice
    : canFoundOn(trimmed, info?.land ?? null);
  const blockMsg = foundBlockReason({
    hasName: !!trimmed,
    hasStyle: !!choice,
    isWater: siteBlockedByWater,
    checkingSite,
    deniedMessage,
    failedCheck: !!port && pre.failed,
  });

  const names = point ? suggestNames(point.lat, point.lng) : [];
  const notes = info ? siteNotes(info.site, info.slope, info.river) : [];
  const activeArch = choice ? ARCH_STYLE_META[choice.token.arch] : null;
  const cultureIdx = Math.max(0, ARCH_STYLE_IDS.indexOf(culture));

  const found = () => {
    if (!point || !valid || pending) return;
    foundingHandoffPending.value = true;
    if (port) {
      if (!pre.value?.allowed || !choice || foundLock.current) {
        foundingHandoffPending.value = false;
        return;
      }
      const key = JSON.stringify([culture, point.lng, point.lat, trimmed, flag]);
      if (nonce.current.key !== key) nonce.current = { key, value: crypto.randomUUID() };
      foundLock.current = true;
      let succeeded = false;
      void charter
        .run(
          () =>
            port.found({
              name: trimmed,
              cultureId: culture,
              canonVersion: CANON_VERSION,
              lngLat: [point.lng, point.lat],
              clientNonce: nonce.current.value,
              flag,
              starter: true,
            }),
          () => {
            succeeded = true;
            setSigned(true);
            play("proclaim");
          },
        )
        .finally(() => {
          if (!succeeded) foundingHandoffPending.value = false;
          foundLock.current = false;
        });
      return;
    }
    if (!info) {
      foundingHandoffPending.value = false;
      return;
    }
    play("proclaim");
    foundCity(
      { name: trimmed, flag, lat: point.lat, lng: point.lng, foundedAt: Date.now() },
      info.elevation ?? 0,
      { starter: true, cultureId: culture },
    );
  };

  const hasWarning = siteBlockedByWater || !!deniedMessage || pre.failed || (notes.length > 0 && stage !== "browse");

  return (
    <>
      <div class={arriving ? "found-vignette is-arriving" : "found-vignette"} aria-hidden="true" />
      {arriving && (
        <button type="button" class="found-skip" onClick={skipArrival}>
          {L("Пропустить", "Skip")} <Icon name="arrowRight" size={15} />
        </button>
      )}
      {stage === "browse" && <div class="logo-mark found-mark" role="img" aria-label="Rebirth" />}
      <PlaceSearch
        view={view}
        onNavigate={() => {
          if (stageRef.current === "staging") cancelStaging(true);
        }}
      />
      {stage === "browse" && (
        <div class="found-task" role="status" aria-live="polite">
          {msg || L("Выберите место на карте для нового поселения", "Choose a spot on the map for the new settlement")}
        </div>
      )}

      {port && stage === "browse" && (
        <section class="independent-start panel" aria-label={L("Начало игры", "Start game")}>
          <details>
            <summary>{L("Указать координаты", "Enter coordinates")}</summary>
            <div class="rv-controls">
              <label>
                {L("Широта", "Latitude")}
                <input type="text" inputMode="decimal" value={latText} onInput={(e) => setLatText(e.currentTarget.value)} />
              </label>
              <label>
                {L("Долгота", "Longitude")}
                <input type="text" inputMode="decimal" value={lngText} onInput={(e) => setLngText(e.currentTarget.value)} />
              </label>
              <Button disabled={!validXY} onClick={() => pickExact(xy)}>
                {L("Проверить участок", "Check site")}
              </Button>
            </div>
          </details>
          {port.legacyArchive && (
            <div class="independent-archive">
              <p>
                {L(
                  "Предыдущее сохранение останется неизменным. В копии V5 города, товары и деньги сохраняются, но державы и договоры исчезнут.",
                  "Your earlier save stays unchanged. A V5 copy keeps towns, goods and money, but removes realms and treaties.",
                )}
              </p>
              {port.continueArchive && (
                <Button disabled={archive.busy} onClick={() => void archive.run(() => port.continueArchive!())}>
                  {L("Продолжить копию V5", "Continue V5 copy")}
                </Button>
              )}
              <Button onClick={() => void port.legacyArchive!().catch(() => setMsg(unavailable()))}>
                {L("Скачать старое сохранение", "Download old save")}
              </Button>
              {archive.message && <p role="alert">{archive.message}</p>}
            </div>
          )}
        </section>
      )}

      <FoundingOnboarding hasPoint={point !== null} />

      {/* Compact collapsible corner land-survey tag (visible in pin & staging, keeps 3D scene open) */}
      {point && !arriving && (
        <aside class="found-survey" aria-label={L("Сводка об участке", "Site survey")}>
          <button
            type="button"
            class={hasWarning ? "found-survey-toggle is-warn" : "found-survey-toggle"}
            aria-expanded={surveyOpen}
            onClick={() => setSurveyOpen((v) => !v)}
          >
            <span class="found-survey-bead" aria-hidden="true" />
            <span class="found-survey-coords">
              {point.lat.toFixed(3)}, {point.lng.toFixed(3)}
            </span>
            <span class="found-survey-biome">
              {info?.biome && info.land !== "water"
                ? L(...info.biome.name)
                : info
                  ? LAND_RU[info.land]
                  : L("Осмотр…", "Surveying…")}
            </span>
            <Icon name={surveyOpen ? "caretUp" : "caretDown"} size={12} />
          </button>

          {surveyOpen && (
            <div class="found-survey-sheet" aria-live="polite">
              {(siteBlockedByWater || deniedMessage) && (
                <p class="found-survey-alert" role="status">
                  {deniedMessage || L("Здесь вода — выберите сушу", "This is water — pick dry land")}
                </p>
              )}
              {port && pre.failed && (
                <div class="found-survey-alert">
                  {unavailable()}{" "}
                  <Button onClick={pre.reload}>{L("Повторить", "Retry")}</Button>
                </div>
              )}
              {port && (
                <p class="found-survey-meta">
                  {L("Начальные средства", "Starting funds")}: {money(STARTING_FUND_MINOR)}.{" "}
                  {pre.value?.allowed &&
                    (pre.value.accessibility === "remote"
                      ? L("Удалённый участок: торговый путь не гарантирован.", "Remote site: a trade route is not guaranteed.")
                      : L("Соседнее поселение в пределах досягаемости.", "A neighbouring settlement is within reach."))}
                </p>
              )}
              {result && !info && (
                <div class="found-note">
                  <p>
                    {port
                      ? L("Подробности ландшафта недоступны. Перед основанием игра отдельно проверит участок.", "Local terrain details are unavailable. The game will verify the site before founding.")
                      : L("Не удалось осмотреть землю.", "Could not survey the land.")}
                  </p>
                  <Button
                    class="found-survey-retry"
                    onClick={() => {
                      setSurveyed(null);
                      setAttempt((n) => n + 1);
                    }}
                  >
                    {L("Повторить", "Retry")}
                  </Button>
                </div>
              )}
              {!result && <div class="found-note">{L("Осматриваем землю…", "Surveying the land…")}</div>}
              {info && (
                <>
                  <dl class="found-facts">
                    {info.biome && info.land !== "water" && (
                      <>
                        <dt>{L("Биом", "Biome")}</dt>
                        <dd>{L(...info.biome.name)}</dd>
                        <dt>{L("Климат", "Climate")}</dt>
                        <dd>
                          {WARMTH[info.biome.warmth]} · {MOISTURE[info.biome.moisture]}
                        </dd>
                      </>
                    )}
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
          )}
        </aside>
      )}

      {/* Stage 2: Site confirmation plate (click map to reposition, or confirm to launch 3D staging) */}
      {stage === "pin" && point && (
        <section class="found-pin-bar" aria-labelledby={SEMANTIC_IDS.foundCityTitle}>
          <div class="found-pin-plate">
            <div class="found-pin-info">
              <h2 class="found-pin-title" id={SEMANTIC_IDS.foundCityTitle}>
                {info?.biome && info.land !== "water"
                  ? L(...info.biome.name)
                  : L("Выбранная точка", "Selected site")}
              </h2>
              {siteBlockedByWater || deniedMessage ? (
                <p class="found-pin-sub is-bad" role="status">
                  {deniedMessage || L("Здесь вода — выберите сушу", "This is water — pick dry land")}
                </p>
              ) : pre.failed ? (
                <p class="found-pin-sub is-bad" role="status">
                  {unavailable()}
                </p>
              ) : checkingSite || !result ? (
                <p class="found-pin-sub">{L("Проверяем землю и участок…", "Checking ground and site…")}</p>
              ) : (
                <p class="found-pin-sub">
                  {LAND_RU[info!.land]}
                  {info?.elevation !== null && info ? ` · ${Math.round(info.elevation)} ${L("м", "m")}` : ""}
                  {info?.slope !== null && info ? ` · ${Math.round(info.slope)}°` : ""}
                  {notes[0] ? ` · ${notes[0]}` : ""}
                </p>
              )}
              <p class="found-pin-hint">
                {L("Нажмите в другое место на карте, чтобы сдвинуть точку", "Click elsewhere on the map to move the pin")}
              </p>
            </div>
            <div class="found-pin-actions">
              {port && (pre.failed || (pre.value && !pre.value.allowed && pre.value.reason === "unverified-site")) && (
                <Button onClick={pre.reload}>{L("Повторить", "Retry")}</Button>
              )}
              <IconButton icon="close" label={L("Снять точку", "Clear site")} onClick={resetPin} />
              <button
                type="button"
                class="found-pin-go"
                disabled={!canConfirmSpot}
                onClick={confirmSpot}
              >
                {L("Выбрать это место", "Choose this site")}
                <Icon name="arrowRight" size={16} />
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Stage 3: Diegetic in-world flag customizer + bottom architectural style & city name dock */}
      {stage === "staging" && point && !arriving && (
        <>
          <FoundFlagEditor
            view={view}
            lngLat={[point.lng, point.lat]}
            flag={flag}
            open={flagOpen}
            ready
            disabled={pending}
            onToggle={setFlagOpen}
            onChange={handleFlagChange}
          />

          <section class="found-dock" aria-labelledby={SEMANTIC_IDS.foundCityTitle}>
            <div class="found-style-slab">
              <div class="found-style-head">
                <span class="found-style-label" id={SEMANTIC_IDS.foundCityTitle}>
                  {L("Архитектурный стиль", "Architectural style")}
                </span>
                {activeArch && <span class="found-style-active">{L(...activeArch.name)}</span>}
                {activeArch && (
                  <span class="found-style-adapt">
                    {L(...activeArch.summary)}
                    {adapted ? ` · ${L(...CLIMATE_NAMES[adapted.climate])}` : ""}
                  </span>
                )}
                <div class="found-style-step">
                  <IconButton
                    icon="caretLeft"
                    label={L("Предыдущий стиль", "Previous style")}
                    disabled={pending}
                    onClick={() => selectCulture(stepCultureId(culture, -1, ARCH_STYLE_IDS))}
                  />
                  <span class="found-style-count" aria-live="off">
                    {cultureIdx + 1} / {ARCH_STYLE_IDS.length}
                  </span>
                  <IconButton
                    icon="caretRight"
                    label={L("Следующий стиль", "Next style")}
                    disabled={pending}
                    onClick={() => selectCulture(stepCultureId(culture, 1, ARCH_STYLE_IDS))}
                  />
                </div>
              </div>
              <div
                ref={styleStrip}
                class="found-style-strip"
                role="group"
                aria-label={L("Переключатель стилей архитектуры", "Architectural style switcher")}
              >
                {ARCH_STYLE_IDS.map((id) => {
                  const s = cultureSummary(id, [point.lng, point.lat]);
                  if (!s) return null;
                  const meta = ARCH_STYLE_META[s.token.arch];
                  const active = id === culture;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-culture={id}
                      class="found-style-tile"
                      aria-pressed={active}
                      title={L(...meta.summary)}
                      disabled={pending}
                      onClick={() => selectCulture(id)}
                    >
                      <StyleGlyph arch={s.token.arch} roof={s.token.roof} wall={s.token.wall} accent={s.token.accent} />
                      <span>{L(...meta.name)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <form
              class="found-name-slab"
              onSubmit={(e) => {
                e.preventDefault();
                found();
              }}
            >
              <div class="found-name-chips" role="group" aria-label={L("Подходящие названия", "Suggested names")}>
                <span class="found-name-chips-cap">{L("Название", "Name")}</span>
                {names.map((n) => (
                  <button
                    key={n}
                    type="button"
                    class="chip-btn"
                    aria-pressed={trimmed === n}
                    disabled={pending}
                    onClick={() => {
                      setName(n);
                      input.current?.focus();
                    }}
                  >
                    {n}
                  </button>
                ))}
              </div>

              <div class="found-name-row">
                <button
                  type="button"
                  class="found-back-btn"
                  disabled={pending}
                  onClick={() => cancelStaging()}
                >
                  <Icon name="arrowLeft" size={15} />
                  {L("Другое место", "Change site")}
                </button>
                <input
                  ref={input}
                  class="found-name-input"
                  type="text"
                  maxLength={40}
                  aria-label={L("Название города", "City name")}
                  placeholder={L("Введите название города", "Enter city name")}
                  disabled={pending}
                  value={name}
                  onInput={(e) => setName((e.target as HTMLInputElement).value)}
                />
                <button
                  type="submit"
                  class="found-submit-btn"
                  disabled={!valid || pending || (!!port && !pre.value?.allowed)}
                >
                  {signed
                    ? L("Основано", "Founded")
                    : pending
                      ? L("Основываем…", "Founding…")
                      : L("Основать", "Found")}
                </button>
              </div>

              {(charter.message || foundFailed.value || (!valid && blockMsg)) && (
                <p
                  class={charter.message || foundFailed.value || siteBlockedByWater || deniedMessage ? "found-dock-status is-error" : "found-dock-status"}
                  role={charter.message || foundFailed.value ? "alert" : "status"}
                >
                  {charter.message
                    || (foundFailed.value && L("Не удалось основать поселение. Повторите попытку.", "Could not found the settlement. Try again."))
                    || blockMsg}
                  {port && pre.failed && (
                    <Button onClick={pre.reload}>{L("Повторить", "Retry")}</Button>
                  )}
                </p>
              )}
            </form>
          </section>
        </>
      )}
    </>
  );
}
