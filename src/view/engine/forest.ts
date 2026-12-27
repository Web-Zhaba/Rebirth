import { computed, effect, type ReadonlySignal } from "@preact/signals";
import { ROAD_KINDS } from "../../sim/roads";
import type { StarterPreviewPlan } from "../../sim/starterSettlement";
import { CELL_SIZE } from "../../sim/zones";
import type { WeatherState } from "../../sim/weather";
import { buildings, buildingSet, city, frame, roads, state, zones } from "../../simClient";
import { TREE_COLORS } from "../../ui/palette";
import type { Frame } from "../../world/frame";
import { loadBiomeMap } from "../../world/biomeMap";
import { latToMy, lngToMx } from "../../engine/geo/mercator";
import type { Engine } from "../../engine/engine";
import { enuAt, type Vec3 } from "../../engine/geo/ellipsoid";
import { Forest, type ForestKind, type ForestMask, type PinnedTree } from "../../engine/scene/forest";
import { forestAltitudeGrow } from "../../engine/scene/forestTiles";
import { Meadow } from "../../engine/scene/meadow";
import { sunStrength } from "../../map/clouds/shadowMath";
import { oldWorld } from "../../map/excavation";
import { DETAIL_BUDGET } from "../../engine/scene/forestBudget";
import { detailDensity, effectiveDrawDistanceConfig, forest3dOn, meadowDensity, motionTime } from "../../map/graphicsSettings";
import { rgb } from "../../map/modelGeometry";
import { buildTree, crownAt, KIND_INFO, leafOf, reedAt } from "../../map/treeModels";
import { TREE_KINDS } from "../../map/treeScatter";
import { canopySnow, WIND_DIR } from "../../map/weatherMath";
import { ruinsShown } from "../ruinsShown";
import { shelterClearings } from "../layers/shelters";
import { approaches } from "../layers/approaches";
import { APPROACH_CLEAR_WIDTH } from "../../map/approachMesh";
import { townBlend } from "../townEntrance";
import { remoteTownMask } from "./neighborTowns";
import { foundingForestMask } from "./foundingScene";
import type { ModelItem } from "../../map/modelItems";

// The forest on the engine (engine/scene/forest.ts): the old tree layer's models, look and rules, grown on the GPU
// from the land cover. The game's side is the mask of what keeps the forest away (lots, roads, fields, a
// clearing as far as it is cut; ruins add bushes and stones), rasterised over the town into a square of web mercator
// whenever those change, and the look of each frame (sun, night, season, snow, wind).

const WIND_FULL = 14;
const MASK_M = 2; // m per mask texel
const MASK_MAX = 2048;
const MARGIN = 10; // m around the mask's content
const LOT_MARGIN = 2; // m the forest keeps off a lot
const PROGRESS_STEPS = 10;
const FALLBACK_LIGHT: Vec3 = [-0.45, -0.55, 0.7]; // view/engine/models.ts: the light as the sun sets

