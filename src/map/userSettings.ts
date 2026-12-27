import { signal } from "@preact/signals";

// General user preferences for HUD and camera control, stored in localStorage.

export const USER_BOUNDS = {
  cameraRotateSens: { min: 0.5, max: 2, step: 0.1 },
  cameraZoomSens: { min: 0.5, max: 2, step: 0.1 },
  cameraFov: { min: 25, max: 60, step: 1 },
} as const;

export const DEFAULT_CAMERA_FOV = 37; // matches engine camera's FOV_Y_DEG (36.87)

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "0") return false;
    if (raw === "1") return true;
  } catch {
    /* no storage */
  }
  return fallback;
}

function writeRaw(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* session only */
  }
}

function readNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null && raw !== "") {
      const n = Number(raw);
      if (Number.isFinite(n)) return clamp(n, min, max);
    }
  } catch {
    /* no storage */
  }
  return fallback;
}

const SHOW_FPS_KEY = "rebirth.showFps";
const ROTATE_SENS_KEY = "rebirth.cameraRotateSens";
const ZOOM_SENS_KEY = "rebirth.cameraZoomSens";
const INVERT_PITCH_KEY = "rebirth.invertPitch";
const CAMERA_FOV_KEY = "rebirth.cameraFov";

export const showFps = signal<boolean>(readBool(SHOW_FPS_KEY, true));
export function setShowFps(on: boolean): void {
  showFps.value = on;
  writeRaw(SHOW_FPS_KEY, on ? "1" : "0");
}

export const cameraRotateSens = signal<number>(readNumber(ROTATE_SENS_KEY, 1, USER_BOUNDS.cameraRotateSens.min, USER_BOUNDS.cameraRotateSens.max));
export function setCameraRotateSens(v: number): void {
  const next = Math.round(clamp(v, USER_BOUNDS.cameraRotateSens.min, USER_BOUNDS.cameraRotateSens.max) * 10) / 10;
  cameraRotateSens.value = next;
  writeRaw(ROTATE_SENS_KEY, String(next));
}

export const cameraZoomSens = signal<number>(readNumber(ZOOM_SENS_KEY, 1, USER_BOUNDS.cameraZoomSens.min, USER_BOUNDS.cameraZoomSens.max));
export function setCameraZoomSens(v: number): void {
  const next = Math.round(clamp(v, USER_BOUNDS.cameraZoomSens.min, USER_BOUNDS.cameraZoomSens.max) * 10) / 10;
  cameraZoomSens.value = next;
  writeRaw(ZOOM_SENS_KEY, String(next));
}

export const invertPitch = signal<boolean>(readBool(INVERT_PITCH_KEY, false));
export function setInvertPitch(on: boolean): void {
  invertPitch.value = on;
  writeRaw(INVERT_PITCH_KEY, on ? "1" : "0");
}

export const cameraFov = signal<number>(readNumber(CAMERA_FOV_KEY, DEFAULT_CAMERA_FOV, USER_BOUNDS.cameraFov.min, USER_BOUNDS.cameraFov.max));
export function setCameraFov(v: number): void {
  const next = Math.round(clamp(v, USER_BOUNDS.cameraFov.min, USER_BOUNDS.cameraFov.max));
  cameraFov.value = next;
  writeRaw(CAMERA_FOV_KEY, String(next));
}

export function resetCameraSettings(): void {
  setCameraRotateSens(1);
  setCameraZoomSens(1);
  setInvertPitch(false);
  setCameraFov(DEFAULT_CAMERA_FOV);
}
