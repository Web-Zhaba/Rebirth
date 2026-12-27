import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { L, lang } from "../i18n";
import { Icon } from "./Icon";
import type { View } from "../view/view";
import { ResourceSources } from "./ResourceSources";
import { ReadNote } from "./ResourceMarket";
import { hudGroups } from "./resourceHudModel";
import type { ResourcePort, TownRead } from "./resourcePort";
import { useRead } from "./resourceRead";
import { batchKey, batchName, money, qty, tr } from "./resourceText";

function Storage({ town, port }: { town: TownRead; port: ResourcePort }) {
  return <>
    <h3>{L("Заполнение складов", "Storage use")}</h3>
    <dl>{town.supply?.map(s => (
      <div key={s.name[0]}><dt>{tr(s.name)}</dt>
        <dd>{s.used.toLocaleString(lang)} / {s.capacity.toLocaleString(lang)} {tr(s.unit)}</dd>
      </div>
    ))}</dl>
    <h3>{L("В пути", "Incoming shipments")}</h3>
    {town.incoming.length ? <dl>{town.incoming.map((b, i) => (
      <div key={batchKey(b) + i}><dt>{batchName(port.registry, b)}</dt><dd>{qty(port.registry, b.itemId, b.q)}</dd></div>
    ))}</dl> : <p>{L("Нет поставок", "No shipments")}</p>}
    <h3>{L("Поселение", "Settlement")}</h3>
    <dl>
      <div><dt>{L("Свободная казна", "Spendable treasury")}</dt><dd>{money(town.treasuryMinor)}</dd></div>
      {town.household && <div><dt>{L("Быт", "Household")}</dt><dd>{tr(town.household)}</dd></div>}
      {town.work && <div><dt>{L("Готовность к работе", "Work readiness")}</dt><dd>{tr(town.work)}</dd></div>}
    </dl>
  </>;
}

/** Detailed balances and lots use the same snapshot. Hovering never requests this read. */
export function ResourceBook({ port, item, view, close }: { port: ResourcePort; item?: string; view?: View; close: () => void }) {
  const read = useRead("town", () => port.town(), port.revision.value);
  const town = read.value, registry = port.registry;
  const [query, search] = useState("");
  const [storage, showStorage] = useState(false);
  const [expanded, expand] = useState(item);
  const body = useRef<HTMLDivElement>(null);
  const ready = !!town;
  useLayoutEffect(() => {
    const list = body.current;
    if (!list) return;
    const target = !storage && !query && item && list.querySelector(".is-selected");
    list.scrollTop = target ? list.scrollTop + target.getBoundingClientRect().top - list.getBoundingClientRect().top - 4 : 0;
  }, [ready, item, storage, query]);

  const catalog = town ? hudGroups(registry, town.era, town.stock) : [];
  const term = query.trim().toLocaleLowerCase(lang);
  const groups = catalog.map(g => ({
    ...g, rows: g.rows.filter(({ d }) => d.names[lang].toLocaleLowerCase(lang).includes(term)),
  })).filter(g => g.rows.length);
  const lots = new Map<string, NonNullable<TownRead["stockDetails"]>[number][]>();
  for (const b of town?.stockDetails ?? []) {
    const rows = lots.get(b.itemId);
    if (rows) rows.push(b);
    else lots.set(b.itemId, [b]);
  }

  return <>
    <div class="rv-sections">
      <button type="button" aria-pressed={!storage} onClick={() => showStorage(false)}>{L("Товары", "Goods")}</button>
      <button type="button" aria-pressed={storage} onClick={() => showStorage(true)}>{L("Склады и поставки", "Storage and deliveries")}</button>
    </div>
    {!storage && <label class="rv-find">
      <Icon name="search" size={16} />
      <input type="search" placeholder={L("Найти товар", "Find goods")} aria-label={L("Найти товар", "Find goods")}
        value={query} onInput={e => search(e.currentTarget.value)} />
      <span aria-live="polite">{groups.reduce((n, g) => n + g.rows.length, 0)} / {catalog.reduce((n, g) => n + g.rows.length, 0)}</span>
    </label>}
    <div ref={body} class="rv-detail-body" tabIndex={0}>
      {!town ? <ReadNote error={read.failed} retry={read.reload} /> : storage ? <Storage port={port} town={town} /> : <>
        {town.stock.truncated && <p>{L("Показана часть запасов и партий", "Partial stock and batch data")}</p>}
        {!groups.length && <p>{L("Товары не найдены", "No matching goods")}</p>}
        {groups.map(g => <section key={g.id}>
          <h3><Icon name={g.icon} size={17} />{L(g.ru, g.en)}</h3>
          {g.rows.map(({ d, q, missing }) => (
            <article key={d.id} data-item-id={d.id} data-q={q ?? undefined}
              class={d.id === expanded ? "is-selected" : missing ? "is-missing" : q === 0 ? "is-empty" : ""}>
              <button type="button" class="rv-stock-row" aria-expanded={expanded === d.id}
                title={L("Где получить", "Where to get it")} onClick={() => expand(expanded === d.id ? undefined : d.id)}>
                <span>{missing && <Icon name="warning" size={14} />}{d.names[lang]}</span>
                <b>{q === null ? "—" : qty(registry, d.id, q)}</b>
                <Icon name="caretDown" size={13} />
              </button>
              {lots.get(d.id)?.map((b, i) => {
                const state = batchName(registry, b).split(" · ").slice(1);
                return <div key={batchKey(b) + i} class="rv-lot">
                  <span>{[tr(b.location), ...state].join(" · ")}</span><span>{qty(registry, d.id, b.q)}</span>
                </div>;
              })}
              {expanded === d.id && <ResourceSources item={d.id} era={town.era} registry={registry} view={view} close={close} />}
            </article>
          ))}
        </section>)}
      </>}
    </div>
  </>;
}
