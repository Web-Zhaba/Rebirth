import { L } from "../i18n";
import { lockOf, pickTool } from "../map/toolPick";
import { tool, toolOfTemplate } from "../map/tools";
import { isFarm } from "../sim/buildings";
import type { ItemRegistry } from "../sim/itemTypes";
import { campaignNames } from "../sim/resourceEraText";
import { TECHS } from "../sim/tech";
import { frame, state } from "../simClient";
import { atLeastAsClose, CLOSE_UP_MPP } from "../view/scale";
import { selectedBuilding, selectedClearing } from "../view/selection";
import type { View } from "../view/view";
import { Icon } from "./Icon";
import { openPanel } from "./panels";
import { itemSources, producerSite } from "./resourceSourceModel";
import { qty, sku, tr } from "./resourceText";

type Source = ReturnType<typeof itemSources>[number];

function sourceHints(source: Source, registry: ItemRegistry) {
  const hints: string[] = [];
  if (isFarm(source.template)) hints.push(L("Нужно поле рядом с фермой", "Requires a nearby field"));
  if (source.orders.some(r => r.outputs.some(o => o.byproduct))) {
    hints.push(L("Можно выбрать долю волокна", "Choose the fibre share"));
  }
  for (const recipe of source.orders) {
    if (recipe.inputs.length) {
      hints.push(recipe.inputs.map(i => i.ids.map(id => sku(registry, id)).join(" / ") + " " +
        qty(registry, i.ids[0], i.q)).join(" + "));
    } else if (recipe.id === "hunt") {
      hints.push(L("Вместе с мясом охотники приносят шкуры", "Hunters bring back hides with meat"));
    }
  }
  return hints;
}

export function ResourceSources({ item, era, registry, view, close }: {
  item: string; era: number; registry: ItemRegistry; view?: View; close: () => void;
}) {
  const town = state.value;
  const sites = Object.values(town?.buildings ?? {});
  const sources = itemSources(item, era);
  return <section class="rv-sources">
    <strong>{L("Где получить", "Where to get it")}</strong>
    {!sources.length && <p>{L("Местного производства нет. Проверьте предложения на рынке.", "No local production. Check market offers.")}</p>}
    {sources.map(source => {
      const b = producerSite(source.template, sites);
      const placement = toolOfTemplate(source.template);
      const lock = !b && placement && lockOf(placement.tool, placement.variant);
      const research = source.orders.map(r => r.unlock);
      const needed = research.every(id => id && !town?.progress.techs.includes(id)) && research[0];
      const tech = needed && (TECHS.find(t => t.id === needed)?.name ?? (campaignNames[needed] && tr(campaignNames[needed])));
      const action = b ? L("Показать", "Show") : lock ? L("Исследования", "Research") : L("Построить", "Build");
      const go = () => {
        if (b) {
          tool.value = null;
          selectedClearing.value = null;
          selectedBuilding.value = b.id;
          const f = frame.peek();
          if (f && view) view.flyTo({ center: f.toLngLat(b.lot.cx, b.lot.cy), mpp: atLeastAsClose(view.metersPerPixel(), CLOSE_UP_MPP) });
        } else if (lock) openPanel("tech");
        else if (placement && pickTool(placement.tool, placement.variant)) openPanel(null);
        else return;
        close();
      };
      return <div key={source.template}>
        <button type="button" onClick={go} disabled={!b && !placement}>
          <span>{source.name}{b && b.state !== "active" && L(" · стройка", " · construction")}</span>
          <span>{action} <Icon name="arrowRight" size={13} /></span>
        </button>
        {(lock || tech) && <small>{lock || tech}</small>}
        {sourceHints(source, registry).map(hint => <small key={hint}>{hint}</small>)}
      </div>;
    })}
  </section>;
}
