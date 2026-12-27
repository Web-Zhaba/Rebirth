import { L, lang } from "../i18n";
import type { Batch } from "../sim/itemTypes";
import type { WorkRead } from "../sim/resourceRead";
import { harvestChoices } from "./harvestModel";
import { Button } from "./kit";
import { ReadNote } from "./ResourceMarket";
import type { ResourcePort } from "./resourcePort";
import { useRead, useAction } from "./resourceRead";
import { batchName, qty, tr } from "./resourceText";

type Choice = WorkRead["choices"][number];
const hours = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });

export function Workshop({ port, id }: { port: ResourcePort; id: number }) {
  const d = useRead(port.workplace ? "work:" + id : "", () => port.workplace!(id), port.revision.value);
  const a = useAction(), v = d.value;
  if (!port.workplace || v === null) return null;
  if (!v) return <ReadNote error={d.failed} retry={d.reload} />;
  const list = (rows: readonly Batch[]) => rows.map(b => batchName(port.registry, b) + " " + qty(port.registry, b.itemId, b.q)).join(", ");
  const assign = (c: Choice) => void a.run(() => port.setWork!(id, c.id, c.quality, c.mode), d.reload);
  const current = v.choices.find(c => c.id === v.current && (!v.currentMode || c.mode === v.currentMode)
    && (!v.currentQuality || c.quality === v.currentQuality));
  const crops = harvestChoices(v);
  const other = v.choices.filter(c => !crops.includes(c));
  const names = [L("Еда", "Food"), L("Смешанный", "Mixed"), L("Волокно", "Fibre")];
  const selected = current ? crops.indexOf(current) : -1;
  const fibreShare = crops.length ? Math.round(crops[1].outputs[1].q * 100 / (crops[1].outputs[0].q + crops[1].outputs[1].q)) : 0;
  const descriptions = [
    L("100% еды", "100% food"),
    L(`${100 - fibreShare}% еды и ${fibreShare}% волокна`, `${100 - fibreShare}% food and ${fibreShare}% fibre`),
    L("100% волокна", "100% fibre"),
  ];
  return <>
    {!!crops.length && <section class="rv-harvest">
      <strong>{L("Урожай", "Harvest")}</strong>
      <div role="group" aria-label={L("Состав урожая", "Harvest mix")}>
        {crops.map((c, i) => <button key={c.id} type="button" aria-pressed={i === selected}
          disabled={!port.setWork || a.busy || !!c.reason} title={c.reason ? tr(c.reason) : descriptions[i]}
          onClick={() => { if (i !== selected) assign(c); }}>{names[i]}</button>)}
      </div>
      <span role="status">{selected >= 0 ? descriptions[selected] : current && tr(current.name)}</span>
      {crops[0].reason && <p>{tr(crops[0].reason)}</p>}
    </section>}
    {!!other.length && <details class="rv-book">
      <summary>{crops.length ? L("Другие работы", "Other work") : L("Режим мастерской", "Workshop mode")}</summary>
      {current && <p>{L("Текущий рецепт", "Current recipe")} · {tr(current.name)}</p>}
      {[v.machine, v.energy, v.maintenance, v.fallback].map((p, i) => p && <p key={i}>{tr(p)}</p>)}
      {other.map((c, i) => <div class="rv-recipe" key={i}>
        <b>{tr(c.name)}</b>{c.hours > 0 && <> · {hours.format(c.hours)} {L("ч", "h")}</>}
        {!!c.inputs.length && <p>{L("Нужно", "Requires")} · {list(c.inputs)}</p>}
        {!!c.outputs.length && <p>{L("Выход", "Yield")} · {list(c.outputs)}</p>}
        {c.reason && <p>{tr(c.reason)}</p>}
        {port.setWork && <Button disabled={a.busy || !!c.reason || current === c} onClick={() => assign(c)}>
          {current === c ? L("Назначено", "Assigned") : L("Назначить", "Assign")}
        </Button>}
      </div>)}
    </details>}
    {a.message && <p role="alert">{a.message}</p>}
  </>;
}
