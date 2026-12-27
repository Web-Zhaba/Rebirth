import type { Engine } from "../../engine/engine";
import { geodeticToEcef } from "../../engine/geo/ellipsoid";
import { lngLatToTile } from "../../engine/geo/mercator";
import { vectorTileUrl } from "../../world/tiles";
import { placeLabelsOn } from "../placeNames";
import { LABEL_PX, labelTileZoom, pickLabels, placeLabelVisible, type LabelBox } from "./labelLayout";
import { labelSight } from "./labelSight";
import type { Place } from "./placeTile";
import type { FromPlaceWorker, ToPlaceWorker } from "./placeWorker";
import { L, lang } from "../../i18n";
import { computed } from "@preact/signals";
import { state } from "../../simClient";
import { TOWN_START_MPP } from "../scale";
import { sceneMarkers } from "./worldScenes";

// Place and landmark names from tiles around the camera target. The worker reads the vector data; each frame
// labels are projected and placed in priority order so settlement names stay legible among natural landmarks.

const RADIUS = 2; // tiles around the target's tile: a 5 x 5 block
const NATURE_RADIUS = 1; // when only natural landmarks are visible, keep requests near the camera
const CACHE = 96;
const FAR = 6; // names farther from the eye than this many camera distances are dropped (the horizon of pitched views)
const MARGIN = 40; // px beyond the canvas edge a label may still be placed from
const KEEP_MS = 2000; // a name's node stays this long after it was last placed, then leaves the DOM

interface LabelNode {
  el: HTMLElement;
  shown: boolean;
  at: number; // when it was last placed
}

