import "./journal.css";
import { signal } from "@preact/signals";
import {
  ANTIALIAS_MODES,
  antialias,
  detailDensity,
  DRAW_DISTANCE_QUALITIES,
  drawDistance,
  effectiveDrawDistanceConfig,
  fields3dOn,
  forest3dOn,
  GRAPHICS_BOUNDS,
  hasDrawDistanceOverrides,
  lifeFigureBudget,
  meadowDensity,
  motionOn,
  nightLight,
  precipDensityScale,
  RENDER_SCALES,
  renderScale,
  resetDrawDistanceOverrides,
  resetGraphicsToDefaults,
  setAntialias,
  setClusterBudgetOverride,
  setDetailDensity,
  setDistantTownFarOverride,
  setDrawDistance,
  setFields3d,
  setForest3d,
  setIndividualTreeFarOverride,
  setLifeFigureBudget,
  setMaxDistantTownsOverride,
  setMeadowDensity,
  setMeadowFarOverride,
  setMeshFarOverride,
  setMotion,
  setNightLight,
  setPrecipDensityScale,
  setRegionalRoadFarOverride,
  setRenderScale,
  setShadowQuality,
  setSmoke3d,
  setTreeBudgetOverride,
  setTreeFarOverride,
  SHADOW_QUALITIES,
  shadowQuality,
  smoke3dOn,
  type Antialias,
  type DrawDistanceQuality,
  type RenderScale,
  type ShadowQuality,
} from "../map/graphicsSettings";
import { CLOUD_QUALITIES, cloudQuality, cloudsOn, setCloudQuality, toggleClouds, type CloudQuality } from "../map/clouds/settings";
import { toggleWeatherMap, weatherMapOn } from "../map/weatherSettings";
import {
  cameraFov,
  cameraRotateSens,
  cameraZoomSens,
  invertPitch,
  resetCameraSettings,
  setCameraFov,
  setCameraRotateSens,
  setCameraZoomSens,
  setInvertPitch,
  setShowFps,
  showFps,
  USER_BOUNDS,
} from "../map/userSettings";
import { placeLabelsOn, togglePlaceLabels } from "../view/placeNames";
import { ruinsShown, toggleRuins } from "../view/ruinsShown";
import { adminOpen } from "./AdminPanel";
import { useState } from "preact/hooks";
import { Button, Confirm, Dialog, Segmented, Tabs, type SegmentOption, type TabItem } from "./kit";
import { city, reset, sendCmd, state } from "../simClient";
import { closePanel } from "./panels";
import {
  DEFAULT_VOLUME,
  play,
  setSoundEnabled,
  setSoundVolume,
  setUiSoundVolume,
  soundEnabled,
  soundVolume,
  uiSoundVolume,
} from "./sound";
import { onboardingEnabled, setOnboardingEnabled } from "./onboardingStore";
import { FIRE_RESPONSE_HINT, FIRE_RESPONSE_LABEL } from "./weatherModel";
import { setWeatherSound, setWeatherSoundVolume, weatherSoundOn, weatherSoundVolume } from "./weatherSound";
import { natureSoundOn, natureSoundVolume, setNatureSound, setNatureSoundVolume } from "./natureSound";
import { setSettlementSound, setSettlementSoundVolume, settlementSoundOn, settlementSoundVolume } from "./settlementSound";
import { L, lang, setLang, type Lang } from "../i18n";
import { tabId, tabPanelId } from "./tabSemantics";
import { formatCount, formatDistanceKm, formatDistanceM, formatMultiplier, formatPercent, type SettingsTab } from "./settingsModel";

const CLOUD_LABELS: Record<CloudQuality, { label: string; title: string }> = {
  low: { label: L("Низкое", "Low"), title: L("Низкое", "Low") },
  medium: { label: L("Среднее", "Medium"), title: L("Среднее", "Medium") },
  high: { label: L("Высокое", "High"), title: L("Высокое", "High") },
};