const norm = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const lerp3 = (a: number[], b: number[], t: number): [number, number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export interface ForestClearSpot {
  x: number;
  y: number;
  r: number;
}

export interface ForestOptions {
  anchor?: () => readonly (PinnedTree & { x: number; y: number })[];
  clearSpots?: () => readonly ForestClearSpot[];
  clock?: ReadonlySignal<number>;
  weather?: ReadonlySignal<WeatherState | null>;
  snow?: () => number; // 0..1 snow on the trees where the camera looks (view/engine/weather.ts); the town's otherwise
}

export function attachForest(engine: Engine, o: ForestOptions): Forest {
  const models = TREE_KINDS.map((k) => buildTree(k, 0));
  const solidModels = models.map((m) => m.resourceShape ?? m);
  const kinds: ForestKind[] = TREE_KINDS.map((k) => {
    const info = KIND_INFO[k];
    return { tall: info.tall, season: info.season === "leaf" ? 1 : info.season === "reed" ? 2 : 0, sway: info.sway, leaf: rgb(leafOf(k)) as [number, number, number] };
  });
  const forest = new Forest(engine.device, engine.target, engine.frameU.layout, engine.terrain, engine.hiz, models, kinds, solidModels);
  const meadow = new Meadow(engine, forest);
  void loadBiomeMap().then((map) => {
    forest.setBiomes(map);
    meadow.setBiomes(map);
  }).catch((err) => console.warn("[forest] biome map unavailable", err));
  engine.drawables.push(forest, meadow);
  if (import.meta.env.DEV) Object.assign(window, { forest });

  // The mask: rebuilt (on the next frame) when anything that shapes it changes.
  const ruins = computed(() => (ruinsShown.value ? (oldWorld.value?.foundations ?? null) : null));
  let dirty = true;
  let maskReady=false;
  effect(() => {
    void frame.value;
    void buildingSet.value; // lots never move: only a building that appears or goes changes the mask
    void roadShape.value;
    void approaches.value;
    void zones.value;
    void clearingSteps.value;
    void shelterClearings.value;
    void forestrySteps.value;
    void ruins.value;
    void remoteTownMask.value;
    void foundingForestMask.value;
    void city.value?.flag;
    dirty = true;
  });

  const noPins: never[] = [];
  const noClears: ForestClearSpot[] = [];
  let lastClears: readonly ForestClearSpot[] = noClears;
  const bare = rgb(TREE_COLORS.bare) as [number, number, number];
  const snowColour = rgb(TREE_COLORS.snow) as [number, number, number];
  const summer = rgb(TREE_COLORS.summer);
  const seasonalTint = (colour: Vec3, leaf: Vec3): Vec3 => colour.map((v, i) => Math.min(1, v * leaf[i] / summer[i])) as Vec3;
  engine.onBeforeFrame(() => {
    const pins = o.anchor?.() ?? noPins;
    const clears = o.clearSpots?.() ?? noClears;
    if (pins !== forest.pinned || clears !== lastClears) dirty = true;
    forest.pinned = pins;
    lastClears = clears;
    if (dirty) {
      dirty = false;
      const tf = frame.peek();
      const staging = foundingForestMask.peek();
      const remote=remoteTownMask.peek();
      const mask = staging ? buildMask(staging.frame, null, [], [], undefined, staging.plan)
        : remote ? buildMask(remote.frame, null, [], [], remote.items) : tf ? buildMask(tf, ruins.peek(), pins, clears) : null;
      const version=forest.maskVersion;
      const texture=forest.setMask(mask);
      if(version!==forest.maskVersion || !maskReady) {
        meadow.setMask(engine.device,texture,mask?.box??null);
        maskReady=true;
      }
    }
    const s = engine.state;
    const cfg = effectiveDrawDistanceConfig(true);
    forest.setConfig({
      treeFar: cfg.treeFar,
      individualTreeFar: cfg.individualTreeFar,
      treeBudget: cfg.treeBudget,
      clusterBudget: cfg.clusterBudget,
      detailBudget: Math.round(DETAIL_BUDGET * detailDensity.peek()),
      lod0Far: cfg.lod0Far,
      meshFar: cfg.meshFar,
    });
    meadow.setFarCap(cfg.meadowFar);
    meadow.setBudgetScale(meadowDensity.peek());
    const alt = engine.view?.eyeAboveGround ?? s.distance;
    const w = o.weather?.peek();
    const entrance = townBlend();
    const wind = Math.min(1, (2 + ((w?.now.wind ?? 2) - 2) * entrance) / WIND_FULL);
    const direction = w?.front?.direction ?? w?.fire?.direction;
    engine.meadowWind = wind;
    forest.grow = forest3dOn.peek() ? forestAltitudeGrow(alt, cfg.treeFar) : 0;
    if (forest.grow <= 0) return;

    // Light: the engine's sun in the target's frame, blended towards a fixed light as it sets (as the town's models).
    const e = enuAt(s.lat, s.lng);
    const sunE = engine.light(s).sun;
    const sun: Vec3 = [0, 1, 2].map((i) => [e.east, e.north, e.up][i].reduce((a, v, k) => a + v * sunE[k], 0)) as Vec3;
    const strength = sunStrength(sun[2]);
    const fb = norm(FALLBACK_LIGHT);
    const d = norm([sun[0], sun[1], Math.max(sun[2], 0.05)]);
    const clock = o.clock?.peek() ?? 0;
    const crown = crownAt(clock);
    const reed = reedAt(clock);
    const snow = o.snow ? o.snow() : canopySnow(w?.snowpack ?? 0) * entrance;
    const leafA = lerp3(rgb(crown.a), rgb(crown.b), crown.t);
    const leafB = rgb(crown.b) as [number, number, number];
    const reedA = lerp3(rgb(reed.a), rgb(reed.b), reed.t);
    const reedB = rgb(reed.b) as [number, number, number];
    forest.look = {
      light: norm([fb[0] + (d[0] - fb[0]) * strength, fb[1] + (d[1] - fb[1]) * strength, fb[2] + (d[2] - fb[2]) * strength]),
      sunStrength: strength,
      daylight: Math.min(1, Math.max(0, (sun[2] + 0.12) / 0.32)),
      time: motionTime(),
      wind,
      windDir: direction == null ? WIND_DIR : [
        WIND_DIR[0] + (Math.cos(direction) - WIND_DIR[0]) * entrance,
        WIND_DIR[1] + (Math.sin(direction) - WIND_DIR[1]) * entrance,
      ],
      bare,
      snowColour,
      kinds: kinds.map((k) =>
        k.season === 1
          ? { colA: seasonalTint(leafA, k.leaf), colB: seasonalTint(leafB, k.leaf), bare: crown.bare, snow: snow * crown.bare * 0.6 }
          : k.season === 2
            ? { colA: reedA, colB: reedB, bare: 0, snow: snow * 0.4 }
            : { colA: k.leaf, colB: k.leaf, bare: 0, snow },
      ),
    };
  });
  return forest;
}

// The roads as the mask sees them: where every edge runs and its kind (the width). Work on a road does not change it.
const roadShape = computed(() => {
  const g = roads.value;
  let out = "";
  for (const e of Object.values(g?.edges ?? {})) {
    const a = g!.nodes[e.a];
    const b = g!.nodes[e.b];
    if (a && b) out += `${e.kind}:${a.x},${a.y},${b.x},${b.y};`;
  }
  return out;
});

// The clearings' progress in steps, so cutting a tree does not redraw the mask every tick.
const clearingSteps = computed(() => (state.value?.clearings ?? []).map((c) => `${c.id}:${Math.floor((c.done / Math.max(c.labor, 1e-9)) * PROGRESS_STEPS)}`).join(","));
const forestrySteps = computed(() =>
  (state.value?.fieldPatches ?? [])
    .filter((p) => p.kind === "forestry")
    .map((p) => `${p.id}:${p.phase}:${Math.floor(p.progress * 20)}`)
    .join(","),
);

type Box = [number, number, number, number];

// The mask over the town (town metres, y north), or null when nothing in the town keeps the forest away.
function buildMask(tf: Frame, ruins: readonly { ring: [number, number][] }[] | null, pins: readonly { x: number; y: number }[], clears: readonly ForestClearSpot[], remote?:readonly ModelItem[], preview?: StarterPreviewPlan): ForestMask | null {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number, r: number) => {
    box[0] = Math.min(box[0], x - r);
    box[1] = Math.min(box[1], y - r);
    box[2] = Math.max(box[2], x + r);
    box[3] = Math.max(box[3], y + r);
  };
  // each lot as its rotated rectangle (w along the road, d across; both in cells) and a margin, in town metres
  const lots = remote ? remote.filter(i=>i.style==="town").map(({ring})=>{
    const cx=ring.reduce((a,p)=>a+p[0],0)/ring.length,cy=ring.reduce((a,p)=>a+p[1],0)/ring.length;
    return ring.map(([x,y]):[number,number]=>{const r=Math.hypot(x-cx,y-cy)||1;return [x+(x-cx)*2/r,y+(y-cy)*2/r];});
  }) : (preview ? preview.buildings.map(entry => entry.building) : Object.values(buildings.peek() ?? {})).map(({ lot }) => {
    const hw = (lot.w * CELL_SIZE) / 2 + LOT_MARGIN;
    const hd = (lot.d * CELL_SIZE) / 2 + LOT_MARGIN;
    const co = Math.cos(lot.angle);
    const si = Math.sin(lot.angle);
    return ([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] as const).map(([u, v]): [number, number] => [lot.cx + u * co - v * si, lot.cy + u * si + v * co]);
  });
  const g = remote ? null : preview?.roads ?? roads.peek();
  const lines: { a: [number, number]; b: [number, number]; w: number }[] = [];
  if (g)
    for (const e of Object.values(g.edges)) {
      const a = g.nodes[e.a];
      const b = g.nodes[e.b];
      if (a && b) lines.push({ a: [a.x, a.y], b: [b.x, b.y], w: (ROAD_KINDS[e.kind]?.width ?? 3) + 4 });
    }
  if(remote)for(const it of remote)if(it.style==="road"||it.style==="approach")for(let j=1;j<it.ring.length;j++)lines.push({a:it.ring[j-1],b:it.ring[j],w:it.style==="approach"?APPROACH_CLEAR_WIDTH:(ROAD_KINDS[it.kind as keyof typeof ROAD_KINDS]?.width??3)+4});
  for (const { pts } of remote?[]:approaches.peek()) for (let i = 1; i < pts.length; i++)
    lines.push({ a: pts[i - 1], b: pts[i], w: APPROACH_CLEAR_WIDTH });
  const z = remote?null:zones.peek();
  const polys = remote?[]:[
    ...shelterClearings.peek().map((pts) => ({ pts, share: 1 })),
    ...(z?.fields ?? []).map((f) => ({ pts: f.pts, share: 1 })),
    ...(state.peek()?.clearings ?? []).map((c) => ({ pts: c.pts, share: Math.floor((c.done / Math.max(c.labor, 1e-9)) * PROGRESS_STEPS) / PROGRESS_STEPS })),
  ].filter((p) => p.share > 0 && p.pts.length > 2);
  const rings = (ruins ?? []).map((f) => f.ring).filter((r) => r.length > 2);
  const forestry = (remote?[]:state.peek()?.fieldPatches ?? []).filter((p) => p.kind === "forestry");
  for (const l of lines) (grow(l.a[0], l.a[1], l.w / 2), grow(l.b[0], l.b[1], l.w / 2));
  for (const p of [...lots, ...polys.map((q) => q.pts), ...rings]) for (const [x, y] of p) grow(x, y, 0);
  for (const p of forestry) grow(p.x, p.y, p.r + 2);
  for (const pin of pins) grow(pin.x, pin.y, 3);
  for (const clear of clears) grow(clear.x, clear.y, clear.r + 1);
  const plazaFlag = !!preview || (!remote && !!city.peek()?.flag);
  if (plazaFlag) grow(0, 0, 4.5);
  if (!(box[0] <= box[2])) return null;
  box[0] -= MARGIN;
  box[1] -= MARGIN;
  box[2] += MARGIN;
  box[3] += MARGIN;

  const wm = box[2] - box[0];
  const hm = box[3] - box[1];
  const k = Math.min(1 / MASK_M, MASK_MAX / wm, MASK_MAX / hm); // px per m
  const width = Math.max(1, Math.ceil(wm * k));
  const height = Math.max(1, Math.ceil(hm * k));
  const ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
  ctx.globalCompositeOperation = "lighten"; // each channel keeps its largest value
  const px = (x: number) => (x - box[0]) * k;
  const py = (y: number) => (box[3] - y) * k;
  const red = (share: number) => `rgb(${Math.round(share * 255)},0,0)`;
  ctx.strokeStyle = red(1);
  ctx.lineCap = "round";
  for (const l of lines) {
    ctx.lineWidth = l.w * k;
    ctx.beginPath();
    ctx.moveTo(px(l.a[0]), py(l.a[1]));
    ctx.lineTo(px(l.b[0]), py(l.b[1]));
    ctx.stroke();
  }
  const fill = (pts: readonly [number, number][], style: string) => {
    ctx.fillStyle = style;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y))));
    ctx.closePath();
    ctx.fill();
  };
  for (const l of lots) fill(l, red(1));
  for (const p of polys) fill(p.pts, red(p.share));
  for (const r of rings) fill(r, "rgb(0,255,0)");
  for (const p of forestry) {
    ctx.fillStyle =
      p.phase === "depleted"
        ? red(1)
        : `rgb(0,0,${Math.round(Math.max(0, Math.min(1, 1 - p.progress)) * 255)})`;
    if (p.burned) {
      // Cover the whole sampled cell, including the corners between adjoining scars.
      const r = Math.max(1, p.r * k);
      ctx.fillRect(Math.floor(px(p.x) - r), Math.floor(py(p.y) - r), Math.ceil(2 * r) + 1, Math.ceil(2 * r) + 1);
      continue;
    }
    ctx.beginPath();
    ctx.arc(px(p.x), py(p.y), Math.max(1, p.r * k), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const pin of pins) {
    ctx.fillStyle = red(1);
    ctx.beginPath();
    ctx.arc(px(pin.x), py(pin.y), Math.max(1, 3 * k), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const clear of clears) {
    ctx.fillStyle = red(1);
    ctx.beginPath();
    ctx.arc(px(clear.x), py(clear.y), Math.max(1, clear.r * k), 0, Math.PI * 2);
    ctx.fill();
  }
  if (plazaFlag) {
    ctx.fillStyle = red(1);
    ctx.beginPath();
    ctx.arc(px(0), py(0), Math.max(1, 4.5 * k), 0, Math.PI * 2);
    ctx.fill();
  }
  const rgba = new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer);

  // The box in web mercator: town metres are conformal with it over a town, so the corners place it.
  const [w, n] = tf.toLngLat(box[0], box[3]);
  const [e, s] = tf.toLngLat(box[2], box[1]);
  return { rgba, width, height, box: [lngToMx(w), latToMy(n), lngToMx(e), latToMy(s)] };
}
