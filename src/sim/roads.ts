import type { Land } from "../world/landcover";
import { BRIDGE_SPANS } from "../roadStandards";
import { makeIdentityCache } from "./memo";
import { bridgeSpanBonus } from "./tech";
import type { ProgressState, RoadEdge, RoadGraph, RoadKind, RoadUpgrade, Stock } from "./types";
import { L as tr } from "../i18n";

export interface RoadSpec {
  name: string;
  width: number;
  labor: number; // person-hours per metre on level meadow
  maxGrade: number;
  crossesWater: boolean;
  stone?: number; // t of stone per metre, taken from the stock when work on the edge starts
  unlock?: string; // tech unlock key; the kind is closed until researched
}

export const ROAD_KINDS: Record<RoadKind, RoadSpec> = {
  path: { name: tr("Тропа", "Path"), width: 2, labor: 0.04, maxGrade: 0.25, crossesWater: false },
  dirt: { name: tr("Грунтовая дорога", "Dirt road"), width: 5, labor: 0.4, maxGrade: 0.12, crossesWater: false },
  footbridge: { name: tr("Канатный мостик", "Rope footbridge"), width: 1.5, labor: 0.2, maxGrade: 0.3, crossesWater: true },
  bridge: { name: tr("Свайный мост", "Pile bridge"), width: 4, labor: 0.8, maxGrade: 0.1, crossesWater: true },
  stone: { name: tr("Каменная дорога", "Stone road"), width: 5, labor: 0.8, maxGrade: 0.2, crossesWater: false, stone: 0.01, unlock: "road:stone" },
  stonebridge: { name: tr("Каменный мост", "Stone bridge"), width: 5, labor: 1.6, maxGrade: 0.12, crossesWater: true, stone: 0.04, unlock: "road:stonebridge" },
};

// Longest span in metres a bridge kind covers before any technology.
export const BASE_SPAN: Partial<Record<RoadKind, number>> = BRIDGE_SPANS;
export type Spans = Partial<Record<RoadKind, number>>;

// Span limits of every bridge kind with the researched techs added (a missing `progress` means no techs).
export function effectiveSpans(progress?: Pick<ProgressState, "techs">): Spans {
  const out: Spans = {};
  for (const k of Object.keys(BASE_SPAN) as RoadKind[]) out[k] = (BASE_SPAN[k] ?? 0) + bridgeSpanBonus(progress, k);
  return out;
}

// Russian refusal when `span` metres of open water is more than `kind` holds, else null. The client preview and the
// worker both ask this; only the placing of a road is checked, built bridges are never touched.
export function spanReason(kind: RoadKind, span: number, spans: Spans = BASE_SPAN): string | null {
  const limit = spans[kind] ?? BASE_SPAN[kind];
  if (!ROAD_KINDS[kind].crossesWater || limit === undefined || span <= limit + 1e-6) return null;
  return tr(`Пролёт ${Math.round(span)} м: ${ROAD_KINDS[kind].name.toLowerCase()} держит до ${Math.round(limit)} м`, `Span ${Math.round(span)} m: a ${ROAD_KINDS[kind].name.toLowerCase()} holds up to ${Math.round(limit)} m`);
}

export const isRoadKind = (t: string): t is RoadKind => Object.hasOwn(ROAD_KINDS, t);
export const isBridge = (k: RoadKind): boolean => ROAD_KINDS[k].crossesWater;

export const MIN_SEGMENT = 8; // m, minimum length of a new drawing order
export const CURVE_MIN_PIECE = 0.6; // a curve is a bounded series of real graph edges
export const HISTORIC_MIN_PIECE = 1e-4; // preserve real survey pins and small uncovered seams
export const WORKERS = 10;
export const WORK_START = 7; // hour of day
export const WORK_END = 19;
export const ORIGIN_RADIUS = 30; // m: edges this close to the founding point can be started
const OVERLAP_BAND = 1; // m, the least band (narrow roads)
const NODE_EPS = 0.5; // m: crossings this close to a node reuse it
const EPS = 1e-9;

export const emptyRoads = (): RoadGraph => ({ nodes: {}, edges: {}, nextId: 1 });

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

// ---------- snapping ----------

export type Snap = { x: number; y: number } & (
  | { kind: "free" }
  | { kind: "node"; node: number }
  | { kind: "edge"; edge: number; t: number }
);

function project(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return { t, x: ax + t * dx, y: ay + t * dy };
}

export function distToEdge(g: RoadGraph, e: RoadEdge, x: number, y: number): number {
  const a = g.nodes[e.a];
  const b = g.nodes[e.b];
  const p = project(x, y, a.x, a.y, b.x, b.y);
  return dist(x, y, p.x, p.y);
}

const snapNode = (g: RoadGraph, node: number): Snap => ({ x: g.nodes[node].x, y: g.nodes[node].y, kind: "node", node });

