import { WALK_SPEED } from "../../sim/walkNet";
import { lotFront } from "../../sim/people";
import type { HunterView } from "../../sim/hunting";
import { WildlifeMotion } from "./wildlifeMotion";
import { effect, type ReadonlySignal } from "@preact/signals";
import { START_MINUTE_OF_DAY } from "../../sim/clock";
import type { Engine } from "../../engine/engine";
import { geodeticToEcef } from "../../engine/geo/ellipsoid";
import { packColor } from "../../engine/overlay/geometry";
import { colourBits, DOT_FLOATS, Dots, writeDot } from "../../engine/scene/dots";
import type { PinnedTree } from "../../engine/scene/forest";
import { ForestryFx } from "../../engine/scene/forestryFx";
import { FIGURE_VERTEX_FLOATS, FOOT_VERTEX_FLOATS, type TownMesh } from "../../engine/scene/townMesh";
import { BOAT_FLOOR_Y, boatBob, buildBoatRig, writeBoat } from "../../map/boatModel";
import { lifeFigureBudget } from "../../map/graphicsSettings";
import { buildCartRig, CART_PULLER_Z, writeCart, type CartRig } from "../../map/cartModel";
import { buildCarryRig, writeCarryCargo, type CarryRig } from "../../map/carryModel";
import { buildAxeRig, buildFreshStumpRig, buildPlantedSaplingRig, buildSaplingsRig, buildSpadeRig, writeWorldProp } from "../../map/forestryProps";
import { placeAt, standAt, unit, whereAt, type CarryCargo, type CartCargo, type Rest, type Trip } from "../../map/life";
import { tool } from "../../map/tools";
import { bucketLip, bucketPose, bucketRelease, buildRig, carryAxePose, chopPose, firstPersonPose, orient, PART, plantPose, poseOf, villagerLook, walkTime, writeVillager, type Action, type Detail, type Rig, type VillagerDetail } from "../../map/villagerModel";
import { MAP_ONLY, PALETTE } from "../../ui/palette";
import type { Frame } from "../../world/frame";
import { mppAtZoom, type View } from "../view";
import { settlementMix, workSound, type SettlementLevels } from "../settlement";
import type { Building, FieldPatch, RoadGraph } from "../../sim/types";
import type { WeatherState } from "../../sim/weather";
import { updateWater } from "./waterThrow";
import { EvacuationMotion } from "./evacuationMotion";
import { BucketMotion, sameBucketRoute } from "./bucketMotion";
import { ForestryMotion } from "./forestryMotion";
import { FishingMotion } from "./fishingMotion";
import { fishingVertices, writeFisher } from "./fishingFigure";
import { stormy } from "../../sim/weatherSigns";
import type { ForestClearSpot } from "./forest";
import { LifeMotion, type LifeViewMode } from "./lifeMotion";
import { residentEyeAt, type ResidentEye } from "./residentEye";
import { ReleasedResidents, type ReleasePose } from "./releasedResident";

export type { ResidentEye } from "./residentEye";

// Visible life on the engine (the old map's life layer): walkers and carts moving along their trips, the residents
// out of doors (in the camp, at open-air work) where they stay, the evening glows of lit buildings, a click
// on a resident to follow them. Positions are recomputed ~20 times a second from the cosmetic trips and rests of the sim
// worker, extrapolating the game clock between snapshots. Nearby residents and carts are drawn as 3D models
// (map/villagerModel.ts, map/boatModel.ts, map/cartModel.ts) instead of dots, the nearest first within a vertex
// budget, redrawn every frame so their motion is smooth.

const FRAME_MS = 50;
const MAX_EXTRAP = 15; // game minutes the clock may run ahead of the last snapshot
const DAY_MIN = 1440;
const DOTS_MPP = mppAtZoom(13); // the old dots' minzoom
const HIT_PX = 10;
const TOUCH_HIT_PX = 24; // a fingertip
const FIGURE_TALL = 1.7; // m
const CART_SPAN = 2.2; // m, horizontal length of a cart for screen-size threshold
const CART_PITCH_SAMPLE = 0.6; // m forward/back along heading for ground slope
const CART_MAX_PITCH = 0.35; // rad (~20 deg)
const CART_SHADOW_LEN = 1.05; // m half-length of cart contact shadow
const CART_SHADOW_WID = 0.72; // m half-width of cart contact shadow
const FIGURE_MIN_PX = 5; // a figure this tall on screen reads better than a dot
const FIGURE_FINE_PX = 16; // from this tall on it is cut finely (villagerModel.ts Detail)
const FIGURE_CLOSE_PX = 90; // reserve the most detailed resident meshes for close views
const FIGURE_SLACK = 2.5; // the foreground of a tilted view is this much nearer the eye than the target, at most
const FIGURE_VERTICES = 120_000; // figures are rewritten on the CPU every frame: 4 MB of vertices at most
const FIGURE_MARGIN_PX = 40; // a figure this far off the screen's edge is not drawn
const FOOT_R = 0.3; // m: a figure's contact shadow, a soft ellipse under it
const FOOT_REACH = 2.4; // m it stretches away from a low sun, at most
const FOOT_LIFT = 0.06; // m over the ground
const FOOT_DARK = 0.5;
const FOOT_QUAD = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
const RIGS_KEPT = 1500; // looks remembered before the cache starts over
const EQUATOR = 2 * Math.PI * 6378137;

export interface LifeOptions {
  roads?: ReadonlySignal<RoadGraph | null>;
  buildings?: ReadonlySignal<Record<number, Building> | null>;
  trips: ReadonlySignal<Trip[]>;
  rests: ReadonlySignal<Rest[]>;
  gameMinutes: ReadonlySignal<number>;
  gameMinPerSec: () => number;
  frame: ReadonlySignal<Frame | null>;
  onWalker?: (residentId: number) => void;
  hunters?: () => { poses: readonly HunterView[] | undefined; tick: number | undefined; clock: number };
  fieldPatches?: () => readonly FieldPatch[] | undefined;
}

export interface WalkerPos {
  who: number;
  x: number;
  y: number;
  heading: number;
  moving: boolean;
}

export interface LifeLayer {
  residentEye(who: number): ResidentEye | null;
  hideResident(who: number | null): void;
}

export interface ForestryLayer {
  forestryPins(): readonly (PinnedTree & { x: number; y: number })[];
  forestryClears(): readonly ForestClearSpot[];
}

