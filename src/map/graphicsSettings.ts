import { signal, type Signal } from "@preact/signals";

export type ShadowQuality = "off" | "low" | "high"; // the shadow renderer (engine/shadow/shadowMap.ts) reads it from here
export type DrawDistanceQuality = "medium" | "high" | "ultra";
export const DRAW_DISTANCE_QUALITIES: DrawDistanceQuality[] = ["medium", "high", "ultra"];

export interface DrawDistanceConfig {
  treeFar: number;
  individualTreeFar: number;
  treeBudget: number;
  clusterBudget: number;
  meshFar: number;
  lod0Far: number;
  meadowFar: number;
  distantTownFar: number;
  midTownFar: number;
  maxDistantTowns: number;
  regionalRoadFar: number;
  regionalRoadMpp: number;
}

const DRAW_DISTANCE_PRESETS: Record<DrawDistanceQuality, DrawDistanceConfig> = {
  medium: {
    treeFar: 38_000,
    individualTreeFar: 5_500,
    treeBudget: 140_000,
    clusterBudget: 32_000,
    meshFar: 320,
    lod0Far: 130,
    meadowFar: 8_000,
    distantTownFar: 42_000,
    midTownFar: 12_000,
    maxDistantTowns: 24,
    regionalRoadFar: 22_000,
    regionalRoadMpp: 18,
  },
  high: {
    treeFar: 60_000,
    individualTreeFar: 8_000,
    treeBudget: 180_000,
    clusterBudget: 48_000,
    meshFar: 420,
    lod0Far: 160,
    meadowFar: 12_000,
    distantTownFar: 65_000,
    midTownFar: 18_000,
    maxDistantTowns: 48,
    regionalRoadFar: 34_000,
    regionalRoadMpp: 24,
  },
  ultra: {
    treeFar: 85_000,
    individualTreeFar: 11_000,
    treeBudget: 240_000,
    clusterBudget: 65_536,
    meshFar: 550,
    lod0Far: 210,
    meadowFar: 16_000,
    distantTownFar: 90_000,
    midTownFar: 24_000,
    maxDistantTowns: 64,
    regionalRoadFar: 48_000,
    regionalRoadMpp: 32,
  },
};

export function drawDistanceConfig(q: DrawDistanceQuality): DrawDistanceConfig {
  return DRAW_DISTANCE_PRESETS[q];
}

// Bounds for user-adjustable draw distance and object density sliders (matching GPU buffer capacities).
export const GRAPHICS_BOUNDS = {
  treeFar: { min: 10_000, max: 85_000, step: 5_000 },
  individualTreeFar: { min: 2_000, max: 14_000, step: 500 },
  meshFar: { min: 150, max: 800, step: 25 },
  meadowFar: { min: 0, max: 16_000, step: 1_000 },
  distantTownFar: { min: 10_000, max: 100_000, step: 5_000 },
  regionalRoadFar: { min: 5_000, max: 60_000, step: 5_000 },
  treeBudget: { min: 20_000, max: 240_000, step: 10_000 },
  clusterBudget: { min: 8_000, max: 65_536, step: 4_000 },
  maxDistantTowns: { min: 0, max: 64, step: 4 },
  detailDensity: { min: 0, max: 1, step: 0.1 },
  meadowDensity: { min: 0, max: 1, step: 0.1 },
  lifeFigureBudget: { min: 0, max: 1, step: 0.1 },
  precipDensity: { min: 0, max: 1, step: 0.1 },
  nightLight: { min: 1, max: 3, step: 0.25 },
} as const;

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}

function stored(key: string, fallback = true): { on: Signal<boolean>; set: (v: boolean) => void } {
  let initial = fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw === "0") initial = false;
    else if (raw === "1") initial = true;
  } catch {
    /* no storage */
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

function storedNumber(key: string, fallback: number, min: number, max: number): { value: Signal<number>; set: (v: number) => void } {
  let initial = fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) initial = clamp(parsed, min, max);
    }
  } catch {
    /* no storage */
  }
  const sig = signal(initial);
  const set = (v: number) => {
    const next = clamp(v, min, max);
    sig.value = next;
    try {
      localStorage.setItem(key, String(next));
    } catch {
      /* session only */
    }
  };
  return { value: sig, set };
}

function storedOptionalNumber(key: string, min: number, max: number): { value: Signal<number | null>; set: (v: number | null) => void } {
  let initial: number | null = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null && raw !== "") {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) initial = clamp(parsed, min, max);
    }
  } catch {
    /* no storage */
  }
  const sig = signal<number | null>(initial);
  const set = (v: number | null) => {
    const next = v === null ? null : clamp(v, min, max);
    sig.value = next;
    try {
      if (next === null) localStorage.removeItem?.(key);
      else localStorage.setItem(key, String(next));
    } catch {
      /* session only */
    }
  };
  return { value: sig, set };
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