// Nearest existing node within tol, else nearest point on an existing edge within tol.
export function snapPoint(g: RoadGraph, p: { x: number; y: number }, tol: number, endEps = NODE_EPS): Snap {
  let node: number | null = null;
  let best = tol;
  for (const n of Object.values(g.nodes)) {
    const d = dist(p.x, p.y, n.x, n.y);
    if (d <= best) {
      best = d;
      node = n.id;
    }
  }
  if (node !== null) return snapNode(g, node);
  let edge: RoadEdge | null = null;
  let proj = { t: 0, x: 0, y: 0 };
  best = tol;
  for (const e of Object.values(g.edges)) {
    const a = g.nodes[e.a];
    const b = g.nodes[e.b];
    const q = project(p.x, p.y, a.x, a.y, b.x, b.y);
    const d = dist(p.x, p.y, q.x, q.y);
    if (d <= best) {
      best = d;
      edge = e;
      proj = q;
    }
  }
  if (edge) {
    const len = dist(g.nodes[edge.a].x, g.nodes[edge.a].y, g.nodes[edge.b].x, g.nodes[edge.b].y);
    // Too close to an end: use that node instead of making a sliver edge.
    if (proj.t * len < endEps) return snapNode(g, edge.a);
    if ((1 - proj.t) * len < endEps) return snapNode(g, edge.b);
    return { x: proj.x, y: proj.y, kind: "edge", edge: edge.id, t: proj.t };
  }
  return { x: p.x, y: p.y, kind: "free" };
}

// A bridge chain has a bank only at a true outer end, not at each of its
// sampled intermediate nodes. Respect old explicit ground-road connections.
function bridgeBanks(g:RoadGraph): Set<number> {
  const counts=new Map<number,number>(),ground=new Set<number>();
  for(const e of Object.values(g.edges))for(const n of [e.a,e.b]) {
    if(isBridge(e.kind))counts.set(n,(counts.get(n)??0)+1);else ground.add(n);
  }
  return new Set([...counts].filter(([n,k])=>k===1||ground.has(n)).map(([n])=>n));
}

// A road end should not look connected yet be a metre away from its real centre line.
// The capture radius is at least the sum of the half widths (the ribbons/caps
// touch there), even at street-level zoom. Prefer a nearby projection over a
// more distant node; a narrow sliver beside the projection is snapped to its end.
export function snapRoadEnd(g: RoadGraph, p: { x: number; y: number }, kind: RoadKind, pixelTol: number): Snap {
  let best: Snap = { ...p, kind: "free" }, distance = Infinity;
  const banks=bridgeBanks(g);
  for (const e of Object.values(g.edges)) {
    const a = g.nodes[e.a], b = g.nodes[e.b];
    if (!a || !b) continue;
    const L = dist(a.x,a.y,b.x,b.y);
    if (!L) continue;
    const reach = Math.max(pixelTol, (ROAD_KINDS[kind].width + ROAD_KINDS[e.kind].width) * 0.5);
    const q = project(p.x,p.y,a.x,a.y,b.x,b.y);
    let node = q.t*L <= NODE_EPS ? a : (1-q.t)*L <= NODE_EPS ? b : null;
    // A ground road or a new bridge may meet a bridge at its bank, never its span.
    if(isBridge(e.kind)){
      const choices=[a,b].filter(n=>banks.has(n.id)&&dist(p.x,p.y,n.x,n.y)<=reach);
      node=choices.sort((a,b)=>dist(p.x,p.y,a.x,a.y)-dist(p.x,p.y,b.x,b.y))[0]??null;
      if(!node)continue;
    }
    const hit = node ?? q, d = dist(p.x,p.y,hit.x,hit.y);
    if (d > reach || d >= distance) continue;
    distance = d;
    best = node ? snapNode(g,node.id) : {x:q.x,y:q.y,kind:"edge",edge:e.id,t:q.t};
  }
  return best;
}

// ---------- graph editing (all on a private working copy) ----------

const cloneGraph = (g: RoadGraph): RoadGraph => ({ nodes: { ...g.nodes }, edges: { ...g.edges }, nextId: g.nextId });

// Splits edge `id` at (x, y), which lies on it; labor and done are prorated by length.
function splitEdge(g: RoadGraph, id: number, x: number, y: number, onSplit: (id: number, second: number) => void): number {
  const e = g.edges[id];
  const na = g.nodes[e.a];
  const nb = g.nodes[e.b];
  const l1 = dist(na.x, na.y, x, y);
  const l2 = dist(x, y, nb.x, nb.y);
  const f = l1 / (l1 + l2);
  const node = g.nextId++;
  const edge = g.nextId++;
  g.nodes[node] = { id: node, x, y };
  const labor1 = e.labor * f;
  const done1 = e.done * f;
  const labor2 = e.labor - labor1;
  g.edges[id] = { ...e, b: node, length: l1, labor: labor1, done: done1 };
  g.edges[edge] = { id: edge, a: node, b: e.b, kind: e.kind, length: l2, labor: labor2, done: Math.min(labor2, e.done - done1), ...(e.curve !== undefined && { curve: e.curve }) };
  if (e.stone !== undefined) {
    // the stone still owed is shared by length
    const owed1 = e.stone * f;
    g.edges[id].stone = owed1;
    g.edges[edge].stone = e.stone - owed1;
  }
  if (e.upgrade) {
    // so is a rebuilding under way
    const [u1, u2] = splitUpgrade(e.upgrade, f);
    g.edges[id].upgrade = u1;
    g.edges[edge].upgrade = u2;
  }
  onSplit(id, edge);
  return node;
}

