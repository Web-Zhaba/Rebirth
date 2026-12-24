import { computed, effect, signal } from "@preact/signals";
import { L } from "../../i18n";
import { isRoadTool, tool } from "../../map/tools";
import type { Neighbor } from "../../sim/region";
import { state } from "../../simClient";
import { TOWN_START_MPP } from "../scale";
import type { View, ViewMarker } from "../view";

export function attachNeighborMarkers(view: View, select: (neighbor: Neighbor) => void): void {
  const markers: ViewMarker[] = [];
  const region = computed(() => state.value?.region);
  const withinRange = signal(false);
  const updateRange = () => {
    const mpp = view.metersPerPixel();
    withinRange.value = mpp >= TOWN_START_MPP / 2 && mpp <= 350;
  };
  view.on("moveend", updateRange);
  updateRange();

  effect(() => {
    const r = region.value;
    const selected = tool.value;
    const drawingRoad = selected !== null && isRoadTool(selected);
    for (const marker of markers.splice(0)) marker.remove();
    if (!withinRange.value) return;
    for (const n of r?.neighbors ?? []) {
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = "map-badge map-badge-build";
      // Let the road tool reach the actual gate, even under a marker.
      if (drawingRoad) {
        pin.style.pointerEvents = "none";
        pin.tabIndex = -1;
      }
      pin.textContent = L(...n.name);
      pin.title = L("Показать соседнее поселение", "Show the neighboring settlement");
      pin.addEventListener("click", (event) => {
        event.stopPropagation();
        select(n);
      });
      markers.push(view.addMarker({ element: pin, anchor: "bottom" }, [n.lng, n.lat]));
    }
  });
}
