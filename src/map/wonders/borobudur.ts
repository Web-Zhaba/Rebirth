import { Mesh, prism, revolve, rgb, shade, type XY } from "../modelGeometry";

export function borobudur(m: Mesh): void {
  const stone = rgb("#817e73"), cornice = rgb("#a09d8d");
  // The square galleries have recessed corners, then give way to the three round platforms.
  const gallery = (half: number, z0: number, z1: number) => {
    const quadrant: XY[] = [[half, 0], [half, half * 0.76], [half * 0.89, half * 0.76], [half * 0.89, half * 0.89], [half * 0.76, half * 0.89], [half * 0.76, half]];
    const outline: XY[] = [];
    for (let side = 0; side < 4; side++) {
      const c = Math.cos(side * Math.PI / 2), s = Math.sin(side * Math.PI / 2);
      for (const [x, y] of quadrant) outline.push([x * c - y * s, x * s + y * c]);
    }
    // A fan from the centre keeps the recessed corners out of the horizontal deck.
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      m.flat([...a, z0], [...b, z0], [...b, z1], stone);
      m.flat([...a, z0], [...b, z1], [...a, z1], stone);
      m.flat([0, 0, z1], [...a, z1], [...b, z1], cornice);
    }
  };
  for (let i = 0; i < 6; i++) {
    const z = i * 3.1, half = 59 - i * 5;
    gallery(half, i === 0 ? -1 : z, z + 2.65);
    gallery(half + 0.3, z + 2.65, z + 3.1);
  }
  const stupa = (x: number, y: number, z: number, radius: number, height: number, segments: number) => {
    const profile: XY[] = [[1, 0], [1, 0.1], [0.86, 0.13], [0.75, 0.34], [0.54, 0.5], [0.26, 0.57], [0.25, 0.64], [0.13, 0.66], [0.055, 0.94], [0, 1]];
    revolve(m, x, y, z, profile.map(([r, h]) => [radius * r, height * h]), stone, segments);
  };
  for (const [i, count] of [32, 24, 16].entries()) {
    const z = 18.6 + i * 1.9, radius = 32 - i * 6.7;
    revolve(m, 0, 0, z, [[radius, 0], [radius, 1.3], [radius + 0.2, 1.5], [radius, 1.9], [0, 1.9]], shade(cornice, 0.94), 64);
    for (let j = 0; j < count; j++) {
      const a = (j + 0.5) * 2 * Math.PI / count;
      stupa((radius - 3.1) * Math.cos(a), (radius - 3.1) * Math.sin(a), z + 1.9, 1.85, 3.6, 10);
    }
  }
  stupa(0, 0, 24.3, 8.5, 10.7, 26);
  for (let side = 0; side < 4; side++) {
    const c = Math.cos(side * Math.PI / 2), s = Math.sin(side * Math.PI / 2);
    for (let i = 0; i < 36; i++) {
      const near = 65 - i * (32 / 36), far = near - 32 / 36;
      const stair: XY[] = [[-2, far], [2, far], [2, near], [-2, near]];
      prism(m, stair.map(([x, y]) => [x * c - y * s, x * s + y * c]), (i + 1) * 18.6 / 36 - 3.5, (i + 1) * 18.6 / 36, stone, cornice);
    }
  }
}