function nodeAt(g: RoadGraph, p: [number, number], tol: number, onSplit: (id: number, second: number) => void, endEps = NODE_EPS, search=g): number {
  const s = snapPoint(search, { x: p[0], y: p[1] }, tol, endEps);
  if (s.kind === "node") return s.node;
  if (s.kind === "edge") return splitEdge(g, s.edge, s.x, s.y, onSplit);
  const id = g.nextId++;
  search.nodes[id] = g.nodes[id] = { id, x: s.x, y: s.y };
  return id;
}

// How close two roads' centre lines may run before one lies over the other: half of their half widths together, so
// the ribbons overlap by more than half (a 2 m path and a 5 m dirt road: 1.75 m), never under OVERLAP_BAND. The restore
// tool counts a stretch of old street as already built by the same measure (map/roadRestoreModel.ts).
export const overlapBand = (a: RoadKind, b: RoadKind): number => Math.max(OVERLAP_BAND, (ROAD_KINDS[a].width + ROAD_KINDS[b].width) / 4);

// Length of `e` lying within `band` of the line through A-B, measured along A-B.
function overlapLength(ax: number, ay: number, bx: number, by: number, e: RoadEdge, g: RoadGraph, band: number): number {
  const L = dist(ax, ay, bx, by);
  if (L < EPS) return 0;
  const ux = (bx - ax) / L;
  const uy = (by - ay) / L;
  const c = g.nodes[e.a];
  const d = g.nodes[e.b];
  const pc = -(c.x - ax) * uy + (c.y - ay) * ux;
  const pd = -(d.x - ax) * uy + (d.y - ay) * ux;
  const sc = (c.x - ax) * ux + (c.y - ay) * uy;
  const sd = (d.x - ax) * ux + (d.y - ay) * uy;
  let lo = 0;
  let hi = 1;
  const dd = pd - pc;
  if (Math.abs(dd) < 1e-12) {
    if (Math.abs(pc) > band) return 0;
  } else {
    const u1 = (-band - pc) / dd;
    const u2 = (band - pc) / dd;
    lo = Math.max(lo, Math.min(u1, u2));
    hi = Math.min(hi, Math.max(u1, u2));
    if (lo >= hi) return 0;
  }
  const s1 = sc + (sd - sc) * lo;
  const s2 = sc + (sd - sc) * hi;
  return Math.max(0, Math.min(L, Math.max(s1, s2)) - Math.max(0, Math.min(s1, s2)));
}

type RoadResult = { ok: true; graph: RoadGraph } | { ok: false; reason: string };
export type RoadShape = "arc" | "line" | "restore";
type AddResult = { ok: true; graph: RoadGraph; added: number[]; splits: Map<number, number[]>; path: [number, number][] } | { ok: false; reason: string };

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const OVERLAP_REASON = tr("Здесь уже есть дорога", "There is already a road here");

