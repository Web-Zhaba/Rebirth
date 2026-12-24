import type { Vec3 } from "../geo/ellipsoid";
import { CLOUD_TILE_M, CLOUD_SHADOW_STRENGTH, LOW_CLOUD_M, HIGH_CLOUD_M } from "../../map/clouds/cloudField";
import { registerWgsl } from "../gpu/wgsl";
import { NOISE_TILE_M, OVERCAST_MAX, SHADOW_HEIGHT_M, SHADOW_MAX, SUN_FULL_DEG, SUN_OFF_DEG } from "../../map/clouds/shadowMath";
import { EARTH_RADIUS_M } from "../../map/clouds/sphere";
import { BASE_SIZE, DETAIL_SIZE, noiseMips } from "../../map/clouds/noise3d";
import { PALETTE } from "../../ui/palette";
import weatherWgsl from "./weather.wgsl?raw";

// The weather the shading model reads (weather.wgsl): the cube pair and the noise volumes of the clouds as GPU
// textures, and one uniform of drift, shadow and ground parameters. Bound in group 0 with the frame uniform
// (frame/frameUniforms.ts); the game fills it (view/engine/weather.ts).

// Wetness, ice and falling precipitation give way to the cube's climate with distance.
export const TOWN_NEAR_M = 20000;
export const TOWN_FAR_M = 60000;

// Settled snow gives way to the cube's climate as the local mean differs from the town's (°C).
export const SNOW_TEMP_NEAR = 1;
export const SNOW_TEMP_FAR = 6;

// The cube only describes climate. A fully snowy climate stands in for a deep seasonal pack.
export const CLIMATE_SNOW_M = 0.2;
export const SNOW_TOWN_NEAR_M = 400;
export const SNOW_TOWN_FAR_M = 3000;

const f = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const sinDeg = (d: number) => Math.sin((d * Math.PI) / 180);
const vec3 = (hex: string) => `vec3f(${[1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(", ")})`;
registerWgsl(
  "weather",
  Object.entries({
    EARTH_R: f(EARTH_RADIUS_M),
    LOW_CLOUD_M: f(LOW_CLOUD_M),
    HIGH_CLOUD_M: f(HIGH_CLOUD_M),
    CLOUD_TILE: f(CLOUD_TILE_M),
    CLOUD_SHADOW_STRENGTH: f(CLOUD_SHADOW_STRENGTH),
    NOISE_TILE: f(NOISE_TILE_M),
    SHADOW_HEIGHT: f(SHADOW_HEIGHT_M),
    SHADOW_MAX: f(SHADOW_MAX),
    OVERCAST_MAX: f(OVERCAST_MAX),
    SUN_OFF: f(sinDeg(SUN_OFF_DEG)),
    SUN_FULL: f(sinDeg(SUN_FULL_DEG)),
    SHADOW_DUSK: vec3(PALETTE.dusk),
    TOWN_NEAR: f(TOWN_NEAR_M),
    TOWN_FAR: f(TOWN_FAR_M),
    SNOW_TEMP_NEAR: f(SNOW_TEMP_NEAR),
    SNOW_TEMP_FAR: f(SNOW_TEMP_FAR),
    CLIMATE_SNOW_M: f(CLIMATE_SNOW_M),
    SNOW_TOWN_NEAR: f(SNOW_TOWN_NEAR_M),
    SNOW_TOWN_FAR: f(SNOW_TOWN_FAR_M),
  }).reduce((code, [k, v]) => code.replaceAll(`\${${k}}`, v), weatherWgsl),
);

export const WEATHER_FLOATS = 18 * 4;

// Local atmospheric channels. The same values light the sky, land and all scene geometry.
export interface FrontLook {
  dust: number;
  thunder: number;
  flash: number;
  fog?: number; // positive: fog, negative: ice fog
  hail?: number;
  freezingRain?: number;
  wind: [east: number, north: number];
  tint: Vec3; // sRGB, at the distant horizon by day
  passage: number; // +1 at approach, 0 overhead, -1 clearing
}

export interface WeatherLook {
  weights: [number, number]; // the two drifting noise layers (map/clouds/shadowMath.ts driftPhases)
  ages: [number, number]; // game days
  offsets: [Vec3, Vec3];
  mix: number; // share of cube B
  shadows: boolean; // clouds on and cube A loaded
  wind: [westerlies: number, trades: number, period: number]; // degrees per game day, days
  days: number; // game days
  shadowDrift: number; // degrees per game day
  snow: number; // depth of settled snow in metres
  townTemp: number | null; // town's seasonal mean at its elevation (°C)
  wet: number; // 0..1
  rain?: number; // 0..1 airborne rain at the eye, independent of lingering soil moisture
  impacts?: number; // moving rain at ground level, independent of cloud settings
  rainWind?: [east: number, north: number];
  ice: number; // 0..1
  climate: boolean; // away from the town the weather cube's climate lies on the ground (the cube is loaded)
  town: { eye: Vec3; east: Vec3; north: Vec3 } | null; // eye - town origin (f64) and its axes; null before founding
  groundFade: number; // 0 when weather cover is hidden .. 1
  snowColour: Vec3; // sRGB
  iceColour: Vec3;
  strike?: { base: Vec3; top: Vec3 }; // camera-relative ECEF metres
  front?: FrontLook | null;
  frontTime?: number; // seconds of visual motion
  frontDetail?: number; // -1 without noise, 0..2 by quality
  cloudOffset?: Vec3; // metres of accumulated wind displacement / tile
  orbitalFade?: number; // one shared local-sky to orbital-volume crossfade
  cloudLocal?: [cover: number, type: number, rain: number, preview: number];
}

