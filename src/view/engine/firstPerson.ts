import { interiorLayout, moveInRoom, type InteriorLayout } from "../../buildings/interior";
import { calendar } from "../../sim/time";
import { createInteriorRenderer } from "./interiorRenderer";
import { blocksFoodRay, foodPatches, FORAGE_RANGE, wildFoodHeight } from "../../sim/forage";
import { BRUSHWOOD_RANGE, brushwoodInReach } from "../../sim/brushwood";
import { pointInPolygon } from "../../sim/zones";
import { state } from "../../simClient";
import type { ReadonlySignal } from "@preact/signals";
import { cameraAxes, type CameraState } from "../../engine/camera/camera";
import { ecefToGeodetic, madd } from "../../engine/geo/ellipsoid";
import type { CameraControl } from "../../engine/camera/cameraControl";
import type { Engine } from "../../engine/engine";
import { prefersReducedMotion } from "../../map/motion";
import { firstPersonEyeOffset, villagerLook } from "../../map/villagerModel";
import type { Building, RoadGraph } from "../../sim/types";
import type { Frame } from "../../world/frame";
import type { FirstPersonApi, FirstPersonEnterOptions, FirstPersonPose, NearbyWalker } from "../view";
import {
  angleDiffDeg,
  bobOffset,
  isOnBridge,
  moveStep,
  PLAYER_RADIUS,
  resolveBuildingCollision,
  resolveCircleCollision,
  resolveRuinCollision,
  resolveShelterCollision,
  SPRINT_SPEED_MPS,
  WALK_SPEED_MPS,
  type CircleCollider,
  type RuinCollider,
} from "./firstPersonWalk";
import type { FirstPersonLife, LifeLayer, PlayerAvatarState } from "./life";
import { firstPersonFlight } from "./firstPersonTransition";

const FP_FOV_Y = 65;
const FP_DISTANCE = 10;
const POSE_NOTIFY_MS = 16; // ~60 Hz so the Skyrim compass slides smoothly
const TURN_DEG_PER_SEC = 110;
const MOUSE_SENS_X = 0.16;
const MOUSE_SENS_Y = 0.14;
const ELEV_MIN = -82;
const ELEV_MAX = 78;

export interface FirstPersonDeps {
  frame: ReadonlySignal<Frame | null>;
  buildings: ReadonlySignal<Record<number, Building> | null>;
  roads: ReadonlySignal<RoadGraph | null>;
  ruins?: ReadonlySignal<readonly RuinCollider[]>;
  ruinsVisible?: () => boolean;
  nearbyTrees?: (lat: number, lng: number, radiusM: number) => readonly { lat: number; lng: number; radius: number }[];
  pickTree?: (camera: CameraState, range: number) => { lat: number; lng: number; dist: number } | undefined;
}

const isTypingTarget = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return !!el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable || !!el.closest("dialog"));
};

