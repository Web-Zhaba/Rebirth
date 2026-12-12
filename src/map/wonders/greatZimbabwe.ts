import { Mesh, revolve, rgb, shade, type P3 } from "../modelGeometry";

export function greatZimbabwe(m: Mesh): void {
  const granite = rgb("#95856f");
  // The open entrance and the second inner wall leave the narrow passage visible from above.
  const wall = (rx: number, ry: number, start: number, end: number, height: number, width: number) => {
    const segments = Math.ceil((end - start) * 8);
    const point = (angle: number, inside: boolean, level: number): P3 => {
      const edge = inside ? -width + level * 0.35 : -level * 0.9;
      const irregularity = 1 + 0.025 * Math.sin(3 * angle + 0.4);
      const x = (rx + edge) * Math.cos(angle) * irregularity, y = (ry + edge) * Math.sin(angle) * irregularity;
      return [x * 0.94 - y * 0.342, x * 0.342 + y * 0.94, -1.2 + level * (1.2 + height * (0.85 + 0.15 * Math.cos(angle + 1)))];
    };
    for (let i = 0; i < segments; i++) {
      const a = start + (end - start) * i / segments, b = start + (end - start) * (i + 1) / segments;
      const bands = 5;
      for (const inside of [false, true]) for (let row = 0; row < bands; row++) {
        const lo = row / bands, hi = (row + 1) / bands;
        const left = inside ? b : a, right = inside ? a : b;
        const color = shade(granite, 0.9 + 0.08 * Math.sin(i * 3 + row * 5));
        const bl = point(left, inside, lo), br = point(right, inside, lo), tr = point(right, inside, hi), tl = point(left, inside, hi);
        m.flat(bl, br, tr, color); m.flat(bl, tr, tl, color);
      }
      const cap = (p: P3, q: P3, r: P3, s: P3) => {
        m.flat(p, q, r, granite); m.flat(p, r, s, granite);
      };
      cap(point(a, false, 1), point(b, false, 1), point(b, true, 1), point(a, true, 1));
      if (i === 0) cap(point(a, true, 0), point(a, false, 0), point(a, false, 1), point(a, true, 1));
      if (i === segments - 1) cap(point(b, false, 0), point(b, true, 0), point(b, true, 1), point(b, false, 1));
    }
  };
  wall(45, 34, 2.36, 8.53, 10, 4.4);
  wall(37, 27, 3.4, 6.82, 6.7, 3);
  revolve(m, 17, -10, -0.6, [[2.9, 0], [2.8, 3.0], [2.1, 7.6], [1.35, 10.6], [0.8, 11.2], [0, 11.2]], granite, 16);
}