// Adds a polyline as straight segments. All-or-nothing: on rejection the input is untouched.
export function addRoad(
  graph: RoadGraph,
  pts: [number, number][],
  kind: RoadKind,
  snapTol: number,
  laborPerSegment: number[],
  shape?: RoadShape,
): AddResult {
  if (pts.length < 2 || laborPerSegment.length !== pts.length - 1) return fail(tr("Некорректная линия", "Invalid line"));
  const restored=shape==="restore";
  const arc=shape==="arc",curve=arc||(restored&&!isBridge(kind));
  // Re-resolve the physical contact in the authoritative graph as well.
  // The client's verified path must then match, or the worker refuses the stale preview.
  if(shape&&!restored){
    const a=snapRoadEnd(graph,{x:pts[0][0],y:pts[0][1]},kind,0),b=snapRoadEnd(graph,{x:pts.at(-1)![0],y:pts.at(-1)![1]},kind,0);
    pts=pts.slice();pts[0]=[a.x,a.y];pts[pts.length-1]=[b.x,b.y];
  }
  if (arc && isBridge(kind)) return fail(tr("Мост должен быть прямым", "A bridge must be straight"));
  if (shape==="line" && pts.length!==2 || arc&&pts.length>401 || restored&&pts.length>512) return fail(tr("Некорректная кривая","Invalid curve"));
  if (arc) for(let i=1;i<pts.length-1;i++){
    const a=pts[i-1],b=pts[i],c=pts[i+1],ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-b[0],vy=c[1]-b[1];
    const l=Math.hypot(ux,uy),r=Math.hypot(vx,vy),cross=Math.abs(ux*vy-uy*vx);
    const radius=cross>1e-8? l*r*Math.hypot(c[0]-a[0],c[1]-a[1])/(2*cross):Infinity;
    if(!(l>0&&r>0)|| (ux*vx+uy*vy)/(l*r)<Math.cos(Math.PI/23) || radius<Math.max(5,ROAD_KINDS[kind].width*1.6)-1e-3)
      return fail(tr("Слишком тесный поворот", "Turn too tight"));
  }
  const banks=shape?bridgeBanks(graph):null;
  const epsi = shape ? 1e-5 : NODE_EPS;
  const tol = shape ? epsi : snapTol; // manual ends were already resolved in the same graph as the preview
  const path: [number,number][] = [];
  if (shape && pts.slice(1).reduce((sum,p,i)=>sum+dist(...pts[i],...p),0) < (restored?HISTORIC_MIN_PIECE:MIN_SEGMENT)) return fail(tr("Слишком коротко", "Too short"));
  let curveOverlap = 0;
  const curveGroup = graph.nextId;
  const g = cloneGraph(graph);
  // Manual draws already have exact resolved ends. Only edges in the draw's
  // bounding box can intersect, overlap or snap to a chord. Keep the candidate
  // view current as the same transaction splits and adds edges.
  const search=shape?emptyRoads():g;
  if(shape){
    const x0=Math.min(...pts.map(p=>p[0]))-8,x1=Math.max(...pts.map(p=>p[0]))+8,y0=Math.min(...pts.map(p=>p[1]))-8,y1=Math.max(...pts.map(p=>p[1]))+8;
    for(const e of Object.values(graph.edges)){
      const a=graph.nodes[e.a],b=graph.nodes[e.b];
      if(Math.max(a.x,b.x)<x0||Math.min(a.x,b.x)>x1||Math.max(a.y,b.y)<y0||Math.min(a.y,b.y)>y1)continue;
      search.edges[e.id]=e;search.nodes[a.id]=a;search.nodes[b.id]=b;
    }
  }
  const originalBridges=shape?Object.values(search.edges).filter(e=>isBridge(e.kind)):[];
  const added = new Set<number>();
  const splits = new Map<number, number[]>();
  const origins = new Map<number, number>();
  const onSplit = (id: number, second: number) => {
    search.edges[id]=g.edges[id];search.edges[second]=g.edges[second];
    const node=g.edges[id].b;search.nodes[node]=g.nodes[node];
    if (added.has(id)) {
      added.add(second);
      return;
    }
    const original = origins.get(id) ?? id;
    origins.set(second, original);
    const parts = splits.get(original);
    if (parts) parts.push(second);
    else splits.set(original, [original, second]);
  };
  let prev: number | null = null;
  for (let i = 0; i + 1 < pts.length; i++) {
    // Do not turn a dry bank approach into a junction in the middle of a bridge.
    if (shape) for (const p of [pts[i], pts[i+1]]) for (const e of originalBridges) {
      const c = graph.nodes[e.a], d = graph.nodes[e.b], q = project(p[0],p[1],c.x,c.y,d.x,d.y);
      const bank=[c,d].some(n=>banks!.has(n.id)&&dist(p[0],p[1],n.x,n.y)<=epsi);
      const outsideBank=restored && ((q.t<=epsi&&banks!.has(c.id))||(q.t>=1-epsi&&banks!.has(d.id)));
      if (!bank && !outsideBank && dist(p[0],p[1],q.x,q.y) <= (ROAD_KINDS[kind].width+ROAD_KINDS[e.kind].width)*.5)
        return fail(tr("Соединяйте дорогу с берегом, не с пролётом моста", "Connect to the bank, not the bridge span"));
    }
    const a: number = prev ?? nodeAt(g, pts[i], tol, onSplit, epsi,search);
    const b = nodeAt(g, pts[i + 1], tol, onSplit, epsi,search);
    prev = b;
    const A = g.nodes[a];
    const B = g.nodes[b];
    const L = dist(A.x, A.y, B.x, B.y);
    if (a === b || L < (restored?HISTORIC_MIN_PIECE:curve?CURVE_MIN_PIECE:MIN_SEGMENT)) return fail(tr("Слишком коротко", "Too short"));

    let overlap = 0;
    for (const e of Object.values(search.edges)) {
      if ((e.a === a && e.b === b) || (e.a === b && e.b === a)) return fail(OVERLAP_REASON);
      const l = overlapLength(A.x, A.y, B.x, B.y, e, g, overlapBand(kind, e.kind));
      if (!curve) overlap += l;
      else if (!added.has(e.id)) {
        const c = g.nodes[e.a], d = g.nodes[e.b];
        const el = dist(c.x,c.y,d.x,d.y) || 1;
        const align = Math.abs((B.x-A.x)*(d.x-c.x)+(B.y-A.y)*(d.y-c.y))/(L*el);
        if (align > .88) overlap = Math.max(overlap,l);
      }
    }
    if (curve) curveOverlap += overlap;
    if ((curve ? curveOverlap : overlap) > MIN_SEGMENT) return fail(OVERLAP_REASON);

    // Crossings with existing edges (endpoints are already nodes, so only interior ones count).
    const rx = B.x - A.x;
    const ry = B.y - A.y;
    const hits: { t: number; node: number }[] = [];
    for (const id of Object.keys(search.edges).map(Number)) {
      const e = g.edges[id];
      if (e.a === a || e.a === b || e.b === a || e.b === b) continue;
      const C = g.nodes[e.a];
      const D = g.nodes[e.b];
      const sx = D.x - C.x;
      const sy = D.y - C.y;
      const denom = rx * sy - ry * sx;
      if (Math.abs(denom) < EPS) continue;
      const cx = C.x - A.x;
      const cy = C.y - A.y;
      const t = (cx * sy - cy * sx) / denom;
      const u = (cx * ry - cy * rx) / denom;
      const elen = Math.hypot(sx, sy);
      if (t * L <= epsi || t * L >= L - epsi || u * elen < -(shape ? epsi : 0.01) || u * elen > elen + (shape ? epsi : 0.01)) continue;
      if (shape && (isBridge(kind) || isBridge(e.kind))) return fail(tr("Соединение с мостом возможно на берегу", "A bridge can join roads only at the banks"));
      if (arc && added.has(id)) return fail(OVERLAP_REASON);
      let node: number;
      if (u * elen < epsi) node = e.a;
      else if (u * elen > elen - epsi) node = e.b;
      else node = splitEdge(g, id, A.x + t * rx, A.y + t * ry, onSplit);
      if (node !== a && node !== b) hits.push({ t, node });
    }
    hits.sort((p, q) => p.t - q.t);
    const chain = [a];
    for (const h of hits) if (chain[chain.length - 1] !== h.node) chain.push(h.node);
    if (chain[chain.length - 1] !== b) chain.push(b);
    for (const n of chain.slice(path.length ? 1 : 0)) path.push([g.nodes[n].x,g.nodes[n].y]);

    let total = 0;
    const lens: number[] = [];
    for (let k = 0; k + 1 < chain.length; k++) {
      const p = g.nodes[chain[k]];
      const q = g.nodes[chain[k + 1]];
      lens.push(dist(p.x, p.y, q.x, q.y));
      total += lens[k];
    }
    for (let k = 0; k + 1 < chain.length; k++) {
      const [p, q] = [chain[k], chain[k + 1]];
      for (const e of Object.values(search.edges)) {
        if ((e.a === p && e.b === q) || (e.a === q && e.b === p)) return fail(OVERLAP_REASON);
      }
      const id = g.nextId++;
      added.add(id);
      search.edges[id] = g.edges[id] = { id, a: p, b: q, kind, length: lens[k], labor: (laborPerSegment[i] * lens[k]) / total, done: 0, ...(curve && {curve:curveGroup}) };
      const perM = ROAD_KINDS[kind].stone;
      if (perM) g.edges[id].stone = perM * lens[k];
    }
  }
  return { ok: true, graph: g, added: [...added], splits, path };
}

