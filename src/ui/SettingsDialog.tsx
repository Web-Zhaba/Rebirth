import "./journal.css";
import { signal } from "@preact/signals";
import { ANTIALIAS_MODES, antialias, fields3dOn, forest3dOn, motionOn, nightLight, renderScale, setAntialias, setFields3d, setForest3d, setMotion, setNightLight, setRenderScale, setShadowQuality, setSmoke3d, SHADOW_QUALITIES, shadowQuality, smoke3dOn, type Antialias, type RenderScale, type ShadowQuality } from "../map/graphicsSettings";
import { CLOUD_QUALITIES, cloudQuality, setCloudQuality, type CloudQuality } from "../map/clouds/settings";
import { adminOpen } from "./AdminPanel";
import { useState } from "preact/hooks";
import { Button, Confirm, Dialog, Segmented, type SegmentOption } from "./kit";
import { city, reset, sendCmd, state } from "../simClient";
import { closePanel } from "./panels";
import { play, setSoundEnabled, setSoundVolume, soundEnabled, soundVolume } from "./sound";
import { onboardingEnabled, setOnboardingEnabled } from "./onboardingStore";
import { FIRE_RESPONSE_HINT, FIRE_RESPONSE_LABEL } from "./weatherModel";
import { setWeatherSound, weatherSoundOn } from "./weatherSound";
import { natureSoundOn, setNatureSound } from "./natureSound";
import { settlementSoundOn, setSettlementSound } from "./settlementSound";
import { L, lang, setLang, type Lang } from "../i18n";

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

// Multisampling of the map: the count is built into the map's pipelines, so a change shows after a reload (the row says
// so). WebGPU has four samples or none, and none is the lightest the map can be on a weak card.
const ANTIALIAS_LABELS: Record<Antialias, { label: string; title: string }> = {
  1: { label: L("Нет", "Off"), title: L("Без сглаживания: легче всего для слабой видеокарты", "No antialiasing: lightest on a weak GPU") },
  4: { label: "4×", title: L("Четыре выборки: гладкие края", "Four samples: smooth edges") },
};

const RENDER_SCALE_OPTIONS: SegmentOption<RenderScale>[] = [
  { id: 1, label: "100%", title: L("100% — полное разрешение", "100% — full resolution") },
  { id: 0.75, label: "75%", title: L("75% — ниже нагрузка на видеокарту", "75% — lower GPU load") },
];

const LANG_OPTIONS: SegmentOption<Lang>[] = [
  { id: "ru", label: "Русский", title: "Русский" },
  { id: "en", label: "English", title: "English" },
];

export const settingsOpen = signal(false);

