import { CURVE_MIN_PIECE, MIN_SEGMENT, ROAD_KINDS } from "../sim/roads";
import type { RoadGraph, RoadKind } from "../sim/types";
import type { Snap } from "../sim/roads";

export type Pt = [number, number];

const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// Target spacing of resampled curve points, metres.
const CURVE_STEP = 10;
// Cap for one arc: the worker rejects roads with more points, and longer arcs are rare.
const MAX_PIECES = 400;
const MAX_TURN = Math.PI / 24; // max 7.5° per graph chord
const MAX_SAGITTA = 0.045; // max deviation from the actual circle, metres
const ANGLE_STEP = 15;

// Drops consecutive duplicates (and points closer than eps).
export function dedupePath(pts: readonly Pt[], eps = 0.01): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) if (out.length === 0 || dist(out[out.length - 1], p) >= eps) out.push([p[0], p[1]]);
  return out;
}

// Even arc-length resampling. Keeps both ends and never makes a piece shorter than MIN_SEGMENT,
// so the road graph accepts every piece.
export function resamplePath(pts: readonly Pt[], target = CURVE_STEP): Pt[] {
  const clean = dedupePath(pts);
  if (clean.length < 2) return clean;
  const cum = [0];
  for (let i = 1; i < clean.length; i++) cum.push(cum[i - 1] + dist(clean[i - 1], clean[i]));
  const total = cum[cum.length - 1];
  if (total < 1e-6) return [clean[0]];
  let pieces = Math.max(1, Math.min(MAX_PIECES, Math.round(total / target)));
  while (pieces > 1 && total / pieces < MIN_SEGMENT) pieces--;
  const step = total / pieces;
  const out: Pt[] = [clean[0]];
  let seg = 1;
  for (let i = 1; i < pieces; i++) {
    const d = i * step;
    while (seg < cum.length - 1 && cum[seg] < d) seg++;
    const a = clean[seg - 1];
    const b = clean[seg];
    const span = cum[seg] - cum[seg - 1];
    const t = span < 1e-9 ? 0 : (d - cum[seg - 1]) / span;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  out.push(clean[clean.length - 1]);
  return out;
}

const wrap = (v: number): number => {
  let x = v;
  while (x <= -Math.PI) x += 2 * Math.PI;
  while (x > Math.PI) x -= 2 * Math.PI;
  return x;
};

// Circular arc from a to b through the cursor c. Real graph chords approximate
// the circle with a 4.5cm error and bounded angular step, not a cosmetic spline.
// The road radius must leave room for its inner lane. A very large curve must
// be laid in more than one order instead of silently turning into a polygon.
export function arcPath(a: Pt, c: Pt, b: Pt, kind: RoadKind = "path", entry?: Pt, exit?: Pt): Pt[] {
  if (ROAD_KINDS[kind].crossesWater || dist(a,b) < 0.1) return [];
  const forward = entry && tangentArc(a,c,b,kind,entry,exit);
  if (forward?.length) return forward;
  const backward = exit && tangentArc(b,c,a,kind,[-exit[0],-exit[1]],entry&&[-entry[0],-entry[1]]);
  if (backward?.length) return backward.reverse();
  const bx=b[0]-a[0], by=b[1]-a[1], cx=c[0]-a[0], cy=c[1]-a[1];
  const d = 2 * (bx*cy - by*cx);
  if (!Number.isFinite(d)) return [];
  if (Math.abs(d) < dist(a,b)*0.02) return [a,b];
  const b2 = bx*bx+by*by, c2=cx*cx+cy*cy;
  const ux = a[0] + (b2*cy-c2*by)/d;
  const uy = a[1] + (bx*c2-cx*b2)/d;
  const r = Math.hypot(a[0] - ux, a[1] - uy);
  if (!Number.isFinite(r) || r < Math.max(5, ROAD_KINDS[kind].width*1.6)) return [];
  const ang = (p: Pt) => Math.atan2(p[1] - uy, p[0] - ux);
  const aA = ang(a);
  const dAB = wrap(ang(b) - aA);
  const dAC = wrap(ang(c) - aA);
  if (Math.abs(dAB) < 1e-9) return [a,b];
  // Take the sweep that passes through C: the short way when C lies between A and B, the long way otherwise.
  const sweep = Math.sign(dAB) === Math.sign(dAC) && Math.abs(dAC) <= Math.abs(dAB) ? dAB : dAB - Math.sign(dAB) * 2 * Math.PI;
  return circleChords(a,b,ux,uy,r,aA,sweep,kind);
}

function circleChords(a:Pt,b:Pt,ux:number,uy:number,r:number,aA:number,sweep:number,kind:RoadKind):Pt[]{
  if (!Number.isFinite(r)||r<Math.max(5,ROAD_KINDS[kind].width*1.6)) return [];
  const arcLen = Math.abs(sweep) * r;
  if (arcLen < MIN_SEGMENT) return [];
  const angle = Math.min(MAX_TURN, 2*Math.acos(Math.max(-1,1-MAX_SAGITTA/r)));
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep)/angle), Math.ceil(arcLen/8));
  if (pieces > MAX_PIECES || 2*r*Math.sin(Math.abs(sweep)/(pieces*2)) < CURVE_MIN_PIECE) return [];
  const out: Pt[] = [];
  for (let i = 0; i <= pieces; i++) {
    const t = aA + sweep * (i / pieces);
    out.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]);
  }
  out[0] = [a[0], a[1]];
  out[out.length - 1] = [b[0], b[1]];
  return out;
}