export function attachPlaceLabels(engine: Engine, container: HTMLElement): void {
  const layer = document.createElement("div");
  layer.className = "engine-place-labels";
  layer.setAttribute("aria-hidden", "true");
  container.append(layer);

  const tiles = new Map<string, Place[] | Promise<void>>(); // insertion order = LRU order
  const retries = new Map<string,{delay:number; at:number}>();
  let loading = 0;
  let online = navigator.onLine;
  let shown: string[] = []; // tile keys whose names are drawn
  // Only the names placed lately have nodes: a trip out to the planet and back met thousands, and restyling every one of
  // them each frame stalled the page's style and layout for a tenth of a second at a time.
  const nodes = new Map<string, LabelNode>();
  const widths = new Map<string, number>();
  const measure = document.createElement("canvas").getContext("2d")!;

  const worker = new Worker(new URL("./placeWorker.ts", import.meta.url), { type: "module", name: lang });
  const asked = new Map<number, (r: FromPlaceWorker) => void>();
  let nextId = 1;
  worker.onmessage = (e: MessageEvent<FromPlaceWorker>) => {
    asked.get(e.data.id)?.(e.data);
    asked.delete(e.data.id);
  };
  const read = (z: number, x: number, y: number): Promise<Place[]> =>
    vectorTileUrl(z, x, y).then(
      (url) =>
        new Promise((resolve, reject) => {
          const id = nextId++;
          asked.set(id, (r) => (r.ok ? resolve(r.places) : reject(new Error(r.error))));
          worker.postMessage({ id, url, z, x, y } satisfies ToPlaceWorker);
        }),
    );

  const load = (z: number, x: number, y: number, key: string) => {
    if (!online || loading >= 6 || (retries.get(key)?.at ?? 0) > performance.now()) return;
    if (tiles.size >= CACHE) {
      // Preserve the last complete visible set and pending work; skip protected entries
      // rather than letting an old visible tile stop all eviction.
      let victim: string | undefined;
      for (const [k,v] of tiles) if (Array.isArray(v) && !shown.includes(k)) { victim = k; break; }
      if (victim === undefined) return;
      tiles.delete(victim);
    }
    loading++;
    const p = read(z, x, y)
      .then((out) => { retries.delete(key); tiles.set(key,out); })
      .catch(() => {
        tiles.delete(key);
        const delay = Math.min(30000, 2 * (retries.get(key)?.delay ?? 500));
        retries.set(key, {delay, at:performance.now()+delay});
        if(retries.size > CACHE) retries.delete(retries.keys().next().value!);
      }).finally(() => { loading--; });
    tiles.set(key,p);
  };

  // The tiles the view wants; the ones drawn switch over only once all of them are in, so names do not blink while
  // the zoom changes.
  const want = (showSettlements: boolean): string[] => {
    if (online !== navigator.onLine) {
      online = navigator.onLine;
      if (online) retries.clear();
    }
    const s = engine.state;
    const mpp = engine.metersPerPixel();
    const z = labelTileZoom(mpp, s.lat);
    const n = 2 ** z;
    const c = lngLatToTile(s.lng, s.lat, z);
    const keys: string[] = [];
    const r = Math.min(showSettlements ? RADIUS : NATURE_RADIUS, Math.floor((n - 1) / 2));
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const y = Math.floor(c.y) + dy;
        if (y < 0 || y >= n) continue;
        const x = (((Math.floor(c.x) + dx) % n) + n) % n;
        const key = `${z}/${x}/${y}`;
        const t = tiles.get(key);
        if (t === undefined) load(z, x, y, key);
        else {
          tiles.delete(key); // touch: most recently used
          tiles.set(key, t);
        }
        keys.push(key);
      }
    return keys;
  };

  const width = (p: Place) => {
    let w = widths.get(p.key);
    if (w === undefined) {
      measure.font = `italic ${LABEL_PX[p.cls]}px "Golos Text", "PT Sans", sans-serif`;
      w = measure.measureText(p.name).width;
      widths.set(p.key, w);
    }
    return w;
  };

  const node = (p: Place) => {
    let n = nodes.get(p.key);
    if (!n) {
      const el = document.createElement("div");
      el.className = "engine-place-label";
      if (p.cls === "river" || p.cls === "water") el.classList.add("engine-place-label--water");
      el.textContent = p.name;
      el.style.fontSize = `${LABEL_PX[p.cls]}px`;
      layer.append(el);
      n = { el, shown: true, at: 0 };
      nodes.set(p.key, n);
    }
    return n;
  };

  // Living settlements are map text even when the optional historical names are off.
  // Place them in the very same collision pass; never overlay an interactive marker.
  const region = computed(() => state.value?.region);
  const neighbors = computed<Place[]>(() => {
    const r=region.value,all=sceneMarkers(r);
    return (all.length?all:r?.neighbors??[]).map(n => ({
    key: ["neighbor", n.id, n.lng, n.lat, L(...n.name)].join("|"), name: L(...n.name),
    cls: n.population>=3000?"city":n.population>=1000?"town":"village", priority: -1, lng: n.lng, lat: n.lat,
  }));});

  const hidden = labelSight(engine);
  engine.onAfterDraw(() => {
    if (!engine.view) return;
    const showSettlements = placeLabelsOn.peek();
    const keys = want(showSettlements);
    if (keys.every((k) => Array.isArray(tiles.get(k)))) shown = keys;
    const w = engine.width;
    const h = engine.height;
    const eye = engine.view.eye;
    const distance = engine.state.distance;
    const far = FAR * distance + 2000;
    const places: Place[] = [];
    const boxes: LabelBox[] = [];
    const seen = new Set<string>();
    const diagonal = Math.hypot(w, h) || 1;
    const visit = (list: readonly Place[], living = false) => {
      for (const p of list) {
        if (!living && !placeLabelVisible(p.cls, distance, showSettlements)) continue;
        if (seen.has(p.key)) continue;
        seen.add(p.key);
        const g = engine.groundAt(p.lat, p.lng) ?? 0;
        const e = geodeticToEcef(p.lat, p.lng, g);
        if (Math.hypot(e[0] - eye[0], e[1] - eye[1], e[2] - eye[2]) > far) continue;
        const s = engine.project(p.lat, p.lng, g);
        if (!s || s[0] < -MARGIN || s[1] < -MARGIN || s[0] > w + MARGIN || s[1] > h + MARGIN) continue;
        if (hidden(p.key, p.lat, p.lng, g)) continue;
        places.push(p);
        const offset = p.group ? Math.hypot(s[0] - w / 2, s[1] - h / 2) / diagonal : 0;
        boxes.push({ x: s[0], y: s[1], w: width(p), h: LABEL_PX[p.cls] * 1.3, priority: p.priority + offset, group: p.group });
      }
    };
    const mpp = engine.metersPerPixel();
    if (mpp >= TOWN_START_MPP / 2 && mpp <= 350) visit(neighbors.peek(), true);
    for (const k of shown) {
      const list = tiles.get(k);
      if (Array.isArray(list)) visit(list);
    }
    const now = performance.now();
    for (const i of pickLabels(boxes)) {
      const n = node(places[i]);
      n.el.style.transform = `translate(${boxes[i].x}px, ${boxes[i].y}px) translate(-50%, -50%)`;
      if (!n.shown) (n.shown = true), (n.el.style.display = "");
      n.at = now;
    }
    for (const [k, n] of nodes) {
      if (n.at === now) continue;
      if (now - n.at > KEEP_MS) (n.el.remove(), nodes.delete(k), widths.delete(k));
      else if (n.shown) (n.shown = false), (n.el.style.display = "none");
    }
  });
}