// «Настройки»: sound is off by default; the volume slider is a native range input, so arrow keys work. At the bottom:
// starting the settlement over, behind a confirmation that takes the dialog's place.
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
  const cloudOptions: SegmentOption<CloudQuality>[] = CLOUD_QUALITIES.map((q) => ({ id: q, ...CLOUD_LABELS[q] }));
  const pct = Math.round(soundVolume.value * 100);
  const shadowOptions: SegmentOption<ShadowQuality>[] = SHADOW_QUALITIES.map((q) => ({ id: q, ...SHADOW_LABELS[q] }));
  const antialiasOptions: SegmentOption<Antialias>[] = ANTIALIAS_MODES.map((m) => ({ id: m, ...ANTIALIAS_LABELS[m] }));
  return (
    <Dialog title={L("Настройки", "Settings")} class="settings" onClose={() => (settingsOpen.value = false)}>
      <div class="settings-body">
        <div class="settings-row">
          <span>{L("Язык", "Language")}</span>
          <Segmented options={LANG_OPTIONS} value={lang} label={L("Язык", "Language")} onChange={setLang} />
        </div>
        <label class="settings-row">
          <input type="checkbox" checked={onboardingEnabled.value} onChange={(e) => setOnboardingEnabled((e.target as HTMLInputElement).checked)} />
          <span>{L("Обучение (первые шаги)", "Onboarding (first steps)")}</span>
        </label>
        <label class="settings-row">
          <input type="checkbox" checked={soundEnabled.value} onChange={(e) => setSoundEnabled((e.target as HTMLInputElement).checked)} />
          <span>{L("Звук", "Sound")}</span>
        </label>
        <label class="settings-row">
          <span>{L("Громкость", "Volume")}</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={pct}
            disabled={!soundEnabled.value && !weatherSoundOn.value && !natureSoundOn.value && !settlementSoundOn.value}
            aria-valuetext={`${pct}%`}
            onInput={(e) => setSoundVolume(Number((e.target as HTMLInputElement).value) / 100)}
            onChange={() => play("click")}
          />
          <span class="settings-val">{pct}%</span>
        </label>
        <label class="settings-row" title={L("Рубка деревьев, стройка, разговоры, шаги и телеги вблизи камеры", "Nearby woodcutting, construction, conversation, footsteps and carts")}>
          <input type="checkbox" checked={settlementSoundOn.value} onChange={(e) => setSettlementSound(e.currentTarget.checked)} />
          <span>{L("Звуки поселения", "Settlement sounds")}</span>
        </label>
        <label class="settings-row" title={L("Шелест деревьев, пение птиц, горный ветер, прибой и чайки", "Rustling trees, birdsong, mountain wind, surf and gulls")}>
          <input type="checkbox" checked={natureSoundOn.value} onChange={(e) => setNatureSound(e.currentTarget.checked)} />
          <span>{L("Звуки природы", "Nature sounds")}</span>
        </label>
        <label class="settings-row" title={L("Дождь, ветер, снег и гром", "Rain, wind, snow and thunder")}>
          <input type="checkbox" checked={weatherSoundOn.value} onChange={(e) => setWeatherSound((e.target as HTMLInputElement).checked)} />
          <span>{L("Шум погоды", "Weather sounds")}</span>
        </label>
        {state.value && (
          <label class="settings-row" title={FIRE_RESPONSE_HINT}>
            <input type="checkbox" checked={state.value.weather.fireResponse !== false} onChange={(e) => void sendCmd({ type: "setFireResponse", on: e.currentTarget.checked })} />
            <span>{FIRE_RESPONSE_LABEL}</span>
          </label>
        )}
        <label class="settings-row" title={L("Деревья и пучки травы на карте", "Trees and grass tufts on the map")}>
          <input type="checkbox" checked={forest3dOn.value} onChange={(e) => setForest3d((e.target as HTMLInputElement).checked)} />
          <span>{L("Объёмная растительность", "3D vegetation")}</span>
        </label>
        <label class="settings-row" title={L("Объёмные всходы и колосья на полях вблизи; без них остаются пашня и изгороди", "3D sprouts and standing crops on fields up close; without them furrows and fences remain")}>
          <input type="checkbox" checked={fields3dOn.value} onChange={(e) => setFields3d((e.target as HTMLInputElement).checked)} />
          <span>{L("Объёмные поля", "3D fields")}</span>
        </label>
        <label class="settings-row" title={L("Дым из труб жилых домов и мастерских вблизи, в холод и в часы готовки; без него дым не рисуется", "Chimney smoke from houses and workshops up close, in the cold and at cooking hours; off means no smoke")}>
          <input type="checkbox" checked={smoke3dOn.value} onChange={(e) => setSmoke3d((e.target as HTMLInputElement).checked)} />
          <span>{L("Дым из труб", "Chimney smoke")}</span>
        </label>
        <label class="settings-row" title={L("Трава и деревья качаются на ветру, по воде бежит рябь", "Grass and trees sway in the wind, ripples run over water")}>
          <input type="checkbox" checked={motionOn.value} onChange={(e) => setMotion((e.target as HTMLInputElement).checked)} />
          <span>{L("Ветер и волны", "Wind and waves")}</span>
        </label>
        <div class="settings-row" title={L("Тени домов и деревьев от солнца вблизи", "Sun shadows of buildings and trees up close")}>
          <span>{L("Тени", "Shadows")}</span>
          <Segmented options={shadowOptions} value={shadowQuality.value} label={L("Тени", "Shadows")} onChange={setShadowQuality} />
        </div>
        <div class="settings-row">
          <span>{L("Разрешение карты", "Map resolution")}</span>
          <Segmented options={RENDER_SCALE_OPTIONS} value={renderScale.value} label={L("Разрешение карты", "Map resolution")} onChange={setRenderScale} />
        </div>
        <div class="settings-row" title={L("Сглаживание краёв карты; выбранное применится после перезагрузки страницы", "Edge smoothing of the map; the choice applies after the page reloads")}>
          <span>{L("Сглаживание", "Antialiasing")}</span>
          <span class="settings-note">{L("после перезагрузки", "after reload")}</span>
          <Segmented options={antialiasOptions} value={antialias.value} label={L("Сглаживание", "Antialiasing")} onChange={setAntialias} />
        </div>
        <div class="settings-row">
          <span>{L("Качество облаков", "Cloud quality")}</span>
          <Segmented options={cloudOptions} value={cloudQuality.value} label={L("Качество облаков", "Cloud quality")} onChange={setCloudQuality} />
        </div>
        <label class="settings-row" title={L("Насколько светло ночью: лунный свет на земле, деревья и поля", "How bright the night is: moonlight on the ground, trees and fields")}>
          <span>{L("Яркость ночи", "Night brightness")}</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.25}
            value={nightLight.value}
            aria-valuetext={`${nightLight.value}×`}
            onInput={(e) => setNightLight(Number((e.target as HTMLInputElement).value))}
            onChange={() => play("click")}
          />
          <span class="settings-val">{nightLight.value}×</span>
        </label>
        {import.meta.env.DEV && <Button onClick={() => { adminOpen.value = true; settingsOpen.value = false; }}>{L("Админ-панель", "Admin panel")}</Button>}
        {city.value && (
          <div class="rs-danger">
            <Button variant="danger" icon="trash" onClick={() => setConfirming(true)}>
              {L("Начать заново", "Start over")}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
