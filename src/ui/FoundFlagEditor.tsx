import { useEffect, useState } from "preact/hooks";
import { L } from "../i18n";
import { FLAG_PATTERNS, FLAG_SYMBOLS, type FlagDesign, type FlagPattern, type FlagSymbol } from "../sim/heraldry";
import { projectFoundingFlag } from "../view/foundingScene";
import type { LngLat, ScreenPoint, View } from "../view/view";
import { FLAG_SWATCHES, randomFlag } from "./foundModel";
import { Icon } from "./Icon";
import { IconButton } from "./kit";
import { SettlementFlag } from "./SettlementFlag";
import { play } from "./sound";

const PATTERNS: Record<FlagPattern, string> = {
  plain: L("Без деления", "Undivided"),
  pale: L("По вертикали", "Vertical halves"),
  fess: L("По горизонтали", "Horizontal halves"),
  bend: L("Перевязь", "Bend"),
  chevron: L("Стропило", "Chevron"),
  quarterly: L("Четверти", "Quartered"),
  cross: L("Крест", "Cross"),
};

const SYMBOLS: Record<FlagSymbol, string> = {
  pine: L("Сосна", "Pine"),
  wheat: L("Колос", "Wheat"),
  sun: L("Солнце", "Sun"),
  star: L("Звезда", "Star"),
  mountain: L("Гора", "Mountain"),
  tower: L("Башня", "Tower"),
  fish: L("Рыба", "Fish"),
  diamond: L("Ромб", "Lozenge"),
};

const SAMPLE: FlagDesign = { field: "#e7d5ad", division: "#38453d", pattern: "plain", layers: [] };

type ColorTarget = "field" | "division" | "charge";

export interface FoundFlagEditorProps {
  view: View;
  lngLat: LngLat;
  flag: FlagDesign;
  open: boolean;
  ready: boolean;
  disabled?: boolean;
  onToggle: (open: boolean) => void;
  onChange: (next: FlagDesign) => void;
}

