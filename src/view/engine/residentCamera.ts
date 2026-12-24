import type { CameraState } from "../../engine/camera/camera";
import type { CameraControl } from "../../engine/camera/cameraControl";
import type { LifeLayer, ResidentEye } from "./life";

// Keep the map controller's state object alive. The engine reads the eye after the life
// layer samples its clock, so a moving resident and the other walkers share one instant.
export function createResidentCamera(state: CameraState, life: LifeLayer, camera: Pick<CameraControl, "jumpTo">) {
  let saved: CameraState | null = null;
  let who: number | null = null;
  let yaw = 0;
  let elevation = 0;

  function apply(eye: ResidentEye) {
    Object.assign(state, eye, {
      eyeAnchor: true, distance: 10, fovY: 60,
      heading: eye.heading + yaw, pitch: 90 + elevation,
    });
  }

  function exit() {
    if (!saved) return;
    life.hideResident(null);
    delete state.eyeAnchor;
    Object.assign(state, saved);
    camera.jumpTo(saved);
    saved = null;
    who = null;
  }

  return {
    get resident() { return who; },
    enter(id: number): boolean {
      const eye = life.residentEye(id);
      if (!eye) return false;
      if (!saved) {
        saved = { ...state };
        camera.jumpTo(saved); // cancel a pending flight or inertia
      }
      who = id;
      yaw = elevation = 0;
      life.hideResident(id);
      apply(eye);
      return true;
    },
    look(yawDegrees: number, elevationDegrees: number) {
      if (!Number.isFinite(yawDegrees) || !Number.isFinite(elevationDegrees)) return;
      yaw = yawDegrees % 360;
      elevation = Math.max(-89, Math.min(89, elevationDegrees));
    },
    update() {
      if (who === null) return;
      const eye = life.residentEye(who);
      if (eye) apply(eye);
      else exit();
    },
    exit,
  };
}
