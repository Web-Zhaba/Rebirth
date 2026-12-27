import { createPortal } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { L, lang } from "../i18n";
import type { View } from "../view/view";
import { Icon } from "./Icon";
import { IconButton } from "./kit";
import { ResourceBook } from "./ResourceBook";
import { hudGroups, type HudGroup } from "./resourceHudModel";
import type { ResourcePort } from "./resourcePort";
import { useRead } from "./resourceRead";
import { money, qty, unit } from "./resourceText";
import { formatFoodDuration, LOW_FOOD_DAYS } from "./topbarModel";
import "./resourceLedger.css";

export function useResourceSummary(port: ResourcePort) {
  return useRead("summary", () => port.summary ? port.summary() : port.town(), port.revision.value);
}

export function ResourceLedger({ port, view }: { port: ResourcePort; view?: View }) {
  return <ResourceStocks port={port} read={useResourceSummary(port)} view={view} />;
}

type Popup = {
  trigger: HTMLButtonElement;
  group?: HudGroup["id"];
  item?: string;
  pinned: boolean;
  keyboard?: boolean;
};

const exact = new Intl.NumberFormat(lang, { maximumFractionDigits: 3 });
const compact = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
function shortTotal(total: number | null) {
  if (total === null) return "—";
  if (total > 0 && total < .1) return "<" + compact.format(.1);
  return compact.format(total);
}

function GroupList({ group, port, select }: {
  group: HudGroup; port: ResourcePort; select: (id: string) => void;
}) {
  return <div class="rv-preview-list">
    {group.rows.map(({ d, q, missing }) => (
      <button key={d.id} type="button" class={missing ? "is-missing" : q === 0 ? "is-empty" : ""}
        data-item-id={d.id} data-q={q ?? undefined} onClick={() => select(d.id)}>
        <span>{missing && <Icon name="warning" size={14} label={L("Нет в запасе", "Out of stock")} />}{d.names[lang]}</span>
        <b>{q === null ? "—" : qty(port.registry, d.id, q)}</b>
        <Icon name="arrowRight" size={14} />
      </button>
    ))}
  </div>;
}

