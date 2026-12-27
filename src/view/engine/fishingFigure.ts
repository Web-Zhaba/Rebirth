import { boatBob, BOAT_FLOOR_Y, writeBoat, type BoatRig } from "../../map/boatModel";
import { writeCarryCargo, type CarryRig } from "../../map/carryModel";
import { CAST_DISTANCE, fishingPose, TACKLE_VERTICES, writeTackle } from "../../map/fishingPose";
import { orient, PART, poseOf, walkTime, writeVillager, type Rig, type Vec3 } from "../../map/villagerModel";
import { ease, rowingPose } from "../../map/villagerMotion";
import type { FishingPlacement } from "./fishingMotion";

export function fishingVertices(f: FishingPlacement, boat: BoatRig): number {
  return (f.moored || f.trip.kind === "boat" ? boat.vertices : 0) +
    (f.action === "walk" || (f.gesture && f.gesture !== "unload") ? TACKLE_VERTICES : 0);
}

/** Place the hull independently during boarding. The rod moves with the hands,
 * while the float follows the terrain under the water, not the boat's bob. */
export function writeFisher(
  f: FishingPlacement, rig: Rig, boat: BoatRig, cargo: CarryRig | null,
  origin: Vec3, localGround: (x: number, y: number) => Vec3,
  seconds: number, out: Float32Array, offset: number,
): number {
  const { dir, at, gesture, progress, action } = f;
  const time = seconds + f.trip.who! * .37;
  const aboard = f.trip.kind === "boat";
  // Sit down at departure and rise before casting or stepping ashore.
  const seated = action === "row" ? ease(0, .095, Math.min(progress, 1 - progress)) : 0;
  if (f.moored || aboard) {
    const hull = f.moored ? localGround(...f.moored) : origin;
    offset = writeBoat(boat, dir, hull, seated, time, out, offset);
  }
  const lift = aboard ? BOAT_FLOOR_Y + boatBob(time) : f.lift;
  const feet: Vec3 = [origin[0], origin[1], origin[2] + lift];
  const walking = action === "walk" || f.phase === "carry" || f.phase === "stepOff";
  const pose = orient(action === "walk" ? fishingPose(rig, "cast", 0, poseOf(rig, "walk", walkTime(rig, f.walked)))
    : gesture ? fishingPose(rig, gesture, progress)
    : action === "row" ? rowingPose(rig, time, seated)
    : poseOf(rig, action, walking ? walkTime(rig, f.walked) : time, walking), ...dir);
  offset = writeVillager(rig, pose, feet, out, offset);
  if (cargo) offset = writeCarryCargo(cargo, pose[PART.torso], rig.look.scale, feet, out, offset);
  if (action === "walk") {
    offset = writeTackle(pose, rig.look.scale, feet, dir, "cast", 0, origin[2], out, offset);
  } else if (gesture && gesture !== "unload") {
    const water = localGround(at[0] + CAST_DISTANCE * dir[0], at[1] + CAST_DISTANCE * dir[1]);
    offset = writeTackle(pose, rig.look.scale, feet, dir, gesture, progress, water[2], out, offset);
  }
  return offset;
}
