import type { Engine } from "../../engine/engine";
import { packColor } from "../../engine/overlay/geometry";
import { colourBits, DOT_FLOATS, Dots, writeDot } from "../../engine/scene/dots";
import { FIGURE_VERTEX_FLOATS, FOOT_VERTEX_FLOATS, type TownMesh } from "../../engine/scene/townMesh";
import { BOAT_FLOOR_Y, boatBob, buildBoatRig, writeBoat } from "../../map/boatModel";
import { buildCartRig, CART_PULLER_Z, writeCart, type CartRig } from "../../map/cartModel";
import { buildCarryRig, writeCarryCargo, type CarryRig } from "../../map/carryModel";
import { standAt, unit, type CarryCargo, type CartCargo, type Rest, type Trip } from "../../map/life";
import { buildRig, orient, PART, poseOf, villagerLook, walkTime, writeVillager, type Action, type Detail, type Rig, type VillagerDetail } from "../../map/villagerModel";
import { START_MINUTE_OF_DAY } from "../../sim/clock";
import { MAP_ONLY, PALETTE } from "../../ui/palette";
import type { Frame } from "../../world/frame";
import { mppAtZoom } from "../view";
import { LifeMotion } from "./lifeMotion";
import { FishingMotion } from "./fishingMotion";
import { fishingVertices, writeFisher } from "./fishingFigure";

const FRAME_MS = 50;
const DAY_MIN = 1440;
const DOTS_MPP = mppAtZoom(13);
const FIGURE_TALL = 1.7;
const CART_SPAN = 2.2;
const CART_PITCH_SAMPLE = 0.6;
const CART_MAX_PITCH = 0.35;
const CART_SHADOW_LEN = 1.05;
const CART_SHADOW_WID = 0.72;
const FIGURE_MIN_PX = 5;
const FIGURE_FINE_PX = 16;
const FIGURE_CLOSE_PX = 90;
const FIGURE_SLACK = 2.5;
const FIGURE_VERTICES = 64_000;
const FIGURE_MARGIN_PX = 40;
const FOOT_R = 0.3;
const FOOT_REACH = 2.4;
const FOOT_LIFT = 0.06;
const FOOT_DARK = 0.5;
const FOOT_QUAD = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
const RIGS_KEPT = 1200;
const EQUATOR = 2 * Math.PI * 6378137;
const NONE: readonly Trip[] = [];

export interface NeighborLifeRenderer {
  setTarget(mesh: TownMesh | null, frame: Frame | null, trips: readonly Trip[], rests: readonly Rest[]): void;
  update(now: number, gameMinutes: number, gameMinPerSec: number): void;
  clear(): void;
}

