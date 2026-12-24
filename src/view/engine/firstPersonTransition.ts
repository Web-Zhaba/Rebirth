import { cameraAxes, type CameraState } from "../../engine/camera/camera";
import { ecefToGeodetic } from "../../engine/geo/ellipsoid";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const delta = (a: number, b: number) => ((((b - a + 180) % 360) + 360) % 360) - 180;

// Both endpoints are converted to real eye positions; interpolating target distance
// alone would orbit the scenery instead of flying continuously into the resident.
export function firstPersonFlight(
  from: CameraState,
  to: CameraState,
  groundAt: (lat: number, lng: number) => number | null,
) {
  const a = from.eyeAnchor ? from : ecefToGeodetic(cameraAxes(from).eye);
  const b = to.eyeAnchor ? to : ecefToGeodetic(cameraAxes(to).eye);
  const ga = groundAt(a.lat, a.lng);
  const gb = groundAt(b.lat, b.lng);
  return (progress: number): CameraState => {
    const u = Math.max(0, Math.min(1, progress));
    const t = u * u * (3 - 2 * u);
    const lat = lerp(a.lat, b.lat, t);
    const lng = a.lng + delta(a.lng, b.lng) * t;
    const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;
    let h = lerp(a.h, b.h, t);
    if (ga !== null && gb !== null) {
      const g = groundAt(lat, wrappedLng);
      if (g !== null) h = g + lerp(a.h - ga, b.h - gb, t);
    }
    return {
      eyeAnchor: true, lat, lng: wrappedLng, h,
      heading: from.heading + delta(from.heading, to.heading) * t,
      pitch: lerp(from.pitch, to.pitch, t),
      fovY: lerp(from.fovY, to.fovY, t),
      distance: Math.exp(lerp(Math.log(from.distance), Math.log(to.distance), t)),
    };
  };
}
