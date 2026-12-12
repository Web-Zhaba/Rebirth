import { Mesh, revolve, rgb, shade, type P3, type XY } from "../modelGeometry";
import { rect, taper } from "./kit";

// The platform follows the coast, with the faces turned inland, west-northwest.
const axis = 65 * Math.PI / 180;
const at = (u: number, v: number): XY => [u * Math.cos(axis) - v * Math.sin(axis), u * Math.sin(axis) + v * Math.cos(axis)];
const platform = (width: number, depth: number) => rect(0, 0, width, depth).map(([u, v]) => at(u, v));

export function ahuTongariki(m: Mesh): void {
  taper(m, platform(100, 16), platform(95, 10), -0.8, 1.9, rgb("#706d5b"));
  taper(m, platform(94, 9.6), platform(92, 9), 1.9, 2.65, rgb("#817d66"));
  const heights = [5.7, 6.2, 5.5, 7.3, 6.7, 7.8, 6.5, 8.6, 6.3, 7, 6.7, 7.5, 6.8, 6, 5.7];
  for (const [i, h] of heights.entries()) {
    const x = (i - 7) * 5.55, width = h * (0.225 + 0.012 * Math.sin(i * 2));
    const stone = shade(rgb("#766e5c"), 0.95 + 0.08 * Math.cos(i * 1.7));
    const foot = 2.65;
    const p = (u: number, v: number, z: number): P3 => [...at(x + u * width, v * width), foot + z * h];
    // Clipped corners form long cheek planes and a flat chin. Narrowing at the neck separates head from shoulders.
    const ring = (rx: number, back: number, front: number) =>
      ([[-0.7, -back], [0.7, -back], [1, -0.55 * back], [1, 0.6 * front], [0.68, front],
        [-0.68, front], [-1, 0.6 * front], [-1, -0.55 * back]] as XY[]).map(([u, v]) => at(x + u * rx * width, v * width));
    const sections = [
      { z: 0, r: ring(0.84, 0.67, 0.64) }, { z: 0.37, r: ring(0.97, 0.6, 0.57) },
      { z: 0.51, r: ring(0.62, 0.5, 0.4) }, { z: 0.54, r: ring(0.51, 0.42, 0.7) },
      { z: 0.79, r: ring(0.61, 0.52, 0.72) }, { z: 0.88, r: ring(0.65, 0.54, 0.83) },
      { z: 1, r: ring(0.51, 0.48, 0.53) },
    ];
    for (let j = 1; j < sections.length; j++) {
      const lo = sections[j - 1], hi = sections[j];
      taper(m, lo.r, hi.r, foot + lo.z * h, foot + hi.z * h, stone);
    }
    const nose = p(0, 1.06, 0.69);
    m.flat(p(-0.19, 0.72, 0.68), nose, p(0, 0.82, 0.88), stone);
    m.flat(nose, p(0.19, 0.72, 0.68), p(0, 0.82, 0.88), shade(stone, 0.92));
    if (i === 13) {
      const [cx, cy] = at(x, 0);
      revolve(m, cx, cy, foot + h, [[0.8, 0], [0.85, 0.65], [0.7, 0.85], [0, 0.85]], rgb("#975f49"), 9);
    }
  }
}
