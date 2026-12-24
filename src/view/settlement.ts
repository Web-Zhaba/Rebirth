import type { Rest } from "../map/life";

type Point = readonly [number, number, number]; // east, north, up in metres
const reach = { steps: 65, voices: 105, cart: 135, saw: 145, hammer: 175, axe: 200 };
export type SettlementSound = keyof typeof reach;
export type SettlementLevels = Partial<Record<SettlementSound, { gain: number; pan: number }>>;

export function workSound(work: Rest["work"]): SettlementSound | undefined {
  if (work?.task === "felling") return "axe";
  if (work?.task === "sawing") return "saw";
  if (work?.task === "forging" || work?.build) return "hammer";
}

// Keep the nearest source per recording. A larger crew must not stack copies of
// the same loop. Heading is clockwise from north, so east is right at zero.
export function settlementMix(eye: Point, heading: number) {
  const levels: SettlementLevels = {};
  const rightX = Math.cos(heading * Math.PI / 180), rightY = -Math.sin(heading * Math.PI / 180);
  const neighbors: { at: Point; count: number }[] = [];
  function add(name: SettlementSound, p: Point, scale = 1) {
    const x = p[0] - eye[0], y = p[1] - eye[1], z = p[2] - eye[2];
    const distance = Math.hypot(x, y, z);
    if (distance >= reach[name]) return;
    const t = Math.max(0, (distance - 10) / (reach[name] - 10));
    const gain = scale * (1 - t) ** 2 / (1 + Math.max(0, distance - 8) / 18);
    if ((levels[name]?.gain ?? 0) >= gain) return;
    const pan = 0.88 * (x * rightX + y * rightY) / Math.max(4, Math.hypot(x, y), distance * 0.45);
    levels[name] = { gain, pan };
  }
  function resident(p: Point) {
    // Chatter requires company. Only check the audible neighborhood, and
    // retain isolated points only, bounding the search even in dense crowds.
    if (Math.abs(p[0] - eye[0]) > reach.voices || Math.abs(p[1] - eye[1]) > reach.voices ||
        Math.abs(p[2] - eye[2]) > reach.voices) return;
    for (const group of neighbors) {
      const q = group.at;
      if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2 > 9 ** 2) continue;
      const strength = Math.min(1, ++group.count * 0.24);
      add("voices", p, strength);
      add("voices", q, strength);
      return;
    }
    neighbors.push({ at: p, count: 1 });
  }
  return { levels, add, resident };
}