// Renders walking, working, building, and cart-pulling residents inside the active AI settlement's
// own TownMesh and local metric frame, reusing the same 3D villager/cart rigs and motion rules as
// the player's town.
export function createNeighborLife(engine: Engine): NeighborLifeRenderer {
  let dots: Dots | null = null;
  const ensureDots = (): Dots => {
    if (!dots) {
      dots = new Dots(engine.device, engine.target, engine.frameU.layout, 3);
      engine.drawables.push(dots);
    }
    return dots;
  };
  const motion = new LifeMotion();
  const fishing = new FishingMotion();
  const buf = [new Float32Array(64 * DOT_FLOATS), new Float32Array(64 * DOT_FLOATS), new Float32Array(64 * DOT_FLOATS)];
  const grow = (k: number, n: number) => {
    if (buf[k].length < n * DOT_FLOATS) buf[k] = new Float32Array(2 ** Math.ceil(Math.log2(Math.max(1, n))) * DOT_FLOATS);
    return buf[k];
  };
  const ink = colourBits(packColor(PALETTE.ink));
  const cartColor = colourBits(packColor(MAP_ONLY.cart));
  const paper = colourBits(packColor(PALETTE.paperRaised));
  let figures = new Float32Array(64 * FIGURE_VERTEX_FLOATS);
  let feet = new Float32Array(64 * 6 * FOOT_VERTEX_FLOATS);
  const rigs = new Map<string, Rig>();
  const cartRigs = new Map<string, CartRig>();
  const carryRigs = new Map<string, CarryRig>();
  const boatRig = buildBoatRig();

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
  const carryRigOf = (cargo: CarryCargo, detail: Detail): CarryRig => {
    const key = `${cargo}:${detail}`;
    let rig = carryRigs.get(key);
    if (!rig) carryRigs.set(key, (rig = buildCarryRig(cargo, detail, true)));
    return rig;
  };

  let mesh: TownMesh | null = null;
  let frame: Frame | null = null;
  let originKey = "";
  let trips: readonly Trip[] = NONE;
  let rests: readonly Rest[] = [];
  let walksFrom: readonly Trip[] | null = null;
  let walksOf = new Map<number, Trip[]>();
  let restsFrom: readonly Rest[] | null = null;
  let restsById = new Map<number, Rest>();
  let last = -Infinity;
  let lastNow: number | null = null;
  let actionSeconds = 0;
  let pausedSteps: Set<number> | null = null;
  let movingWho = new Set<number>();

  const walksFor = (list: readonly Trip[]) => {
    if (list !== walksFrom) {
      walksFrom = list;
      walksOf = new Map();
      for (const trip of list) {
        if ((trip.kind === "walk" || trip.kind === "boat") && trip.who !== undefined) {
          const arr = walksOf.get(trip.who);
          if (arr) arr.push(trip);
          else walksOf.set(trip.who, [trip]);
        }
      }
    }
    return walksOf;
  };
  const restOf = (who: number) => {
    if (restsFrom !== rests) {
      restsFrom = rests;
      restsById = new Map(rests.map((r) => [r.who, r]));
    }
    return restsById.get(who);
  };

  const clear = () => {
    if (mesh) {
      mesh.setFigures(figures, 0);
      mesh.setFootShadows(feet, 0);
    }
    if (dots) {
      dots.set(1, buf[1], 0);
      dots.set(2, buf[2], 0);
    }
    mesh = null;
    frame = null;
    originKey = "";
    trips = NONE;
    rests = [];
    walksFrom = null;
    restsFrom = null;
    motion.reset();
    fishing.reset();
    last = -Infinity;
    lastNow = null;
    pausedSteps = null;
    movingWho.clear();
  };

  const setTarget = (nextMesh: TownMesh | null, nextFrame: Frame | null, nextTrips: readonly Trip[], nextRests: readonly Rest[]) => {
    if (!nextMesh || !nextFrame) {
      if (mesh || frame) clear();
      return;
    }
    const [lng0, lat0] = nextFrame.toLngLat(0, 0);
    const key = `${lng0},${lat0}`;
    if (key !== originKey) {
      if (mesh && mesh !== nextMesh) {
        mesh.setFigures(figures, 0);
        mesh.setFootShadows(feet, 0);
      }
      originKey = key;
      ensureDots().setOrigin(lat0, lng0);
      motion.reset();
      fishing.reset();
      lastNow = null;
      pausedSteps = null;
      movingWho.clear();
    }
    mesh = nextMesh;
    frame = nextFrame;
    trips = nextTrips;
    rests = nextRests;
    last = -Infinity;
  };

  const update = (now: number, gameMinutes: number, gameMinPerSec: number) => {
    const f = frame;
    const m = mesh;
    const d = dots;
    if (!f || !m || !d || (!trips.length && !rests.length)) return;
    const mpp = engine.metersPerPixel();
    const v = engine.view;
    const figureReach = v ? (FIGURE_TALL * v.viewportH) / (2 * v.tanHalfY * FIGURE_MIN_PX) : 0;
    const cartReach = v ? (CART_SPAN * v.viewportH) / (2 * v.tanHalfY * FIGURE_MIN_PX) : 0;
    const close = v !== null && (engine.state?.eyeAnchor || engine.state?.distance < Math.max(figureReach, cartReach) * FIGURE_SLACK);
    if (!close && now - last < FRAME_MS) return;
    last = now;
    const dtSec = lastNow === null ? 0 : Math.min(0.25, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    const show = mpp <= DOTS_MPP;
    if (!show) {
      d.set(1, buf[1], 0);
      d.set(2, buf[2], 0);
      m.setFigures(figures, 0);
      m.setFootShadows(feet, 0);
      return;
    }

    const minute = (((gameMinutes + START_MINUTE_OF_DAY) % DAY_MIN) + DAY_MIN) % DAY_MIN;
    const [lng0, lat0] = f.toLngLat(0, 0);
    const zoom = Math.log2((EQUATOR * Math.cos((lat0 * Math.PI) / 180)) / (512 * mpp));
    const t = Math.min(1, Math.max(0, (zoom - 13) / 6));
    const ground = (lat: number, lng: number) => engine.groundAt(lat, lng) ?? 0;

    const moving = gameMinPerSec > 0;
    if (moving) {
      actionSeconds += dtSec;
      pausedSteps = null;
    } else {
      pausedSteps ??= new Set(movingWho);
    }
    const params = { mode: "map" as const, mpp, gameMinPerSec };
    const placedTrips = motion.step(fishing.travelTrips(trips), minute, dtSec, params);
    const walks = rests.length ? walksFor(trips) : null;
    fishing.step(rests, walks, minute, dtSec, params, {
      skipWho(who) {
        const trip = motion.activeOf(who)?.trip;
        return !!trip && !trip.midday;
      },
      waterAt(x, y) {
        const [lng, lat] = f.toLngLat(x, y);
        return engine.terrain.waterAt(lat, lng);
      },
    });
    for (const worker of fishing.active.values()) placedTrips.push(worker);
    const eye = close ? d.toLocal(v!.eye) : null;
    const width = engine.width;
    const height = engine.height;
    const cb = grow(1, trips.length + rests.length);
    const wb = grow(2, trips.length + rests.length);
    let nc = 0;
    let nw = 0;
    const nextMoving = new Set<number>();

    type TallItem =
      | { kind: "person"; d: number; who: number; sex: "m" | "f"; age: number; p: [number, number, number]; at: [number, number]; g: number; dir: [number, number]; action: Action; carryCargo?: CarryCargo; onModel: boolean; boat?: boolean; isMoving: boolean; walked: number }
      | { kind: "cart"; id: number; d: number; p: [number, number, number]; at: [number, number]; g: number; dir: [number, number]; cargo: CartCargo; walked: number };
    const tall: TallItem[] = [];

    const person = (who: number | undefined, sex: "m" | "f" | undefined, age: number | undefined, at: [number, number], dir: [number, number], action: Action, heightAtFeet?: number, boat?: boolean, isMoving = false, walked = 0, carryCargo?: CarryCargo) => {
      const [lng, lat] = f.toLngLat(at[0], at[1]);
      const g = heightAtFeet ?? ground(lat, lng);
      const p = d.local(lat, lng, g + 1);
      if (who !== undefined && isMoving) nextMoving.add(who);
      if (eye && who !== undefined && sex && age !== undefined) {
        const dist = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
        const s = dist < figureReach ? engine.project(lat, lng, g + 1) : null;
        if (s && s[0] > -FIGURE_MARGIN_PX && s[0] < width + FIGURE_MARGIN_PX && s[1] > -FIGURE_MARGIN_PX && s[1] < height + FIGURE_MARGIN_PX) {
          tall.push({ kind: "person", d: dist, who, sex, age, p, at, g, dir, action, carryCargo, onModel: heightAtFeet !== undefined, boat, isMoving, walked });
          return;
        }
      }
      if (boat) writeDot(cb, nc++, p[0], p[1], p[2], 2.2 + 2.8 * t, cartColor, paper, 0.8, null);
      else writeDot(wb, nw++, p[0], p[1], p[2], 1.5 + 2 * t, ink, paper, 0.8, null);
    };

    const walking = new Set<number>();
    for (const pt of placedTrips) {
      const trip = pt.trip;
      if (trip.kind === "cart") {
        const [lng, lat] = f.toLngLat(pt.at[0], pt.at[1]);
        const g = ground(lat, lng);
        const p = d.local(lat, lng, g + 1);
        if (eye) {
          const dist = Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]);
          const s = dist < cartReach ? engine.project(lat, lng, g + 1) : null;
          if (s && s[0] > -FIGURE_MARGIN_PX && s[0] < width + FIGURE_MARGIN_PX && s[1] > -FIGURE_MARGIN_PX && s[1] < height + FIGURE_MARGIN_PX) {
            tall.push({ kind: "cart", id: trip.id, d: dist, p, at: pt.at, g, dir: pt.dir, cargo: trip.cargo ?? "goods", walked: pt.walked });
            continue;
          }
        }
        writeDot(cb, nc++, p[0], p[1], p[2], 2.5 + 3.5 * t, cartColor, paper, 0.8, null);
        continue;
      }
      const fisher = trip.who !== undefined ? fishing.active.get(trip.who) : undefined;
      if (fisher && pt !== fisher) continue;
      if (trip.who !== undefined) walking.add(trip.who);
      if (fisher) {
        person(trip.who, trip.sex, trip.age, pt.at, pt.dir, fisher.action, undefined, trip.kind === "boat", pt.speedMps > 1e-3, pt.walked, trip.carryCargo);
      } else if (trip.kind === "boat") {
        person(trip.who, trip.sex, trip.age, pt.at, pt.dir, "row", undefined, true, pt.speedMps > 1e-3, pt.walked);
      } else {
        person(trip.who, trip.sex, trip.age, pt.at, pt.dir, trip.carry ? "carry" : "walk", undefined, false, pt.speedMps > 1e-3, pt.walked, trip.carry ? (trip.carryCargo ?? "goods") : undefined);
      }
    }

    for (const r of rests) {
      if (walking.has(r.who)) continue;
      const routes = walks?.get(r.who) ?? NONE;
      const s = standAt(r, routes, minute);
      if (s) person(r.who, r.sex, r.age, s.at, s.dir, s.working ? "work" : "idle", s.height, s.boat);
    }
    movingWho = nextMoving;

    tall.sort((a, b) => a.d - b.d);
    const sun = m.look.light;
    const flat = Math.hypot(sun[0], sun[1]);
    const away: [number, number] = flat > 1e-3 ? [-sun[0] / flat, -sun[1] / flat] : [0, 0];
    const stretch = (m.look.sunStrength * flat) / Math.max(sun[2], 0.05);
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
        feet.set([sx + dir[0] * along + sideX * across, sy + dir[1] * along + sideY * across, footZ + FOOT_LIFT + slope * along, u, w, FOOT_DARK], nf++ * FOOT_VERTEX_FLOATS);
      }
    };

    for (const item of tall) {
      const closeUp = nv < FIGURE_VERTICES / 2 && item.d * FIGURE_CLOSE_PX < figureReach * FIGURE_MIN_PX;
      if (item.kind === "cart") {
        const detail: Detail = item.d * FIGURE_FINE_PX < cartReach * FIGURE_MIN_PX ? 1 : 0;
        const rig = cartRigOf(item.cargo, detail);
        const pullerSex: "m" | "f" = unit(item.id, 71) < 0.5 ? "m" : "f";
        const pullerAge = 22 + Math.floor(unit(item.id, 73) * 28);
        const pullerRig = rigOf(item.id, pullerSex, pullerAge, closeUp ? 2 : detail);
        const neededVerts = rig.vertices + pullerRig.vertices;
        if (nv + neededVerts > FIGURE_VERTICES) {
          writeDot(cb, nc++, item.p[0], item.p[1], item.p[2], 2.5 + 3.5 * t, cartColor, paper, 0.8, null);
          continue;
        }
        if ((nv + neededVerts) * FIGURE_VERTEX_FLOATS > figures.length) {
          const bigger = new Float32Array(2 * Math.max(figures.length, (nv + neededVerts) * FIGURE_VERTEX_FLOATS));
          bigger.set(figures);
          figures = bigger;
        }
        const [fLng, fLat] = f.toLngLat(item.at[0] + item.dir[0] * CART_PITCH_SAMPLE, item.at[1] + item.dir[1] * CART_PITCH_SAMPLE);
        const [bLng, bLat] = f.toLngLat(item.at[0] - item.dir[0] * CART_PITCH_SAMPLE, item.at[1] - item.dir[1] * CART_PITCH_SAMPLE);
        const gFront = ground(fLat, fLng);
        const gBack = ground(bLat, bLng);
        let pitch = 0;
        let baseZ = item.p[2] - 1;
        if (Math.abs(gFront - gBack) <= 1.2) {
          pitch = Math.max(-CART_MAX_PITCH, Math.min(CART_MAX_PITCH, Math.atan2(gFront - gBack, 2 * CART_PITCH_SAMPLE)));
          baseZ = item.p[2] - 1 + (0.5 * (gFront + gBack) - item.g);
        }
        nv = writeCart(rig, item.dir, [item.p[0], item.p[1], baseZ], item.walked, pitch, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        emitCartShadow(item.p[0], item.p[1], baseZ, item.dir, pitch);

        const pullerAtX = item.at[0] + item.dir[0] * CART_PULLER_Z;
        const pullerAtY = item.at[1] + item.dir[1] * CART_PULLER_Z;
        const [pLng, pLat] = f.toLngLat(pullerAtX, pullerAtY);
        const pullerG = ground(pLat, pLng);
        const pullerP = d.local(pLat, pLng, pullerG);
        const pullerPose = orient(poseOf(pullerRig, "pull", walkTime(pullerRig, item.walked)), item.dir[0], item.dir[1]);
        nv = writeVillager(pullerRig, pullerPose, pullerP, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        emitFootShadow(pullerAtX, pullerAtY, pullerG, pullerP[0], pullerP[1], pullerP[2], pullerRig, true);
        continue;
      }
      const detail: Detail = item.d * FIGURE_FINE_PX < figureReach * FIGURE_MIN_PX ? 1 : 0;
      const firefighter = !!restOf(item.who)?.firefighter;
      const rig = rigOf(item.who, item.sex, item.age, closeUp ? 2 : detail, firefighter);
      const isWalk = pausedSteps?.has(item.who) ?? item.isMoving;
      const animAction = item.action === "walk" && !isWalk ? "idle" : item.action;
      const striding = isWalk && (animAction === "walk" || animAction === "carry");
      const animTime = (striding ? walkTime(rig, item.walked) : actionSeconds) + item.who * 0.37;
      const carryRig = animAction === "carry" ? carryRigOf(item.carryCargo ?? "goods", detail) : null;
      const fisher = fishing.active.get(item.who);
      const neededVerts = rig.vertices + (fisher ? fishingVertices(fisher, boatRig) : item.boat ? boatRig.vertices : 0) + (carryRig ? carryRig.vertices : 0);
      if (nv + neededVerts > FIGURE_VERTICES) {
        if (item.boat) writeDot(cb, nc++, item.p[0], item.p[1], item.p[2], 2.2 + 2.8 * t, cartColor, paper, 0.8, null);
        else writeDot(wb, nw++, item.p[0], item.p[1], item.p[2], 1.5 + 2 * t, ink, paper, 0.8, null);
        continue;
      }
      if ((nv + neededVerts) * FIGURE_VERTEX_FLOATS > figures.length) {
        const bigger = new Float32Array(2 * Math.max(figures.length, (nv + neededVerts) * FIGURE_VERTEX_FLOATS));
        bigger.set(figures);
        figures = bigger;
      }
      if (fisher) {
        nv = writeFisher(fisher, rig, boatRig, carryRig, [item.p[0], item.p[1], item.p[2] - 1], (x, y) => {
          const [lng, lat] = f.toLngLat(x, y);
          return d.local(lat, lng, ground(lat, lng));
        }, actionSeconds, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        if (!item.boat && !fisher.lift) emitFootShadow(...item.at, item.g, item.p[0], item.p[1], item.p[2] - 1, rig, true);
        continue;
      }
      const pose = orient(poseOf(rig, animAction, animTime, isWalk), item.dir[0], item.dir[1]);
      if (item.boat) {
        const rowing = item.action === "row";
        nv = writeBoat(boatRig, item.dir, [item.p[0], item.p[1], item.p[2] - 1], rowing, animTime, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        nv = writeVillager(rig, pose, [item.p[0], item.p[1], item.p[2] - 1 + BOAT_FLOOR_Y + boatBob(animTime)], figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
        continue;
      }
      const figOrigin: [number, number, number] = [item.p[0], item.p[1], item.p[2] - 1];
      nv = writeVillager(rig, pose, figOrigin, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
      if (carryRig) {
        nv = writeCarryCargo(carryRig, pose[PART.torso], rig.look.scale, figOrigin, figures, nv * FIGURE_VERTEX_FLOATS) / FIGURE_VERTEX_FLOATS;
      }
      emitFootShadow(item.at[0], item.at[1], item.g, item.p[0], item.p[1], item.p[2] - 1, rig, !item.onModel);
    }

    d.set(1, cb, nc);
    d.set(2, wb, nw);
    m.setFigures(figures, nv);
    m.setFootShadows(feet, nf);
  };

  return { setTarget, update, clear };
}