// A curve continuing an unbranched road locks to a genuine tangent when the
// cursor is close to that natural arc, without changing a deliberate T-junction.
function tangentArc(a:Pt,c:Pt,b:Pt,kind:RoadKind,t:Pt,end?:Pt):Pt[]{
  const bx=b[0]-a[0],by=b[1]-a[1],normal:[number,number]=[-t[1],t[0]],v=bx*normal[0]+by*normal[1];
  if(Math.abs(v)<.01)return [];
  const offset=(bx*bx+by*by)/(2*v),r=Math.abs(offset),ux=a[0]+normal[0]*offset,uy=a[1]+normal[1]*offset;
  const from=Math.atan2(a[1]-uy,a[0]-ux),to=Math.atan2(b[1]-uy,b[0]-ux),s=Math.sign(offset);
  let sweep=wrap(to-from);if(s*sweep<0)sweep+=s*Math.PI*2;
  let at=wrap(Math.atan2(c[1]-uy,c[0]-ux)-from);if(s*at<0)at+=s*Math.PI*2;
  if(Math.abs(at)>Math.abs(sweep)+.02||Math.abs(Math.hypot(c[0]-ux,c[1]-uy)-r)>Math.min(6,Math.max(2,dist(a,b)*.06)))return [];
  if(end&&(-Math.sin(to)*s*end[0]+Math.cos(to)*s*end[1])<Math.cos(MAX_TURN))return [];
  return circleChords(a,b,ux,uy,r,from,sweep,kind);
}

export function tangentAtRoadEnd(g:RoadGraph,snap:Snap):Pt|undefined {
  const node=snap.kind==="node"&&g.nodes[snap.node]?snap.node:Object.values(g.nodes).find(n=>Math.hypot(n.x-snap.x,n.y-snap.y)<1e-6)?.id;
  if(node===undefined)return;
  const arms=Object.values(g.edges).filter(e=>e.a===node||e.b===node);
  if(arms.length!==1||ROAD_KINDS[arms[0].kind].crossesWater)return;
  const e=arms[0],other=g.nodes[e.a===node?e.b:e.a],dx=snap.x-other.x,dy=snap.y-other.y,l=Math.hypot(dx,dy);
  return l>1e-6?[dx/l,dy/l]:undefined;
}

// Nearest point on a ray from `a` whose direction is a multiple of `stepDeg`; also that direction in degrees.
export function snapAngle(a: Pt, b: Pt, stepDeg = ANGLE_STEP): { x: number; y: number; deg: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (Math.hypot(dx, dy) < 1e-9) return { x: b[0], y: b[1], deg: 0 };
  const step = (stepDeg * Math.PI) / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const along = Math.max(0, dx * Math.cos(angle) + dy * Math.sin(angle));
  const deg = ((Math.round((angle * 180) / Math.PI) % 360) + 360) % 360;
  return { x: a[0] + Math.cos(angle) * along, y: a[1] + Math.sin(angle) * along, deg };
}