export function createFirstPerson(
  engine: Engine,
  camera: CameraControl,
  life: LifeLayer & FirstPersonLife,
  deps: FirstPersonDeps,
): FirstPersonApi {
  const canvas = engine.canvas;
  let room: InteriorLayout | null = null;
  let interiorRenderer: ReturnType<typeof createInteriorRenderer> = null;
  let saved: CameraState | null = null;
  let flight: { at: number; duration: number; sample: ReturnType<typeof firstPersonFlight>; to: CameraState } | null = null;
  let isActive = false;
  let controlsPaused = false;
  let x = 0;
  let y = 0;
  let heading = 0;
  let elevation = 0;
  let eyeHeightOverride: number | null = null;
  let avatar: { residentId: number; age: number; sex: "m" | "f"; scale: number } | null = null;
  let moveFactor = 1;
  let canSprint = true;
  let bobPhase = 0;
  let groundHeight = 0;
  let moving = false;
  let sprinting = false;
  let lastFwd = 0;
  let lastStrafe = 0;
  let working = false;
  let workPhase = 0;
  let talkingTo: number | null = null;
  let lastFrameMs = 0;
  let lastNotifyMs = 0;
  let draggingLook = false;
  let lastDragX = 0;
  let lastDragY = 0;

  const keys = new Set<string>();
  const listeners = new Set<(pose: FirstPersonPose | null) => void>();

  function aimWildFood(): FirstPersonPose["wildFood"] {
    const s = state.peek();
    const f = deps.frame.peek();
    if (!s?.wildland || !f) return;
    const look = elevation * Math.PI / 180;
    const yaw = heading * Math.PI / 180;
    const eye = firstPersonEyeOffset(avatar?.scale ?? 1, elevation);
    const ox = x + Math.sin(yaw) * eye.forward;
    const oy = y + Math.cos(yaw) * eye.forward;
    const oz = groundHeight + (eyeHeightOverride ?? eye.height);
    const dx = Math.sin(yaw) * Math.cos(look), dy = Math.cos(yaw) * Math.cos(look), dz = Math.sin(look);
    let best: FirstPersonPose["wildFood"];
    for (const p of foodPatches(s, x, y, FORAGE_RANGE)) {
      const [lng, lat] = f.toLngLat(p.x, p.y);
      const ground = engine.groundAt(lat, lng);
      if (ground === null || (engine.terrain.waterAt(lat, lng) ?? 0) >= .5) continue;
      const hz = wildFoodHeight(p.kind);
      const tx = p.x - ox, ty = p.y - oy, tz = ground + hz * .55 - oz;
      const t = tx * dx + ty * dy + tz * dz;
      if (t <= 0 || t > FORAGE_RANGE || (best && t >= best.dist)
          || Math.hypot(tx - t * dx, ty - t * dy, tz - t * dz) > Math.max(.32, hz * .55)
          || blocksFoodRay(s, ox, oy, p)) continue;
      const [eyeLng, eyeLat] = f.toLngLat(ox, oy);
      const trees = deps.nearbyTrees?.(eyeLat, eyeLng, FORAGE_RANGE + 1) ?? [];
      if (trees.some(tree => {
        const [tx, ty] = f.toLocal(tree.lng, tree.lat);
        const horizontal = dx * dx + dy * dy;
        if (horizontal < 1e-4) return false;
        const tTree = ((tx - ox) * dx + (ty - oy) * dy) / horizontal;
        return tTree > .1 && tTree < t && Math.hypot(tx - ox - dx * tTree, ty - oy - dy * tTree) < tree.radius;
      })) continue;
      let clear = true;
      for (let i = 1; i < 10; i++) {
        const a = t * i / 10;
        const [rlng, rlat] = f.toLngLat(ox + dx * a, oy + dy * a);
        const rh = engine.groundAt(rlat, rlng);
        if (rh !== null && rh >= oz + dz * a) { clear = false; break; }
      }
      if (clear) best = { id: p.id, kind: p.kind, dist: t };
    }
    return best;
  }

  function aimBrushwood(): FirstPersonPose["brushwood"] {
    const s = state.peek();
    const f = deps.frame.peek();
    if (!s || !f) return;
    const tree = deps.pickTree?.(engine.state, BRUSHWOOD_RANGE);
    if (!tree) return;
    const [tx, ty] = f.toLocal(tree.lng, tree.lat);
    if (!brushwoodInReach(s, { x, y }, { x: tx, y: ty })) return;
    const { eye, forward } = cameraAxes(engine.state);
    const nearby = Object.values(s.buildings).filter(b => b.state !== "planned"
      && Math.abs(b.lot.cx - x) <= 70 && Math.abs(b.lot.cy - y) <= 70);
    for (let d = .12; d < tree.dist; d += .18) {
      const { lat, lng, h } = ecefToGeodetic(madd(eye, forward, d));
      const ground = engine.groundAt(lat, lng);
      if (ground === null || h <= ground) return;
      if (nearby.length) {
        const [px, py] = f.toLocal(lng, lat);
        if (nearby.some(b => h <= ground + b.height && pointInPolygon(px, py, b.footprint))) return;
      }
    }
    const hit = ecefToGeodetic(madd(eye, forward, tree.dist));
    const [hitX, hitY] = f.toLocal(hit.lng, hit.lat);
    return { x: tx, y: ty, hitX, hitY, dist: tree.dist };
  }

  const currentPose = (): FirstPersonPose | null => {
    if (!isActive) return null;
    const wildFood = flight || room ? undefined : aimWildFood();
    const brushwood = flight || room ? undefined : aimBrushwood();
    return {
      x,
      y,
      heading,
      elevation,
      sprinting,
      moving,
      pointerLocked: document.pointerLockElement === canvas,
      groundHeight,
      ...(room ? { interiorId: room.id, roomEyeHeight: eyeHeightOverride ?? firstPersonEyeOffset(avatar?.scale ?? 1, elevation).height } : {}),
      wildFood: wildFood && (!brushwood || wildFood.dist < brushwood.dist) ? wildFood : undefined,
      brushwood: brushwood && (!wildFood || brushwood.dist <= wildFood.dist) ? brushwood : undefined,
    };
  };

  const notify = (force = false) => {
    const now = performance.now();
    if (!force && now - lastNotifyMs < POSE_NOTIFY_MS) return;
    lastNotifyMs = now;
    const p = flight ? null : currentPose();
    for (const fn of listeners) fn(p);
  };

  const eyeCamera = (bob = 0): CameraState | null => {
    const f = deps.frame.peek();
    if (!f) return null;
    const [feetLng, feetLat] = f.toLngLat(x, y);
    const g = engine.groundAt(feetLat, feetLng);
    if (g !== null) groundHeight = g;
    const scale = avatar?.scale ?? 1;
    const eyeOff = firstPersonEyeOffset(scale, elevation);
    const rad = (heading * Math.PI) / 180;
    const eyeX = x + Math.sin(rad) * eyeOff.forward;
    const eyeY = y + Math.cos(rad) * eyeOff.forward;
    const [lng, lat] = f.toLngLat(eyeX, eyeY);
    const eyeH = eyeHeightOverride !== null ? eyeHeightOverride : eyeOff.height;
    return {
      eyeAnchor: true,
      lat,
      lng,
      h: groundHeight + eyeH + bob,
      heading,
      pitch: 90 + elevation,
      distance: FP_DISTANCE,
      fovY: FP_FOV_Y,
    };
  };

  const landCamera = (to: CameraState) => {
    if (!to.eyeAnchor) delete engine.state.eyeAnchor;
    Object.assign(engine.state, to);
    if (!to.eyeAnchor) {
      camera.jumpTo(to);
      saved = null;
    }
  };

  const flyCamera = (to: CameraState) => {
    if (prefersReducedMotion()) {
      flight = null;
      landCamera(to);
      return;
    }
    const from = { ...engine.state };
    const duration = Math.max(850, Math.min(1750, 800 + Math.log2(Math.max(from.distance, to.distance) / FP_DISTANCE) * 55));
    const sample = firstPersonFlight(from, to, engine.groundAt);
    flight = { at: performance.now(), duration, sample, to };
    Object.assign(engine.state, sample(0));
  };

  const applyCamera = (bob = 0) => {
    if (flight) return;
    if (room && interiorRenderer) {
      const [u, v] = room.toLocal(x, y);
      const eye = firstPersonEyeOffset(avatar?.scale ?? 1, elevation);
      const s = state.peek();
      const hour = calendar(s?.gameMinutes ?? 360).hour;
      interiorRenderer.draw(u, v, (eyeHeightOverride ?? eye.height) + bob, room.toLocalHeading(heading), elevation, hour >= 6 && hour < 20 ? 1 : .16);
      return;
    }
    const eye = eyeCamera(bob);
    if (eye) Object.assign(engine.state, eye);
  };

  const canStandAt = (nx: number, ny: number): boolean => {
    const f = deps.frame.peek();
    if (!f) return false;
    const [lng, lat] = f.toLngLat(nx, ny);
    const w = engine.terrain.waterAt(lat, lng);
    if (w !== null && w >= 0.5 && !isOnBridge(nx, ny, deps.roads.peek())) return false;
    return true;
  };

  const resolveAllCollisions = (tx: number, ty: number): [number, number] => {
    const f = deps.frame.peek();
    const groundAtLocal = f
      ? (gx: number, gy: number) => {
          const [lng, lat] = f.toLngLat(gx, gy);
          return engine.groundAt(lat, lng) ?? 0;
        }
      : undefined;
    let [cx, cy] = resolveBuildingCollision(tx, ty, deps.buildings.peek(), PLAYER_RADIUS, groundAtLocal);
    [cx, cy] = resolveShelterCollision(cx, cy, state.peek()?.shelters);
    if (deps.ruins && (!deps.ruinsVisible || deps.ruinsVisible())) {
      [cx, cy] = resolveRuinCollision(cx, cy, deps.ruins.peek());
    }
    if (deps.nearbyTrees && f) {
      const [lng, lat] = f.toLngLat(cx, cy);
      const trees = deps.nearbyTrees(lat, lng, 4);
      if (trees.length > 0) {
        const circles: CircleCollider[] = trees.map((t) => {
          const [txLocal, tyLocal] = f.toLocal(t.lng, t.lat);
          return { x: txLocal, y: tyLocal, r: t.radius };
        });
        [cx, cy] = resolveCircleCollision(cx, cy, circles);
      }
    }
    return [cx, cy];
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!isActive || flight || controlsPaused || isTypingTarget(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (
      e.code === "KeyW" ||
      e.code === "KeyS" ||
      e.code === "KeyA" ||
      e.code === "KeyD" ||
      e.code === "ArrowUp" ||
      e.code === "ArrowDown" ||
      e.code === "ArrowLeft" ||
      e.code === "ArrowRight" ||
      e.code === "ShiftLeft" ||
      e.code === "ShiftRight"
    ) {
      keys.add(e.code);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
  };

  const onBlur = () => {
    keys.clear();
    draggingLook = false;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!isActive || flight || controlsPaused) return;
    if (document.pointerLockElement !== canvas) return;
    heading = ((heading + e.movementX * MOUSE_SENS_X) % 360 + 360) % 360;
    elevation = Math.max(ELEV_MIN, Math.min(ELEV_MAX, elevation - e.movementY * MOUSE_SENS_Y));
    applyCamera(0);
    notify();
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!isActive || flight || controlsPaused || e.button !== 0) return;
    if (document.pointerLockElement === canvas) return;
    draggingLook = true;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!isActive || flight || controlsPaused || !draggingLook) return;
    const dx = e.clientX - lastDragX;
    const dy = e.clientY - lastDragY;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    heading = ((heading + dx * MOUSE_SENS_X * 1.4) % 360 + 360) % 360;
    elevation = Math.max(ELEV_MIN, Math.min(ELEV_MAX, elevation - dy * MOUSE_SENS_Y * 1.4));
    applyCamera(0);
    notify();
  };

  const onPointerUp = () => {
    if (draggingLook) notify(true);
    draggingLook = false;
  };

  const onCanvasClick = () => {
    if (!isActive || flight || controlsPaused) return;
    if (document.pointerLockElement !== canvas) {
      try {
        canvas.requestPointerLock?.();
      } catch {
        /* ignore browsers that block pointer lock */
      }
    }
  };

  const onPointerLockChange = () => {
    if (!isActive) return;
    notify(true);
  };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("pointerlockchange", onPointerLockChange);
  canvas.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("click", onCanvasClick);

  const stepFrame = (now: number): PlayerAvatarState | null => {
    let showHead = false;
    if (flight) {
      const p = (now - flight.at) / flight.duration;
      if (p < 1) {
        Object.assign(engine.state, flight.sample(p));
        showHead = p < 0.88;
      } else {
        const to = flight.to;
        flight = null;
        landCamera(to);
        if (isActive) { applyCamera(); notify(true); }
      }
    }
    if (!isActive) return null;
    const dt = lastFrameMs ? Math.min(0.05, Math.max(0, (now - lastFrameMs) / 1000)) : 0.016;
    lastFrameMs = now;
    if (!controlsPaused && !flight) {
      const turn = (keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0);
      if (turn !== 0) {
        heading = ((heading + turn * TURN_DEG_PER_SEC * dt) % 360 + 360) % 360;
      }
      const fwd = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
      const strafe = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0);
      lastFwd = fwd;
      lastStrafe = strafe;
      const wantMove = fwd !== 0 || strafe !== 0;
      const sprintKey = keys.has("ShiftLeft") || keys.has("ShiftRight");
      sprinting = !room && wantMove && sprintKey && canSprint;
      const baseSpeed = room ? 2.45 : sprinting ? SPRINT_SPEED_MPS : WALK_SPEED_MPS;
      const speed = baseSpeed * Math.max(0.45, Math.min(1.15, moveFactor));
      if (wantMove) {
        const [tx, ty] = moveStep(x, y, heading, fwd, strafe, dt, speed);
        const [cx, cy] = room ? moveInRoom(room, [x, y], [tx, ty]) : resolveAllCollisions(tx, ty);
        let nx = x;
        let ny = y;
        if (room || canStandAt(cx, cy)) {
          nx = cx;
          ny = cy;
        } else if (canStandAt(cx, y)) {
          nx = cx;
        } else if (canStandAt(x, cy)) {
          ny = cy;
        }
        moving = Math.hypot(nx - x, ny - y) > 1e-4;
        x = nx;
        y = ny;
        if (moving) bobPhase += dt * (sprinting ? 13 : 8.5);
      } else {
        moving = false;
        sprinting = false;
      }
    } else {
      moving = false;
      sprinting = false;
      lastFwd = 0;
      lastStrafe = 0;
    }
    if (working) workPhase += dt * 7;
    if (talkingTo !== null) life.setTalkTarget(talkingTo, x, y);
    const bob = bobOffset(bobPhase, moving, sprinting, prefersReducedMotion());
    applyCamera(bob);
    if (moving || keys.has("ArrowLeft") || keys.has("ArrowRight") || now - lastNotifyMs > 180) notify();
    if (!avatar || room) return null;
    return {
      residentId: avatar.residentId,
      sex: avatar.sex,
      age: avatar.age,
      x,
      y,
      groundHeight,
      heading,
      walkPhase: bobPhase,
      moving,
      sprinting,
      forwardDir: lastFwd,
      strafeDir: lastStrafe,
      working,
      workPhase,
      showHead,
    };
  };

  life.setPlayerAvatarHook(stepFrame);

  function exit(resumeResident = false) {
    if (!isActive) return;
    if (room) {
      [x, y] = room.outside;
      heading = (room.inward + 180) % 360;
      room = null;
      interiorRenderer?.load(null);
    }
    if (resumeResident && avatar) life.releaseResident({ ...avatar, x, y, heading });
    isActive = false;
    controlsPaused = false;
    moving = false;
    sprinting = false;
    working = false;
    avatar = null;
    keys.clear();
    draggingLook = false;
    if (document.pointerLockElement === canvas) {
      try {
        document.exitPointerLock?.();
      } catch {
        /* ignore */
      }
    }
    if (talkingTo !== null) {
      life.setTalkTarget(null);
      talkingTo = null;
    }
    life.hideResident(null);
    if (saved) flyCamera(saved);
    notify(true);
  }

  return {
    enter(opts: FirstPersonEnterOptions) {
      if (!saved) {
        saved = { ...engine.state };
        camera.jumpTo(saved); // cancel pending flight or inertia
      }
      isActive = true;
      controlsPaused = false;
      working = false;
      workPhase = 0;
      lastFrameMs = performance.now();
      const live = opts.avatar ? life.residentPosition(opts.avatar.residentId) : null;
      if (opts.avatar) life.takeResident(opts.avatar.residentId);
      x = live?.x ?? opts.x;
      y = live?.y ?? opts.y;
      heading = live?.heading ?? (((opts.heading ?? 0) % 360 + 360) % 360);
      elevation = 0;
      eyeHeightOverride = opts.eyeHeight ?? null;
      if (opts.avatar) {
        const look = villagerLook(opts.avatar.residentId, Math.floor(opts.avatar.age), opts.avatar.sex);
        avatar = { ...opts.avatar, scale: look.scale };
      } else {
        avatar = null;
      }
      bobPhase = 0;
      keys.clear();
      life.hideResident(opts.hideResidentId ?? null);
      if (!live) [x, y] = resolveAllCollisions(x, y);
      const eye = eyeCamera();
      if (eye) flyCamera(eye);
      notify(true);
    },
    exit,
    active: () => isActive,
    pose: currentPose,
    teleport(nx: number, ny: number, newHeading?: number) {
      if (!isActive) return;
      x = nx;
      y = ny;
      if (newHeading !== undefined && Number.isFinite(newHeading)) heading = ((newHeading % 360) + 360) % 360;
      const eye = eyeCamera();
      if (flight && eye) flyCamera(eye);
      else applyCamera(0);
      notify(true);
    },
    prepareInterior() {
      if (!interiorRenderer) interiorRenderer = createInteriorRenderer(canvas.parentElement ?? document.body);
      return !!interiorRenderer;
    },
    setInterior(id, nx, ny, newHeading) {
      if (!isActive) return;
      const target = id === undefined ? null : interiorLayout(deps.buildings.peek()?.[id]);
      if ((target?.id ?? null) === (room?.id ?? null)) return;
      room = target;
      interiorRenderer?.load(room);
      x = nx; y = ny; heading = newHeading; elevation = 0;
      keys.clear(); moving = false; sprinting = false;
      if (!target) [x, y] = resolveAllCollisions(x, y);
      applyCamera();
      notify(true);
    },
    setMoveFactor(factor: number, sprintAllowed: boolean) {
      moveFactor = factor;
      canSprint = sprintAllowed;
    },
    setControlsPaused(paused: boolean) {
      controlsPaused = paused;
      if (paused) {
        keys.clear();
        draggingLook = false;
        moving = false;
        sprinting = false;
      }
    },
    setTalkingTo(residentId: number | null) {
      talkingTo = residentId;
      life.setTalkTarget(residentId, x, y);
    },
    setWorking(nextWorking: boolean) {
      working = nextWorking;
      if (!nextWorking) workPhase = 0;
    },
    residentPosition: life.residentPosition,
    walkerPosition(residentId: number): [number, number] | null {
      const hit = life.walkersSnapshot().find((w) => w.who === residentId);
      return hit ? [hit.x, hit.y] : null;
    },
    requestPointerLock() {
      if (!isActive || flight || controlsPaused) return;
      if (document.pointerLockElement !== canvas) {
        try {
          canvas.requestPointerLock?.();
        } catch {
          /* ignore */
        }
      }
    },
    exitPointerLock() {
      if (document.pointerLockElement === canvas) {
        try {
          document.exitPointerLock?.();
        } catch {
          /* ignore */
        }
      }
    },
    nearbyWalkers(maxDist = 7.5): NearbyWalker[] {
      if (!isActive || room) return [];
      const out: NearbyWalker[] = [];
      for (const w of life.walkersSnapshot()) {
        const dist = Math.hypot(w.x - x, w.y - y);
        if (dist > maxDist) continue;
        out.push({
          id: w.who,
          x: w.x,
          y: w.y,
          dist,
          angleDiff: angleDiffDeg(heading, x, y, w.x, w.y),
          moving: w.moving,
        });
      }
      out.sort((a, b) => Math.abs(a.angleDiff) * 0.08 + a.dist - (Math.abs(b.angleDiff) * 0.08 + b.dist));
      return out;
    },
    onPose(fn: (pose: FirstPersonPose | null) => void) {
      listeners.add(fn);
      fn(flight ? null : currentPose());
      return () => listeners.delete(fn);
    },
  };
}
