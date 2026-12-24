import type { Vec3 } from "../geo/ellipsoid";

// A single lightning path, in metres above the strike point. Build once per strike. The return
// stroke retraces the same channel, so splitting the line on the CPU costs nothing between flashes.
const MAIN = 256;
const FORKS = 13;
const BRANCH = 16;
const TWIG = 8;
export const BOLT_SEGMENTS = MAIN + FORKS * (BRANCH + 2 * TWIG);

// Keep the sky illumination centred on the same float32 endpoint as the channel.
export function boltTop(seed: number): Vec3 {
  const theta = (Math.imul(seed, 0x9e3779b1) >>> 0) * (2 * Math.PI / 4294967296);
  return [Math.fround(300 * Math.cos(theta)), Math.fround(300 * Math.sin(theta)), 1100];
}

export function boltSegments(seed: number): Float32Array<ArrayBuffer> {
  const segments = new Float32Array(BOLT_SEGMENTS * 8);
  let index = 0;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // Recursive midpoint displacement. The horizontal displacement is proportional to the
  // span, so short side channels keep fine detail even when looking up from the base.
  const path = (a: Vec3, b: Vec3, n: number, span: number, strength: number, fade: number) => {
    if (n === 1) {
      segments.set([...a, strength, ...b, fade], index);
      index += 8;
      return;
    }
    const mid: Vec3 = [
      0.5 * (a[0] + b[0]) + (rand() - 0.5) * span,
      0.5 * (a[1] + b[1]) + (rand() - 0.5) * span,
      // Uneven steps, always between the endpoints, even for near-horizontal forks.
      a[2] + (b[2] - a[2]) * (0.36 + rand() * 0.28),
    ];
    const k = strength + (fade - strength) * (0.35 + rand() * 0.26);
    path(a, mid, n / 2, span * 0.58, strength, k);
    path(mid, b, n / 2, span * 0.58, k, fade);
  };
  path([0, 0, 0], boltTop(seed), MAIN, 340, 1, 0.8);

  const fork = (at: number, angle: number, reach: number, n: number, strength: number) => {
    const [x, y, z] = segments.subarray(at, at + 3);
    const drop = Math.min(z * 0.88, reach * (0.47 + rand() * 0.95));
    path([x, y, z], [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, z - drop],
      n, reach * 0.72, strength, 0);
  };
  for (let i = 0; i < FORKS; i++) {
    // Concentrate the first forks at eye level, leaving a gap between attachment points.
    const j = 8 * Math.floor(2 + i + (MAIN - FORKS - 4) * ((i + rand()) / FORKS) ** 2);
    const angle = rand() * Math.PI * 2;
    const reach = Math.min(255, segments[j + 2] * 0.96) * (0.42 + rand() * 0.56);
    const start = index;
    fork(j, angle, reach, BRANCH, 0.46 + rand() * 0.18);
    // Split to either side. Each offshoot inherits the local brightness of its parent.
    for (let k = 0; k < 2; k++) {
      const at = start + 8 * Math.floor(3 + 5 * k + rand() * 5);
      const turn = (k ? 1 : -1) * (0.53 + rand() * 1.12);
      fork(at, angle + turn, reach * (0.16 + rand() * 0.31), TWIG, segments[at + 3] * 0.78);
    }
  }
  return segments;
}
