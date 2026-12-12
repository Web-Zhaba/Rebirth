import { computed, signal } from "@preact/signals";
import type { Rest } from "../map/life";
import type { WorkSpot } from "../map/modelGeometry";
import { frame, lifeRests } from "../simClient";
import type { Frame } from "../world/frame";

export const seatedWorkSpots = signal<{ frame: Frame; buildings: ReadonlyMap<number, readonly WorkSpot[]> } | null>(null);

export function bindWorkSpots(rests: Rest[], buildings: ReadonlyMap<number, readonly WorkSpot[]>): Rest[] {
  if (buildings.size === 0) return rests;
  return rests.map((rest) => {
    const work = rest.work;
    if (!work?.station) return rest;
    const spot = buildings.get(work.station.building)?.[work.station.index];
    return spot ? { ...rest, work: { ...work, ...spot } } : rest;
  });
}

// The figures and the follow camera use the same positions, from the meshes seated for this town.
export const displayedRests = computed(() => {
  const rests = lifeRests.value;
  const spots = seatedWorkSpots.value;
  return spots && spots.frame === frame.value ? bindWorkSpots(rests, spots.buildings) : rests;
});