const SHADOW_LABELS: Record<ShadowQuality, { label: string; title: string }> = {
  off: { label: L("Нет", "Off"), title: L("Без теней", "No shadows") },
  low: { label: L("Низкое", "Low"), title: L("Мягче и легче для слабой видеокарты", "Softer and lighter on a weak GPU") },
  high: { label: L("Высокое", "High"), title: L("Чёткие тени", "Crisp shadows") },
};

const DRAW_DISTANCE_LABELS: Record<DrawDistanceQuality, { label: string; title: string }> = {
  medium: { label: L("Средняя", "Medium"), title: L("Оптимально для мобильных и слабых видеокарт", "Balanced for mobile and weaker GPUs") },
  high: { label: L("Высокая", "High"), title: L("Дальний горизонт при 60 FPS на встроенной графике", "Long horizon tuned for 60 FPS on integrated GPUs") },
  ultra: { label: L("Ультра", "Ultra"), title: L("Максимальная дальность для дискретных видеокарт", "Maximum draw distance for discrete GPUs") },
};

// Multisampling of the map: the count is built into the map's pipelines, so a change shows after a reload.
const ANTIALIAS_LABELS: Record<Antialias, { label: string; title: string }> = {
  1: { label: L("Нет", "Off"), title: L("Без сглаживания: легче всего для слабой видеокарты", "No antialiasing: lightest on a weak GPU") },
  4: { label: "4×", title: L("Четыре выборки: гладкие края", "Four samples: smooth edges") },
};

const RENDER_SCALE_LABELS: Record<RenderScale, { label: string; title: string }> = {
  0.5: { label: "50%", title: L("50% — максимальная скорость на слабых устройствах", "50% — fastest on weak GPUs") },
  0.75: { label: "75%", title: L("75% — ниже нагрузка на видеокарту", "75% — lower GPU load") },
  1: { label: "100%", title: L("100% — полное разрешение", "100% — full resolution") },
};

const LANG_OPTIONS: SegmentOption<Lang>[] = [
  { id: "ru", label: "Русский", title: "Русский" },
  { id: "en", label: "English", title: "English" },
];

export const settingsOpen = signal(false);
export const settingsActiveTab = signal<SettingsTab>("general");

function SliderRow({
  label,
  title,
  value,
  min,
  max,
  step,
  display,
  disabled,
  onInput,
  onCommit,
}: {
  label: string;
  title?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  onInput: (v: number) => void;
  onCommit?: () => void;
}) {
  return (
    <label class={disabled ? "settings-row settings-slider is-disabled" : "settings-row settings-slider"} title={title}>
      <span class="settings-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={display}
        onInput={(e) => onInput(Number((e.target as HTMLInputElement).value))}
        onChange={onCommit}
      />
      <span class="settings-val">{display}</span>
    </label>
  );
}

