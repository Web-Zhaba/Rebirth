import type { WonderId } from "../world/wonders";
import { Mesh, NOFAC, cylinder, domed, prism, revolve, rgb, shade, square, type Model, type P3, type XY } from "./modelGeometry";

import { ahuTongariki } from "./wonders/ahuTongariki";
import { borobudur } from "./wonders/borobudur";
import { elCastillo } from "./wonders/elCastillo";
import { greatZimbabwe } from "./wonders/greatZimbabwe";
import { rect, taper } from "./wonders/kit";

// All dimensions are metres in east/north/up.
function greatPyramid(m: Mesh): void {
  const stone = rgb("#d8bc85");
  // Stepped courses and the flattened summit of the surviving pyramid.
  for (let i = 0; i < 48; i++) {
    const z = i * 138.5 / 48, end = (i + 1) * 138.5 / 48;
    const side = (h: number) => 230.3 * (1 - h / 146.6);
    taper(m, square(0, 0, side(z)), square(0, 0, side(end) + 0.65), z, end, shade(stone, 0.92 + 0.025 * (i % 4)));
  }
}

function stonehenge(m: Mesh): void {
  const stone = rgb("#999788");
  // Irregular outer sarsens and surviving lintels around the taller inner horseshoe.
  const gaps = new Set([4, 6, 7, 8, 9, 11, 16, 22, 24, 26, 28]);
  const lintels = new Set([0, 1, 2, 13, 18, 19]);
  const at = (angle: number, radius: number): XY => [Math.cos(angle) * radius, Math.sin(angle) * radius];
  const slab = (x: number, y: number, a: number, w: number, d: number, bottom: number, height: number, lean = 0) => {
    const ring = (k: number, drift: number): XY[] => rect(0, 0, w * k, d * k).map(([u, v]) =>
      [x + Math.cos(a) * u - Math.sin(a) * v + drift, y + Math.sin(a) * u + Math.cos(a) * v]);
    taper(m, ring(1, 0), ring(0.86, lean), bottom, bottom + height, shade(stone, 0.98 + 0.08 * Math.cos(a)));
  };
  for (let i = 0; i < 30; i++) {
    if (gaps.has(i)) continue;
    const angle = 2 * Math.PI * i / 30;
    const [x, y] = at(angle, 15);
    slab(x, y, angle, 1.55, 2.3, -0.3, 4.5 + 0.16 * Math.sin(i), 0.2 * Math.cos(i));
    if (lintels.has(i)) {
      const mid = angle + Math.PI / 30;
      slab(...at(mid, 15), mid, 1.45, 3.5, 4.1, 0.85);
    }
  }
  for (const a of [0.1, 1.05, 2, 3, 4.05]) {
    const [x, y] = at(a, 7.8);
    const height = 5 + Math.sin(a) ** 2;
    for (const sign of [-1, 1]) slab(x - sign * 1.35 * Math.sin(a), y + sign * 1.35 * Math.cos(a), a, 1.8, 2.2, -0.3, height);
    slab(x, y, a, 2.1, 4.9, height - 0.35, 1);
  }
}

