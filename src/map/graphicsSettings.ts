import { signal, type Signal } from "@preact/signals";

export type ShadowQuality = "off" | "low" | "high"; // the shadow renderer (engine/shadow/shadowMap.ts) reads it from here

// Graphics effects the player can turn off for a lighter map (the settings dialog).

function stored(key: string): { on: Signal<boolean>; set: (v: boolean) => void } {
  let initial = true;
  try {
    initial = localStorage.getItem(key) !== "0";
  } catch {
    /* no storage: on */
  }

  const on = signal(initial);

  const set = (v: boolean) => {
    on.value = v;

    try {
      localStorage.setItem(key, v ? "1" : "0");
    } catch {
      /* no storage: the choice lives for the session */
    }
  };

  return { on, set };
}

try {
  localStorage.removeItem("rebirth.water3d");
} catch {
  /* no storage */
}

const forest = stored("rebirth.forest3d");
const fields = stored("rebirth.fields3d");
const smoke = stored("rebirth.smoke3d");
const motion = stored("rebirth.motion");

// Trees and meadow tufts (view/engine/forest.ts); off, the baked ground colours carry the vegetation.
export const forest3dOn = forest.on;
export const setForest3d = forest.set;

// The 3D standing crops on farm fields (view/engine/fields.ts); off, only the 3D furrows and fences draw.
export const fields3dOn = fields.on;
export const setFields3d = fields.set;

// The smoke from chimneys (view/engine/smoke.ts); off, no smoke.
export const smoke3dOn = smoke.on;
export const setSmoke3d = smoke.set;

// Wind in the vegetation and ripples on the water.
export const motionOn = motion.on;
export const setMotion = motion.set;

// Seconds for the animated shaders: the clock, held still while the motion is off.
let still = performance.now() / 1000;

export function motionTime(): number {
  if (motionOn.peek()) {
    still = performance.now() / 1000;
  }

  return still;
}

// The sun's shadows of buildings and trees (engine/shadow/shadowMap.ts): off, three 1024 cascades, or four 2048 ones. Low on phones.
export const SHADOW_QUALITIES: ShadowQuality[] = ["off", "low", "high"];
const SHADOW_KEY = "rebirth.shadows";

function readShadowQuality(): ShadowQuality {
  try {
    const v = localStorage.getItem(SHADOW_KEY);
    if (SHADOW_QUALITIES.includes(v as ShadowQuality)) return v as ShadowQuality;
    return matchMedia("(pointer: coarse) and (max-width: 640px)").matches ? "low" : "high";
  } catch {
    return "high";
  }
}

export const shadowQuality = signal<ShadowQuality>(readShadowQuality());

export function setShadowQuality(q: ShadowQuality): void {
  shadowQuality.value = q;
  try {
    localStorage.setItem(SHADOW_KEY, q);
  } catch {
    /* no storage: the choice lives for the session */
  }
}

// Multisampling of the map (the main pass of engine/, device.ts SAMPLE_COUNT). WebGPU builds multisampled textures at
// four samples only, so the choice is four or none. The count is baked into every pipeline and into the depth texture
// the Hi-Z pyramid reads, so it is chosen when the map is made: a change shows after a reload, and the dialog says so.
export const ANTIALIAS_MODES = [1, 4] as const;
export type Antialias = (typeof ANTIALIAS_MODES)[number];
const ANTIALIAS_KEY = "rebirth.antialias";

function readAntialias(): Antialias {
  try {
    const v = Number(localStorage.getItem(ANTIALIAS_KEY));
    return (ANTIALIAS_MODES as readonly number[]).includes(v) ? (v as Antialias) : 4;
  } catch {
    return 4;
  }
}

export const antialias = signal<Antialias>(readAntialias());

export function setAntialias(v: Antialias): void {
  antialias.value = v;
  try {
    localStorage.setItem(ANTIALIAS_KEY, String(v));
  } catch {
    /* no storage: the choice lives for the session */
  }
}

// Scale the map's drawing buffer relative to its native device-pixel size.
export type RenderScale = 1 | 0.75;
const RENDER_SCALE_KEY = "rebirth.renderScale";

function readRenderScale(): RenderScale {
  try {
    return localStorage.getItem(RENDER_SCALE_KEY) === "0.75" ? 0.75 : 1;
  } catch {
    return 1;
  }
}

export const renderScale = signal<RenderScale>(readRenderScale());

export function setRenderScale(v: RenderScale): void {
  renderScale.value = v;
  try {
    localStorage.setItem(RENDER_SCALE_KEY, String(v));
  } catch {
    /* no storage: the choice lives for the session */
  }
}

// How bright the night is drawn (the frame's night uniforms): ×1 dark, ×2 the default readable one, ×3 bright.
// The terrain's moonlight and the dusk-blue floor of trees, fields, smoke and models follow.
const NIGHT_LIGHT_KEY = "rebirth.nightLight";

function readNightLight(): number {
  try {
    const v = Number(localStorage.getItem(NIGHT_LIGHT_KEY));
    return v >= 1 && v <= 3 ? v : 2;
  } catch {
    return 2;
  }
}

export const nightLight = signal(readNightLight());

export function setNightLight(v: number): void {
  nightLight.value = Math.min(3, Math.max(1, v));
  try {
    localStorage.setItem(NIGHT_LIGHT_KEY, String(nightLight.value));
  } catch {
    /* no storage: the choice lives for the session */
  }
}
