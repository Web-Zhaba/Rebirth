import type { ReadonlySignal } from "@preact/signals";
import type { Engine } from "../../engine/engine";
import { enuAt, geodeticToEcef } from "../../engine/geo/ellipsoid";
import { Incident, type IncidentLook } from "../../engine/scene/incident";
import { MAX_EMITTERS } from "../../engine/scene/incidentBatch";
import { cloudQuality, cloudsOn } from "../../map/clouds/settings";
import { forest3dOn, motionOn, motionTime, smoke3dOn } from "../../map/graphicsSettings";
import { frontPreview, PREVIEW_HIT, type FrontPreview } from "../../map/frontPreview";
import { weatherMapOn } from "../../map/weatherSettings";
import { TREE_LOOK } from "../../map/treeShapes";
import { SPECIES } from "../../world/trees";
import { CELL_SIZE } from "../../sim/zones";
import type { WeatherState } from "../../sim/weather";
import { frame, state } from "../../simClient";
import { makeFrame, type Frame } from "../../world/frame";
import { flashAt, freshStrike, standAnchor, treeAt } from "./incidentMath";

interface Point {
  x: number;
  y: number;
  phase?: "tree" | "smoulder" | "burning";
  intensity?: number;
  at?: number;
  structureId?: number;
}
interface Preview extends Point {
  flash?: boolean;
  count?: number;
  direction?: number;
}

let flash = 0;
let struck: IncidentLook | null = null;
export const incidentBolt = () => struck;
// Sampled in the weather pass, during the same frame as the local bolt.
export const incidentFlash = () => flash;

function emitterAt(tf: Frame, point: Point, w?: WeatherState | null) {
  const { x, y, structureId } = point;
  const [ax, ay] = structureId ? [x, y] : standAnchor(x, y);
  const [lng, lat] = tf.toLngLat(ax, ay);
  const { kind, height, variation } = treeAt(w?.site?.biome, x, y);
  const { r, z } = TREE_LOOK[SPECIES[kind]];
  const look: IncidentLook = {
    origin: geodeticToEcef(lat, lng), axes: enuAt(lat, lng), distance: 0, height, radius: r, crown: z,
    time: 0, flash: 0, heat: 0, windX: 0, windY: 0, burning: false, age: 0, seed: 0,
  };
  return { x, y, structureId, lat, lng, version: -1, ignition: -Infinity, seen: 0, pin: { x: ax, y: ay, kind, variation, height, origin: look.origin, shade: 1 }, look };
}

