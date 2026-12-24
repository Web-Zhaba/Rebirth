import { useMemo, useState } from "preact/hooks";
import type { View } from "../view/view";
import { atLeastAsClose, CLOSE_UP_MPP } from "../view/scale";
import { selectedSite } from "../map/heritageSpots";
import { ringCentroid } from "../world/oldworld";
import { digLabor } from "../sim/digging";
import type { City } from "../sim/types";
import { LeftPanel } from "./LeftPanel";
import { Toasts } from "./Toasts";
import { TopBar, Warnings } from "./TopBar";
import { MapSearchDialog } from "./MapSearchDialog";
import { BuilderTasks } from "./BuilderTasks";
import { LANDMARK_LABELS } from "./semanticModel";
import { flush, frame, resetFailed, saveFailed, sendCmd, state } from "../simClient";
import { Icon } from "./Icon";
import { L } from "../i18n";
import { hallReady, openTownhall } from "./TownhallPanel";
import { OnboardingGuide } from "./OnboardingGuide";
import { governmentWarning } from "./warningModel";
import { CONDITION_ICON, FIRE_RESPONSE_HINT, FIRE_RESPONSE_LABEL, fireSummary, frontName } from "./weatherModel";
import { openPanel } from "./panels";

function WeatherActions({ view }: { view: View }) {
  const snap = state.value;
  const w = snap?.weather;
  const foundations = snap?.finds.foundations;
  const id = w?.dustOffer?.foundationId;
  const site = useMemo(() => id && foundations?.find((f) => f.id === id && f.ghost), [id, foundations]);
  if (!snap || !w) return null;
  const { front, fire, dustOffer } = w;
  const summary = fire ? fireSummary(w, snap.economy?.fireCrews) : null;
  const automatic = w.fireResponse !== false;
  const noWater = automatic && !!summary?.structures && !summary.carriers;
  const fly = (x: number, y: number) => {
    const fl = frame.peek();
    if (fl) view.flyTo({ center: fl.toLngLat(x, y), mpp: atLeastAsClose(view.metersPerPixel(), CLOSE_UP_MPP) });
  };
  return (
    <>
      {fire && summary ? (
        <div class={summary.structures ? "weather-action is-urgent" : "weather-action"} role={summary.structures ? "alert" : "status"}>
          <button
            type="button" class="warn-chip"
            title={summary.structures ? L("Показать горящее здание", "Show the burning building") : L("Показать очаг на карте", "Show the fire on the map")}
            onClick={() => fly(summary.focus.x, summary.focus.y)}
          >
            <Icon name="locate" size={16} />
            <span>{summary.title}{summary.wind && <small class="fire-wind">{summary.wind}</small>}</span>
          </button>
          {!summary.canRespond ? <span class="warn-chip">{summary.response}</span> : (
            <button
              type="button" class={noWater ? "warn-chip no-water" : "warn-chip"} aria-pressed={automatic}
              aria-label={FIRE_RESPONSE_LABEL}
              title={FIRE_RESPONSE_HINT}
              onClick={() => void sendCmd({ type: "setFireResponse", on: !automatic })}
            >
              <Icon name={noWater ? "well" : automatic ? "check" : "minus"} size={16} />
              <span>{summary.response}
                {noWater && <small class="fire-wind">{L("Проверьте колодцы", "Check wells")}</small>}
              </span>
            </button>
          )}
        </div>
      ) : front && snap.gameMinutes < front.peakStart && (
        <div class="warn-chip weather-approach" role="status">
          <Icon name={CONDITION_ICON[front.kind]} size={16} />
          {L(`Надвигается ${frontName(w)}`, `Approaching ${frontName(w)}`)}
        </div>
      )}
      {site && dustOffer && snap.gameMinutes < dustOffer.expiresAt && (
        <button
          type="button" class="warn-chip weather-find"
          title={L("Ветер обнажил фундамент. Открыть раскоп до конца следующей смены.", "Wind exposed a foundation. Open the dig before the end of the next shift.")}
          onClick={() => {
            fly(...ringCentroid(site.ring));
            selectedSite.value = site.id;
            openPanel("heritage");
          }}
        >
          <Icon name="dig" size={16} />
          {L("Раскопки после бури", "Post-storm dig")} · −{Math.round(100 * (1 - digLabor(site, true) / digLabor(site)))}{L(" % труда", "% labour")}
        </button>
      )}
    </>
  );
}

function GovernmentWarning({ foundedAt }: { foundedAt: number }) {
  const storageKey = `rebirth.dismissedHeir.${foundedAt}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  });
  const snap = state.value;
  const warning = governmentWarning(snap?.gov, snap?.govView);
  if (!warning || (warning.kind === "heir" && warning.reign === dismissed) || !hallReady()) return null;

  return (
    <div class={`government-warning is-${warning.kind}`} role="status">
      <button class="warn-chip" type="button" onClick={() => openTownhall("rule")}>
        <Icon name="townhall" size={16} />
        {warning.kind === "election"
          ? L("Срок главы истёк. Выбрать нового", "The head’s term ended. Elect a new head")
          : L("Доступен выбор наследника", "An heir can be chosen")}
      </button>
      {warning.kind === "heir" && (
        <button
          class="warn-chip"
          type="button"
          aria-label={L("Закрыть напоминание о наследнике", "Dismiss heir reminder")}
          onClick={() => {
            setDismissed(warning.reign);
            try {
              localStorage.setItem(storageKey, warning.reign);
            } catch {
              // shortcut: dismissal lasts until reload when browser storage is unavailable, use the save if persistence is needed there.
            }
          }}
        >
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}

// The top plates (town and time, resources, actions with the research status), then warnings, layers and news on the
// left, builders' tasks in the bottom corner. The panels live in the right slot (App).
export function Hud({ city, view }: { city: City; view: View }) {
  return (
    <>
      <TopBar city={city} view={view} />
      <MapSearchDialog view={view} />
      <aside class="side-col" aria-label={LANDMARK_LABELS.status}>
        {saveFailed.value && (
          <div class="warns">
            <p class="warn-chip" role="alert"><Icon name="warning" size={16} />{L("Изменения пока не сохранены.", "Changes have not been saved yet.")}</p>
            <button class="warn-chip" type="button" onClick={flush}>{L("Повторить сохранение", "Retry saving")}</button>
          </div>
        )}
        {resetFailed.value && (
          <p class="warn-chip" role="alert"><Icon name="warning" size={16} />{L("Поселение не удалось удалить.", "The settlement could not be deleted.")}</p>
        )}
        <WeatherActions view={view} />
        <Warnings />
        <GovernmentWarning key={city.foundedAt} foundedAt={city.foundedAt} />
        <LeftPanel />
        <OnboardingGuide />
        <Toasts view={view} />
      </aside>
      <BuilderTasks view={view} />
    </>
  );
}
