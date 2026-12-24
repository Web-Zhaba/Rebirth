import { isBridge, overlapBand } from "../sim/roads";
import type { RoadKind } from "../sim/types";


export type Pt = [number, number];

export interface RoadGraphLike {
  nodes: Record<number, { id: number; x: number; y: number }>;
  edges: Record<number, { id: number; a: number; b: number; kind: RoadKind }>;
}

// A stretch of old street counts as built when a road runs along it closer than the overlap band of the two kinds
// (sim/roads.ts overlapBand, where addRoad would refuse a road on top of it), with some slack, so a road drawn a little
// off the old line is not laid a second time beside it.
const COVER_SLACK = 1.25;
const PARALLEL_DOT = 0.97;
const SEAM = 0.005; // exact tile/source seam, not a wide visual gap

type Edge = RoadGraphLike["edges"][number];

// The part of segment a-b (along it, 0..len) that edge c-d runs along within `band`, or null.
function coveredInterval(a: Pt, b: Pt, c: Pt, d: Pt, band: number): [number, number] | null {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const wlen = Math.hypot(d[0] - c[0], d[1] - c[1]);
  if (len === 0 || wlen === 0) return null;
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  if (Math.abs((ux * (d[0] - c[0]) + uy * (d[1] - c[1])) / wlen) < PARALLEL_DOT) return null;
  const off = (p: Pt) => -(p[0] - a[0]) * uy + (p[1] - a[1]) * ux;
  const along = (p: Pt) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
  const oc = off(c);
  const od = off(d);
  // the part of the edge within the band, as a fraction of it
  let lo = 0;
  let hi = 1;
  if (Math.abs(od - oc) < 1e-12) {
    if (Math.abs(oc) > band) return null;
  } else {
    const t1 = (-band - oc) / (od - oc);
    const t2 = (band - oc) / (od - oc);
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
    if (lo >= hi) return null;
  }
  const sc = along(c);
  const sd = along(d);
  const s1 = sc + (sd - sc) * lo;
  const s2 = sc + (sd - sc) * hi;
  const from = Math.max(0, Math.min(s1, s2));
  const to = Math.min(len, Math.max(s1, s2));
  return to - from > SEAM ? [from, to] : null;
}

// Nearest point of an edge to p.
function onEdge(g: RoadGraphLike, e: Edge, p: Pt): Pt {
  const c = g.nodes[e.a];
  const d = g.nodes[e.b];
  const dx = d.x - c.x;
  const dy = d.y - c.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - c.x) * dx + (p[1] - c.y) * dy) / l2));
  return [c.x + dx * t, c.y + dy * t];
}

const dist = (a:Pt,b:Pt)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

interface Cover {
  lo: number;
  hi: number;
  loEdge: Edge; // the road that covers the start of the stretch
  hiEdge: Edge; // the road that covers its end
}

// A restored way can be shorter than a manual drawing. Keep actual source
// vertices and bridge classification; never extend a gap past its discovered
// ends to meet the old 8m manual segment rule.
export function missingHistoricRoad(graph: RoadGraphLike, pts: readonly Pt[], kind: RoadKind): {pieces:Pt[][];ambiguous:boolean} {
  if (pts.length < 2) return {pieces:[],ambiguous:false};
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];

  const covers: Cover[] = [];
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const [x,y] of pts){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
  const edges = Object.values(graph.edges).filter((e) => {
    const a=graph.nodes[e.a],b=graph.nodes[e.b];
    return a&&b&&isBridge(e.kind)===isBridge(kind)&&Math.max(a.x,b.x)>=x0-4&&Math.min(a.x,b.x)<=x1+4&&Math.max(a.y,b.y)>=y0-4&&Math.min(a.y,b.y)<=y1+4;
  });
  for (let i = 0; i + 1 < pts.length; i++) {
    for (const e of edges) {
      const c = graph.nodes[e.a];
      const d = graph.nodes[e.b];
      const hit = coveredInterval(pts[i], pts[i + 1], [c.x, c.y], [d.x, d.y], overlapBand(kind, e.kind) * COVER_SLACK);
      if (hit) covers.push({ lo: cum[i] + hit[0], hi: cum[i] + hit[1], loEdge: e, hiEdge: e });
    }
  }
  // Merge nearby intervals only when their actual local road edges form a
  // connected component. Two visually overlapping but disconnected old
  // lanes are not proof that the historical street is passable.
  const parents=new Map<number,number>();
  const root=(id:number):number=>{let n=id;while(parents.has(n)&&parents.get(n)!==n)n=parents.get(n)!;parents.set(id,n);return n;};
  for(const {loEdge:e} of covers){const a=root(e.a),b=root(e.b);parents.set(b,a);}
  const connected=(a:Edge,b:Edge)=>root(a.a)===root(b.a);
  covers.sort((p,q)=>p.lo-q.lo||q.hi-p.hi||p.loEdge.id-q.loEdge.id);
  const merged: Cover[] = [];
  let ambiguous=false;
  for (const c of covers) {
    const last = merged[merged.length - 1];
    if(last && c.lo<=last.hi+SEAM && connected(last.hiEdge,c.loEdge)){
      if(c.hi>last.hi){last.hi=c.hi;last.hiEdge=c.hiEdge;}
    } else if(last && c.lo < last.hi) {
      // A wholly redundant overlap need not be used. If the second extends
      // the route, retain the unresolved hand-off instead of inventing a
      // transverse road between distinct parallel lanes.
      if(c.hi>last.hi){ambiguous=true;merged.push({...c,lo:last.hi});}
    } else merged.push({...c});
  }

  // the uncovered stretches, each with the roads at its ends
  const runs: { s0: number; s1: number; from: Edge | null; to: Edge | null }[] = [];
  let pos = 0;
  let from: Edge | null = null;
  for (const c of merged) {
    if (c.lo > pos+1e-4 || (from && !connected(from,c.loEdge) && c.lo >= pos-SEAM && !ambiguous)) runs.push({ s0: pos, s1: Math.max(pos,c.lo), from, to: c.loEdge });
    if (c.hi >= pos) {
      pos = c.hi;
      from = c.hiEdge;
    }
  }
  if (total > pos + 1e-4) runs.push({ s0: pos, s1: total, from, to: null });

  const at = (s: number): Pt => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const span = cum[i] - cum[i - 1];
    const t = span > 0 ? (s - cum[i - 1]) / span : 0;
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  };

  const out: Pt[][] = [];
  for (const r of runs) {
    const {s0,s1}=r;
    const line: Pt[] = [r.from ? onEdge(graph,r.from,at(s0)) : at(s0)];
    for (let i=1;i<pts.length-1;i++)if(cum[i]>s0+1e-4&&cum[i]<s1-1e-4)line.push([pts[i][0],pts[i][1]]);
    line.push(r.to?onEdge(graph,r.to,at(s1)):at(s1));
    const clean=line.filter((p,i)=>!i||dist(p,line[i-1])>1e-4);
    if(clean.length>=2)out.push(clean);
    else if(r.from&&r.to&&!connected(r.from,r.to))ambiguous=true;
  }
  return {pieces:out,ambiguous};
}

export const restoreMissingPieces=(graph:RoadGraphLike,pts:readonly Pt[],kind:RoadKind):Pt[][]=>missingHistoricRoad(graph,pts,kind).pieces;
