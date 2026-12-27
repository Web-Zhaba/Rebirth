import { signal } from "@preact/signals";
import { STARTER_FLAG_POS } from "../buildings/starter";
import { ARRIVAL_FLAG_DELAY_MS } from "../map/foundingAnim";
import type { FlagDesign } from "../sim/heraldry";
import type { BiomeKey } from "../world/biomeCatalog";
import { makeFrame } from "../world/frame";
import { arrivalClock } from "./foundingFlight";
import type { LngLat, ScreenPoint, View } from "./view";

// Root view state for the 3D founding staging scene.
// UI imports only this root view module (never view/engine/*); view/engine/foundingScene.ts
// reads these signals every frame to animate the sky-dropping flag, road rollout, starter buildings
// and live style-switch rebuilds directly on the WebGPU globe.

export interface FoundingStaging {
  readonly lngLat: LngLat;
  readonly cultureId: string;
  readonly prevCultureId: string | null;
  readonly biomeKey?: BiomeKey;
  readonly elevationM?: number;
  readonly flag: FlagDesign;
  readonly mode: "staging" | "retracting";
  readonly clock: ReturnType<typeof arrivalClock>;
  readonly styleChangedAt: number | null;
  readonly retractStartedAt: number | null;
  readonly flagEditedAt: number | null;
}

export const foundingCue = signal<"approach" | "impact" | "ready">("ready");
export const foundingStaging = signal<FoundingStaging | null>(null);

// Set true right before founding from the staging scene so main.ts flies smoothly to town scale
// instead of snapping with jumpTo, and the staging mesh stays visible until live town models land.
export const foundingHandoffPending = signal(false);

export function startFoundingStaging(params: {
  lngLat: LngLat;
  cultureId: string;
  biomeKey?: BiomeKey;
  elevationM?: number;
  flag: FlagDesign;
}) {
  const clock = arrivalClock(performance.now());
  foundingCue.value = "approach";
  foundingStaging.value = {
    lngLat: [params.lngLat[0], params.lngLat[1]],
    cultureId: params.cultureId,
    prevCultureId: null,
    biomeKey: params.biomeKey,
    elevationM: params.elevationM,
    flag: params.flag,
    mode: "staging",
    clock,
    styleChangedAt: null,
    retractStartedAt: null,
    flagEditedAt: null,
  };
  return clock;
}

export function finishFoundingArrival(): void {
  foundingStaging.peek()?.clock.finish(performance.now());
  foundingCue.value = "ready";
}

export function updateFoundingStyle(cultureId: string): void {
  const cur = foundingStaging.peek();
  if (!cur || cur.mode !== "staging" || cur.cultureId === cultureId) return;
  foundingStaging.value = {
    ...cur,
    prevCultureId: cur.cultureId,
    cultureId,
    styleChangedAt: performance.now(),
  };
}

export function updateFoundingSurvey(biomeKey?: BiomeKey, elevationM?: number): void {
  const cur = foundingStaging.peek();
  if (!cur) return;
  if (cur.biomeKey === biomeKey && cur.elevationM === elevationM) return;
  foundingStaging.value = { ...cur, biomeKey, elevationM };
}

export function updateFoundingFlag(flag: FlagDesign): void {
  const cur = foundingStaging.peek();
  if (!cur) return;
  foundingStaging.value = { ...cur, flag, flagEditedAt: performance.now() };
}

export function retractFoundingStaging(): void {
  const cur = foundingStaging.peek();
  if (!cur || cur.mode === "retracting") return;
  if (cur.clock.elapsed(performance.now()) <= ARRIVAL_FLAG_DELAY_MS) {
    clearFoundingStaging();
    return;
  }
  foundingStaging.value = {
    ...cur,
    mode: "retracting",
    retractStartedAt: performance.now(),
  };
}

export function clearFoundingStaging(): void {
  foundingStaging.value = null;
}

// Projects the founding flagpole base in CSS pixels on screen, or null when offscreen/behind globe.
export function projectFoundingFlag(view: View, lngLat: LngLat): ScreenPoint | null {
  const tf = makeFrame(lngLat[1], lngLat[0]);
  const [lng, lat] = tf.toLngLat(STARTER_FLAG_POS[0], STARTER_FLAG_POS[1]);
  const pt = view.projectSurface ? view.projectSurface([lng, lat]) : view.project([lng, lat]);
  if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
  const [w, h] = view.size();
  if (pt[0] < -40 || pt[1] < -40 || pt[0] > w + 40 || pt[1] > h + 40) return null;
  return pt;
}

// Hit-test clicks near the 3D flagpole/banner shaft so players can click the flag itself to customize it.
export function hitFoundingFlag(view: View, lngLat: LngLat, clickPt: ScreenPoint): boolean {
  const base = projectFoundingFlag(view, lngLat);
  if (!base) return false;
  const mpp = Math.max(0.05, view.metersPerPixel());
  const polePx = Math.min(180, Math.max(42, 10 / mpp));
  const bannerW = Math.min(110, Math.max(36, 4.2 / mpp));
  const dx = clickPt[0] - base[0];
  const dy = clickPt[1] - base[1];
  return dx >= -26 && dx <= bannerW + 24 && dy <= 22 && dy >= -(polePx + 24);
}
