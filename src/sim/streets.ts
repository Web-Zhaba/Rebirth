import { addChronicle } from "./chronicle";
import { centroid } from "./excavation";
import { FOUNDATION_LOT, foundationsTaken } from "./foundationLots";
import { makeIdentityCache } from "./memo";
import { say } from "./production";
import { distToEdge } from "./roads";
import type { FoundFoundation, FoundPlace, RoadGraph, SimState } from "./types";
import { L } from "../i18n";

// A street restored in full: its houses stand on their old foundations again and a
// road runs on its old line. It then gets its real name back: shown on the map with the town, and a chronicle line.

export const STREET = {
  reach: 25, // m from the line: a foundation this close belongs to the nearest such street
  road: 6, // m: a point of the old line this close to a built road is covered
  share: 0.8, // of the old line covered by built roads
  step: 10, // m between the points tested along the line
};

type Pt = [number, number];

// Distance from a point to a polyline set.
function distToLines(x: number, y: number, lines: readonly Pt[][]): number {
  let best = Infinity;
  for (const l of lines)
    for (let i = 1; i < l.length; i++) {
      const [ax, ay] = l[i - 1];
      const [bx, by] = l[i];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
  return best;
}

// The bounding box of a street's line: a point further from the box than `reach` is further than that from every
// segment of it, so the street is out of reach without measuring (the one build of the map is 120 × 40 streets).
interface LineBox {
  t: FoundPlace;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function lineBoxes(streets: readonly FoundPlace[]): LineBox[] {
  const out: LineBox[] = [];
  for (const t of streets) {
    if (!t.lines || t.lines.length === 0) continue;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const l of t.lines)
      for (const [x, y] of l) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    if (x0 <= x1) out.push({ t, x0, y0, x1, y1 });
  }
  return out;
}

// The foundations of a usable size that belong to each street, by street id: each to the nearest street within reach.
function buildStreetFoundations(streets: readonly FoundPlace[], foundations: readonly FoundFoundation[]): Map<string, FoundFoundation[]> {
  const out = new Map<string, FoundFoundation[]>();
  const lined = lineBoxes(streets);
  if (lined.length === 0) return out;
  for (const f of foundations) {
    if (f.area < FOUNDATION_LOT.minArea) continue;
    const [x, y] = centroid(f.ring);
    let best: FoundPlace | null = null;
    let bd = STREET.reach;
    for (const box of lined) {
      const dx = Math.max(box.x0 - x, 0, x - box.x1);
      const dy = Math.max(box.y0 - y, 0, y - box.y1);
      if (dx * dx + dy * dy > bd * bd) continue; // out of reach of the box, so of the line
      const d = distToLines(x, y, box.t.lines!);
      if (d <= bd) [best, bd] = [box.t, d];
    }
    if (!best) continue;
    const list = out.get(best.id);
    if (list) list.push(f);
    else out.set(best.id, [f]);
  }
  return out;
}

// Every outline's street, by the identity of the two lists it is made from: a panel asks it once per foundation it
// shows, and the answer only changes when the finds do (copy-on-write). Share the map, never change it.
const byStreets = makeIdentityCache((streets: readonly FoundPlace[]) =>
  makeIdentityCache((foundations: readonly FoundFoundation[]) => buildStreetFoundations(streets, foundations)),
);

export function streetFoundations(streets: readonly FoundPlace[], foundations: readonly FoundFoundation[]): Map<string, FoundFoundation[]> {
  return byStreets(streets)(foundations);
}

function components(){
  const p=new Map<number,number>();
  const root=(id:number):number=>{let n=id;while(p.has(n)&&p.get(n)!==n)n=p.get(n)!;p.set(id,n);return n;};
  return {root,join:(a:number,b:number)=>{p.set(root(b),root(a));}};
}
// Source geometry changes only when the street is discovered further, not when
// its paving progresses. Index endpoints in the same 24m cells and use the
// same 5mm source T seam as historicalRoads, never the road coverage radius.
const sourceGroups=makeIdentityCache((lines:readonly Pt[][])=>{
  const source=components(),vertices=new Map<string,number>(),ends=new Map<string,{p:Pt;line:number}[]>(),cell=24,seam=.005;
  const bucket=(x:number,y:number)=>`${Math.floor(x/cell)},${Math.floor(y/cell)}`;
  lines.forEach((l,i)=>{
    for(const [x,y] of l){const key=`${Math.round(x*1000)},${Math.round(y*1000)}`,old=vertices.get(key);if(old!==undefined)source.join(old,i);else vertices.set(key,i);}
    if(l.length<2)return;
    for(const p of [l[0],l[l.length-1]]){const k=bucket(...p),list=ends.get(k),e={p,line:i};if(list)list.push(e);else ends.set(k,[e]);}
  });
  lines.forEach((l,i)=>{
    for(let j=1;j<l.length;j++){
      const a=l[j-1],b=l[j],dx=b[0]-a[0],dy=b[1]-a[1],l2=dx*dx+dy*dy;if(!l2)continue;
      const x0=Math.floor((Math.min(a[0],b[0])-seam)/cell),x1=Math.floor((Math.max(a[0],b[0])+seam)/cell),y0=Math.floor((Math.min(a[1],b[1])-seam)/cell),y1=Math.floor((Math.max(a[1],b[1])+seam)/cell);
      if((x1-x0+1)*(y1-y0+1)>4096)continue;
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++)for(const e of ends.get(`${x},${y}`)??[]){
        if(e.line===i||source.root(e.line)===source.root(i))continue;
        const t=((e.p[0]-a[0])*dx+(e.p[1]-a[1])*dy)/l2;
        if(t>1e-6&&t<1-1e-6&&Math.hypot(e.p[0]-a[0]-dx*t,e.p[1]-a[1]-dy*t)<=seam)source.join(i,e.line);
      }
    }
  });
  return lines.map((_,i)=>source.root(i));
});
// The award still needs 80% of the revealed street and its houses. But length,
// not number of dense OSM vertices, determines that share. Perpendicular
// crossings or separate road components are not a restored through road.
const builtStreets=makeIdentityCache((roads:RoadGraph)=>{
  const conn=components(),built=Object.values(roads.edges).filter(e=>e.done>=e.labor);
  for(const e of built)conn.join(e.a,e.b);
  return built.flatMap(e=>{
    const a=roads.nodes[e.a],b=roads.nodes[e.b];if(!a||!b)return [];
    const len=Math.hypot(b.x-a.x,b.y-a.y);if(!len)return [];
    return [{e,component:conn.root(e.a),dx:(b.x-a.x)/len,dy:(b.y-a.y)/len,x0:Math.min(a.x,b.x)-STREET.road,x1:Math.max(a.x,b.x)+STREET.road,y0:Math.min(a.y,b.y)-STREET.road,y1:Math.max(a.y,b.y)+STREET.road}];
  });
});
function buildCovered(lines: readonly Pt[][], roads: RoadGraph): number {
  const built=builtStreets(roads);if(!built.length)return 0;
  const groups=sourceGroups(lines);
  const shares=new Map<number,Map<number,number>>();
  let metres=0;
  for(let n=0;n<lines.length;n++){
    const l=lines[n],group=groups[n];
    let hit=shares.get(group);if(!hit)shares.set(group,hit=new Map());
    for(let i=1;i<l.length;i++){
      const [ax,ay]=l[i-1],[bx,by]=l[i],dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy);if(!len)continue;
      metres+=len;
      const k=Math.max(1,Math.ceil(len/STREET.step)),weight=len/k;
      for(let j=0;j<k;j++){
        const s=(j+.5)/k,x=ax+dx*s,y=ay+dy*s;
        let best: number|undefined,near=STREET.road+1e-8;
        for(const e of built){
          if(x<e.x0||x>e.x1||y<e.y0||y>e.y1||Math.abs((dx*e.dx+dy*e.dy)/len)<.75)continue;
          const d=distToEdge(roads,e.e,x,y);if(d<near){near=d;best=e.component;}
        }
        if(best!==undefined)hit.set(best,(hit.get(best)??0)+weight);
      }
    }
  }
  let covered=0;for(const m of shares.values())covered+=Math.max(0,...m.values());
  return metres>0?Math.min(1,covered/metres):0;
}

