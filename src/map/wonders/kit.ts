import { Mesh, square, type P3, type RGB, type XY } from "../modelGeometry";

export const rect = (x: number, y: number, width: number, depth: number): XY[] =>
  square(0, 0, 1).map(([u, v]) => [x + u * width, y + v * depth]);

// Two convex rings in corresponding order, with a closed top.
export function taper(mesh: Mesh, base: XY[], top: XY[], z0: number, z1: number, stone: RGB): void {
  for (let i = 0; i < base.length; i++) {
    const j = (i + 1) % base.length;
    const a: P3 = [...base[i], z0], b: P3 = [...base[j], z0], c: P3 = [...top[j], z1], d: P3 = [...top[i], z1];
    mesh.flat(a, b, c, stone);
    mesh.flat(a, c, d, stone);
  }
  for (let i = 1; i < top.length - 1; i++) mesh.flat([...top[0], z1], [...top[i], z1], [...top[i + 1], z1], stone);
}