export function ResourceStocks({ port, read, view }: { port: ResourcePort; read: ReturnType<typeof useResourceSummary>; view?: View }) {
  const summary = read.value;
  const groups = summary ? hudGroups(port.registry, summary.era, summary.stock) : [];
  const [popup, setPopup] = useState<Popup | null>(null);
  const group = groups.find(g => g.id === popup?.group);
  const ledger = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const cancel = () => window.clearTimeout(timer.current);
  const close = (restore: boolean) => {
    cancel();
    setPopup(null);
    if (restore) popup?.trigger.focus({ preventScroll: true });
  };
  const hover = (trigger: HTMLButtonElement, id: HudGroup["id"]) => {
    cancel();
    if (popup?.pinned) return;
    timer.current = window.setTimeout(() => setPopup({ trigger, group: id, pinned: false }), 120);
  };
  const leave = () => {
    cancel();
    if (popup && !popup.pinned) timer.current = window.setTimeout(() => setPopup(null), 220);
  };
  const pin = (trigger: HTMLButtonElement, keyboard: boolean, id?: HudGroup["id"]) => {
    cancel();
    if (popup?.pinned && popup.trigger === trigger && popup.group === id) return close(false);
    setPopup({ trigger, group: id, pinned: true, keyboard });
  };

  useLayoutEffect(() => cancel, []);
  // Both flanks must fit beside a truly centred ledger, including a long town or research name.
  useLayoutEffect(() => {
    const bar = ledger.current;
    const top = bar?.closest<HTMLElement>(".topbar");
    const town = top?.querySelector<HTMLElement>(".tb-plate:not([role=status])");
    const stats = top?.querySelector<HTMLElement>(".stats");
    const actions = top?.querySelector<HTMLElement>(".tb-end");
    if (!bar || !top || !town || !stats || !actions) return;
    const fit = () => {
      const style = getComputedStyle(top);
      const gap = parseFloat(style.columnGap);
      const side = Math.max(town.offsetWidth, stats.offsetWidth + gap + actions.offsetWidth);
      const space = top.clientWidth - 2 * (parseFloat(style.paddingLeft) + gap + side);
      bar.toggleAttribute("data-inline", bar.offsetWidth + 2 <= space);
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const plate of [top, town, stats, bar, actions]) observer.observe(plate);
    return () => observer.disconnect();
  }, [!!summary]);
  useLayoutEffect(() => {
    const el = sheet.current, bar = ledger.current;
    if (!popup || !el || !bar) return;
    const top = bar.closest(".topbar") ?? bar;
    const position = () => {
      const rect = popup.trigger.getBoundingClientRect();
      const left = Math.min(innerWidth - el.offsetWidth - 8, rect.left + (rect.width - el.offsetWidth) / 2);
      el.style.left = Math.max(8, Math.round(left)) + "px";
      el.style.top = Math.ceil(top.getBoundingClientRect().bottom + 4) + "px";
    };
    const outside = (e: Event) => {
      if (!el.contains(e.target as Node) && !bar.contains(e.target as Node)) close(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      e.stopPropagation();
      close(popup.pinned);
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(top);
    observer.observe(bar);
    observer.observe(popup.trigger);
    bar.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    if (!popup.group || popup.keyboard) {
      el.querySelector<HTMLElement>(popup.group ? "[data-item-id]" : ".rv-detail-close")?.focus({ preventScroll: true });
    }
    return () => {
      observer.disconnect();
      bar.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [popup]);

  const days = summary?.foodDays;
  const coverage = days == null ? "" : formatFoodDuration(days);
  const coins = summary ? money(summary.treasuryMinor) : "—";
  const all = L("Все запасы", "All stock");
  return <section class="rv-ledger" ref={ledger} aria-label={L("Запасы поселения", "Settlement stocks")}>
    <div class="rv-track" onWheel={e => {
      const track = e.currentTarget;
      if (track.scrollWidth > track.clientWidth && !e.deltaX && !e.ctrlKey) {
        track.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }}>
      {summary ? <>
        <span class="rv-coins" title={L("Казна", "Treasury") + " · " + coins} aria-label={L("Казна", "Treasury") + " " + coins}>
          <Icon name="value" size={20} />{coins.split(" ")[0]}
        </span>
        {groups.map(g => {
          const food = g.id === "food";
          const low = food && days != null && days < LOW_FOOD_DAYS;
          const missing = g.rows.filter(x => x.missing).map(x => x.d.names[lang]);
          const label = [L(g.ru, g.en), g.total === null ? L("Нет данных", "Unknown") : exact.format(g.total) + " " + unit(g.unit),
            food && coverage, low && L("Мало еды", "Low food"), missing.length && L("Нет", "Out of stock") + " " + missing.join(", ")].filter(Boolean).join(" · ");
          const active = group?.id === g.id;
          return <button type="button" key={g.id} data-group={g.id} data-total={g.total ?? undefined}
            class="rv-group" aria-label={label} aria-haspopup="dialog" aria-expanded={active}
            aria-controls={active ? "rv-stock-popup" : undefined}
            onPointerEnter={e => { if (e.pointerType === "mouse") hover(e.currentTarget, g.id); }}
            onPointerLeave={leave}
            onKeyDown={e => {
              if (e.key === "ArrowDown") { e.preventDefault(); pin(e.currentTarget, true, g.id); }
            }}
            onClick={e => pin(e.currentTarget, e.detail === 0, g.id)}>
            <Icon name={g.icon} size={20} />
            <span>{shortTotal(g.total)}{g.unit !== "piece" && <small> {unit(g.unit)}</small>}
              {food && coverage && <small class="rv-days">{coverage}</small>}
            </span>
            {(low || missing.length > 0) && <Icon name="warning" class="rv-alert" size={15} />}
          </button>;
        })}
      </> : read.failed
        ? <button type="button" onClick={read.reload}>{L("Нет данных · Повторить", "Unavailable · Retry")}</button>
        : <span role="status">{L("Читаем запасы…", "Reading stocks…")}</span>}
    </div>
    <button class="rv-all" type="button" title={all} aria-label={all} aria-haspopup="dialog"
      aria-expanded={!!popup && !group} aria-controls={popup && !group ? "rv-stock-popup" : undefined}
      onClick={e => pin(e.currentTarget, e.detail === 0)}>
      {summary?.stock.truncated && <Icon name="warning" class="rv-alert" label={L("Неполные данные", "Partial data")} size={15} />}
      <Icon name="notebook" size={18} /><span>{L("Запасы", "Stock")}</span>
    </button>
    {popup && createPortal(
      <section ref={sheet} class={group ? "rv-preview" : "rv-stockbook"} id="rv-stock-popup"
        role="dialog" aria-modal="false" aria-labelledby="rv-stock-title"
        onPointerEnter={cancel} onPointerLeave={leave}>
        <header class="rv-sheet-title">
          <h2 id="rv-stock-title"><Icon name={group?.icon ?? "notebook"} size={19} />
            {group ? L(group.ru, group.en) : L("Запасы поселения", "Settlement stocks")}</h2>
          {group && <b>{group.total === null ? "—" : exact.format(group.total) + " " + unit(group.unit)}</b>}
          <IconButton icon="close" class="rv-detail-close" label={L("Закрыть запасы", "Close stocks")} onClick={() => close(true)} />
        </header>
        {group ? <>
          {group.total === null && <p>{L("Данные неполные", "Partial data")}</p>}
          <GroupList key={group.id} group={group} port={port}
            select={item => setPopup({ trigger: popup.trigger, item, pinned: true })} />
        </> : <ResourceBook port={port} item={popup.item} view={view} close={() => close(false)} />}
      </section>, document.getElementById("ui") ?? document.body)}
  </section>;
}
