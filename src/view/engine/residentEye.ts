import { placeAt, standAt, type Rest, type Trip } from "../../map/life";
import { HEAD_Y, villagerLook } from "../../map/villagerModel";
import type { Frame } from "../../world/frame";

export interface ResidentEye {
  lat: number;
  lng: number;
  h: number; // metres above the ellipsoid, including the figure's eye height
  heading: number; // clockwise degrees from north
}

// Use the same path segments and model stations as the figures. Keep the eye steady through the walk
// animation: head bob and idle turns are cosmetic, and the camera should not inherit them.
export function residentEyeAt(
  rest: Rest | undefined,
  walks: readonly Trip[],
  minute: number,
  frame: Frame | null,
  ground: (lat: number, lng: number) => number | null,
  liveWalk?: { at: [number, number]; dir: [number, number] } | null,
): ResidentEye | null {
  if (!frame || !rest) return null;
  let walk: { at: [number, number]; dir: [number, number] } | null = null;
  if (liveWalk !== undefined) {
    walk = liveWalk;
  } else {
    for (const trip of walks) {
      walk = placeAt(trip, minute);
      if (walk) break;
    }
  }
  const stand = walk ? null : standAt(rest, walks, minute);
  const pose = walk ?? stand;
  if (!pose) return null;
  const [lng, lat] = frame.toLngLat(...pose.at);
  const feet = stand?.height ?? ground(lat, lng);
  if (feet === null) return null;
  const look = villagerLook(rest.who, Math.floor(rest.age), rest.sex);
  const heading = ((Math.atan2(pose.dir[0], pose.dir[1]) * 180) / Math.PI + 360) % 360;
  return { lat, lng, h: feet + HEAD_Y * look.scale, heading };
}