// Diegetic world-anchored flag badge and compact swatch popover pinned beside the 3D flagpole.
// Updates the waving 3D banner immediately on every click without covering the scene in a modal.
export function FoundFlagEditor({
  view,
  lngLat,
  flag,
  open,
  ready,
  disabled,
  onToggle,
  onChange,
}: FoundFlagEditorProps) {
  const [anchor, setAnchor] = useState<ScreenPoint | null>(null);
  const [colorTarget, setColorTarget] = useState<ColorTarget>("field");

  // Track the 3D flagpole's projected screen point smoothly through camera swoops and player orbits.
  useEffect(() => {
    const sync = () => {
      const base = projectFoundingFlag(view, lngLat);
      if (!base) {
        setAnchor(null);
        return;
      }
      const mpp = Math.max(0.05, view.metersPerPixel());
      const liftPx = Math.min(130, Math.max(48, 7.6 / mpp));
      setAnchor([base[0], base[1] - liftPx]);
    };
    sync();
    const offMove = view.on("move", sync);
    const offEnd = view.on("moveend", sync);
    let raf = 0;
    const until = performance.now() + 1400;
    const tick = () => {
      sync();
      if (performance.now() < until) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    window.addEventListener("resize", sync);
    return () => {
      offMove();
      offEnd();
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", sync);
    };
  }, [view, lngLat[0], lngLat[1]]);

  const hasDivision = flag.pattern !== "plain";
  const mainLayer = flag.layers[0] ?? null;
  const effectiveTarget: ColorTarget =
    colorTarget === "division" && !hasDivision
      ? "field"
      : colorTarget === "charge" && !mainLayer
        ? "field"
        : colorTarget;

  const activeColor =
    effectiveTarget === "field"
      ? flag.field
      : effectiveTarget === "division"
        ? flag.division
        : (mainLayer?.color ?? "#f5e6bd");

  const setColor = (hex: string) => {
    if (disabled) return;
    if (effectiveTarget === "field") onChange({ ...flag, field: hex });
    else if (effectiveTarget === "division") onChange({ ...flag, division: hex });
    else if (mainLayer) onChange({ ...flag, layers: [{ ...mainLayer, color: hex }, ...flag.layers.slice(1)] });
    play("click");
  };

  const setPattern = (pattern: FlagPattern) => {
    if (disabled) return;
    onChange({ ...flag, pattern });
    if (pattern !== "plain" && colorTarget === "field") setColorTarget("division");
    play("click");
  };

  const setSymbol = (symbol: FlagSymbol | null) => {
    if (disabled) return;
    if (symbol === null) {
      onChange({ ...flag, layers: [] });
      if (colorTarget === "charge") setColorTarget("field");
    } else {
      const color = mainLayer?.color ?? "#f5e6bd";
      onChange({ ...flag, layers: [{ symbol, color, x: 75, y: 50, size: 46 }] });
      setColorTarget("charge");
    }
    play("click");
  };

  const randomize = () => {
    if (disabled) return;
    onChange(randomFlag());
    play("page");
  };

  if (!anchor || !ready) return null;

  const [vw, vh] = view.size();
  const mpp = Math.max(0.05, view.metersPerPixel());
  const bannerPx = Math.min(96, Math.max(44, 3.8 / mpp));
  const cardW = Math.min(316, Math.max(256, vw - 24));
  const cardH = 264;
  const dockReserve = vw <= 760 ? 250 : 206;
  // Sit the collapsed pill cleanly above the finial so the waving cloth stays 100% unobstructed.
  const pillW = 104;
  const pillX = Math.min(Math.max(16, anchor[0] - pillW / 2), vw - pillW - 16);
  const pillY = Math.min(Math.max(76, anchor[1] - 58), Math.max(84, vh - dockReserve - 44));

  // Position compact diegetic card clear of the banner's fly edge (flips left if near right edge).
  const rightGap = bannerPx + 22;
  const fitsRight = anchor[0] + rightGap + cardW <= vw - 12;
  const cardX = Math.min(
    Math.max(12, fitsRight ? anchor[0] + rightGap : anchor[0] - cardW - 26),
    vw - cardW - 12,
  );
  const cardY = Math.min(
    Math.max(72, anchor[1] - 46),
    Math.max(72, vh - dockReserve - cardH),
  );

  return (
    <div class="found-flag-layer">
      {!open ? (
        <button
          type="button"
          class="found-flag-pin"
          style={{ transform: `translate3d(${Math.round(pillX)}px, ${Math.round(pillY)}px, 0)` }}
          disabled={disabled}
          aria-expanded="false"
          aria-label={L("Настроить флаг города", "Customize city flag")}
          onClick={() => {
            onToggle(true);
            play("click");
          }}
        >
          <span class="found-flag-pin-cloth">
            <SettlementFlag flag={flag} />
          </span>
          <span class="found-flag-pin-label">{L("Флаг", "Flag")}</span>
          <Icon name="pencil" size={13} />
        </button>
      ) : (
        <aside
          class="found-flag-card"
          style={{
            width: `${cardW}px`,
            transform: `translate3d(${Math.round(cardX)}px, ${Math.round(cardY)}px, 0)`,
          }}
          aria-label={L("Настройка флага города", "City flag customization")}
        >
          <div class="found-flag-head">
            <span class="found-flag-head-cloth">
              <SettlementFlag flag={flag} />
            </span>
            <span class="found-flag-title">{L("Флаг города", "City flag")}</span>
            <div class="found-flag-head-actions">
              <IconButton
                icon="shuffle"
                label={L("Случайный флаг", "Randomize flag")}
                disabled={disabled}
                onClick={randomize}
              />
              <IconButton
                icon="close"
                label={L("Свернуть настройку флага", "Close flag editor")}
                onClick={() => onToggle(false)}
              />
            </div>
          </div>
          <div class="found-flag-body">
            <div class="found-flag-row">
              <span class="found-flag-cap">{L("Полотнище", "Field")}</span>
              <div class="found-flag-opts" role="group" aria-label={L("Деление полотнища", "Field division")}>
                {FLAG_PATTERNS.map((pattern) => (
                  <button
                    key={pattern}
                    type="button"
                    class="found-flag-opt"
                    title={PATTERNS[pattern]}
                    aria-label={PATTERNS[pattern]}
                    aria-pressed={flag.pattern === pattern}
                    disabled={disabled}
                    onClick={() => setPattern(pattern)}
                  >
                    <SettlementFlag flag={{ ...SAMPLE, pattern }} />
                  </button>
                ))}
              </div>
            </div>

            <div class="found-flag-row">
              <span class="found-flag-cap">{L("Фигура", "Charge")}</span>
              <div class="found-flag-opts is-symbols" role="group" aria-label={L("Символ флага", "Flag charge")}>
                <button
                  type="button"
                  class="found-flag-opt is-none"
                  title={L("Без фигуры", "No charge")}
                  aria-label={L("Без фигуры", "No charge")}
                  aria-pressed={!mainLayer}
                  disabled={disabled}
                  onClick={() => setSymbol(null)}
                >
                  <Icon name="layerNone" size={14} />
                </button>
                {FLAG_SYMBOLS.map((symbol) => (
                  <button
                    key={symbol}
                    type="button"
                    class="found-flag-opt is-sym"
                    title={SYMBOLS[symbol]}
                    aria-label={SYMBOLS[symbol]}
                    aria-pressed={mainLayer?.symbol === symbol}
                    disabled={disabled}
                    onClick={() => setSymbol(symbol)}
                  >
                    <SettlementFlag flag={{ ...SAMPLE, layers: [{ symbol, color: SAMPLE.division, x: 75, y: 50, size: 48 }] }} />
                  </button>
                ))}
              </div>
            </div>

            <div class="found-flag-row">
              <div class="found-flag-tabs" role="group" aria-label={L("Цвет части флага", "Flag color part")}>
                <button
                  type="button"
                  class="found-flag-tab"
                  aria-pressed={effectiveTarget === "field"}
                  onClick={() => setColorTarget("field")}
                >
                  <span class="found-flag-dot" style={{ background: flag.field }} aria-hidden="true" />
                  {L("Поле", "Field")}
                </button>
                {hasDivision && (
                  <button
                    type="button"
                    class="found-flag-tab"
                    aria-pressed={effectiveTarget === "division"}
                    onClick={() => setColorTarget("division")}
                  >
                    <span class="found-flag-dot" style={{ background: flag.division }} aria-hidden="true" />
                    {L("Деление", "Division")}
                  </button>
                )}
                {mainLayer && (
                  <button
                    type="button"
                    class="found-flag-tab"
                    aria-pressed={effectiveTarget === "charge"}
                    onClick={() => setColorTarget("charge")}
                  >
                    <span class="found-flag-dot" style={{ background: mainLayer.color }} aria-hidden="true" />
                    {L("Фигура", "Charge")}
                  </button>
                )}
              </div>
              <div class="found-flag-swatches" role="group" aria-label={L("Палитра флага", "Flag palette")}>
                {FLAG_SWATCHES.map((s) => (
                  <button
                    key={s.hex}
                    type="button"
                    class="found-flag-swatch"
                    style={{ background: s.hex }}
                    title={s.name}
                    aria-label={s.name}
                    aria-pressed={activeColor.toLowerCase() === s.hex.toLowerCase()}
                    disabled={disabled}
                    onClick={() => setColor(s.hex)}
                  />
                ))}
                <label class="found-flag-custom" title={L("Свой цвет", "Custom colour")}>
                  <input
                    type="color"
                    aria-label={L("Свой цвет", "Custom colour")}
                    value={activeColor}
                    disabled={disabled}
                    onInput={(e) => setColor(e.currentTarget.value)}
                  />
                  <Icon name="pencil" size={12} />
                </label>
              </div>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