// Removes the edge and any node left without edges.
export function removeEdge(graph: RoadGraph, id: number): RoadGraph {
  const e = graph.edges[id];
  if (!e) return graph;
  const g = cloneGraph(graph);
  delete g.edges[id];
  const used = new Set<number>();
  for (const o of Object.values(g.edges)) {
    used.add(o.a);
    used.add(o.b);
  }
  for (const n of [e.a, e.b]) if (!used.has(n)) delete g.nodes[n];
  return g;
}

function splitUpgrade(u: RoadUpgrade, f: number): [RoadUpgrade, RoadUpgrade] {
  const labor1 = u.labor * f;
  const done1 = u.done * f;
  const one: RoadUpgrade = { kind: u.kind, labor: labor1, done: done1 };
  const two: RoadUpgrade = { kind: u.kind, labor: u.labor - labor1, done: Math.min(u.labor - labor1, u.done - done1) };
  if (u.stone !== undefined) {
    one.stone = u.stone * f;
    two.stone = u.stone - one.stone;
  }
  return [one, two];
}

// ---------- upgrades ----------

// Rank of a kind among roads on the ground and among bridges: a road is rebuilt as a better one of its own sort.
const LEVEL: Record<RoadKind, number> = { path: 0, dirt: 1, stone: 2, footbridge: 0, bridge: 1, stonebridge: 2 };
// Rebuilding a built road costs what the better one would cost beyond the old one, but never under this share of it.
const UPGRADE_SHARE = 0.25;

// The kind an edge will be once the work ordered on it is done.
export const plannedKind = (e: RoadEdge): RoadKind => e.upgrade?.kind ?? e.kind;

// Russian reason the edge cannot be rebuilt as `kind`, or null when it can.
export function upgradeReason(e: RoadEdge, kind: RoadKind): string | null {
  if (isBridge(e.kind) !== isBridge(kind)) return isBridge(kind) ? tr("Дорогу нельзя заменить мостом", "A road can’t become a bridge") : tr("Мост меняется только на мост", "A bridge can only become another bridge");
  if (LEVEL[kind] <= LEVEL[plannedKind(e)]) return tr("Здесь уже не хуже", "This one is already as good");
  return null;
}

// Person-hours of rebuilding `e` as a kind that would cost `full` to build anew on its ground.
export const upgradeWork = (e: RoadEdge, full: number): number => (unfinished(e) ? Math.max(0, full - e.done) : Math.max(full - e.labor, full * UPGRADE_SHARE));