export interface PlayerAvatarState {
  residentId: number;
  sex: "m" | "f";
  age: number;
  x: number;
  y: number;
  groundHeight: number;
  heading: number;
  walkPhase: number;
  moving: boolean;
  sprinting: boolean;
  forwardDir: number;
  strafeDir: number;
  working: boolean;
  workPhase: number;
  showHead?: boolean;
}

export interface FirstPersonLife {
  releaseResident(pose: ReleasePose): void;
  takeResident(who: number): void;
  residentPosition(who: number): { x: number; y: number; heading: number } | null;
  walkersSnapshot(): readonly WalkerPos[];
  setTalkTarget(who: number | null, faceX?: number, faceY?: number): void;
  setPlayerAvatarHook(fn: ((now: number) => PlayerAvatarState | null) | null): void;
  activeWalk(who: number): { trip: Trip; pos: [number, number] } | null;
}

export function attachLife(engine: Engine, view: View, town: TownMesh, o: LifeOptions, conditions?: ReadonlySignal<WeatherState | null>): LifeLayer & FirstPersonLife & ForestryLayer {
  const dots = new Dots(engine.device, engine.target, engine.frameU.layout, 3); // glows, carts, walkers
  engine.drawables.push(dots);
  let base = { gm: o.gameMinutes.peek(), at: performance.now() };
  effect(() => {
    base = { gm: o.gameMinutes.value, at: performance.now() };
  });
  let originKey = "";
  let last = -Infinity;
  let lastNow: number | null = null;
  let actionSeconds = 0;
  let pausedSteps: Set<number> | null = null;
  let hidden: number | null = null;
  let minute = (base.gm + START_MINUTE_OF_DAY) % DAY_MIN;
  let walkers: { who: number; lat: number; lng: number; h: number }[] = [];
  let snapshot: WalkerPos[] = [];
  let talkTarget: { who: number; x: number; y: number; faceX: number; faceY: number } | null = null;
  let playerAvatarHook: ((now: number) => PlayerAvatarState | null) | null = null;
  const motion = new LifeMotion();
  const released = new ReleasedResidents();
  const buckets = new BucketMotion();
  let lastAlarms: Parameters<BucketMotion["step"]>[0];
  const escape = new EvacuationMotion();
  const forestry = new ForestryMotion();
  const fishing = new FishingMotion();
  let forestryFx: ForestryFx | undefined;
  let forestryPinsCache: (PinnedTree & { x: number; y: number; id: number; lat: number; lng: number; groundVer: number })[] = [];
  let forestryClearsCache: ForestClearSpot[] = [];
  let forestryPinsVersion = -1;
  let spray: ReturnType<typeof updateWater>;
  const axeRig = buildAxeRig();
  const spadeRig = buildSpadeRig();
  const saplingRig = buildSaplingsRig();
  const stumpRig = buildFreshStumpRig();
  const plantedSaplingRig = buildPlantedSaplingRig();
  const buf = [new Float32Array(64 * DOT_FLOATS), new Float32Array(64 * DOT_FLOATS), new Float32Array(64 * DOT_FLOATS)];
  const grow = (k: number, n: number) => {
    if (buf[k].length < n * DOT_FLOATS) buf[k] = new Float32Array(2 ** Math.ceil(Math.log2(n)) * DOT_FLOATS);
    return buf[k];
  };
  const ink = colourBits(packColor(PALETTE.ink));
  let figures = new Float32Array(64 * FIGURE_VERTEX_FLOATS);
  let feet = new Float32Array(64 * 6 * FOOT_VERTEX_FLOATS);
  const rigs = new Map<string, Rig>();
  const cartRigs = new Map<string, CartRig>();
  const carryRigs = new Map<string, CarryRig>();
  const boatRig = buildBoatRig();
  // The look of a resident follows them as they grow: their id is the seed, their age rounds down to a year.
  const rigOf = (who: number, sex: "m" | "f", age: number, detail: VillagerDetail, firefighter = false): Rig => {
    const key = `${who}:${sex}:${Math.floor(age)}:${detail}:${firefighter}`;
    let rig = rigs.get(key);
    if (!rig) {
      if (rigs.size >= RIGS_KEPT) rigs.clear();
      rigs.set(key, (rig = buildRig(villagerLook(who, Math.floor(age), sex, firefighter), detail)));
    }
    return rig;
  };
  const cartRigOf = (cargo: CartCargo, detail: Detail): CartRig => {
    const key = `${cargo}:${detail}`;
    let rig = cartRigs.get(key);
    if (!rig) cartRigs.set(key, (rig = buildCartRig(cargo, detail)));
    return rig;
  };
  const carryRigOf = (cargo: CarryCargo, detail: Detail, filled = true): CarryRig => {
    const key = `${cargo}:${detail}:${filled}`;
    let rig = carryRigs.get(key);
    if (!rig) carryRigs.set(key, (rig = buildCarryRig(cargo, detail, filled)));
    return rig;
  };
  // Each resident's walks of the day, for where they stand off them.
  let walksOf = new Map<number, Trip[]>();
  let walksFrom: Trip[] | null = null;
  const none: Trip[] = [];
  const walksFor = (trips: Trip[]) => {
    if (trips !== walksFrom) {
      walksFrom = trips;
      walksOf = new Map();
      for (const trip of trips) if ((trip.kind === "walk" || trip.kind === "boat") && trip.who !== undefined) walksOf.set(trip.who, [...(walksOf.get(trip.who) ?? []), trip]);
    }
    return walksOf;
  };
  let restsFrom: Rest[] | null = null;
  let restsById = new Map<number, Rest>();
  const restOf = (who: number) => {
    const rests = o.rests.peek();
    if (restsFrom !== rests) {
      restsFrom = rests;
      restsById = new Map(rests.map(r => [r.who, r]));
    }
    return restsById.get(who);
  };
  const scheduledSpot = (rest: Rest, walks: readonly Trip[]) => {
    if (rest.work?.fishing && rest.workDoor && whereAt(rest, walks, minute).where === "work") {
      return { at: rest.workDoor, dir: [0, 1] as [number, number] };
    }
    const stand = standAt(rest, walks, minute);
    if (stand) return stand;
    const where = whereAt(rest, walks, minute);
    const at = where.last?.pts.at(-1) ?? (where.where === "work" ? rest.workDoor ?? rest.homeDoor : rest.homeDoor);
    return at ? { at, dir: [0, 1] as [number, number] } : null;
  };
  const headingOf = ([dx, dy]: readonly [number, number]) => (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
  const huntMotion = new WildlifeMotion();
  const cart = colourBits(packColor(MAP_ONLY.cart));
  const paper = colourBits(packColor(PALETTE.paperRaised));
  const listeners = new Set<(levels: SettlementLevels) => void>();
  let nextMix = 0;
  view.onSettlementSound = listen => {
    listeners.add(listen);
    return () => listeners.delete(listen);
  };

  engine.onBeforeFrame((now) => {
    const f = o.frame.peek();
    if (!f) {
      if (listeners.size && now >= nextMix) {
        nextMix = now + 100;
        listeners.forEach(fn => fn({}));
      }
      if (spray) spray.count = 0;
      if (forestryFx) forestryFx.count = 0;
      return;
    }
    const playerAvatar = playerAvatarHook ? playerAvatarHook(now) : null;
    const gameMinute = base.gm + Math.min(MAX_EXTRAP, (o.gameMinPerSec() * (performance.now() - base.at)) / 1000);
    minute = (gameMinute + START_MINUTE_OF_DAY) % DAY_MIN;
    const [lng0, lat0] = f.toLngLat(0, 0);
    const key = `${lng0},${lat0}`;
    if (key !== originKey) {
      originKey = key;
      dots.setOrigin(lat0, lng0);
      motion.reset();
      forestry.reset();
      fishing.reset();
      forestryPinsCache = [];
      forestryClearsCache = [];
      forestryPinsVersion = -1;
      pausedSteps = null;
      // Do not discard a release before the very first frame of the town.
      if (lastNow !== null) released.reset();
      lastNow = null;
    }
    const mpp = engine.metersPerPixel();
    // Figures & carts: wherever one is FIGURE_MIN_PX on screen for the eye (last frame's: the camera has not moved yet).
    const v = engine.view;
    const figureReach = v ? (FIGURE_TALL * v.viewportH) / (2 * v.tanHalfY * FIGURE_MIN_PX) : 0;
    const cartReach = v ? (CART_SPAN * v.viewportH) / (2 * v.tanHalfY * FIGURE_MIN_PX) : 0;
    const close = v !== null && (engine.state?.eyeAnchor || engine.state?.distance < Math.max(figureReach, cartReach) * FIGURE_SLACK);
    if (!close && now - last < FRAME_MS) return;
    last = now;
    const listen = listeners.size > 0 && now >= nextMix;
    if (listen) nextMix = now + 100;
    const dtSec = lastNow === null ? 0 : Math.min(0.25, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    // The old dots grew from 1.5-2.5 px at zoom 13 to 3.5-6 px at zoom 19.
    const zoom = Math.log2((EQUATOR * Math.cos((lat0 * Math.PI) / 180)) / (512 * mpp));
    const t = Math.min(1, Math.max(0, (zoom - 13) / 6));
    const ground = (lat: number, lng: number) => engine.groundAt(lat, lng) ?? 0;

    // Walkers and carts on their trips, then those standing out of doors; the residents near the camera as figures.
    const show = mpp <= DOTS_MPP;
    const trips = show || released.size ? o.trips.peek() : none;
    const rests = show ? o.rests.peek() : [];
    const cb = grow(1, trips.length + rests.length);
    const huntFrame = o.hunters?.();
    const hunts = huntFrame?.poses ?? [];
    huntMotion.update(huntFrame?.poses, huntFrame?.tick, huntFrame?.clock ?? 0);
    const wb = grow(2, trips.length + rests.length + hunts.length + released.size);
    let nc = 0;
    let nw = 0;
    walkers = [];
    const priorSnapshot = snapshot;
    snapshot = [];
    const eye = close ? dots.toLocal(v!.eye) : null;
    const width = engine.width;
    const height = engine.height;
    const moving = o.gameMinPerSec() > 0;
    const mix = listen && moving && eye ? settlementMix(eye, engine.state.heading) : null;
    if (mix && eye && playerAvatar?.moving) mix.add("steps", eye);
    // Trip speeds drop to zero on pause. Keep the last stride and the clocks for
    // work, breathing and oars still, including when the camera moves around.
    if (moving) {
      actionSeconds += dtSec;
      pausedSteps = null;
    } else {
      pausedSteps ??= new Set(priorSnapshot.filter(p => p.moving).map(p => p.who));
    }
    const mode: LifeViewMode = playerAvatar ? "fp" : engine.state?.eyeAnchor ? "eye" : "map";
    const params = { mode, mpp, gameMinPerSec: o.gameMinPerSec(), pausedWho: talkTarget?.who ?? null };
    const placedTrips = motion.step(fishing.travelTrips(trips), minute, dtSec, params);
    const weather = rests.length ? conditions?.peek() : undefined;
    const orders = weather?.fireResponse === false ? undefined : weather?.fire?.buckets;
    if (orders !== lastAlarms) {
      const takeOver = (who: number) => {
        if (released.position(who)) return;
        const r = restOf(who);
        if (!r) return;
        const visible = priorSnapshot.find(p => p.who === who);
        const old = buckets.active.get(who) ?? motion.activeOf(who) ?? scheduledSpot(r, walksFor(o.trips.peek()).get(who) ?? none);
        if (!visible && !old) return;
        released.add({ residentId: who, age: r.age, sex: r.sex, x: visible?.x ?? old!.at[0], y: visible?.y ?? old!.at[1], heading: visible?.heading ?? headingOf(old!.dir) });
      };
      for (const t of orders ?? []) if (t.depotId) {
        const old = buckets.active.get(t.residentId)?.assignment;
        if (!sameBucketRoute(old, t)) takeOver(t.residentId);
      }
      for (const t of lastAlarms ?? []) if (t.depotId && !orders?.some(q => q.residentId === t.residentId)) takeOver(t.residentId);
      lastAlarms = orders;
    }
    if (orders?.length || buckets.active.size) {
      buckets.step(orders, rests, dtSec, params, o.buildings?.peek(), who => !!released.position(who), gameMinute);
      for (const carrier of buckets.active.values()) placedTrips.push(carrier);
    }
    const evacuees = weather?.fire?.evacuees;
    if (evacuees?.length || escape.active.size) {
      escape.step(evacuees, rests, dtSec, params, o.buildings?.peek());
      for (const evacuee of escape.active.values()) placedTrips.push(evacuee);
    }
    const walks = rests.length ? walksFor(trips) : null;
    const hunters = new Set(hunts.map(h => h.id));
    if (show) {
      const skipWho = (who: number) => {
        if (hunters.has(who) || buckets.active.has(who) || escape.active.has(who) || released.position(who)) return true;
        const activeWalk = motion.activeOf(who);
        return !!activeWalk && !activeWalk.trip.midday;
      };
      fishing.step(rests, walks, minute, dtSec, params, {
        skipWho, storm: weather ? stormy(weather) : false,
        waterAt(x, y) {
          const [lng, lat] = f.toLngLat(x, y);
          return engine.terrain.waterAt(lat, lng);
        },
      });
      for (const worker of fishing.active.values()) placedTrips.push(worker);
      forestry.step(rests, walks, minute, dtSec, params, {
        biome: weather?.site?.biome,
        patches: o.fieldPatches?.(),
        groundAt: (x, y) => {
          const [lng, lat] = f.toLngLat(x, y);
          return engine.groundAt(lat, lng);
        },
        skipWho,
      });
      for (const worker of forestry.active.values()) placedTrips.push(worker);
    } else {
      fishing.active.clear();
      forestry.active.clear();
      forestry.effects.length = 0;
    }
    if (forestryPinsVersion !== forestry.structureVersion) {
      forestryPinsVersion = forestry.structureVersion;
      const byId = new Map(forestryPinsCache.map((p) => [p.id, p]));
      const nextPins: typeof forestryPinsCache = [];
      for (const t of forestry.trees) {
        const prev = byId.get(t.id);
        if (prev) {
          prev.tilt = t.tilt;
          prev.tiltDir = t.tiltDir;
          prev.pivotZ = t.pivotZ;
          nextPins.push(prev);
        } else {
          const [lng, lat] = f.toLngLat(t.x, t.y);
          const g = engine.groundAt(lat, lng);
          nextPins.push({
            id: t.id,
            x: t.x,
            y: t.y,
            lat,
            lng,
            groundVer: g === null ? -1 : engine.groundVersion,
            origin: geodeticToEcef(lat, lng, (g ?? 0) - 0.12),
            kind: t.kind,
            height: t.height,
            shade: 1,
            variation: t.variation,
            tilt: t.tilt,
            tiltDir: t.tiltDir,
            pivotZ: t.pivotZ,
          });
        }
      }
      nextPins.sort((a, b) => a.kind - b.kind || a.x - b.x || a.y - b.y);
      forestryPinsCache = nextPins;
      forestryClearsCache = forestry.stumps.map((s) => ({ x: s.x, y: s.y, r: s.r }));
    } else if (forestryPinsCache.length) {
      const liveById = new Map(forestry.trees.map((t) => [t.id, t]));
      for (const pin of forestryPinsCache) {
        const t = liveById.get(pin.id);
        if (t) {
          pin.tilt = t.tilt;
          pin.tiltDir = t.tiltDir;
          pin.pivotZ = t.pivotZ;
        }
        if (pin.groundVer !== engine.groundVersion) {
          const g = engine.groundAt(pin.lat, pin.lng);
          if (g !== null) {
            pin.groundVer = engine.groundVersion;
            geodeticToEcef(pin.lat, pin.lng, g - 0.12, pin.origin);
          }
        }
      }
    }
    released.step(dtSec, params, o.roads?.peek() ?? null, who => {
      const rest = restOf(who);
      if (!rest) return null;
      const alarm = buckets.active.get(who);
      if (alarm?.assignment.depotId) return { goal: alarm.at, musterSpeed: WALK_SPEED * params.gameMinPerSec };
      const returning = weather?.depotReturns?.find(r => r.residentId === who && r.until > gameMinute);
      const station = returning && o.buildings?.peek()?.[returning.depotId];
      if (station) return { goal: lotFront(station), musterSpeed: WALK_SPEED * params.gameMinPerSec, hold: true };
      const walk = motion.activeOf(who);
      if (walk?.trip.kind === "walk") return { goal: walk.trip.pts.at(-1)!, walk };
      const spot = scheduledSpot(rest, walksFor(o.trips.peek()).get(who) ?? none);
      return { goal: spot?.at ?? released.position(who)!.at };
    });
    type TallItem =
      | { kind: "person"; d: number; who: number; sex: "m" | "f"; age: number; p: [number, number, number]; at: [number, number]; g: number; dir: [number, number]; action: Action; carryCargo?: CarryCargo; onModel: boolean; boat?: boolean; isMoving: boolean; walked: number }
      | { kind: "cart"; id: number; d: number; p: [number, number, number]; at: [number, number]; g: number; dir: [number, number]; cargo: CartCargo; walked: number };
    const tall: TallItem[] = [];
    const person = (who: number | undefined, sex: "m" | "f" | undefined, age: number | undefined, at: [number, number], dir: [number, number], action: Action, heightAtFeet?: number, boat?: boolean, isMoving = false, walked = 0, carryCargo?: CarryCargo) => {
      if (who === hidden) return;
      const [lng, lat] = f.toLngLat(at[0], at[1]);
      const g = heightAtFeet ?? ground(lat, lng);
      const p = dots.local(lat, lng, g + 1);
      if (mix && !boat) {
        mix.resident(p);
        if (isMoving) mix.add("steps", p);
        if (action === "work" && who !== undefined && !hunters.has(who)) {
          const fw = forestry.active.get(who);
          const sound = fw ? (fw.phase === "chop" || fw.phase === "buck" ? "axe" : undefined) : workSound(restOf(who)?.work);
          if (sound) mix.add(sound, p);
        }
      }
      if (who !== undefined) {
        walkers.push({ who, lat, lng, h: g + 1 });
        snapshot.push({ who, x: at[0], y: at[1], heading: headingOf(dir), moving: isMoving });
      }
      if (eye && who !== undefined && sex && age !== undefined) {
        const d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
        const s = d < figureReach ? engine.project(lat, lng, g + 1) : null;
        if (s && s[0] > -FIGURE_MARGIN_PX && s[0] < width + FIGURE_MARGIN_PX && s[1] > -FIGURE_MARGIN_PX && s[1] < height + FIGURE_MARGIN_PX) {
          tall.push({ kind: "person", d, who, sex, age, p, at, g, dir, action, carryCargo, onModel: heightAtFeet !== undefined, boat, isMoving, walked });
          return;
        }
      }
      if (boat) writeDot(cb, nc++, p[0], p[1], p[2], 2.2 + 2.8 * t, cart, paper, 0.8, null);
      else writeDot(wb, nw++, p[0], p[1], p[2], 1.5 + 2 * t, ink, paper, 0.8, null);
    };
    const walking = new Set<number>();
    if (show) for (const h of hunts) {
      if (buckets.active.has(h.id) || escape.active.has(h.id) || released.active.has(h.id)) { hunters.delete(h.id); continue; }
      const strike = h.phase === "strike" || h.phase === "fight";
      const carrying = h.phase === "carry";
      const pose = huntMotion.at(h);
      const walks = !strike && moving && huntMotion.moving(h);
      person(h.id, h.sex, h.age, [pose.x, pose.y], [Math.cos(pose.heading), Math.sin(pose.heading)], strike ? "work" : carrying ? "carry" : "walk", undefined, false, walks, huntMotion.travelled(h.id), carrying ? "game" : undefined);
    }
    let talkHandled = false;
    if (show) for (const pt of placedTrips) {
      const trip = pt.trip;
      if (trip.who !== undefined && (hunters.has(trip.who) || released.active.has(trip.who))) continue;
      if (trip.kind === "cart") {
        const [lng, lat] = f.toLngLat(pt.at[0], pt.at[1]);
        const g = ground(lat, lng);
        const p = dots.local(lat, lng, g + 1);
        if (mix && pt.speedMps > 1e-3) mix.add("cart", p);
        if (eye) {
          const d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
          const s = d < cartReach ? engine.project(lat, lng, g + 1) : null;
          if (s && s[0] > -FIGURE_MARGIN_PX && s[0] < width + FIGURE_MARGIN_PX && s[1] > -FIGURE_MARGIN_PX && s[1] < height + FIGURE_MARGIN_PX) {
            tall.push({ kind: "cart", id: trip.id, d, p, at: pt.at, g, dir: pt.dir, cargo: trip.cargo ?? "goods", walked: pt.walked });
            continue;
          }
        }
        writeDot(cb, nc++, p[0], p[1], p[2], 2.5 + 3.5 * t, cart, paper, 0.8, null);
        continue;
      }
      if (trip.who !== undefined) {
        const duty = buckets.active.get(trip.who) ?? escape.active.get(trip.who) ?? forestry.active.get(trip.who) ?? fishing.active.get(trip.who);
        if (duty && duty !== pt) continue;
        walking.add(trip.who);
        if (escape.pending.size && escape.pending.has(trip.who)) continue;
      }
      if (talkTarget && trip.who === talkTarget.who) {
        talkHandled = true;
        const dx = talkTarget.faceX - pt.at[0];
        const dy = talkTarget.faceY - pt.at[1];
        const l = Math.hypot(dx, dy);
        const dir: [number, number] = l > 1e-4 ? [dx / l, dy / l] : pt.dir;
        person(trip.who, trip.sex, trip.age, pt.at, dir, "idle", undefined, trip.kind === "boat", false, 0);
        continue;
      }
      const fisher = trip.who !== undefined ? fishing.active.get(trip.who) : undefined;
      if (fisher) {
        person(trip.who, trip.sex, trip.age, pt.at, pt.dir, fisher.action, undefined, trip.kind === "boat", pt.speedMps > 1e-3, pt.walked, trip.carryCargo);
      } else if (trip.kind === "boat") {
        person(trip.who, trip.sex, trip.age, pt.at, pt.dir, "row", undefined, true, pt.speedMps > 1e-3, pt.walked);
      } else {
        const fw = trip.who !== undefined ? forestry.active.get(trip.who) : undefined;
        if (fw && fw === pt) {
          const act: Action =
            fw.phase === "chop" || fw.phase === "buck" || fw.phase === "plant" ? "work"
              : fw.phase === "carryLogs" || fw.phase === "walkToSpot" ? "carry"
                : fw.phase === "walkToTree" || fw.phase === "walkToYard" ? "walk"
                  : "idle";
          const cargo: CarryCargo | undefined = fw.phase === "carryLogs" ? "logs" : fw.phase === "walkToSpot" ? "saplings" : undefined;
          person(trip.who, trip.sex, trip.age, pt.at, pt.dir, act, undefined, false, pt.speedMps > 1e-3, pt.walked, cargo);
        } else {
          person(trip.who, trip.sex, trip.age, pt.at, pt.dir, trip.carry ? "carry" : "walk", undefined, false, pt.speedMps > 1e-3, pt.walked, trip.carry ? (trip.carryCargo ?? "goods") : undefined);
        }
      }
    }
    if (show) for (const [who, pt] of released.active) {
      walking.add(who);
      if (talkTarget?.who === who) {
        talkHandled = true;
        person(who, pt.trip.sex, pt.trip.age, pt.at, pt.dir, "idle");
      } else {
        person(who, pt.trip.sex, pt.trip.age, pt.at, pt.dir, "walk", undefined, false, pt.speedMps > 1e-3, pt.walked);
      }
    }
    for (const r of rests) {
      if (hunters.has(r.who)) continue;
      if (talkTarget && r.who === talkTarget.who) {
        if (talkHandled) continue;
        const dx = talkTarget.faceX - talkTarget.x;
        const dy = talkTarget.faceY - talkTarget.y;
        const l = Math.hypot(dx, dy);
        const dir: [number, number] = l > 1e-4 ? [dx / l, dy / l] : [0, 1];
        person(r.who, r.sex, r.age, [talkTarget.x, talkTarget.y], dir, "idle");
        continue;
      }
      if (walking.has(r.who)) continue;
      const routes = walks?.get(r.who) ?? none;
      const s = standAt(r, routes, minute);
      if (s) person(r.who, r.sex, r.age, s.at, s.dir, s.working ? "work" : "idle", s.height, s.boat);
      else if (mix && r.work?.task === "forging" && r.workDoor && whereAt(r, routes, minute).where === "work") {
        const [lng, lat] = f.toLngLat(...r.workDoor);
        mix.add("hammer", dots.local(lat, lng, ground(lat, lng) + 1), 0.55);
      }
    }
    if (listen) listeners.forEach(fn => fn(mix?.levels ?? {}));
    // The nearest as figures while the vertex budget lasts, the others as dots.
    tall.sort((a, b) => a.d - b.d);
    // Contact shadows point away from the sun and grow as it sinks (the town's light, in the same east/north/up frame).
    const sun = town.look.light;
    const flat = Math.hypot(sun[0], sun[1]);
    const away: [number, number] = flat > 1e-3 ? [-sun[0] / flat, -sun[1] / flat] : [0, 0];
    const stretch = (town.look.sunStrength * flat) / Math.max(sun[2], 0.05);
    let nv = 0;
    let nf = 0;
    const ensureFeetRoom = () => {
      if ((nf + 6) * FOOT_VERTEX_FLOATS > feet.length) {
        const bigger = new Float32Array(2 * feet.length);
        bigger.set(feet);
        feet = bigger;
      }
    };
    const emitFootShadow = (atX: number, atY: number, baseG: number, px: number, py: number, footZ: number, rig: Rig, useGroundSlope: boolean) => {
      const r = FOOT_R * rig.look.scale;
      const len = Math.min(FOOT_REACH, rig.look.stature * stretch);
      const [lng, lat] = f.toLngLat(atX + away[0] * (len + r), atY + away[1] * (len + r));
      const slope = useGroundSlope && len > 0.05 ? (ground(lat, lng) - baseG) / (len + r) : 0;
      ensureFeetRoom();
      for (let k = 0; k < 6; k++) {
        const u = FOOT_QUAD[k * 2];
        const w = FOOT_QUAD[k * 2 + 1];
        const along = len / 2 + u * (r + len / 2);
        feet.set([px + away[0] * along - away[1] * w * r, py + away[1] * along + away[0] * w * r, footZ + FOOT_LIFT + slope * along, u, w, FOOT_DARK], nf++ * FOOT_VERTEX_FLOATS);
      }
    };
    const emitCartShadow = (px: number, py: number, footZ: number, dir: readonly [number, number], pitch: number) => {
      ensureFeetRoom();
      const shift = Math.min(0.65, 0.35 * stretch);
      const sx = px + away[0] * shift;
      const sy = py + away[1] * shift;
      const sideX = -dir[1];
      const sideY = dir[0];
      const slope = Math.tan(pitch);
      for (let k = 0; k < 6; k++) {
        const u = FOOT_QUAD[k * 2];
        const w = FOOT_QUAD[k * 2 + 1];
        const along = u * CART_SHADOW_LEN;
        const across = w * CART_SHADOW_WID;
        feet.set(
          [sx + dir[0] * along + sideX * across, sy + dir[1] * along + sideY * across, footZ + FOOT_LIFT + slope * along, u, w, FOOT_DARK],
          nf++ * FOOT_VERTEX_FLOATS,
        );
      }
    };
    if (playerAvatar) {
      const rig = rigOf(playerAvatar.residentId, playerAvatar.sex, playerAvatar.age, 2, restOf(playerAvatar.residentId)?.firefighter);
      if ((nv + rig.vertices) * FIGURE_VERTEX_FLOATS > figures.length) {
        const bigger = new Float32Array(2 * Math.max(figures.length, (nv + rig.vertices) * FIGURE_VERTEX_FLOATS));
        bigger.set(figures);
        figures = bigger;
      }
      const [lng, lat] = f.toLngLat(playerAvatar.x, playerAvatar.y);
      const p = dots.local(lat, lng, playerAvatar.groundHeight);
      const rad = (playerAvatar.heading * Math.PI) / 180;
      const pose = orient(
        firstPersonPose(rig, {
          time: now / 1000,
          walkPhase: playerAvatar.walkPhase,
          moving: playerAvatar.moving,
          sprinting: playerAvatar.sprinting,
          forwardDir: playerAvatar.forwardDir,
          strafeDir: playerAvatar.strafeDir,
          working: playerAvatar.working,
          workPhase: playerAvatar.workPhase,
        }),
        Math.sin(rad),
        Math.cos(rad),
      );
      nv = writeVillager(rig, pose, p, figures, nv * FIGURE_VERTEX_FLOATS, playerAvatar.showHead ? 0 : 1 << PART.head) / FIGURE_VERTEX_FLOATS;
      emitFootShadow(playerAvatar.x, playerAvatar.y, playerAvatar.groundHeight, p[0], p[1], p[2], rig, true);
    }
    buckets.effects.length = 0;
    const maxFigureVerts = Math.round(FIGURE_VERTICES * lifeFigureBudget.peek());
    for (const m of tall) {
      // Spend at most the first half of a crowded frame on close-ups, leaving room for the rest.
      const closeUp = nv < maxFigureVerts / 2 && m.d * FIGURE_CLOSE_PX < figureReach * FIGURE_MIN_PX;
      if (m.kind === "cart") {
        if (maxFigureVerts <= 0) {
          writeDot(cb, nc++, m.p[0], m.p[1], m.p[2], 2.5 + 3.5 * t, cart, paper, 0.8, null);
          continue;
        }
        const detail: Detail = m.d * FIGURE_FINE_PX < cartReach * FIGURE_MIN_PX ? 1 : 0;
        const rig = cartRigOf(m.cargo, detail);
        const pullerSex: "m" | "f" = unit(m.id, 71) < 0.5 ? "m" : "f";
        const pullerAge = 22 + Math.floor(unit(m.id, 73) * 28);
        const pullerRig = rigOf(m.id, pullerSex, pullerAge, closeUp ? 2 : detail);
        const neededVerts = rig.vertices + pullerRig.vertices;
        if (nv + neededVerts > maxFigureVerts) {
          writeDot(cb, nc++, m.p[0], m.p[1], m.p[2], 2.5 + 3.5 * t, cart, paper, 0.8, null);
          continue;
        }
        if ((nv + neededVerts) * FIGURE_VERTEX_FLOATS > figures.length) {
          const bigger = new Float32Array(2 * Math.max(figures.length, (nv + neededVerts) * FIGURE_VERTEX_FLOATS));
          bigger.set(figures);
          figures = bigger;
        }
        const [fLng, fLat] = f.toLngLat(m.at[0] + m.dir[0] * CART_PITCH_SAMPLE, m.at[1] + m.dir[1] * CART_PITCH_SAMPLE);
        const [bLng, bLat] = f.toLngLat(m.at[0] - m.dir[0] * CART_PITCH_SAMPLE, m.at[1] - m.dir[1] * CART_PITCH_SAMPLE);
        const gFront = ground(fLat, fLng);
        const gBack = ground(bLat, bLng);
        let pitch = 0;
        let baseZ = m.p[2] - 1;
        if (Math.abs(gFront - gBack) <= 1.2) {
          pitch = Math.max(-CART_MAX_PITCH, Math.min(CART_MAX_PITCH, Math.atan2(gFront - gBack, 2 * CART_PITCH_SAMPLE)));
          baseZ = m.p[2] - 1 + (0.5 * (gFront + gBack) - m.g);
        }
        nv = writeCart(rig, m.dir, [m.p[0], m.p[1], baseZ], m.walked, pitch, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        emitCartShadow(m.p[0], m.p[1], baseZ, m.dir, pitch);

        const pullerAtX = m.at[0] + m.dir[0] * CART_PULLER_Z;
        const pullerAtY = m.at[1] + m.dir[1] * CART_PULLER_Z;
        const [pLng, pLat] = f.toLngLat(pullerAtX, pullerAtY);
        const pullerG = ground(pLat, pLng);
        const pullerP = dots.local(pLat, pLng, pullerG);
        const pullerPose = orient(poseOf(pullerRig, "pull", walkTime(pullerRig, m.walked)), m.dir[0], m.dir[1]);
        nv = writeVillager(pullerRig, pullerPose, pullerP, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        emitFootShadow(pullerAtX, pullerAtY, pullerG, pullerP[0], pullerP[1], pullerP[2], pullerRig, true);
        continue;
      }
      if (maxFigureVerts <= 0) {
        if (m.boat) writeDot(cb, nc++, m.p[0], m.p[1], m.p[2], 2.2 + 2.8 * t, cart, paper, 0.8, null);
        else writeDot(wb, nw++, m.p[0], m.p[1], m.p[2], 1.5 + 2 * t, ink, paper, 0.8, null);
        continue;
      }
      const detail: Detail = m.d * FIGURE_FINE_PX < figureReach * FIGURE_MIN_PX ? 1 : 0;
      const firefighter = restOf(m.who)?.firefighter || !!buckets.active.get(m.who)?.assignment.depotId;
      const rig = rigOf(m.who, m.sex, m.age, closeUp ? 2 : detail, firefighter);
      const walking = pausedSteps?.has(m.who) ?? m.isMoving;
      const animAction = m.action === "walk" && !walking ? "idle" : m.action;
      const striding = walking && (animAction === "walk" || animAction === "carry");
      const animTime = (striding ? walkTime(rig, m.walked) : actionSeconds) + m.who * 0.37;
      const duty = buckets.active.size && talkTarget?.who !== m.who && !released.active.has(m.who) ? buckets.active.get(m.who) : undefined;
      const forestDuty = !duty && forestry.active.size && talkTarget?.who !== m.who && !released.active.has(m.who) ? forestry.active.get(m.who) : undefined;
      const clearingChop = !duty && !forestDuty && animAction === "work" && restOf(m.who)?.work?.task === "felling";
      const filled = duty && (duty.phase === "carry" || (duty.phase === "fill" && duty.progress >= 0.4) ||
        (duty.phase === "throw" && duty.progress < 0.46));
      const forestProp: CarryRig | null = forestDuty
        ? forestDuty.phase === "chop" || forestDuty.phase === "buck" || forestDuty.phase === "walkToTree" || forestDuty.phase === "fall"
          ? axeRig
          : forestDuty.phase === "plant"
            ? forestDuty.progress < 0.48 ? spadeRig : saplingRig
            : null
        : clearingChop ? axeRig : null;
      const carryRig = duty ? carryRigOf("water", detail, filled)
        : forestProp ? forestProp
          : animAction === "carry" ? carryRigOf(m.carryCargo ?? "goods", detail) : null;
      const fisher = talkTarget?.who !== m.who && !released.active.has(m.who) ? fishing.active.get(m.who) : undefined;
      const neededVerts = rig.vertices + (fisher ? fishingVertices(fisher, boatRig) : m.boat ? boatRig.vertices : 0) + (carryRig ? carryRig.vertices : 0);
      if (nv + neededVerts > maxFigureVerts) {
        if (m.boat) writeDot(cb, nc++, m.p[0], m.p[1], m.p[2], 2.2 + 2.8 * t, cart, paper, 0.8, null);
        else writeDot(wb, nw++, m.p[0], m.p[1], m.p[2], 1.5 + 2 * t, ink, paper, 0.8, null);
        continue;
      }
      if ((nv + neededVerts) * FIGURE_VERTEX_FLOATS > figures.length) {
        const bigger = new Float32Array(2 * Math.max(figures.length, (nv + neededVerts) * FIGURE_VERTEX_FLOATS));
        bigger.set(figures);
        figures = bigger;
      }
      if (fisher) {
        nv = writeFisher(fisher, rig, boatRig, carryRig, [m.p[0], m.p[1], m.p[2] - 1], (x, y) => {
          const [lng, lat] = f.toLngLat(x, y);
          return dots.local(lat, lng, ground(lat, lng));
        }, actionSeconds, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        if (!m.boat && !fisher.lift) emitFootShadow(...m.at, m.g, m.p[0], m.p[1], m.p[2] - 1, rig, true);
        continue;
      }
      // Keep the entire pail or forestry pose frozen on pause, including the stride.
      const basePose = duty
        ? bucketPose(rig, duty.phase, duty.progress, walkTime(rig, duty.walked))
        : forestDuty
          ? forestDuty.phase === "chop" || forestDuty.phase === "buck"
            ? chopPose(rig, forestDuty.swingPhase)
            : forestDuty.phase === "walkToTree" || forestDuty.phase === "fall"
              ? carryAxePose(rig, walking ? walkTime(rig, m.walked) : actionSeconds + m.who * 0.37, walking)
              : forestDuty.phase === "plant"
                ? plantPose(rig, forestDuty.progress)
                : poseOf(rig, animAction, animTime, walking)
          : clearingChop
            ? chopPose(rig, animTime * 0.72)
            : poseOf(rig, animAction, animTime, walking);
      const pose = orient(basePose, m.dir[0], m.dir[1]);
      if (m.boat) {
        const boatTime = animTime;
        const rowing = m.action === "row";
        nv = writeBoat(boatRig, m.dir, [m.p[0], m.p[1], m.p[2] - 1], rowing, boatTime, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        nv = writeVillager(rig, pose, [m.p[0], m.p[1], m.p[2] - 1 + BOAT_FLOOR_Y + boatBob(boatTime)], figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        continue;
      }
      const figOrigin: [number, number, number] = [m.p[0], m.p[1], m.p[2] - 1];
      nv = writeVillager(rig, pose, figOrigin, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
      if (carryRig) {
        const prop = (duty || forestProp) ? pose[pose.length - 1] : pose[PART.torso];
        nv = writeCarryCargo(carryRig, prop, rig.look.scale, figOrigin, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        if (duty && (duty.phase === "fill" || duty.phase === "throw")) {
          const base: [number, number, number] = [m.at[0], m.at[1], m.g];
          buckets.effects.push({
            who: m.who, phase: duty.phase, progress: duty.progress, dir: duty.target,
            wellId: duty.assignment.wellId, structureId: duty.assignment.structureId,
            origin: bucketLip(prop, base, rig.look.scale),
            release: duty.phase === "throw" ? bucketRelease(base, duty.target, rig.look.scale) : undefined,
          });
        }
      }

      // Its shadow: from under the feet to `len` away, following the ground's slope that way.
      emitFootShadow(m.at[0], m.at[1], m.g, m.p[0], m.p[1], m.p[2] - 1, rig, !m.onModel);
    }
    // Draw fresh stumps (falling/recently felled trees) and newly planted saplings near the camera.
    if (eye && maxFigureVerts > 0 && show) {
      const propReach = figureReach * 1.45;
      const drawWorldProp = (rig: CarryRig, x: number, y: number, yaw: number, scale = 1) => {
        if (nv + rig.vertices > maxFigureVerts) return;
        const [lng, lat] = f.toLngLat(x, y);
        const g = ground(lat, lng);
        const p = dots.local(lat, lng, g);
        const d = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
        if (d >= propReach) return;
        const s = engine.project(lat, lng, g + 0.4);
        if (!s || s[0] <= -FIGURE_MARGIN_PX || s[0] >= width + FIGURE_MARGIN_PX || s[1] <= -FIGURE_MARGIN_PX || s[1] >= height + FIGURE_MARGIN_PX) return;
        if ((nv + rig.vertices) * FIGURE_VERTEX_FLOATS > figures.length) {
          const bigger = new Float32Array(2 * Math.max(figures.length, (nv + rig.vertices) * FIGURE_VERTEX_FLOATS));
          bigger.set(figures);
          figures = bigger;
        }
        nv = writeWorldProp(rig, p, scale, yaw, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
      };
      for (const t of forestry.trees) if (t.stump) drawWorldProp(stumpRig, t.x, t.y, t.tiltDir, 1);
      for (const st of forestry.stumps) drawWorldProp(stumpRig, st.x, st.y, st.yaw, 1);
      for (const sp of forestry.saplings) drawWorldProp(plantedSaplingRig, sp.x, sp.y, sp.yaw, 1);
    }
    if (forestryFx) forestryFx.count = 0;
    if (forestry.effects.length && mpp <= 0.35) {
      if (!forestryFx) {
        forestryFx = new ForestryFx(engine);
        engine.drawables.push(forestryFx);
      }
      for (const fx of forestry.effects) {
        const [lng, lat] = f.toLngLat(fx.x, fx.y);
        const g = ground(lat, lng);
        const kindCode = fx.kind === "chips" ? 0 : fx.kind === "crash" ? 1 : 2;
        forestryFx.add(lat, lng, g + fx.zOffset, fx.dx, fx.dy, kindCode, fx.progress, fx.spread, fx.seed);
      }
    }
    if (spray || buckets.effects.length) spray = updateWater(engine, spray, buckets.effects, f, o.buildings?.peek(), mpp);
    dots.set(1, cb, nc);
    dots.set(2, wb, nw);
    town.setFigures(figures, nv);
    town.setFootShadows(feet, nf);
  });

  // A click on a resident follows them (a larger hit target than the dot, as before). It takes the click: this handler
  // is attached before the map picks, which leave a prevented click alone, so the building under them is not selected.
  if (o.onWalker)
    view.on("click", (e) => {
      if (tool.value || engine.state.eyeAnchor) return;
      let best: number | null = null;
      let bestD = e.pointerType === "touch" ? TOUCH_HIT_PX : HIT_PX;
      for (const w of walkers) {
        const s = engine.project(w.lat, w.lng, w.h);
        if (!s) continue;
        const d = Math.hypot(s[0] - e.point[0], s[1] - e.point[1]);
        if (d < bestD) (bestD = d), (best = w.who);
      }
      if (best === null) return;
      e.original.preventDefault();
      o.onWalker!(best);
    });

  // The resident can be chosen from a list even when the map is too far out to draw any figures.
  return {
    forestryPins() {
      return forestryPinsCache;
    },
    forestryClears() {
      return forestryClearsCache;
    },
    residentEye(who) {
      const active = released.position(who) ?? buckets.active.get(who) ?? escape.active.get(who) ?? forestry.active.get(who) ?? fishing.active.get(who) ?? motion.activeOf(who);
      const liveWalk = active ? { at: active.at, dir: active.dir } : null;
      return residentEyeAt(restOf(who), walksFor(o.trips.peek()).get(who) ?? none, minute, o.frame.peek(), engine.groundAt, liveWalk);
    },
    activeWalk(who) {
      const active = released.active.get(who) ?? buckets.active.get(who) ?? escape.active.get(who) ?? forestry.active.get(who) ?? fishing.active.get(who) ?? motion.activeOf(who);
      return active ? { trip: active.trip, pos: active.at } : null;
    },
    releaseResident(pose) {
      released.add(pose);
      last = -Infinity;
    },
    takeResident(who) { released.remove(who); },
    residentPosition(who) {
      const here = released.position(who);
      if (here) return { x: here.at[0], y: here.at[1], heading: headingOf(here.dir) };
      const rendered = snapshot.find(w => w.who === who);
      if (rendered) return rendered;
      const rest = restOf(who);
      if (!rest) return null;
      const walks = walksFor(o.trips.peek()).get(who) ?? none;
      const active = motion.activeOf(who) ?? (engine.metersPerPixel() > DOTS_MPP ? walks.map(w => placeAt(w, minute)).find(Boolean) : null);
      const pose = active ?? scheduledSpot(rest, walks);
      return pose ? { x: pose.at[0], y: pose.at[1], heading: headingOf(pose.dir) } : null;
    },
    hideResident(who) {
      if (hidden === who) return;
      hidden = who;
      last = -Infinity;
    },
    walkersSnapshot() {
      return snapshot;
    },
    setTalkTarget(who, faceX = 0, faceY = 0) {
      if (who === null) {
        if (talkTarget !== null) {
          talkTarget = null;
          last = -Infinity;
        }
        return;
      }
      if (talkTarget && talkTarget.who === who) {
        talkTarget = { ...talkTarget, faceX, faceY };
      } else {
        const hit = snapshot.find((w) => w.who === who);
        if (!hit) return;
        talkTarget = { who, x: hit.x, y: hit.y, faceX, faceY };
      }
      last = -Infinity;
    },
    setPlayerAvatarHook(fn) {
      playerAvatarHook = fn;
    },
  };
}