const DRAW_DISTANCE_KEY = "rebirth.drawDistance";

function readDrawDistance(): DrawDistanceQuality {
  try {
    const v = localStorage.getItem(DRAW_DISTANCE_KEY);
    if (DRAW_DISTANCE_QUALITIES.includes(v as DrawDistanceQuality)) return v as DrawDistanceQuality;
    return matchMedia("(pointer: coarse) and (max-width: 640px)").matches ? "medium" : "high";
  } catch {
    return "high";
  }
}

export const drawDistance = signal<DrawDistanceQuality>(readDrawDistance());

export function setDrawDistance(q: DrawDistanceQuality): void {
  drawDistance.value = q;
  resetDrawDistanceOverrides();
  try {
    localStorage.setItem(DRAW_DISTANCE_KEY, q);
  } catch {
    /* no storage: the choice lives for the session */
  }
}

// Fine-grained overrides for draw distance and object budgets. null means "follow the active preset".
const treeFarOv = storedOptionalNumber("rebirth.gfx.treeFar", GRAPHICS_BOUNDS.treeFar.min, GRAPHICS_BOUNDS.treeFar.max);
const individualTreeFarOv = storedOptionalNumber("rebirth.gfx.individualTreeFar", GRAPHICS_BOUNDS.individualTreeFar.min, GRAPHICS_BOUNDS.individualTreeFar.max);
const meshFarOv = storedOptionalNumber("rebirth.gfx.meshFar", GRAPHICS_BOUNDS.meshFar.min, GRAPHICS_BOUNDS.meshFar.max);
const meadowFarOv = storedOptionalNumber("rebirth.gfx.meadowFar", GRAPHICS_BOUNDS.meadowFar.min, GRAPHICS_BOUNDS.meadowFar.max);
const distantTownFarOv = storedOptionalNumber("rebirth.gfx.distantTownFar", GRAPHICS_BOUNDS.distantTownFar.min, GRAPHICS_BOUNDS.distantTownFar.max);
const regionalRoadFarOv = storedOptionalNumber("rebirth.gfx.regionalRoadFar", GRAPHICS_BOUNDS.regionalRoadFar.min, GRAPHICS_BOUNDS.regionalRoadFar.max);
const treeBudgetOv = storedOptionalNumber("rebirth.gfx.treeBudget", GRAPHICS_BOUNDS.treeBudget.min, GRAPHICS_BOUNDS.treeBudget.max);
const clusterBudgetOv = storedOptionalNumber("rebirth.gfx.clusterBudget", GRAPHICS_BOUNDS.clusterBudget.min, GRAPHICS_BOUNDS.clusterBudget.max);
const maxDistantTownsOv = storedOptionalNumber("rebirth.gfx.maxDistantTowns", GRAPHICS_BOUNDS.maxDistantTowns.min, GRAPHICS_BOUNDS.maxDistantTowns.max);

export const treeFarOverride = treeFarOv.value;
export const setTreeFarOverride = treeFarOv.set;
export const individualTreeFarOverride = individualTreeFarOv.value;
export const setIndividualTreeFarOverride = individualTreeFarOv.set;
export const meshFarOverride = meshFarOv.value;
export const setMeshFarOverride = meshFarOv.set;
export const meadowFarOverride = meadowFarOv.value;
export const setMeadowFarOverride = meadowFarOv.set;
export const distantTownFarOverride = distantTownFarOv.value;
export const setDistantTownFarOverride = distantTownFarOv.set;
export const regionalRoadFarOverride = regionalRoadFarOv.value;
export const setRegionalRoadFarOverride = regionalRoadFarOv.set;
export const treeBudgetOverride = treeBudgetOv.value;
export const setTreeBudgetOverride = treeBudgetOv.set;
export const clusterBudgetOverride = clusterBudgetOv.value;
export const setClusterBudgetOverride = clusterBudgetOv.set;
export const maxDistantTownsOverride = maxDistantTownsOv.value;
export const setMaxDistantTownsOverride = maxDistantTownsOv.set;