function GeneralTab({ onStartOver }: { onStartOver: () => void }) {
  return (
    <div class="settings-body">
      <div class="settings-group">
        <div class="settings-group-title">{L("Интерфейс и игра", "Interface and gameplay")}</div>
        <div class="settings-row">
          <span>{L("Язык", "Language")}</span>
          <Segmented options={LANG_OPTIONS} value={lang} label={L("Язык", "Language")} onChange={setLang} />
        </div>
        <label class="settings-row">
          <input type="checkbox" checked={onboardingEnabled.value} onChange={(e) => setOnboardingEnabled(e.currentTarget.checked)} />
          <span>{L("Обучение (первые шаги)", "Onboarding (first steps)")}</span>
        </label>
        <label class="settings-row" title={L("Отображать счётчик кадров в секунду и времени кадра в углу экрана", "Show the frame rate and frame time readout on screen")}>
          <input type="checkbox" checked={showFps.value} onChange={(e) => setShowFps(e.currentTarget.checked)} />
          <span>{L("Показывать счётчик FPS", "Show FPS counter")}</span>
        </label>
        {state.value && (
          <label class="settings-row" title={FIRE_RESPONSE_HINT}>
            <input type="checkbox" checked={state.value.weather.fireResponse !== false} onChange={(e) => void sendCmd({ type: "setFireResponse", on: e.currentTarget.checked })} />
            <span>{FIRE_RESPONSE_LABEL}</span>
          </label>
        )}
      </div>

      <div class="settings-group">
        <div class="settings-group-title">{L("Слои карты", "Map layers")}</div>
        <label class="settings-row" title={L("Старые названия мест и ориентиров на карте", "Old place names and landmarks on the map")}>
          <input type="checkbox" checked={placeLabelsOn.value} onChange={togglePlaceLabels} />
          <span>{L("Подписи мест на карте", "Place names on map")}</span>
        </label>
        <label class="settings-row" title={L("Показывать руины старого города на карте; находки сохраняются в любом случае", "Show the old city ruins on the map; finds remain either way")}>
          <input type="checkbox" checked={ruinsShown.value} onChange={toggleRuins} />
          <span>{L("Руины старого города", "Old city ruins")}</span>
        </label>
      </div>

      <div class="settings-group">
        <div class="settings-group-title">{L("Камера", "Camera")}</div>
        <SliderRow
          label={L("Скорость вращения", "Rotation speed")}
          title={L("Чувствительность поворота и наклона камеры мышью и трекпадом", "Mouse and trackpad sensitivity for orbiting and tilting the camera")}
          value={cameraRotateSens.value}
          min={USER_BOUNDS.cameraRotateSens.min}
          max={USER_BOUNDS.cameraRotateSens.max}
          step={USER_BOUNDS.cameraRotateSens.step}
          display={formatMultiplier(cameraRotateSens.value)}
          onInput={setCameraRotateSens}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Скорость приближения", "Zoom speed")}
          title={L("Чувствительность колеса мыши при приближении и отдалении", "Mouse wheel sensitivity for zooming in and out")}
          value={cameraZoomSens.value}
          min={USER_BOUNDS.cameraZoomSens.min}
          max={USER_BOUNDS.cameraZoomSens.max}
          step={USER_BOUNDS.cameraZoomSens.step}
          display={formatMultiplier(cameraZoomSens.value)}
          onInput={setCameraZoomSens}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Поле зрения (FOV)", "Field of view (FOV)")}
          title={L("Вертикальный угол обзора камеры карты", "Vertical field of view of the map camera")}
          value={cameraFov.value}
          min={USER_BOUNDS.cameraFov.min}
          max={USER_BOUNDS.cameraFov.max}
          step={USER_BOUNDS.cameraFov.step}
          display={`${Math.round(cameraFov.value)}°`}
          onInput={setCameraFov}
          onCommit={() => play("click")}
        />
        <label class="settings-row" title={L("Поменять направление наклона камеры при движении мыши вверх и вниз", "Invert vertical pitch direction when orbiting with mouse or trackpad")}>
          <input type="checkbox" checked={invertPitch.value} onChange={(e) => setInvertPitch(e.currentTarget.checked)} />
          <span>{L("Инвертировать наклон камеры", "Invert camera pitch")}</span>
        </label>
        <div class="settings-actions">
          <Button onClick={resetCameraSettings}>{L("Сбросить камеру", "Reset camera")}</Button>
        </div>
      </div>

      {import.meta.env.DEV && (
        <div class="settings-group">
          <div class="settings-group-title">{L("Разработка", "Development")}</div>
          <Button onClick={() => { adminOpen.value = true; settingsOpen.value = false; }}>{L("Админ-панель", "Admin panel")}</Button>
        </div>
      )}

      {city.value && (
        <div class="rs-danger">
          <Button variant="danger" icon="trash" onClick={onStartOver}>
            {L("Начать заново", "Start over")}
          </Button>
        </div>
      )}
    </div>
  );
}