export function attachIncident(engine: Engine, weather?: ReadonlySignal<WeatherState | null>) {
  let fx: Incident | null = null;
  const emitters: ReturnType<typeof emitterAt>[] = [];
  const bySite = new Map<string, typeof emitters[number]>();
  let pins: typeof emitters[number]["pin"][] = [];
  let stamp = 0;
  let spots: Point[] = [];
  let preview: Preview | null = null;
  let previewFrame: Frame | null = null;
  let lastPreview: FrontPreview | null = null;
  let previous: number | null = null;
  let lastFrame: Frame | null = null;
  let flashStart = -Infinity;
  let trigger = false;

  function setPreview(o: Preview | null) {
    preview = o;
    spots = [];
    flashStart = -Infinity;
    trigger = !!o?.flash;
    if (!o) return;
    previewFrame = frame.peek() ?? makeFrame(engine.state.lat, engine.state.lng);
    const c = Math.cos(o.direction ?? 0.2), s = Math.sin(o.direction ?? 0.2);
    const count = Math.max(1, Math.min(MAX_EMITTERS, o.count ?? 1));
    for (let i = 0; i < count; i++) {
      // Expanding oval carried downwind. Spiral spacing keeps every prefix dense.
      const a = i * 2.39996, r = Math.sqrt(i);
      const u = r * (3 + 5.5 * Math.cos(a)), v = r * 3.9 * Math.sin(a);
      spots.push({ ...o, phase: o.phase ?? "burning", x: o.x + u * c - v * s, y: o.y + u * s + v * c });
    }
  }

  const reduced = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  if (import.meta.env.DEV) Object.assign(window, {
    engineIncident: setPreview,
  });

  // Registered before the forest mask. Stable pins survive changes in fire intensity,
  // shadow cascades and streamed terrain detail without rasterising the mask again.
  engine.onBeforeFrame((now) => {
    const w = weather?.peek();
    const demo = import.meta.env.DEV ? frontPreview.peek() : null;
    if (demo !== lastPreview) {
      lastPreview = demo;
      setPreview(null);
      if (demo?.kind === "strike") {
        previewFrame = frame.peek() ?? makeFrame(engine.state.lat, engine.state.lng);
        const [x, y] = previewFrame.toLocal(engine.state.lng, engine.state.lat);
        setPreview({ x, y, phase: "tree", count: MAX_EMITTERS, direction: 0.4 });
      }
    }
    if (demo?.kind === "strike" && preview) {
      const dt = now - demo.start - PREVIEW_HIT;
      trigger = spots[0].phase === "tree" && dt >= 0 && dt < 500;
      for (let i = 0; i < spots.length; i++) {
        const age = dt - Math.sqrt(i) * 1120;
        if (age < 0) break;
        spots[i].phase = age < 1250 ? "smoulder" : "burning";
        spots[i].intensity = Math.min(0.94, 0.26 + age * 0.00024);
      }
    }
    const tf = preview ? previewFrame : frame.peek();
    const town = state.peek();
    const minute = town?.gameMinutes ?? 0;
    const strike = w?.strike;
    const prior = tf === lastFrame ? previous : null;
    const live = strike && freshStrike(prior, minute, strike.at);
    if (tf !== lastFrame) {
      flashStart = -Infinity;
      bySite.clear();
      emitters.length = 0;
      if (pins.length) pins = [];
    }
    lastFrame = tf;
    previous = tf ? minute : null;
    flash = 0;
    struck = null;
    if (fx) fx.looks.length = 0;
    const seconds = now / 1000;
    if (!emitters.length && !preview && !w?.fire && !w?.pendingStrike && !live && !flashAt(seconds - flashStart)) return;
    const moving = motionOn.peek() && !reduced?.matches;
    if (moving && cloudsOn.peek() && weatherMapOn.peek()) {
      if (preview ? trigger : live) flashStart = seconds;
      flash = flashAt(seconds - flashStart);
    }
    trigger = false;
    const primary: Point | null | undefined = spots[0] ?? w?.fire ?? w?.pendingStrike ?? (flash > 0 ? strike : null);
    if (!tf || !primary) {
      if (emitters.length) {
        emitters.length = 0;
        bySite.clear();
        if (pins.length) pins = [];
      }
      return;
    }
    if (!fx) {
      fx = new Incident(engine);
      engine.drawables.push(fx);
    }
    const dir = preview?.direction ?? w?.front?.direction ?? w?.fire?.direction ?? 0.2;
    const speed = preview ? 7 : Math.min(16, w?.now.wind ?? 2);
    const windX = Math.cos(dir) * speed, windY = Math.sin(dir) * speed;
    const time = moving ? motionTime() : 0;
    const forest = forest3dOn.peek();
    fx.low = cloudQuality.peek() === "low";
    fx.smoke = smoke3dOn.peek();
    fx.sparks = moving && engine.metersPerPixel() < 0.55;

    stamp++;
    let changed = false;
    let count = 0;
    for (let i = 0; i < MAX_EMITTERS; i++) {
      const point: Point | undefined = !i ? primary : preview ? spots[i] : w?.fire?.neighbors?.[i - 1];
      if (!point) break;
      const b = point.structureId == null ? undefined : town?.buildings[point.structureId];
      if (point.structureId != null && !b) continue;
      // The usual frame keeps its ordered array. Only changes to the front
      // need a map lookup, including promotion of the next alert focus.
      let e = emitters[count];
      if (!e || e.x !== point.x || e.y !== point.y || e.structureId !== point.structureId) {
        const key = b ? "b" + b.id : point.x + "," + point.y;
        e = bySite.get(key) ?? emitterAt(tf, point, w);
        if (!e.seen) {
          bySite.set(key, e);
          if (!b) changed = true;
        }
      }
      if (e.seen === stamp) continue;
      e.seen = stamp;
      emitters[count++] = e;
      const { lat, lng, look, pin } = e;
      if (e.version !== engine.groundVersion) {
        e.version = engine.groundVersion;
        geodeticToEcef(lat, lng, engine.groundAt(lat, lng) ?? 0, look.origin);
      }
      const hot = point.phase === "burning" || point.phase === "smoulder";
      if (!look.heat && hot)
        e.ignition = preview || (point.at != null && freshStrike(prior, minute, point.at)) ? seconds : -Infinity;
      look.burning = point.phase === "burning";
      look.heat = hot ? point.intensity ?? (look.burning ? 0.92 : 0.32) : 0;
      pin.shade = 1 - 0.66 * look.heat;
      if (b) {
        // Town models use eaves height. Keep a broad flame ring on the roof
        // without scaling the individual flames up with the number of floors.
        look.height = Math.max(1, b.height + 0.8);
        look.radius = Math.min(6, Math.min(b.lot.w, b.lot.d) * CELL_SIZE * 0.31) / look.height;
        look.crown = -1;
      } else look.height = forest ? pin.height : 1;
      look.time = time + pin.variation * 17.53;
      look.age = moving ? Math.min(7, seconds - e.ignition) : 7;
      look.flash = i === 0 ? flash : 0;
      look.windX = windX;
      look.windY = windY;
      look.seed = preview ? 11 : strike?.id ?? 0;
      if (look.flash) struck = look;
      fx.looks.push(look);
    }
    emitters.length = count;
    if (bySite.size !== count) {
      for (const [key, e] of bySite) {
        if (e.seen === stamp) continue;
        bySite.delete(key);
        if (e.structureId == null) changed = true;
      }
    }
    // Preserve mask identity across changes of phase, intensity and primary tree.
    if (changed) pins = emitters.filter(e => e.structureId == null).map(e => e.pin).sort((a, b) => a.kind - b.kind || a.x - b.x || a.y - b.y);
  });
  return () => pins;
}
