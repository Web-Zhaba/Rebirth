import { ARRIVAL_DURATION_MS, ARRIVAL_FLAG_DELAY_MS, ARRIVAL_FLAG_IMPACT_AT_MS } from "../map/foundingAnim";
import type { CameraGoal, LngLat } from "./view";

function smooth(start: number, end: number, t: number) {
  const x = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

// Short adjustments should stay quick. Only the first descent from orbit needs
// the full travel time to read the coastline and the surrounding landscape.
export function surveyFlight(distance: number, targetDistance: number) {
  const octaves = Math.max(0, Math.log2(distance / targetDistance));
  return {
    duration: Math.min(2850, 650 + 200 * octaves),
    profile: (k: number) => ({
      travel: smooth(0, 1, k), turn: smooth(.16, 1, k), tilt: smooth(.38, 1, k),
      distanceScale: 1, pitchOffset: 0,
    }),
  };
}

export function plazaGoal(center: LngLat, [width, height]: [number, number]): CameraGoal {
  // Fit the 48 m road on portrait displays. A fixed distance on desktop keeps
  // the banner the same fraction of the frame on high and low resolution screens.
  return { center, distance: Math.max(92, 92 * height / Math.max(1, width)), pitch: 55, heading: -24 };
}

// Move in to the flag, keep circling through the impact, and open the frame
// for the houses. The pullback begins gently as the banner catches the wind.
export function plazaFlight(k: number) {
  const ms = k * ARRIVAL_DURATION_MS;
  const travel = smooth(0, 2010, ms);
  const close = smooth(420, 2110, ms) * (1 - smooth(ARRIVAL_FLAG_IMPACT_AT_MS, ARRIVAL_DURATION_MS, ms));
  return {
    travel,
    turn: smooth(0, ARRIVAL_DURATION_MS, ms),
    tilt: smooth(100, 1770, ms),
    distanceScale: 1 - .55 * close,
    pitchOffset: 19 * close,
  };
}

// The camera and the scene read the same clock. Stream terrain during approach,
// pausing just before the drop if the elevation at the site is still unknown.
export function arrivalClock(start: number) {
  let readyAt: number | null = null;
  let skippedAt: number | null = null;
  return {
    ready(now: number) { readyAt ??= now; },
    finish(now: number) { skippedAt ??= now; },
    elapsed(now: number) {
      if (skippedAt !== null) return ARRIVAL_DURATION_MS + Math.max(0, now - skippedAt);
      const wait = Math.max(0, (readyAt ?? now) - start - ARRIVAL_FLAG_DELAY_MS);
      return Math.max(0, now - start - wait);
    },
  };
}
