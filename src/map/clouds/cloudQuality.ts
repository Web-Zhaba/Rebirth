import { FADE_FROM, FADE_TO } from "./constants";
import type { CloudQuality } from "./settings";

// Pure decisions of the cloud layer: presets, target size, zoom fade and the
// "must the ray-march run again" rule.

export interface CloudPreset {
  scale: number; // render target size relative to the drawing buffer
  steps: number; // max ray-march steps
  lightSteps: number; // steps of the march toward the sun
  detail: boolean; // erosion by the detail noise
}

export const PRESETS: Record<CloudQuality, CloudPreset> = {
  low: { scale: 0.32, steps: 14, lightSteps: 1, detail: false },
  medium: { scale: 0.48, steps: 24, lightSteps: 2, detail: true },
  high: { scale: 0.65, steps: 36, lightSteps: 2, detail: true },
};

// Keep 4K/pixel-dense screens from multiplying the volume work. The chosen
// quality is an upper bound; sustained GPU pressure may reduce target area.
const ORBITAL_MAX_PIXELS: Record<CloudQuality, number> = { low: 210000, medium: 450000, high: 900000 };
export function orbitalScale(width: number, height: number, quality: CloudQuality, factor = 1): number {
  return Math.min(PRESETS[quality].scale * factor, Math.sqrt(ORBITAL_MAX_PIXELS[quality] / Math.max(1, width * height)));
}

export interface OrbitalBudget { factor: number; slow: number; lastSlow: number; changedAt: number }
export const initialOrbitalBudget = (): OrbitalBudget => ({ factor: 1, slow: 0, lastSlow: -Infinity, changedAt: -Infinity });

// Three expensive GPU frames within a second (even when cached frames are
// cheap) reduce the orbital target. Recovery is deliberately much slower.
// No target reallocations from a single transient upload, and no effect on
// local terrain, sky, simulation or the player's saved graphics choice.
export function updateOrbitalBudget(b: OrbitalBudget, gpuMs: number, now: number): OrbitalBudget {
  if (!Number.isFinite(gpuMs)) return b;
  if (gpuMs > 12) {
    const slow = now - b.lastSlow <= 1200 ? b.slow + 1 : 1;
    if (slow >= 3 && now - b.changedAt >= 1500 && b.factor > 0.60) {
      return { factor: Math.max(0.60, b.factor * 0.80), slow: 0, lastSlow: now, changedAt: now };
    }
    return { ...b, slow, lastSlow: now };
  }
  if (gpuMs < 6 && b.factor < 1 && now - b.lastSlow >= 8000 && now - b.changedAt >= 8000) {
    return { factor: Math.min(1, b.factor + 0.10), slow: 0, lastSlow: b.lastSlow, changedAt: now };
  }
  return b;
}

export function targetSize(width: number, height: number, scale: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// 1 far out on the globe, 0 once the map is close enough to see the town.
export const cloudOpacity = (zoom: number): number => 1 - smoothstep(FADE_FROM, FADE_TO, zoom);

// Below this opacity nothing is marched or composited.
export const MIN_OPACITY = 0.004;

export const MARCH_CLOCK_MIN = 5; // game minutes the clock may move before the cached march is stale
export const FLASH_FRAME_MS = 33; // while lightning flashes the march runs at most every 33 ms (30 fps)

// What a march was made for. Two equal keys give the same picture.
export interface MarchKey {
  matrix: ArrayLike<number>; // main matrix of the view (any length: the engine adds its eye position)
  width: number; // target size
  height: number;
  clock: number; // game minutes
  mix: number; // quantized weather cube blend, which can keep changing while paused
  version: number; // weather textures version (uploads)
  quality: CloudQuality;
  generation: number; // GL context generation
  flash: boolean; // a lightning flash was part of the picture
  appearance?: string; // DEV preview override changes while time is frozen
}

export interface MadeMarch extends MarchKey {
  at: number; // performance.now() of the march
}

const sameMatrix = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

// True when the last render target cannot be reused: the view, size, quality, weather cubes or context changed,
// the clock moved more than MARCH_CLOCK_MIN game minutes, or a lightning flash is (or just stopped being) part of the picture.
export function needsMarch(prev: MadeMarch | null, next: MarchKey, flashActive: boolean, nowMs: number): boolean {
  if (!prev) return true;
  if (prev.width !== next.width || prev.height !== next.height || prev.quality !== next.quality) return true;
  if (prev.mix !== next.mix || prev.version !== next.version || prev.generation !== next.generation || prev.appearance !== next.appearance) return true;
  if (!sameMatrix(prev.matrix, next.matrix)) return true;
  if (Math.abs(next.clock - prev.clock) > MARCH_CLOCK_MIN) return true;
  if (flashActive) return nowMs - prev.at >= FLASH_FRAME_MS;
  return prev.flash; // one more march to wipe the last flash out of the picture
}
