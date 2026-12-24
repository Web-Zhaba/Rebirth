import { frozenStyleId } from "../../sim/cultureCatalog";
import { computed } from "@preact/signals";
import type { ModelItem } from "../../map/modelItems";
import { shelterRing } from "../../sim/shelters";
import type { TemporaryShelter } from "../../sim/types";
import { state } from "../../simClient";

const EMPTY: (TemporaryShelter & { id: number })[] = [];
const sites = computed(() => state.value?.shelters ?? EMPTY);

export const shelterClearings = computed(() => sites.value.map((s) => shelterRing(s, 1.2)));
export const shelterItems = computed(() => sites.value.map((s): ModelItem => ({
  id: `shelter:${s.id}`, kind: s.kind, ring: shelterRing(s), progress: 1,
  height: s.kind === "leanTo" ? 2.45 : 2.15, style: "shelter", styleId:frozenStyleId(s),
})));