function GraphicsTab() {
  const cloudOptions: SegmentOption<CloudQuality>[] = CLOUD_QUALITIES.map((q) => ({ id: q, ...CLOUD_LABELS[q] }));
  const shadowOptions: SegmentOption<ShadowQuality>[] = SHADOW_QUALITIES.map((q) => ({ id: q, ...SHADOW_LABELS[q] }));
  const drawDistanceOptions: SegmentOption<DrawDistanceQuality>[] = DRAW_DISTANCE_QUALITIES.map((q) => ({ id: q, ...DRAW_DISTANCE_LABELS[q] }));
  const antialiasOptions: SegmentOption<Antialias>[] = ANTIALIAS_MODES.map((m) => ({ id: m, ...ANTIALIAS_LABELS[m] }));
  const renderScaleOptions: SegmentOption<RenderScale>[] = RENDER_SCALES.map((s) => ({ id: s, ...RENDER_SCALE_LABELS[s] }));
  const cfg = effectiveDrawDistanceConfig();
  const custom = hasDrawDistanceOverrides();

  return (
    <div class="settings-body">
      <div class="settings-group">
        <div class="settings-group-title">{L("Экран и качество", "Display and quality")}</div>
        <div class="settings-row">
          <span>{L("Разрешение карты", "Map resolution")}</span>
          <Segmented options={renderScaleOptions} value={renderScale.value} label={L("Разрешение карты", "Map resolution")} onChange={setRenderScale} />
        </div>
        <div class="settings-row" title={L("Сглаживание краёв карты; выбранное применится после перезагрузки страницы", "Edge smoothing of the map; the choice applies after the page reloads")}>
          <span>
            {L("Сглаживание", "Antialiasing")}
            <span class="settings-note"> ({L("после перезагрузки", "after reload")})</span>
          </span>
          <Segmented options={antialiasOptions} value={antialias.value} label={L("Сглаживание", "Antialiasing")} onChange={setAntialias} />
        </div>
        <div class="settings-row" title={L("Тени домов и деревьев от солнца вблизи", "Sun shadows of buildings and trees up close")}>
          <span>{L("Тени", "Shadows")}</span>
          <Segmented options={shadowOptions} value={shadowQuality.value} label={L("Тени", "Shadows")} onChange={setShadowQuality} />
        </div>
        <div class="settings-row" title={L("Качество объёмных облаков и детализации фронтов погоды", "Quality of volumetric clouds and weather front detail")}>
          <span>{L("Качество облаков", "Cloud quality")}</span>
          <Segmented options={cloudOptions} value={cloudQuality.value} label={L("Качество облаков", "Cloud quality")} onChange={setCloudQuality} />
        </div>
      </div>

      <div class="settings-group">
        <div class="settings-group-title">
          {L("Дальность прорисовки", "Draw distance")}
          {custom && <span class="settings-badge">{L("Своя", "Custom")}</span>}
        </div>
        <div class="settings-row" title={L("Быстрый выбор профиля дальности; ползунки ниже позволяют настроить каждый параметр отдельно", "Preset draw distance profile; the sliders below let you tune each parameter individually")}>
          <span>{L("Профиль", "Preset")}</span>
          <Segmented options={drawDistanceOptions} value={drawDistance.value} label={L("Профиль дальности", "Draw distance preset")} onChange={setDrawDistance} />
        </div>
        <SliderRow
          label={L("Горизонт и леса", "Horizon and forests")}
          title={L("Максимальная дальность отображения лесов и дальних рощ", "Maximum distance for forests and distant groves")}
          value={cfg.treeFar}
          min={GRAPHICS_BOUNDS.treeFar.min}
          max={GRAPHICS_BOUNDS.treeFar.max}
          step={GRAPHICS_BOUNDS.treeFar.step}
          display={formatDistanceKm(cfg.treeFar)}
          onInput={setTreeFarOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Отдельные деревья", "Individual trees")}
          title={L("Дистанция, на которой видны отдельные деревья до перехода в дальние рощи", "Distance at which individual trees render before switching to macro clusters")}
          value={cfg.individualTreeFar}
          min={GRAPHICS_BOUNDS.individualTreeFar.min}
          max={GRAPHICS_BOUNDS.individualTreeFar.max}
          step={GRAPHICS_BOUNDS.individualTreeFar.step}
          display={formatDistanceKm(cfg.individualTreeFar)}
          onInput={setIndividualTreeFarOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("3D-модели деревьев", "3D tree models")}
          title={L("Дальность объёмных 3D-деревьев до перехода на плоские импосторы", "Distance for 3D tree meshes before switching to impostors")}
          value={cfg.meshFar}
          min={GRAPHICS_BOUNDS.meshFar.min}
          max={GRAPHICS_BOUNDS.meshFar.max}
          step={GRAPHICS_BOUNDS.meshFar.step}
          display={formatDistanceM(cfg.meshFar)}
          onInput={setMeshFarOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Луговая трава", "Meadow grass")}
          title={L("Дальность прорисовки пучков травы вокруг камеры", "Draw distance for grass tufts around the camera")}
          value={cfg.meadowFar}
          min={GRAPHICS_BOUNDS.meadowFar.min}
          max={GRAPHICS_BOUNDS.meadowFar.max}
          step={GRAPHICS_BOUNDS.meadowFar.step}
          display={cfg.meadowFar === 0 ? L("Выкл.", "Off") : formatDistanceKm(cfg.meadowFar)}
          onInput={setMeadowFarOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Соседние города", "Distant towns")}
          title={L("Дальность показа силуэтов и прокси соседних поселений", "Draw distance for neighboring town proxies")}
          value={cfg.distantTownFar}
          min={GRAPHICS_BOUNDS.distantTownFar.min}
          max={GRAPHICS_BOUNDS.distantTownFar.max}
          step={GRAPHICS_BOUNDS.distantTownFar.step}
          display={formatDistanceKm(cfg.distantTownFar)}
          onInput={setDistantTownFarOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Региональные дороги", "Regional roads")}
          title={L("Дальность прорисовки дорог между поселениями", "Draw distance for inter-settlement roads")}
          value={cfg.regionalRoadFar}
          min={GRAPHICS_BOUNDS.regionalRoadFar.min}
          max={GRAPHICS_BOUNDS.regionalRoadFar.max}
          step={GRAPHICS_BOUNDS.regionalRoadFar.step}
          display={formatDistanceKm(cfg.regionalRoadFar)}
          onInput={setRegionalRoadFarOverride}
          onCommit={() => play("click")}
        />
      </div>

      <div class="settings-group">
        <div class="settings-group-title">{L("Количество объектов в кадре", "Objects in frame")}</div>
        <SliderRow
          label={L("Макс. деревьев", "Max trees")}
          title={L("Предел числа отдельных деревьев в кадре (сильно влияет на нагрузку GPU)", "Maximum number of individual trees rendered in frame")}
          value={cfg.treeBudget}
          min={GRAPHICS_BOUNDS.treeBudget.min}
          max={GRAPHICS_BOUNDS.treeBudget.max}
          step={GRAPHICS_BOUNDS.treeBudget.step}
          display={formatCount(cfg.treeBudget)}
          onInput={setTreeBudgetOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Дальние рощи", "Forest clusters")}
          title={L("Максимум кластеров дальнего леса", "Maximum number of distant forest cluster instances")}
          value={cfg.clusterBudget}
          min={GRAPHICS_BOUNDS.clusterBudget.min}
          max={GRAPHICS_BOUNDS.clusterBudget.max}
          step={GRAPHICS_BOUNDS.clusterBudget.step}
          display={formatCount(cfg.clusterBudget)}
          onInput={setClusterBudgetOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Подлесок и камни", "Understory and rocks")}
          title={L("Плотность кустарников, камыша, валунов и мелких деталей природы", "Density of bushes, reeds, boulders and small natural details")}
          value={detailDensity.value}
          min={GRAPHICS_BOUNDS.detailDensity.min}
          max={GRAPHICS_BOUNDS.detailDensity.max}
          step={GRAPHICS_BOUNDS.detailDensity.step}
          display={formatPercent(detailDensity.value)}
          onInput={setDetailDensity}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Плотность травы", "Grass density")}
          title={L("Бюджет пучков луговой травы в кадре; 0% полностью отключает отрисовку травы", "Meadow grass tuft budget; 0% disables grass rendering completely")}
          value={meadowDensity.value}
          min={GRAPHICS_BOUNDS.meadowDensity.min}
          max={GRAPHICS_BOUNDS.meadowDensity.max}
          step={GRAPHICS_BOUNDS.meadowDensity.step}
          display={formatPercent(meadowDensity.value)}
          onInput={setMeadowDensity}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Макс. соседних городов", "Max distant towns")}
          title={L("Сколько соседних поселений одновременно отображается на горизонте", "How many distant settlements render simultaneously")}
          value={cfg.maxDistantTowns}
          min={GRAPHICS_BOUNDS.maxDistantTowns.min}
          max={GRAPHICS_BOUNDS.maxDistantTowns.max}
          step={GRAPHICS_BOUNDS.maxDistantTowns.step}
          display={String(cfg.maxDistantTowns)}
          onInput={setMaxDistantTownsOverride}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("3D-жители и телеги", "3D residents and carts")}
          title={L("Доля бюджета 3D-фигурок в кадре; при 0% жители и телеги рисуются точками", "Share of the 3D figure vertex budget; at 0% residents and carts render as dots")}
          value={lifeFigureBudget.value}
          min={GRAPHICS_BOUNDS.lifeFigureBudget.min}
          max={GRAPHICS_BOUNDS.lifeFigureBudget.max}
          step={GRAPHICS_BOUNDS.lifeFigureBudget.step}
          display={formatPercent(lifeFigureBudget.value)}
          onInput={setLifeFigureBudget}
          onCommit={() => play("click")}
        />
        <SliderRow
          label={L("Частицы осадков", "Precipitation particles")}
          title={L("Количество капель дождя, снежинок, града и частиц пыльной бури", "Number of raindrops, snowflakes, hail and dust particles")}
          value={precipDensityScale.value}
          min={GRAPHICS_BOUNDS.precipDensity.min}
          max={GRAPHICS_BOUNDS.precipDensity.max}
          step={GRAPHICS_BOUNDS.precipDensity.step}
          display={formatPercent(precipDensityScale.value)}
          onInput={setPrecipDensityScale}
          onCommit={() => play("click")}
        />
      </div>

      <div class="settings-group">
        <div class="settings-group-title">{L("Окружение и эффекты", "Environment and effects")}</div>
        <label class="settings-row" title={L("Облака, их тени на земле, осадки и молнии на глобусе", "Clouds, their ground shadows, precipitation shafts and lightning")}>
          <input type="checkbox" checked={cloudsOn.value} onChange={toggleClouds} />
          <span>{L("Облака и их тени", "Clouds and shadows")}</span>
        </label>
        <label class="settings-row" title={L("Снег, лёд, дымка, дождь и снегопад на карте", "Snow, ice, haze, rain and snow particles on the map")}>
          <input type="checkbox" checked={weatherMapOn.value} onChange={toggleWeatherMap} />
          <span>{L("Погода на карте", "Weather cover on map")}</span>
        </label>
        <label class="settings-row" title={L("Деревья и пучки травы на карте", "Trees and grass tufts on the map")}>
          <input type="checkbox" checked={forest3dOn.value} onChange={(e) => setForest3d(e.currentTarget.checked)} />
          <span>{L("Объёмная растительность", "3D vegetation")}</span>
        </label>
        <label class="settings-row" title={L("Объёмные всходы и колосья на полях вблизи; без них остаются пашня и изгороди", "3D sprouts and standing crops on fields up close; without them furrows and fences remain")}>
          <input type="checkbox" checked={fields3dOn.value} onChange={(e) => setFields3d(e.currentTarget.checked)} />
          <span>{L("Объёмные поля", "3D fields")}</span>
        </label>
        <label class="settings-row" title={L("Дым из труб жилых домов и мастерских вблизи, в холод и в часы готовки; без него дым не рисуется", "Chimney smoke from houses and workshops up close, in the cold and at cooking hours; off means no smoke")}>
          <input type="checkbox" checked={smoke3dOn.value} onChange={(e) => setSmoke3d(e.currentTarget.checked)} />
          <span>{L("Дым из труб", "Chimney smoke")}</span>
        </label>
        <label class="settings-row" title={L("Трава и деревья качаются на ветру, по воде бежит рябь", "Grass and trees sway in the wind, ripples run over water")}>
          <input type="checkbox" checked={motionOn.value} onChange={(e) => setMotion(e.currentTarget.checked)} />
          <span>{L("Ветер и волны", "Wind and waves")}</span>
        </label>
        <SliderRow
          label={L("Яркость ночи", "Night brightness")}
          title={L("Насколько светло ночью: лунный свет на земле, деревья и поля", "How bright the night is: moonlight on the ground, trees and fields")}
          value={nightLight.value}
          min={GRAPHICS_BOUNDS.nightLight.min}
          max={GRAPHICS_BOUNDS.nightLight.max}
          step={GRAPHICS_BOUNDS.nightLight.step}
          display={`${nightLight.value}×`}
          onInput={setNightLight}
          onCommit={() => play("click")}
        />
        <div class="settings-actions">
          {custom && <Button onClick={resetDrawDistanceOverrides}>{L("Сбросить дальность к профилю", "Reset to preset")}</Button>}
          <Button onClick={resetGraphicsToDefaults}>{L("Сбросить графику", "Reset graphics")}</Button>
        </div>
      </div>
    </div>
  );
}

function AudioTab() {
  const masterPct = Math.round(soundVolume.value * 100);
  const uiPct = Math.round(uiSoundVolume.value * 100);
  const settlementPct = Math.round(settlementSoundVolume.value * 100);
  const naturePct = Math.round(natureSoundVolume.value * 100);
  const weatherPct = Math.round(weatherSoundVolume.value * 100);

  const resetAudio = () => {
    setSoundVolume(DEFAULT_VOLUME);
    setUiSoundVolume(1);
    setSettlementSoundVolume(1);
    setNatureSoundVolume(1);
    setWeatherSoundVolume(1);
  };

  return (
    <div class="settings-body">
      <div class="settings-group">
        <div class="settings-group-title">{L("Общая громкость", "Master volume")}</div>
        <SliderRow
          label={L("Мастер", "Master")}
          title={L("Общий уровень громкости всех звуков в игре", "Master volume applied to all sound channels")}
          value={masterPct}
          min={0}
          max={100}
          step={5}
          display={`${masterPct}%`}
          onInput={(v) => setSoundVolume(v / 100)}
          onCommit={() => play("click")}
        />
      </div>

      <div class="settings-group">
        <div class="settings-group-title">{L("Каналы звука", "Sound channels")}</div>

        <div class="settings-channel">
          <div class="settings-row">
            <label class="settings-check">
              <input type="checkbox" checked={soundEnabled.value} onChange={(e) => setSoundEnabled(e.currentTarget.checked)} />
              <span>{L("Звуки интерфейса", "Interface sounds")}</span>
            </label>
            <Button onClick={() => play("notify")} disabled={!soundEnabled.value || masterPct === 0 || uiPct === 0}>
              {L("Проверить", "Test")}
            </Button>
          </div>
          <SliderRow
            label={L("Громкость", "Volume")}
            value={uiPct}
            min={0}
            max={100}
            step={5}
            display={`${uiPct}%`}
            disabled={!soundEnabled.value}
            onInput={(v) => setUiSoundVolume(v / 100)}
            onCommit={() => play("click")}
          />
        </div>

        <div class="settings-channel">
          <label class="settings-row" title={L("Рубка деревьев, стройка, разговоры, шаги и телеги вблизи камеры", "Nearby woodcutting, construction, conversation, footsteps and carts")}>
            <input type="checkbox" checked={settlementSoundOn.value} onChange={(e) => setSettlementSound(e.currentTarget.checked)} />
            <span>{L("Звуки поселения", "Settlement sounds")}</span>
          </label>
          <SliderRow
            label={L("Громкость", "Volume")}
            value={settlementPct}
            min={0}
            max={100}
            step={5}
            display={`${settlementPct}%`}
            disabled={!settlementSoundOn.value}
            onInput={(v) => setSettlementSoundVolume(v / 100)}
          />
        </div>

        <div class="settings-channel">
          <label class="settings-row" title={L("Шелест деревьев, пение птиц, горный ветер, прибой и чайки", "Rustling trees, birdsong, mountain wind, surf and gulls")}>
            <input type="checkbox" checked={natureSoundOn.value} onChange={(e) => setNatureSound(e.currentTarget.checked)} />
            <span>{L("Звуки природы", "Nature sounds")}</span>
          </label>
          <SliderRow
            label={L("Громкость", "Volume")}
            value={naturePct}
            min={0}
            max={100}
            step={5}
            display={`${naturePct}%`}
            disabled={!natureSoundOn.value}
            onInput={(v) => setNatureSoundVolume(v / 100)}
          />
        </div>

        <div class="settings-channel">
          <label class="settings-row" title={L("Дождь, ветер, снег и гром", "Rain, wind, snow and thunder")}>
            <input type="checkbox" checked={weatherSoundOn.value} onChange={(e) => setWeatherSound(e.currentTarget.checked)} />
            <span>{L("Шум погоды", "Weather sounds")}</span>
          </label>
          <SliderRow
            label={L("Громкость", "Volume")}
            value={weatherPct}
            min={0}
            max={100}
            step={5}
            display={`${weatherPct}%`}
            disabled={!weatherSoundOn.value}
            onInput={(v) => setWeatherSoundVolume(v / 100)}
          />
        </div>

        <div class="settings-actions">
          <Button onClick={resetAudio}>{L("Сбросить громкость", "Reset volumes")}</Button>
        </div>
      </div>
    </div>
  );
}

// «Настройки»: organized into three tabs (Основное / Графика / Звук). Sound is off by default; range inputs work with arrow keys.
export function SettingsDialog() {
  const [confirming, setConfirming] = useState(false);
  if (!settingsOpen.value) return null;
  if (confirming)
    return (
      <Confirm
        title={L("Начать заново?", "Start over?")}
        okLabel={L("Удалить поселение", "Delete the settlement")}
        onOk={() => {
          setConfirming(false);
          settingsOpen.value = false;
          closePanel();
          reset();
        }}
        onCancel={() => setConfirming(false)}
      >
        {L("Поселение и всё, что в нём построено, будет удалено. Вернуть его не получится.", "The settlement and everything built in it will be deleted. It cannot be recovered.")}
      </Confirm>
    );

  const tab = settingsActiveTab.value;
  const tabs: TabItem<SettingsTab>[] = [
    { id: "general", label: L("Основное", "General") },
    { id: "graphics", label: L("Графика", "Graphics") },
    { id: "audio", label: L("Звук", "Audio") },
  ];

  return (
    <Dialog title={L("Настройки", "Settings")} class="settings" onClose={() => (settingsOpen.value = false)}>
      <Tabs
        tabs={tabs}
        active={tab}
        onChange={(id) => {
          settingsActiveTab.value = id;
          play("page");
        }}
        label={L("Категории настроек", "Settings categories")}
        class="settings-tabs"
        idPrefix="settings"
      />
      <div
        class="settings-panel"
        role="tabpanel"
        id={tabPanelId("settings", tab)}
        aria-labelledby={tabId("settings", tab)}
      >
        {tab === "general" && <GeneralTab onStartOver={() => setConfirming(true)} />}
        {tab === "graphics" && <GraphicsTab />}
        {tab === "audio" && <AudioTab />}
      </div>
    </Dialog>
  );
}
