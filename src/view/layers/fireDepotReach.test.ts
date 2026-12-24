import { describe, expect, it, vi } from "vitest";
import { frame, state } from "../../simClient";
import { lotFront } from "../../sim/people";
import type { Building, ClientState } from "../../sim/types";
import { makeFrame } from "../../world/frame";
import { selectedBuilding } from "../selection";
import { attachServiceReach, serviceReach } from "./reach";

vi.mock("../../simClient", async () => {
  const { signal, computed } = await import("@preact/signals");
  const state = signal<ClientState | null>(null);
  return { state, frame: signal(null), buildings: computed(() => state.value?.buildings ?? null), roads: computed(() => state.value?.roads ?? null) };
});
vi.mock("../../map/tools", async () => {
  const { signal } = await import("@preact/signals");
  return { tool: signal(null), placeReach: signal(null), overlay: signal("none"), manualOverlay: signal("none") };
});

describe("fire depot radius on the map", () => {
  it("draws the selected depot's ring with its exact response radius, updates it and clears on deselection", () => {
    const f = makeFrame(59, 38);
    const depot = { id: 1, template: "fireDepot", state: "active",
      lot: { cx: 15, cy: 10, angle: 0, w: 1, d: 1 }, side: 1 } as Building;
    const [x, y] = lotFront(depot);
    frame.value = f;
    attachServiceReach();
    try {
      state.value = { buildings: { 1: depot } } as unknown as ClientState;
      selectedBuilding.value = 1;
      const radius = () => {
        const feature = serviceReach.value.features[0];
        expect(feature.geometry.type).toBe("LineString");
        if (feature.geometry.type !== "LineString") throw new Error("Expected radius ring");
        expect(feature.geometry.coordinates).toHaveLength(65);
        for (const [lng, lat] of feature.geometry.coordinates) {
          const [px, py] = f.toLocal(lng, lat);
          expect(Math.hypot(px - x, py - y)).toBeCloseTo(state.value!.buildings[1].fireRadius ?? 150, 6);
        }
      };
      radius();
      state.value = { buildings: { 1: { ...depot, fireRadius: 275 } } } as unknown as ClientState;
      radius();
      selectedBuilding.value = null;
      expect(serviceReach.value.features).toEqual([]);
    } finally {
      selectedBuilding.value = null;
      frame.value = null;
      state.value = null;
    }
  });
});
