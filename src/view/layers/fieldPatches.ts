import { computed, type ReadonlySignal } from "@preact/signals";
import type { ModelItem } from "../../map/modelItems";
import { SIGNS } from "../../sim/weatherSigns";
import { standAnchor } from "../engine/incidentMath";
import { state } from "../../simClient";

const itemMemos = new Map<number, { key: string; item: ModelItem }>();
let lastItems: ModelItem[] = [];

/** 3D markers for depleted and recovering field-work patches (coupes, fishing spots, ...). */
export const fieldPatchItems: ReadonlySignal<ModelItem[]> = computed(() => {
  const s = state.value;
  const list = s?.fieldPatches;
  if (!list) return lastItems;
  const frozen = (s?.weather?.ice ?? 0) > SIGNS.iceAbove;
  const out: ModelItem[] = [];
  let changed = list.length === 0 && lastItems.length > 0;
  const seen = new Set<number>();

  for (const p of list) {
    let variant: string | null = null;
    let height = 0.6;
    if (p.kind === "forestry") {
      if (p.phase === "recovering" && p.progress >= 0.35) continue;
      const burned = p.burned && p.phase === "depleted";
      variant = burned ? "forestry:burned" : p.phase === "depleted" ? "forestry:felled" : "forestry:sapling";
      height = burned ? 5.2 : p.phase === "depleted" ? 0.6 : 1.3;
    } else if (p.kind === "fishing") {
      const prefix = frozen ? "ice_" : "";
      variant = `fishing:${prefix}${p.phase}`;
      height = 0.8;
    }
    if (!variant) continue;

    seen.add(p.id);
    const memo = itemMemos.get(p.id);
    const key = `${variant}:${p.x}:${p.y}:${p.r}`;
    if (memo && memo.key === key) {
      out.push(memo.item);
      continue;
    }
    const [x, y] = p.burned ? standAnchor(p.x, p.y) : [p.x, p.y];
    const r = p.r;
    const item: ModelItem = {
      id: `fp${p.id}`,
      ring: [
        [x - r, y - r],
        [x + r, y - r],
        [x + r, y + r],
        [x - r, y + r],
      ],
      height,
      kind: variant,
      progress: 1,
      style: "patch",
      radius: r,
      seed: p.id * 2654435761,
    };
    itemMemos.set(p.id, { key, item });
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
