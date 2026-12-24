import { cylinder, Mesh, PATTERN, rgb, type Model, type P3, type RGB, type XY } from "./modelGeometry";

import type { StyleIdentity } from "../sim/cultureCatalog";
const CANVAS = rgb("#c9a675");
const CANVAS_SHADE = rgb("#ac8355");
const HIDE = rgb("#8f6645");
const POLE = rgb("#63503a");
const BOARD = rgb("#846446");
const THATCH = rgb("#947c4d");

export function buildShelterModel(ring: readonly XY[], height: number, kind: string, style?:StyleIdentity|null): Model {
  const [a, b, d] = [ring[0], ring[1], ring[3]];
  const width = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const depth = Math.hypot(d[0] - a[0], d[1] - a[1]);
  const w = width / 2, l = depth / 2;
  const mesh = new Mesh({
    cx: (b[0] + d[0]) / 2, cy: (b[1] + d[1]) / 2,
    ux: (b[0] - a[0]) / width, uy: (b[1] - a[1]) / width, len: width, wid: depth,
  });
  const face = (a: P3, b: P3, c: P3, d: P3, color: RGB) => {
    mesh.flat(a, b, c, color);
    mesh.flat(a, c, d, color);
  };
  if(style?.climate==="humid-hot"||style?.climate==="dry-hot"||kind==="leanTo"&&style?.climate!=="cold") {
    const back = style?.climate==="dry-hot"?height-.37:style?.climate==="humid-hot"?height*.58:.62, front = height - 0.1;
    face([-w,-l,height], [w,-l,height], [w,l,back + 0.1], [-w,l,back + 0.1], style?rgb(style.token.roof):THATCH);
    mesh.wall([w,l], [-w,l], 0, 0, back, back, [0,1,0], BOARD, 0, width, width, 0, PATTERN.boards);
    for (const x of [-w + 0.12, w - 0.12]) {
      cylinder(mesh, [x,-l,0], [x,-l,front], 0.075, POLE, POLE, 6);
      cylinder(mesh, [x,l,0], [x,l,back], 0.068, POLE, POLE, 6);
      cylinder(mesh, [x,-l,front], [x,l,back], 0.065, POLE, POLE, 6);
      mesh.flat([x,-l * 0.27,0.07], [x,l,0.07], [x,l,back], BOARD, undefined, [Math.sign(x),0,0]);
    }
    cylinder(mesh, [-w,-l,front], [w,-l,front], 0.075, POLE, POLE, 6);
    // Cloth hanging over part of the opening, leaving a clear entrance.
    face([-w,-l,0.10], [-w * 0.43,-l,0.14], [-w * 0.38,-l,front], [-w,-l,front], HIDE);
  } else {
    const rise = height - 0.09;
    const flap = 0.58;
    face([-w,-l,0.06], [0,-l,rise], [0,l,rise], [-w,l,0.06], CANVAS_SHADE);
    face([0,-l,rise], [w,-l,0.06], [w,l,0.06], [0,l,rise], style?rgb(style.token.wall):CANVAS);
    mesh.flat([-w,l,0.06], [w,l,0.06], [0,l,rise], HIDE, undefined, [0,1,0]);
    mesh.flat([-w,-l,0.06], [-flap,-l,0.09], [0,-l,rise], CANVAS, undefined, [0,-1,0]);
    mesh.flat([flap,-l,0.09], [w,-l,0.06], [0,-l,rise], CANVAS_SHADE, undefined, [0,-1,0]);
    mesh.flat([-flap,-l + 0.10,0.09], [flap,-l + 0.10,0.09], [0,-l + 0.10,rise], POLE, undefined, [0,-1,0]);
    cylinder(mesh, [0,-l - 0.13,rise], [0,l + 0.11,rise], 0.063, POLE, POLE, 6);
    for (const x of [-1, 1]) for (const y of [-1, 1]) {
      const px = x * (w + 0.12), py = y * (l + 0.05);
      cylinder(mesh, [px,py,0.015], [px - x * 0.04,py,0.23], 0.046, POLE, POLE, 5);
    }
  }
  return mesh.m;
}