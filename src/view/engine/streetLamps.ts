import { edgeFrame, frontEdge } from "../../buildings/facade";
import type { LocalLight } from "../../engine/frame/frameUniforms";
import { enuAt, geodeticToEcef, type Vec3 } from "../../engine/geo/ellipsoid";
import type { ModelItem } from "../../map/modelItems";
import type { Frame } from "../../world/frame";

export interface StreetLamp extends Omit<LocalLight, "strength"> {
  kind: 0 | 1 | 2;
  intact: number;
}

/** One street-side pool aggregates a facade's occupied windows, not every glass pane. */
export function streetLampOf(it: ModelItem, tf: Frame, ground: (x: number, y: number) => number): StreetLamp | null {
  if (it.style !== "town" || !it.lamp || !it.front || it.progress < 1) return null;
  const edge = frontEdge(it.ring, it.front);
  const intact = 1 - ((it.damage ?? 0) & 63) / 63;
  if (edge < 0 || intact <= 0.1) return null;
  const wall = edgeFrame(it.ring, edge);
  const x = wall.m[0] + wall.n[0] * 0.55;
  const y = wall.m[1] + wall.n[1] * 0.55;
  const [lng, lat] = tf.toLngLat(x, y);
  const { east, north } = enuAt(lat, lng);
  return {
    position: geodeticToEcef(lat, lng, ground(wall.m[0], wall.m[1]) + Math.min(1.75, it.height * 0.39)),
    facing: [0, 1, 2].map(i => east[i] * wall.n[0] + north[i] * wall.n[1]) as Vec3,
    kind: it.lamp === "house" ? 0 : it.lamp === "work" ? 1 : 2,
    intact,
  };
}

export function selectStreetLamps(
  lamps: readonly StreetLamp[], levels: readonly number[], eye: Vec3 | undefined, day: number,
): LocalLight[] {
  const darkness = Math.min(1, Math.max(0, (0.85 - day) / 0.4));
  if (!eye || darkness === 0 || !levels.some(l => l > 0.02)) return [];
  const near: { score: number; light: LocalLight }[] = [];
  for (const lamp of lamps) {
    const strength = lamp.intact * levels[lamp.kind] * darkness * (lamp.kind === 2 ? 1.2 : 1);
    if (strength <= 0.02) continue;
    const [x, y, z] = lamp.position;
    const d2 = (x - eye[0]) ** 2 + (y - eye[1]) ** 2 + (z - eye[2]) ** 2;
    const fade = Math.min(1, Math.max(0, (175 ** 2 - d2) / (175 ** 2 - 135 ** 2)));
    if (fade === 0) continue;
    const score = d2 / (0.4 + strength);
    if (near.length === 8 && score >= near[7].score) continue;
    const at = near.findIndex(l => l.score > score);
    near.splice(at < 0 ? near.length : at, 0, { score, light: { ...lamp, strength: strength * fade } });
    if (near.length > 8) near.pop();
  }
  return near.map(l => l.light);
}