// The same by the line and the roads it was measured against: the towns panel asks it for every street it lists.
const byLines = makeIdentityCache((roads: RoadGraph) =>
  makeIdentityCache((lines: readonly Pt[][]) => buildCovered(lines, roads)),
);

export function lineCovered(lines: readonly Pt[][], roads: RoadGraph): number {
  return byLines(roads)(lines);
}

// How far each street is from being restored in full.
export interface StreetProgress {
  houses: number; // its foundations
  built: number; // of them carrying a finished building
  road: number; // share of the old line under built roads
}

export function streetProgress(s: Pick<SimState, "finds" | "buildings" | "roads">, t: FoundPlace, own?: FoundFoundation[]): StreetProgress {
  const fs = own ?? streetFoundations(s.finds.streets, s.finds.foundations).get(t.id) ?? [];
  const on = foundationsTaken(s.buildings).built; // one walk of the buildings, kept with the record
  let built = 0;
  for (const f of fs) if (on.has(f.id)) built++;
  return { houses: fs.length, built, road: t.lines ? lineCovered(t.lines, s.roads) : 0 };
}

export const isComplete = (p: StreetProgress): boolean => p.houses > 0 && p.built === p.houses && p.road >= STREET.share;

// Streets that have just been restored in full get their name back (daily). It stays, whatever is demolished later.
export function restoreStreets(s: SimState): SimState {
  const open = s.finds.streets.filter((t) => t.lines && t.restored === undefined);
  if (open.length === 0) return s;
  const own = streetFoundations(s.finds.streets, s.finds.foundations);
  let streets = s.finds.streets;
  let cur = s;
  for (const t of open) {
    if (!isComplete(streetProgress(s, t, own.get(t.id) ?? []))) continue;
    if (streets === s.finds.streets) streets = streets.slice();
    streets[streets.indexOf(t)] = { ...t, restored: s.gameMinutes };
    const text = L(`Улице вернули имя: ${t.name} — её дома и дорога снова на прежних местах`, `A street has its name back: ${t.name} — its houses and road stand where they stood`);
    const at = t.lines![0][0];
    cur = { ...cur, events: say(cur.events, cur.gameMinutes, "heritage", text, [at[0], at[1]]), chronicle: addChronicle(cur.chronicle, cur.gameMinutes, `street:${t.id}`, text) };
  }
  return streets === s.finds.streets ? s : { ...cur, finds: { ...cur.finds, streets } };
}
