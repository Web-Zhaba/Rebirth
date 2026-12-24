import { signal } from "@preact/signals";

// Visual rehearsal only. No sim commands, clock changes, terrain requests or persistence.
export type PreviewKind = "dust" | "storm" | "strike";
export interface FrontPreview { kind: PreviewKind; start: number }
export const frontPreview = signal<FrontPreview | null>(null);
const DURATION = 20000;
export const PREVIEW_HIT = 5000;
let timer: ReturnType<typeof setTimeout> | undefined;

export function showFront(kind: PreviewKind | null): void {
  clearTimeout(timer);
  frontPreview.value = kind ? { kind, start: performance.now() } : null;
  if (kind) timer = setTimeout(() => { frontPreview.value = null; }, DURATION);
}

export function previewChannels(p: FrontPreview, time: number) {
  const age = Math.max(0, time - p.start);
  const x = Math.max(0, Math.min(1, age / PREVIEW_HIT, (DURATION - age) / 4500));
  const strength = x * x * (3 - 2 * x);
  const pulse = (age - PREVIEW_HIT) % 6250;
  return {
    dust: p.kind === "dust" ? strength : 0,
    thunder: p.kind === "dust" ? 0 : strength,
    precip: p.kind === "storm" ? 2.5 * strength : 0,
    wind: 2 + strength * 14, direction: 0.4, snowing: false, snowpack: 0, ice: 0,
    flash: p.kind === "storm" && age >= PREVIEW_HIT ? strength * Math.exp(-pulse / 115) : undefined,
  };
}
