import { useEffect, useRef, useState } from "preact/hooks";
import { mppAtZoom, type View, type ViewMarker } from "../view/view";
import { placeLabelsOn, togglePlaceLabels } from "../view/placeNames";
import { KIND_LABEL, MIN_QUERY, mergePlaceHits, searchPlaces, wonderHits, type PlaceHit } from "../world/geocode";
import { WONDERS } from "../world/wonders";
import { IconButton } from "./kit";
import { Icon } from "./Icon";
import { L } from "../i18n";
import { externalLinksAllowed } from "../platform";

const DEBOUNCE_MS = 400; // Photon fair use: no request per keystroke
const LOCATE_MPP = mppAtZoom(13); // old zoom 13
const FIT_MIN_MPP = mppAtZoom(14); // a found area is never shown closer than old zoom 14
const ADDRESS_MPP = mppAtZoom(18);
const ADDRESS_PIN_MS = 12_000;

// Scale when the hit has no extent (old zooms 11, 6 and 14).
const pointMpp = (h: PlaceHit) => mppAtZoom(h.kind === KIND_LABEL.city ? 11 : h.kind === KIND_LABEL.country || h.kind === KIND_LABEL.region ? 6 : 14);

// The destination pin outlives the search dialog, which closes on selection.
let addressPin: { marker: ViewMarker; timer: number } | undefined;

function flyTo(view: View, h: PlaceHit) {
  if (addressPin) {
    window.clearTimeout(addressPin.timer);
    addressPin.marker.remove();
    addressPin = undefined;
  }
  if (h.address) {
    const center: [number, number] = [h.lng, h.lat];
    view.flyTo({ center, mpp: ADDRESS_MPP });
    const marker = view.addMarker({ color: "#c07a22" }, center);
    addressPin = { marker, timer: window.setTimeout(() => { marker.remove(); addressPin = undefined; }, ADDRESS_PIN_MS) };
  } else if (h.wonder) {
    view.flyTo({ center: [h.lng, h.lat], ...WONDERS[h.wonder].camera });
  } else if (h.bbox) {
    const [w, s, e, n] = h.bbox;
    view.fitBounds([w, s, e, n], { padding: 60, minMpp: FIT_MIN_MPP });
  } else view.flyTo({ center: [h.lng, h.lat], mpp: pointMpp(h) });
}

export function PlaceSearch({ view, autoFocus, onNavigate }: { view: View; autoFocus?: boolean; onNavigate?: () => void }) {
  const [query, setQuery] = useState({ text: "", selected: false });
  const [remoteHits, setRemoteHits] = useState<PlaceHit[]>([]);
  const localHits = query.selected ? [] : wonderHits(query.text);
  const hits = mergePlaceHits(localHits, remoteHits);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>(null);

  const setText = (text: string, selected = false) => {
    request.current?.abort();
    setQuery({ text, selected });
    setRemoteHits([]);
    setActive(0);
    setMsg("");
    setBusy(false);
  };

  useEffect(() => {
    const text = query.text.trim();
    if (query.selected || text.length < MIN_QUERY) return;
    const ctl = new AbortController();
    request.current = ctl;
    const t = setTimeout(() => {
      if (ctl.signal.aborted) return;
      const [clng, clat] = view.camera().center;
      setBusy(true);
      searchPlaces(text, { lng: clng, lat: clat }, ctl.signal).then(
        (h) => {
          if (ctl.signal.aborted) return;
          setRemoteHits(h);
          setMsg(h.length || localHits.length ? "" : L("Ничего не нашлось", "Nothing found"));
          setBusy(false);
        },
        (e) => {
          if (ctl.signal.aborted) return;
          console.warn("place search", e);
          setRemoteHits([]);
          if (!localHits.length) setMsg(L("Поиск недоступен, попробуйте позже", "Search is unavailable, try again later"));
          setBusy(false);
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [query, view]);

  const pick = (h: PlaceHit) => {
    onNavigate?.();
    flyTo(view, h);
    setText(h.name, true);
    setOpen(false);
    input.current?.blur();
  };

  const locate = () => {
    if (!("geolocation" in navigator)) return setMsg(L("Браузер не умеет определять место", "This browser can’t detect your location"));
    setMsg(L("Определяем, где вы…", "Finding where you are…"));
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (!input.current) return;
        onNavigate?.();
        setMsg("");
        view.flyTo({ center: [p.coords.longitude, p.coords.latitude], mpp: LOCATE_MPP });
      },
      (e) => setMsg(e.code === e.PERMISSION_DENIED ? L("Нет доступа к местоположению", "No access to your location") : L("Не удалось определить место", "Could not detect your location")),
      { timeout: 15000, maximumAge: 600000 },
    );
  };

  const showList = open && hits.length > 0;
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!hits.length) return;
      setOpen(true);
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (showList && hits[active]) pick(hits[active]);
    } else if (e.key === "Escape") {
      if (showList) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
      else setText("");
    }
  };

  return (
    <div class="place-search" role="search">
      <div class="place-search-row">
        <label class="place-search-field">
          <Icon name="search" size={16} />
          <input
            ref={input}
            autoFocus={autoFocus}
            type="search"
            role="combobox"
            list={undefined}
            aria-label={L("Найти место по названию или адресу", "Find a place by name or address")}
            aria-expanded={showList}
            aria-controls="place-hits"
            aria-activedescendant={showList ? `place-hit-${active}` : undefined}
            aria-autocomplete="list"
            placeholder={L("Место или адрес", "Place or address")}
            value={query.text}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setOpen(true);
            }}
            onKeyDown={onKey}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
          />
        </label>
        <IconButton icon="locate" label={L("Где я", "Where am I")} onClick={locate} />
        <IconButton
          icon="placeNames"
          label={placeLabelsOn.value ? L("Скрыть названия поселений", "Hide settlement names") : L("Показать названия поселений", "Show settlement names")}
          aria-pressed={placeLabelsOn.value}
          onClick={togglePlaceLabels}
        />
      </div>
      {showList && (
        <ul class="place-hits" id="place-hits" role="listbox" aria-label={L("Найденные места", "Places found")}>
          {hits.map((h, i) => (
            <li
              key={`${h.lng},${h.lat},${h.name}`}
              id={`place-hit-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()} // keep focus so blur does not close the list first
              onClick={() => pick(h)}
              onMouseEnter={() => setActive(i)}
            >
              <span class="place-hit-name">
                {h.name}
                {h.kind && <span class="place-hit-kind">, {h.kind}</span>}
              </span>
              {h.where && <span class="place-hit-where">{h.where}</span>}
            </li>
          ))}
          {hits.some((h) => !h.wonder) && <li class="place-hit-credit" role="presentation">
            {L("Поиск:", "Search:")} {externalLinksAllowed ? <a href="https://photon.komoot.io" target="_blank" rel="noopener">Photon</a> : "Photon"}, {"\u00a9"} OpenStreetMap
          </li>}
        </ul>
      )}
      {(msg || busy) && (
        <div class="place-search-msg" aria-live="polite">
          {msg || L("Ищем…", "Searching…")}
        </div>
      )}
    </div>
  );
}
