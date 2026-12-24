import { computed, type ReadonlySignal } from "@preact/signals";
import type { FieldModelOptions } from "../../map/fieldModels";
import type { ModelItem } from "../../map/modelItems";
import { calendar, DAYS_PER_SEASON } from "../../sim/clock";
import { assignFields } from "../../sim/fields";
import { buildings, state, zones } from "../../simClient";

const itemMemos = new Map<number, { key: string; item: ModelItem }>();
let lastItems: ModelItem[] = [];

/** 3D fences, cart gates, corner cairns, and autumn harvest stooks for farm fields. */
export function fieldModelItems(clock?: ReadonlySignal<number>): ReadonlySignal<ModelItem[]> {
  return computed(() => {
    const fs = zones.value?.fields;
    if (!fs) return lastItems;
    const blds = buildings.value ?? {};
    const s = state.value;
    const assign = assignFields(fs, blds);
    const progress = s?.fieldProgress ?? {};
    const mins = clock?.value ?? s?.gameMinutes ?? 0;
    const cal = calendar(mins);
    const u = (cal.dayOfYear - 1) / DAYS_PER_SEASON;
    const ploughed = u < 1.95 || u >= 2.75;

    const out: ModelItem[] = [];
    let changed = fs.length === 0 && lastItems.length > 0;
    const seen = new Set<number>();

    for (const f of fs) {
      seen.add(f.id);
      const farmId = assign.get(f.id);
      const worked = farmId !== undefined;
      const farm = worked ? blds[farmId] : undefined;
      const gateTarget: [number, number] | null = farm ? [Math.round(farm.lot.cx), Math.round(farm.lot.cy)] : null;
      const w = progress[f.id];
      const harvBand = worked && !ploughed && w ? Math.floor(Math.min(w.harv, w.sown) * 4) / 4 : 0;
      const ptsKey = f.pts.map((p) => `${p[0]},${p[1]}`).join(";");
      const key = `${worked ? 1 : 0}|${harvBand}|${ploughed ? 1 : 0}|${gateTarget ? `${gateTarget[0]},${gateTarget[1]}` : ""}|${ptsKey}`;

      const memo = itemMemos.get(f.id);
      if (memo && memo.key === key) {
        out.push(memo.item);
        continue;
      }
      const fieldOpts: FieldModelOptions = { worked, harvBand, ploughed, gateTarget };
      const item: ModelItem = {
        id: `fld${f.id}`,
        ring: f.pts.map((p) => [p[0], p[1]]),
        height: 1.4,
        kind: "field",
        progress: 1,
        style: "field",
        seed: f.id,
        field: fieldOpts,
      };
      itemMemos.set(f.id, { key, item });
      out.push(item);
      changed = true;
    }

    for (const id of [...itemMemos.keys()]) {
      if (!seen.has(id)) {
        itemMemos.delete(id);
        changed = true;
      }
    }
    if (!changed && out.length === lastItems.length) return lastItems;
    return (lastItems = out);
  });
}