// Extra object density multipliers (0..1, 1 = full engine default).
const detailDensityStore = storedNumber("rebirth.gfx.detailDensity", 1, GRAPHICS_BOUNDS.detailDensity.min, GRAPHICS_BOUNDS.detailDensity.max);
const meadowDensityStore = storedNumber("rebirth.gfx.meadowDensity", 1, GRAPHICS_BOUNDS.meadowDensity.min, GRAPHICS_BOUNDS.meadowDensity.max);
const lifeFigureBudgetStore = storedNumber("rebirth.gfx.lifeFigureBudget", 1, GRAPHICS_BOUNDS.lifeFigureBudget.min, GRAPHICS_BOUNDS.lifeFigureBudget.max);
const precipDensityStore = storedNumber("rebirth.gfx.precipDensity", 1, GRAPHICS_BOUNDS.precipDensity.min, GRAPHICS_BOUNDS.precipDensity.max);

export const detailDensity = detailDensityStore.value;
export const setDetailDensity = detailDensityStore.set;
export const meadowDensity = meadowDensityStore.value;
export const setMeadowDensity = meadowDensityStore.set;
export const lifeFigureBudget = lifeFigureBudgetStore.value;
export const setLifeFigureBudget = lifeFigureBudgetStore.set;
export const precipDensityScale = precipDensityStore.value;
export const setPrecipDensityScale = precipDensityStore.set;

export function hasDrawDistanceOverrides(): boolean {
  return (
    treeFarOverride.value !== null ||
    individualTreeFarOverride.value !== null ||
    meshFarOverride.value !== null ||
    meadowFarOverride.value !== null ||
    distantTownFarOverride.value !== null ||
    regionalRoadFarOverride.value !== null ||
    treeBudgetOverride.value !== null ||
    clusterBudgetOverride.value !== null ||
    maxDistantTownsOverride.value !== null
  );
}

export function resetDrawDistanceOverrides(): void {
  setTreeFarOverride(null);
  setIndividualTreeFarOverride(null);
  setMeshFarOverride(null);
  setMeadowFarOverride(null);
  setDistantTownFarOverride(null);
  setRegionalRoadFarOverride(null);
  setTreeBudgetOverride(null);
  setClusterBudgetOverride(null);
  setMaxDistantTownsOverride(null);
}

export function effectiveDrawDistanceConfig(peek = false): DrawDistanceConfig {
  const rd = <T,>(s: Signal<T>): T => (peek ? s.peek() : s.value);
  const preset = DRAW_DISTANCE_PRESETS[rd(drawDistance)];
  const treeFar = rd(treeFarOverride) ?? preset.treeFar;
  const rawInd = rd(individualTreeFarOverride) ?? preset.individualTreeFar;
  const individualTreeFar = Math.min(rawInd, treeFar);
  const meshFar = rd(meshFarOverride) ?? preset.meshFar;
  const lod0Ratio = preset.lod0Far / preset.meshFar;
  const lod0Far = Math.min(meshFar, Math.round(meshFar * lod0Ratio));
  const meadowFar = rd(meadowFarOverride) ?? preset.meadowFar;
  const distantTownFar = rd(distantTownFarOverride) ?? preset.distantTownFar;
  const midRatio = preset.midTownFar / preset.distantTownFar;
  const midTownFar = Math.min(distantTownFar, Math.round(distantTownFar * midRatio));
  const maxDistantTowns = Math.round(rd(maxDistantTownsOverride) ?? preset.maxDistantTowns);
  const regionalRoadFar = rd(regionalRoadFarOverride) ?? preset.regionalRoadFar;
  const treeBudget = Math.round(rd(treeBudgetOverride) ?? preset.treeBudget);
  const clusterBudget = Math.round(rd(clusterBudgetOverride) ?? preset.clusterBudget);
  return {
    treeFar,
    individualTreeFar,
    treeBudget,
    clusterBudget,
    meshFar,
    lod0Far,
    meadowFar,
    distantTownFar,
    midTownFar,
    maxDistantTowns,
    regionalRoadFar,
    regionalRoadMpp: preset.regionalRoadMpp,
  };
}

export function resetGraphicsToDefaults(): void {
  setDrawDistance("high");
  setShadowQuality("high");
  setRenderScale(1);
  setForest3d(true);
  setFields3d(true);
  setSmoke3d(true);
  setMotion(true);
  setNightLight(2);
  setDetailDensity(1);
  setMeadowDensity(1);
  setLifeFigureBudget(1);
  setPrecipDensityScale(1);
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
export const RENDER_SCALES = [0.5, 0.75, 1] as const;
export type RenderScale = (typeof RENDER_SCALES)[number];
const RENDER_SCALE_KEY = "rebirth.renderScale";

function readRenderScale(): RenderScale {
  try {
    const v = localStorage.getItem(RENDER_SCALE_KEY);
    if (v === "0.5") return 0.5;
    if (v === "0.75") return 0.75;
    return 1;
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