function tajMahal(m: Mesh): void {
  const marble = rgb("#eee4cc"), trim = rgb("#d8cbb6"), recess = rgb("#635650"), gold = rgb("#bca568");
  prism(m, square(0, 0, 95), -1, 6.3, trim, marble);
  const octagon: XY[] = [[-18,-28],[18,-28],[28,-18],[28,18],[18,28],[-18,28],[-28,18],[-28,-18]];
  prism(m, octagon, 6.3, 34, marble, trim);
  // The four great recessed portals and the smaller paired arches on each facade.
  for (let side = 0; side < 4; side++) {
    const angle = side * Math.PI / 2;
    const face = (u: number, v: number): XY => [u * Math.cos(angle) - v * Math.sin(angle), u * Math.sin(angle) + v * Math.cos(angle)];
    prism(m, rect(0, -28, 17, 2.8).map(([u, v]) => face(u, v)), 6.3, 38, marble, trim);
    const arch = (u: number, v: number, z: number, width: number, height: number) => {
      const outline = [[-1,0],[1,0],[1,0.62],[0.81,0.78],[0.42,0.9],[0,1],[-0.42,0.9],[-0.81,0.78],[-1,0.62]];
      const p: P3[] = outline.map(([x, y]) => [...face(u + x * width / 2, v), z + y * height]);
      for (let i = 1; i + 1 < p.length; i++) m.flat(p[0], p[i], p[i + 1], recess, NOFAC);
    };
    arch(0, -29.42, 6.4, 12.2, 27);
    for (const u of [-13.4, 13.4]) for (const z of [8, 21]) arch(u, -28.04, z, 6, 10);
  }
  domed(m, 0, 0, 12, 34, 41, "onion", marble, marble, gold);
  cylinder(m, [0, 0, 65], [0, 0, 73], 0.5, gold);
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    domed(m, 18 * x, 18 * y, 4.1, 34, 39, "helmet", marble, marble, gold);
    const cx = 43 * x, cy = 43 * y;
    revolve(m, cx, cy, 6.3, [[3.4,0],[2.7,1],[2.2,12],[2.9,12],[2.9,13],[2.1,13],[1.8,24],[2.4,24],[2.4,25],[1.8,25],[1.45,34],[2.4,35]], marble);
    domed(m, cx, cy, 1.95, 41.3, 43, "helmet", trim, marble, gold);
  }
}

function christTheRedeemer(m: Mesh): void {
  const base = rgb("#827969"), robe = rgb("#ccc9b9"), shadow = shade(robe, 0.81);
  taper(m, rect(0, 0, 12, 12), rect(0, 0, 9, 9), -1.5, 2, base);
  taper(m, square(0, 0, 8.8), square(0, 0, 7), 2, 8, base);
  // The face looks east. The folds run down from the chest to the broad hem.
  const section = (rx: number, ry: number): XY[] => Array.from({length: 12}, (_, i) => {
    const a = i * Math.PI / 6, k = i % 2 ? 0.9 : 1;
    return [rx * Math.cos(a) * k, ry * Math.sin(a) * k];
  });
  taper(m, section(3.5, 5.1), section(1.75, 2.8), 8, 24.2, robe);
  taper(m, section(1.75, 2.8), section(2.25, 3.75), 24.2, 30.2, robe);
  for (const sign of [-1, 1]) {
    const p = (x: number, y: number, z: number): P3 => [x, y * sign, z];
    const shoulder = [p(-1.5, 2, 30), p(1.6, 2, 30), p(1.3, 2, 24), p(-1.2, 2, 24)];
    const cuff = [p(-0.8, 11.8, 30.9), p(1.1, 11.8, 30.9), p(0.85, 11.8, 27.8), p(-0.8, 11.8, 27.8)];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      m.flat(shoulder[i], shoulder[j], cuff[j], robe);
      m.flat(shoulder[i], cuff[j], cuff[i], robe);
    }
    m.flat(cuff[0], cuff[1], cuff[2], shadow);
    m.flat(cuff[0], cuff[2], cuff[3], shadow);
    cylinder(m, p(0, 11.4, 29.8), p(0.25, 14, 30.2), 0.62, robe, robe, 6);
  }
  revolve(m, 0.3, 0, 29.9, [[0.95,0],[0.9,2],[1.6,3],[1.7,5.8],[1.2,7.5],[0,8.1]], robe, 10);
  m.flat([1.65,-0.56,35], [2.28,0,33.9], [1.65,0.56,35], shadow);
}

const BUILDERS = { greatPyramid, stonehenge, tajMahal, christTheRedeemer, ahuTongariki, elCastillo, greatZimbabwe, borobudur } satisfies Record<WonderId, (mesh: Mesh) => void>;

export function wonderModel(id: WonderId): Model {
  const mesh = new Mesh({cx: 0, cy: 0, ux: 1, uy: 0, len: 1, wid: 1});
  BUILDERS[id](mesh);
  return mesh.m;
}