// Rebuilds edges `ids` as `kind`; `full[i]` is what edge ids[i] would cost built anew as `kind` (segmentCost).
// An unfinished edge simply becomes the new kind, keeping the work done on it; a built one stays in service and gets
// the rebuilding as a job of its own (`upgrade`), done by the road builders like any other. All-or-nothing.
export function upgradeRoads(graph: RoadGraph, ids: readonly number[], kind: RoadKind, full: readonly number[]): RoadResult {
  if (ids.length === 0 || ids.length !== full.length || new Set(ids).size !== ids.length) return fail(tr("Некорректный участок", "Invalid section"));
  const edges = { ...graph.edges };
  const perM = ROAD_KINDS[kind].stone;
  for (let i = 0; i < ids.length; i++) {
    const e = edges[ids[i]];
    if (!e) return fail(tr("Участок уже убран", "The section is already removed"));
    const why = upgradeReason(e, kind);
    if (why) return fail(why);
    const stone = perM ? { stone: perM * e.length } : {};
    if (unfinished(e)) {
      const { stone: _old, upgrade: _none, ...rest } = e;
      edges[e.id] = { ...rest, kind, labor: Math.max(full[i], e.done), ...stone };
    } else {
      const labor = upgradeWork(e, full[i]);
      edges[e.id] = { ...e, upgrade: { kind, labor, done: e.upgrade ? Math.min(e.upgrade.done, labor) : 0, ...stone } };
    }
  }
  return { ok: true, graph: { ...graph, edges } };
}

// Whether some edge of `b` is of another kind than in `a` (an upgrade finished): the roads changed width.
export function kindsChanged(a: RoadGraph, b: RoadGraph): boolean {
  if (a === b || a.edges === b.edges) return false;
  for (const e of Object.values(b.edges)) {
    const o = a.edges[e.id];
    if (o && o.kind !== e.kind) return true;
  }
  return false;
}

// ---------- cost ----------

// land: one entry per piece (at its midpoint); elev: piece boundaries (land.length + 1 values); ends: the land right at
// the two ends of the line, when sampled.
export interface TerrainProfile {
  length: number;
  land: Land[];
  elev: number[];
  ends?: [Land, Land];
}

// Piers and pillars standing in the water, per metre of bridge.
const WATER_MULT = 1.5;

// Old-map ways drawn dashed (footways, paths, field tracks) come back as paths and their bridges as footbridges;
// every other street as a dirt road and its bridges as pile bridges.
const FOOT_CLASSES = ["path", "track"];
export function oldStreetKind(cls: string, bridge: boolean): RoadKind {
  const foot = FOOT_CLASSES.includes(cls);
  if (bridge) return foot ? "footbridge" : "bridge";
  return foot ? "path" : "dirt";
}

// A road drawn along a revealed old bridge is that bridge (a stone road a stone bridge); elsewhere the kind stands as chosen.
export function segmentKind(kind: RoadKind, along: { cls: string; bridge: boolean } | null): RoadKind {
  if (!along?.bridge || isBridge(kind)) return kind;
  return kind === "stone" ? "stonebridge" : oldStreetKind(along.cls, true);
}

const BRIDGE_LADDER: RoadKind[] = ["footbridge", "bridge", "stonebridge"];

// The bridge kind to build over `span` metres of water when `kind` was meant: `kind` itself if it holds and is open,
// else the next heavier open kind that holds, else a lighter one that does; with none that holds, the first open one
// (so the refusal names the span). `locked` says whether a kind is still closed.
export function fitBridgeKind(kind: RoadKind, span: number, spans: Spans, locked: (k: RoadKind) => boolean): RoadKind {
  const i = BRIDGE_LADDER.indexOf(kind);
  if (i < 0) return kind;
  const order = [...BRIDGE_LADDER.slice(i), ...BRIDGE_LADDER.slice(0, i).reverse()].filter((k) => !locked(k));
  return order.find((k) => spanReason(k, span, spans) === null) ?? order[0] ?? kind;
}

const LAND_MULT: Record<Exclude<Land, "water">, number> = {
  meadow: 1,
  sand: 1.2,
  forest: 3,
  wetland: 2.5,
  rock: 2,
  ice: 3,
};

export interface SegmentCost {
  ok: boolean;
  reason?: string;
  labor: number;
  maxGrade: number;
  stone: number; // t the road needs from the stock
  span: number; // m, longest run of water
}