export const calmWeather = (): WeatherLook => ({
  weights: [1, 0],
  ages: [0, 0],
  offsets: [
    [0, 0, 0],
    [0, 0, 0],
  ],
  mix: 0,
  shadows: false,
  wind: [0, 0, 1],
  days: 0,
  shadowDrift: 0,
  snow: 0,
  townTemp: null,
  wet: 0,
  ice: 0,
  climate: false,
  town: null,
  groundFade: 0,
  snowColour: [1, 1, 1],
  iceColour: [1, 1, 1],
});

export class WeatherGpu {
  readonly buffer: GPUBuffer;
  readonly sampler: GPUSampler;
  readonly base: GPUTexture;
  readonly detail: GPUTexture;
  private cubes: [GPUTexture, GPUTexture];
  private views: [GPUTextureView, GPUTextureView];
  generation = 0; // bumped whenever a texture the bind group holds is replaced
  version = 0; // bumped on every upload or swap: a picture cached from the textures is stale
  noiseReady = false;
  private data = new Float32Array(WEATHER_FLOATS);

  constructor(private readonly device: GPUDevice) {
    this.buffer = device.createBuffer({ label: "weather", size: WEATHER_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ label: "weather", magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
    const volume = (n: number, label: string) =>
      device.createTexture({ label, size: [n, n, n], mipLevelCount: Math.log2(n) + 1, dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.base = volume(BASE_SIZE, "cloud base noise");
    this.detail = volume(DETAIL_SIZE, "cloud detail noise");
    this.cubes = [this.cube(1), this.cube(1)];
    this.views = [this.cubeView(this.cubes[0]), this.cubeView(this.cubes[1])];
    this.write(calmWeather());
  }

  get cubeSize(): number {
    return this.cubes[0].width;
  }

  // Cube A (the current interval) and cube B (the next one).
  get cubeViews(): readonly [GPUTextureView, GPUTextureView] {
    return this.views;
  }

  // Both cubes at a new face size (their contents are dropped).
  resizeCubes(size: number): void {
    if (size === this.cubeSize) return;
    for (const c of this.cubes) c.destroy();
    this.cubes = [this.cube(size), this.cube(size)];
    this.views = [this.cubeView(this.cubes[0]), this.cubeView(this.cubes[1])];
    this.generation++;
    this.version++;
  }

  // Six RGBA8 faces (map/clouds/weatherCube.ts buildCubeFace, GL face order) into cube 0 (A) or 1 (B).
  writeCube(which: 0 | 1, faces: readonly ArrayBuffer[]): void {
    const n = this.cubeSize;
    faces.forEach((buf, face) =>
      this.device.queue.writeTexture({ texture: this.cubes[which], origin: [0, 0, face] }, buf, { bytesPerRow: n * 4, rowsPerImage: n }, [n, n, 1]),
    );
    this.version++;
  }

  // Time moved on by one interval: B becomes A.
  swapCubes(): void {
    this.cubes = [this.cubes[1], this.cubes[0]];
    this.views = [this.views[1], this.views[0]];
    this.generation++;
    this.version++;
  }

  writeNoise(base: ArrayBuffer, detail: ArrayBuffer): void {
    const put = (t: GPUTexture, buf: ArrayBuffer, n: number) => {
      noiseMips(buf, n).forEach(({ size, bytes }, mipLevel) =>
        this.device.queue.writeTexture({ texture: t, mipLevel }, bytes, { bytesPerRow: size * 4, rowsPerImage: size }, [size, size, size]));
    };
    put(this.base, base, BASE_SIZE);
    put(this.detail, detail, DETAIL_SIZE);
    this.noiseReady = true;
    this.version++;
  }

  write(l: WeatherLook): void {
    const d = this.data;
    const t = l.town;
    d.set([l.weights[0], l.weights[1], l.ages[0], l.ages[1]], 0);
    d.set([...l.offsets[0], l.mix], 4);
    d.set([...l.offsets[1], l.shadows ? 1 : 0], 8);
    d.set([...l.wind, l.days], 12);
    d.set([l.shadowDrift, l.townTemp ?? 0, l.townTemp === null ? 0 : 1, l.rain ?? 0], 16);
    d.set([l.snow, l.wet, l.ice, l.climate ? 1 : 0], 20);
    d.set(t ? [...t.eye, 1] : [0, 0, 0, 0], 24);
    d.set(t ? [...t.east, l.groundFade] : [1, 0, 0, l.groundFade], 28);
    d.set(t ? [...t.north, l.impacts ?? 0] : [0, 1, 0, 0], 32);
    d.set([...l.snowColour, 1], 36);
    d.set([...l.iceColour, 1], 40);
    const f = l.front;
    if (f) {
      d.set([f.dust, f.thunder, f.flash, Math.max(f.dust, f.thunder, f.flash)], 44);
      d.set([...f.tint, f.passage], 52);
    } else d.fill(0, 44);
    if (l.strike) {
      d.set([...l.strike.base, 1], 56);
      d.set([...l.strike.top, 0], 60);
    } else d.fill(0, 56);
    d[63] = f?.fog ?? 0;
    const wind = f?.wind ?? l.rainWind;
    d.set([wind?.[0] ?? 0, wind?.[1] ?? 0, l.frontTime ?? 0, l.frontDetail ?? -1], 48);
    d.set([...(l.cloudOffset ?? [0, 0, 0]), l.orbitalFade ?? 0], 64);
    d.set(l.cloudLocal ?? [-1, 0, 0, 0], 68);
    this.device.queue.writeBuffer(this.buffer, 0, d);
  }

  private cube(size: number): GPUTexture {
    return this.device.createTexture({ label: "weather cube", size: [size, size, 6], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  }

  private cubeView(t: GPUTexture): GPUTextureView {
    return t.createView({ dimension: "cube" });
  }
}
