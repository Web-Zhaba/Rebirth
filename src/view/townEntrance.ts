import { signal } from "@preact/signals";
import { prefersReducedMotion } from "../map/motion";
import type { Camera, LngLat, View } from "./view";

// The first running town and the founding preview share the plaza as their pivot.
// The mesh swap can complete in one frame, well before the camera has settled.
export const ENTRANCE_MS = 4900;
export const townEntrance = signal<"leaving" | "flight" | "controls" | null>(null);

function ease(start: number, end: number, k: number) {
  const u = Math.max(0, Math.min(1, (k - start) / (end - start)));
  return u * u * (3 - 2 * u);
}

export function townGoal(center: LngLat, [width, height]: [number, number]): Camera {
  return { center, distance: 198 * Math.max(1, height / Math.max(1, width)), heading: 24, pitch: 46 };
}

// A low pass between the houses, then a crane up to a playable neighbourhood view.
// The camera may have been moved since the plaza preview, so avoid diving through
// the ground or overshooting the pitch when starting from a close inspection.
export function townFlight(distance: number, pitch: number) {
  const depth = Math.max(0, Math.min(.51, 1 - 43 / Math.max(1, distance)));
  return (k: number) => {
    const approach = ease(0, .35, k);
    const rise = ease(.35, 1, k);
    const arc = approach * (1 - rise);
    return {
      travel: rise,
      turn: ease(.015, .96, k),
      tilt: rise,
      distanceScale: 1 - depth * arc,
      pitchOffset: (76 - pitch) * arc,
    };
  };
}

let blend = 1;
let started: number | null = null;
let destination: Camera | null = null;
let settle: { from: number; at: number } | null = null;
export const townBlend = () => blend;

export function enterTown(view: View, center: LngLat) {
  const goal = townGoal(center, view.size());
  finish();
  if (prefersReducedMotion()) {
    view.jumpTo(goal);
    blend = 0;
    settle = { from: 0, at: performance.now() };
    return;
  }
  const { distance, pitch, center: from } = view.camera();
  const near = distance < 500 && Math.hypot(from[0] - center[0], from[1] - center[1]) < .00025;
  destination = goal;
  blend = 0;
  townEntrance.value = "leaving";
  view.flyTo(goal, { duration: ENTRANCE_MS, profile: near ? townFlight(distance, pitch) : undefined });
}

export function skipTownEntrance(view: View) {
  if (!destination) return;
  view.jumpTo(destination);
  destination = null;
  townEntrance.value = null;
  // Give control back immediately, keeping the light continuous across the cut.
  settle = { from: blend, at: performance.now() };
}

function finish() {
  started = null;
  destination = null;
  settle = null;
  blend = 1;
  townEntrance.value = null;
}

// Run before the camera and every lighting/weather consumer, using the same RAF
// stamp as the flight. Waiting for the worker never eats into the first shot.
export function advanceTownEntrance(now: number) {
  if (settle) {
    blend = settle.from + (1 - settle.from) * ease(0, 900, now - settle.at);
    if (blend >= 1) finish();
    return;
  }
  if (!destination) return;
  started ??= now;
  const k = (now - started) / ENTRANCE_MS;
  if (k >= 1) return finish();
  blend = ease(.03, .86, k);
  townEntrance.value = k < .075 ? "leaving" : k < .87 ? "flight" : "controls";
}
