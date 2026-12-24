import { PALETTE } from "../ui/palette";
import { Mesh, PATTERN, rgb, type Model, type XY } from "./modelGeometry";

const soil = rgb(PALETTE.roadDirt);
export const APPROACH_CLEAR_WIDTH = 2.4; // Includes space for the leaning cards of the 2 m vegetation mask.

// A modest foot-wide seam of exposed earth widening at either end. Stable, uneven verges, never cart ruts.
// Insert stations at sub-metre intervals so a doorway follows the terrain without hovering on a slope.
export function approachMesh(line: readonly XY[]): Model {
  const mesh = new Mesh({ cx: 0, cy: 0, ux: 1, uy: 0, len: 0, wid: 0 });
  if (line.length < 2) return mesh.m;
  const pts: XY[] = [line[0]], distances = [0];
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const a = pts[pts.length - 1], b = line[i], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
    if (d < .03) continue;
    const n = Math.ceil(d / .72);
    for (let k = 1; k <= n; k++) { pts.push([a[0] + dx*k/n, a[1] + dy*k/n]); distances.push(total + d*k/n); }
    total += d;
  }
  for (let i = 0; i < pts.length && total > 0; i++) {
    const [x,y] = pts[i], a = pts[Math.max(0,i-1)], b = pts[Math.min(pts.length-1,i+1)];
    const norm = Math.hypot(b[0]-a[0], b[1]-a[1]) || 1, nx = -(b[1]-a[1])/norm, ny = (b[0]-a[0])/norm;
    const s = distances[i], w = .60 + .20*Math.exp(-s/1.35) + .19*Math.exp(-(total-s)/1.8);
    const left = w + .08*Math.sin(x*1.17+y*.85) + .045*Math.cos(s*2.7+y);
    const right = w + .075*Math.cos(y*1.48-x*.65) + .04*Math.sin(s*3+x);
    // Left-to-right order, matched across bends. The road strip is submitted afterwards, over the join.
    for (const off of [left,left*.68,0,-right*.66,-right]) {
      mesh.vert(x+nx*off, y+ny*off, .006, [0,0,1], soil, [s,off,(off>=0?left:right)*2,PATTERN.wornApproach]);
    }
    if (i) for (let j=0;j<4;j++) {
      const p=(i-1)*5+j;
      mesh.idx(p,p+1,p+6); mesh.idx(p,p+6,p+5);
    }
  }
  return mesh.m;
}
