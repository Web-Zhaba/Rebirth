import { computed } from "@preact/signals";
import { fpView, state } from "../../simClient";
import type { ModelItem } from "../../map/modelItems";
import { foodPatches, wildFoodHeight } from "../../sim/forage";
import { dayOf } from "../../sim/time";

let lastKey = "";
let lastWorld: ReturnType<typeof state.peek> | null = null;
let last: ModelItem[] = [];

// Render the same plant ids the sim accepts. Keep geometry bounded to the avatar's vicinity.
export const wildFoodItems = computed<ModelItem[]>(() => {
  const s = state.value;
  const fp = fpView.value;
  if (!s || !fp?.active || !s.wildland) {
    lastWorld = null;
    return last.length ? (last = []) : last;
  }
  const x = Math.floor(fp.x / 8) * 8 + 4;
  const y = Math.floor(fp.y / 8) * 8 + 4;
  const key = `${x}/${y}/${dayOf(s.gameMinutes)}/${s.weather.now.temp < -3}/${s.weather.snowpack > .045}`;
  if (key === lastKey && lastWorld?.wildland === s.wildland && lastWorld.forageUntil === s.forageUntil
      && lastWorld.buildings === s.buildings && lastWorld.clearings === s.clearings && lastWorld.fieldPatches === s.fieldPatches) return last;
  lastKey = key;
  lastWorld = s;
  last = [...foodPatches(s, x, y, 44)].map(p => ({
    id: `wild-${p.id}`, kind: `wild:${p.kind}`, seed: p.id + 1,
    ring: [[p.x - .62, p.y - .62], [p.x + .62, p.y - .62], [p.x + .62, p.y + .62], [p.x - .62, p.y + .62]],
    height: wildFoodHeight(p.kind), progress: 1, style: "patch", radius: .62,
  }));
  return last;
});
