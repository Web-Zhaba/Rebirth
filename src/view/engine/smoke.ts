import { effect, type ReadonlySignal } from "@preact/signals";
import type { Engine } from "../../engine/engine";
import { dot, enuAt, geodeticToEcef, type Vec3 } from "../../engine/geo/ellipsoid";
import { Smoke } from "../../engine/scene/smoke";
import { calendar } from "../../sim/clock";
import type { WeatherState } from "../../sim/weather";
import { frame } from "../../simClient";
import { sunStrength } from "../../map/clouds/shadowMath";
import { motionTime, smoke3dOn } from "../../map/graphicsSettings";
import { modelEmitters } from "../../map/modelItems";
import { smokeKindOf, smokeStrength, type SmokeKind } from "../../map/smokeMath";
import { WIND_DIR } from "../../map/weatherMath";
import { mppAtZoom } from "../view";
import { townBlend } from "../townEntrance";
import { remoteTownSmoke } from "./neighborTowns";

// Smoke from the chimneys of lived-in houses and working shops on the engine (scene/smoke.ts), with the old layer's
// rules (map/smokeMath.ts: which chimneys smoke and how hard by kind, cold, hour and rain) and its look and gates.

const SMOKE_MPP = mppAtZoom(15);
const FAR = 900; // m
const KIND: Record<SmokeKind, number> = { home: 0, furnace: 1, tavern: 2 };
const SIZE: Record<SmokeKind, number> = { home: 1, furnace: 1.35, tavern: 1.15 }; // puff size, m

const hashOf = (x: number, y: number) => {
  const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return h - Math.floor(h);
};

export interface SmokeOptions {
  clock?: ReadonlySignal<number>;
  weather?: ReadonlySignal<WeatherState | null>;
}

function packChimneys(tf: { toLngLat(x: number, y: number): [number, number] }, list: readonly { kind: string; style: string; lamp?: "house" | "work" | "tavern"; x: number; y: number; z: number }[]) {
  const [lng0, lat0] = tf.toLngLat(0, 0);
  const origin = geodeticToEcef(lat0, lng0, 0);
  const axes = enuAt(lat0, lng0);
  const out: number[] = [];
  for (const e of list) {
    const kind = smokeKindOf(e as Parameters<typeof smokeKindOf>[0]);
    if (!kind) continue;
    const [lng, lat] = tf.toLngLat(e.x, e.y);
    const p = geodeticToEcef(lat, lng, e.z);
    const d: Vec3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
    out.push(dot(d, axes.east), dot(d, axes.north), dot(d, axes.up), KIND[kind], hashOf(e.x, e.y), SIZE[kind]);
  }
  return { lat0, lng0, up: axes.up, data: new Float32Array(out) };
}

export function attachSmoke(engine: Engine, o: SmokeOptions): void {
  const smoke = new Smoke(engine.device, engine.target, engine.frameU.layout);
  const remoteSmoke = new Smoke(engine.device, engine.target, engine.frameU.layout);
  engine.drawables.push(smoke, remoteSmoke);
  let up: Vec3 = [0, 0, 1];
  let remoteUp: Vec3 = [0, 0, 1];

  // Chimneys (town metres, from the model builders) into the town origin's east/north/up frame, in f64.
  effect(() => {
    const tf = frame.value;
    const list = modelEmitters.value;
    if (!tf) return;
    const packed = packChimneys(tf, list);
    up = packed.up;
    smoke.setChimneys(packed.lat0, packed.lng0, packed.data);
  });

  effect(() => {
    const remote = remoteTownSmoke.value;
    if (!remote || !remote.emitters.length) {
      remoteSmoke.setChimneys(0, 0, new Float32Array(0));
      return;
    }
    const packed = packChimneys(remote.frame, remote.emitters);
    remoteUp = packed.up;
    remoteSmoke.setChimneys(packed.lat0, packed.lng0, packed.data);
  });

  engine.onBeforeFrame(() => {
    const off = !smoke3dOn.peek() || engine.metersPerPixel() > SMOKE_MPP;
    if (off) {
      smoke.look = null;
      remoteSmoke.look = null;
      return;
    }
    const w = o.weather?.peek();
    const cal = calendar(o.clock?.peek() ?? 0);
    const hour = cal.hour + cal.minute / 60;
    const temp = w?.now.temp ?? 10;
    const precip = w?.now.precip ?? 0;
    const sun = engine.light(engine.state).sun;
    const entrance = townBlend();
    const strength: [number, number, number] = [
      smokeStrength("home", temp, hour, precip) * entrance,
      smokeStrength("furnace", temp, hour, precip) * entrance,
      smokeStrength("tavern", temp, hour, precip) * entrance,
    ];
    const time = motionTime();
    const wind: [number, number, number] = [WIND_DIR[0], WIND_DIR[1], 2 + ((w?.now.wind ?? 2) - 2) * entrance];
    if (frame.peek()) {
      const el = dot(sun, up);
      smoke.look = { strength, time, wind, sunStrength: sunStrength(el), daylight: Math.min(1, Math.max(0, (el + 0.12) / 0.32)), far: FAR };
    } else smoke.look = null;
    if (remoteTownSmoke.peek()?.emitters.length) {
      const el = dot(sun, remoteUp);
      remoteSmoke.look = { strength, time, wind, sunStrength: sunStrength(el), daylight: Math.min(1, Math.max(0, (el + 0.12) / 0.32)), far: FAR };
    } else remoteSmoke.look = null;
  });
}
