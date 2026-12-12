import { Mesh, prism, rgb, shade, square, type P3, type XY } from "../modelGeometry";
import { rect, taper } from "./kit";

export function elCastillo(m: Mesh): void {
  const stone = rgb("#b09f7e"), coping = rgb("#c9b997"), recess = rgb("#584d3e");
  const turn = (angle: number, u: number, v: number): XY =>
    [u * Math.cos(angle) - v * Math.sin(angle), u * Math.sin(angle) + v * Math.cos(angle)];
  const axis = -17 * Math.PI / 180;
  const tier = (width: number) => square(0, 0, width).map(([u, v]) => turn(axis, u, v));
  for (let i = 0; i < 9; i++) {
    const side = 55.5 - 4.45 * i, z = 24 * i / 9, top = 24 * (i + 1) / 9;
    taper(m, tier(side), tier(side - 1.25), i === 0 ? -0.8 : z, top - 0.32, shade(stone, 0.96 + 0.03 * (i % 2)));
    prism(m, tier(side - 1.1), top - 0.32, top, coping, stone);
  }
  // The four broad stairs cross the nine terraces. Each riser and tread needs only two faces.
  for (let side = 0; side < 4; side++) {
    const angle = axis + side * Math.PI / 2;
    const pt = (u: number, v: number, z: number): P3 => [...turn(angle, u, v), z];
    const quad = (a: P3, b: P3, c: P3, d: P3, color = stone) => {
      m.flat(a, b, c, color);
      m.flat(a, c, d, color);
    };
    const bottom = 32.1, top = 8.2;
    for (let i = 0; i < 91; i++) {
      const y0 = bottom - (bottom - top) * i / 91, y1 = bottom - (bottom - top) * (i + 1) / 91;
      const z0 = 24 * i / 91, z1 = 24 * (i + 1) / 91;
      quad(pt(3, y0, z0), pt(-3, y0, z0), pt(-3, y0, z1), pt(3, y0, z1));
      quad(pt(3, y0, z1), pt(-3, y0, z1), pt(-3, y1, z1), pt(3, y1, z1), coping);
    }
    for (const sign of [-1, 1]) {
      const a = sign * 3, b = sign * 4.15;
      quad(pt(a, bottom, 0.5), pt(b, bottom, 0.5), pt(b, top, 24.55), pt(a, top, 24.55), coping);
      for (const x of [a, b]) quad(pt(x, bottom, -0.4), pt(x, top, 21.2), pt(x, top, 24.55), pt(x, bottom, 0.5));
      quad(pt(a, bottom, 0), pt(b, bottom, 0), pt(b, bottom, 0.5), pt(a, bottom, 0.5));
    }
  }
  const block = (x: number, y: number, w: number, d: number, lo: number, hi: number) =>
    prism(m, rect(x, y, w, d).map(([u, v]) => turn(axis, u, v)), lo, hi, stone, coping);
  block(0, -1.25, 12.2, 8.7, 24, 28.55);
  const door = (x: number) => [...turn(axis, x, 3.11), 24.03] as P3;
  const a = door(-1.25), b = door(1.25), c: P3 = [b[0], b[1], 27.9], d: P3 = [a[0], a[1], 27.9];
  m.flat(a, b, c, recess); m.flat(a, c, d, recess);
  for (const x of [-5.6, -1.9, 1.9, 5.6]) block(x, 4.9, 0.85, 0.95, 24, 28.55);
  block(0, 0, 13.1, 12.2, 28.55, 30);
}