// Longest continuous run of water pieces along the profile, in metres.
export function longestSpan(p: TerrainProfile): number {
  const pieces = p.land.length;
  if (pieces < 1) return 0;
  let run = 0;
  let best = 0;
  for (const l of p.land) {
    run = l === "water" ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return (best * p.length) / pieces;
}

// `spans`: effective span limits (effectiveSpans); without them the base limits apply.
export function segmentCost(p: TerrainProfile, kind: RoadKind, spans?: Spans, restored=false): SegmentCost {
  const spec = ROAD_KINDS[kind];
  const pieces = p.land.length;
  if (p.length < (restored?HISTORIC_MIN_PIECE:MIN_SEGMENT)) return { ok: false, reason: tr("Слишком коротко", "Too short"), labor: 0, maxGrade: 0, stone: 0, span: 0 };
  if (pieces < 1 || p.elev.length !== pieces + 1) return { ok: false, reason: tr("Нет данных о местности", "No terrain data"), labor: 0, maxGrade: 0, stone: 0, span: 0 };
  const pl = p.length / pieces;
  let labor = 0;
  let maxGrade = 0;
  let water = false;
  for (let i = 0; i < pieces; i++) {
    const land = p.land[i];
    if (land === "water") {
      water = true;
      labor += spec.labor * pl * WATER_MULT;
      continue;
    }
    const grade = Math.abs(p.elev[i + 1] - p.elev[i]) / pl;
    maxGrade = Math.max(maxGrade, grade);
    labor += spec.labor * pl * LAND_MULT[land] * (1 + grade / 0.08);
  }
  const stone = (spec.stone ?? 0) * p.length;
  const span = longestSpan(p);
  if ((water || p.ends?.includes("water")) && !spec.crossesWater) return { ok: false, reason: tr("Через воду нужен мост", "Crossing water needs a bridge"), labor, maxGrade, stone, span };
  // A bridge stands on both banks: its span is measured bank to bank, so it cannot end in the water and be carried on
  // by another one. Its deck runs straight between its ends (map/groundSeat.ts): that slope is its grade, not the banks'.
  if (spec.crossesWater && p.ends?.includes("water")) return { ok: false, reason: tr("Мост должен опираться на берега", "A bridge must rest on both banks"), labor, maxGrade, stone, span };
  if (spec.crossesWater) maxGrade = Math.abs(p.elev[pieces] - p.elev[0]) / p.length;
  const tooLong = spanReason(kind, span, spans);
  if (tooLong) return { ok: false, reason: tooLong, labor, maxGrade, stone, span };
  if (maxGrade > spec.maxGrade) {
    return { ok: false, reason: tr(`Слишком круто: ${Math.round(maxGrade * 100)} %`, `Too steep: ${Math.round(maxGrade * 100)}%`), labor, maxGrade, stone, span };
  }
  return { ok: true, labor, maxGrade, stone, span };
}

// ---------- construction ----------

const unfinished = (e: RoadEdge) => e.done < e.labor;

export function finishedRoadsChanged(before: RoadGraph, after: RoadGraph): boolean {
  if (before.edges === after.edges) return false;
  const missing = (from: RoadGraph, to: RoadGraph) => Object.values(from.edges).some((e) => {
    const other = to.edges[e.id];
    return !unfinished(e) && (!other || unfinished(other) || e.a !== other.a || e.b !== other.b);
  });
  return missing(before, after) || missing(after, before);
}

// Work is waiting on the edge: building it, or rebuilding it as a better kind.
export const needsWork = (e: RoadEdge): boolean => unfinished(e) || e.upgrade !== undefined;
// The person-hours still to spend on the edge.
export const workLeft = (e: RoadEdge): number => (unfinished(e) ? e.labor - e.done : e.upgrade ? Math.max(0, e.upgrade.labor - e.upgrade.done) : 0);
// The share of the work on the edge that is done (its building, or its rebuilding).
export const workShare = (e: RoadEdge): number => {
  const job = unfinished(e) || !e.upgrade ? e : e.upgrade;
  return job.labor > 0 ? Math.min(1, job.done / job.labor) : 1;
};

function reachedNodes(g: RoadGraph): Set<number> {
  const r = new Set<number>();
  for (const n of Object.values(g.nodes)) if (Math.hypot(n.x, n.y) <= ORIGIN_RADIUS) r.add(n.id);
  for (const e of Object.values(g.edges)) {
    if (!unfinished(e)) {
      r.add(e.a);
      r.add(e.b);
    }
  }
  return r;
}

// The stone the edge's next work still owes: its own while unbuilt, else its rebuilding's.
export const stoneOwed = (e: RoadEdge): number => (unfinished(e) ? e.stone : e.upgrade?.stone) ?? 0;
// An edge that still owes stone the stock cannot cover waits for it.
const lacksStone = (e: RoadEdge, stock: Pick<Stock, "stone"> | undefined): boolean => !!stock && stoneOwed(e) > stock.stone + EPS;

// The edges with work waiting a work party can reach, lowest id first, and whether any of them still owes stone.
// Kept per graph: a tick asks many times (the artel, demand, the panels).
const waitingEdges = makeIdentityCache((g: RoadGraph): { ids: readonly number[]; stone: boolean; reached: ReadonlySet<number> } => {
  const reached = reachedNodes(g);
  const ids: number[] = [];
  let stone = false;
  for (const e of Object.values(g.edges)) {
    if (!needsWork(e) || !(reached.has(e.a) || reached.has(e.b))) continue;
    ids.push(e.id);
    if (stoneOwed(e) > 0) stone = true;
  }
  return { ids: ids.sort((p, q) => p - q), stone, reached };
});

// Edges with work waiting (unbuilt, or being rebuilt) a work party can reach, lowest id first. With a `stock`, edges
// short of stone are left out.
export function workableEdges(g: RoadGraph, stock?: Pick<Stock, "stone">): readonly number[] {
  const w = waitingEdges(g);
  return stock && w.stone ? w.ids.filter((id) => !lacksStone(g.edges[id], stock)) : w.ids;
}

// Reachable unfinished edges that wait only for stone.
export function stoneWaiting(g: RoadGraph, stock: Pick<Stock, "stone">): Set<number> {
  const open = new Set(workableEdges(g, stock));
  return new Set(workableEdges(g).filter((id) => !open.has(id)));
}

// Unfinished edges no work party can ever reach: their part of the network touches neither the
// founding camp nor a finished road.
export function cutOffEdges(g: RoadGraph): Set<number> {
  const adj = new Map<number, number[]>();
  const link = (p: number, q: number) => {
    const l = adj.get(p);
    if (l) l.push(q);
    else adj.set(p, [q]);
  };
  for (const e of Object.values(g.edges)) {
    link(e.a, e.b);
    link(e.b, e.a);
  }
  const seen = reachedNodes(g);
  const stack = [...seen];
  while (stack.length > 0) {
    for (const m of adj.get(stack.pop()!) ?? []) {
      if (!seen.has(m)) {
        seen.add(m);
        stack.push(m);
      }
    }
  }
  const out = new Set<number>();
  for (const e of Object.values(g.edges)) if (unfinished(e) && !seen.has(e.a)) out.add(e.id);
  return out;
}

// Hands a road edge can use at once: about one per 10 m of it, 1..ROAD_CREW_MAX, so a short stretch never takes the whole artel.
export const ROAD_CREW_MAX = 12;
export const roadCrew = (e: Pick<RoadEdge, "length">): number => Math.min(ROAD_CREW_MAX, Math.max(1, Math.ceil(e.length / 10)));

// Spends person-hours on workable edges in order, each taking at most roadCrew hands' work (`handHours` is one hand's
// work in this tick; no limit by default); the hands left go on to the next edge.
// An edge takes the stone it owes from `stock` when work on it starts; edges short of stone wait and the hands go on to the next.
// Returns the graph, the stock and the person-hours no edge could use.
export function spendOnRoads(g: RoadGraph, personHours: number, stock?: Stock, handHours = Infinity, chargeStone?:(edge:RoadEdge,tonnes:number)=>boolean,access?:RoadGraph): { roads: RoadGraph; left: number; stock?: Stock } {
  if (personHours <= EPS) return { roads: g, left: personHours, stock };
  let edges = g.edges;
  let copied = false;
  let left = personHours;
  let st = stock;
  const used = new Map<number, number>(); // edge id -> person-hours it took in this call
  const room = (e: RoadEdge) => handHours * roadCrew(e) - (used.get(e.id) ?? 0);
  let waiting = waitingEdges(access??g);
  let cursor = 0;
  while (left > EPS) {
    const id = waiting.ids[cursor++];
    if (id === undefined) break;
    if (lacksStone(edges[id], st) || room(edges[id]) <= EPS) continue;
    const cost=stoneOwed(edges[id]);if(chargeStone&&cost>0&&!chargeStone(edges[id],cost))continue;
    if (!copied) {
      edges = { ...edges };
      copied = true;
    }
    let e = edges[id];
    const cap = room(e);
    if (!unfinished(e) && e.upgrade) {
      // rebuilding a built edge: the same, on its own job; when done the edge is the new kind
      let up = e.upgrade;
      if (up.stone !== undefined) {
        if (st) st = { ...st, stone: Math.max(0, st.stone - up.stone) };
        const { stone: _taken, ...rest } = up;
        up = rest;
      }
      const take = Math.min(left, cap, up.labor - up.done);
      if (up.done + take >= up.labor - EPS) {
        const { upgrade: _done, ...rest } = e;
        edges[e.id] = { ...rest, kind: up.kind, labor: e.labor + up.labor, done: e.labor + up.labor };
      } else edges[e.id] = { ...e, upgrade: { ...up, done: up.done + take } };
      used.set(e.id, (used.get(e.id) ?? 0) + take);
      left -= take;
      continue;
    }
    if (e.stone !== undefined) {
      if (st) st = { ...st, stone: Math.max(0, st.stone - e.stone) };
      const { stone: _taken, ...rest } = e;
      e = rest;
      edges[e.id] = e;
    }
    const take = Math.min(left, cap, e.labor - e.done);
    edges[e.id] = { ...e, done: e.done + take >= e.labor - EPS ? e.labor : e.done + take };
    used.set(e.id, (used.get(e.id) ?? 0) + take);
    left -= take;
    if (!unfinished(edges[e.id]) && left > EPS && (!waiting.reached.has(e.a) || !waiting.reached.has(e.b))) {
      // A completed edge can open earlier work that was out of reach.
      waiting = waitingEdges(access&&access!==g?{...access,edges:{...access.edges,...edges}}:{ ...g, edges });
      cursor = 0;
    }
  }
  return { roads: copied ? { ...g, edges } : g, left, stock: st };
}

export const advanceConstruction = (g: RoadGraph, personHours: number): RoadGraph => spendOnRoads(g, personHours).roads;
