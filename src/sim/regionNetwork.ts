import { makeFrame } from "../world/frame";
import type { MapRoad, MapSettlement, Point } from "../world/regionalTiles";
import { REGION_RADIUS_M } from "../world/regionalTiles";
import { SPECIALTIES, startNeighborEconomy } from "./neighborEconomy";
import type { Neighbor, RegionalLink, RegionOrigin } from "./region";
import { nodePath, treeFrom, type Net } from "./walkNet";

const LIMIT = 10;
const ROAD_GATE_M = 350;
const EXACT_M = 1e-6;
const GRID = 40;
const POINTS_PER_SECTION = 300;
const between = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const normalLon = (lng: number) => ((lng + 540) % 360) - 180;
const POP = { city: 400, town: 220, village: 86, hamlet: 36 };
const PRIORITY_M = { city: 26_000, town: 22_000, village: 0, hamlet: -5_000 };
const PLACE_GAP_M = 7_000;
const locId = (p: MapSettlement) => {
  let h = 2166136261;
  const text = p.at.map((v) => v.toFixed(4)).join(",");
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `map-${(h >>> 0).toString(36)}`;
};

export async function selectPlaces(origin: RegionOrigin, places: MapSettlement[], old: readonly Neighbor[], isDry: (lng: number, lat: number) => Promise<boolean>): Promise<Neighbor[]> {
  const frame = makeFrame(origin.lat, origin.lng);
  const out = [...old];
  const seen = new Set(out.map((n) => n.id));
  const spots = out.map((n) => frame.toLocal(n.lng, n.lat));
  const pool = places.filter((p) => Math.abs(p.at[1]) < 85).map((p) => {
    const xy = frame.toLocal(...p.at);
    return { p, xy, metres: Math.hypot(...xy), id: locId(p) };
  }).filter(({ metres }) => metres >= 4_000 && metres <= REGION_RADIUS_M);
  pool.sort((a, b) => (a.metres - PRIORITY_M[a.p.kind]) - (b.metres - PRIORITY_M[b.p.kind]) || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1));
  const candidates: typeof pool = [];
  for (const choice of pool) {
    if (candidates.length >= LIMIT * 2) break;
    if (seen.has(choice.id) || spots.some((q) => between(q, choice.xy) < PLACE_GAP_M) ||
        candidates.some((q) => between(q.xy, choice.xy) < 3_000)) continue;
    seen.add(choice.id);
    candidates.push(choice);
  }
  const usable = await Promise.all(candidates.map(({ p }) => isDry(...p.at).catch(() => false)));
  for (const [{ p, xy, id }, ok] of candidates.map((c, i) => [c, usable[i]] as const)) {
    if (out.length >= LIMIT) break;
    if (!ok || spots.some((q) => between(q, xy) < PLACE_GAP_M)) continue;
    const [lng, lat] = p.at;
    const n: Neighbor = { id, lng: normalLon(lng), lat, name: p.name, population: POP[p.kind], form: p.kind === "city" || p.kind === "town" ? "republic" : "monarchy", mapped: true };
    n.economy = startNeighborEconomy(n, SPECIALTIES[out.length % SPECIALTIES.length]);
    spots.push(xy);
    out.push(n);
  }
  return out;
}

export function regionalLevel(a: number, b: number): RegionalLink["level"] {
  const development = Math.min(a,b), hub = Math.max(a,b);
  return development >= 200 ? "stone" : hub >= 200 || development >= 100 ? "dirt" : "path";
}

// Candidate-only metadata, in local metres. Strip it after certifying the terminal attachments;
// never serialize these preliminary links in place of established roads.
export type MappedCandidate = RegionalLink & { pendingGround?: [Point, Point][]; pendingDecks?: Point[][] };

export function buildRegionLinks(origin: RegionOrigin, neighbors: readonly Neighbor[], ways: readonly MapRoad[], dry: (a: Point, b: Point) => boolean): MappedCandidate[] {
  const frame = makeFrame(origin.lat, origin.lng);
  const net: Net = { adj: new Map(), edges: [] };
  const points: Point[] = [];
  const coords = new Map<string, number>();
  const bridges = new Set<string>();
  const grades=new Map<string,RegionalLink["level"]>();
  const rank={path:0,dirt:1,stone:2};
  const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
  const parent: number[] = [];
  const ground: [number, number][] = [];
  const node = (at: Point, privateBridge?: string, projection?: number): number => {
    // Only numerical noise is snapped. Even a sub-metre gap is an invented attachment,
    // and must go through the same terrain and water checks as larger repairs.
    const key = `${privateBridge ? "bridge:"+privateBridge+":" : projection!==undefined ? "projection:"+projection+":" : ""}${Math.round(at[0] * 1e6)}:${Math.round(at[1] * 1e6)}`;
    const found = coords.get(key);
    if (found !== undefined) return found;
    const id = points.push(at) - 1;
    coords.set(key, id);
    parent[id] = id;
    return id;
  };
  const root = (i: number): number => {
    while (i !== parent[i]) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const edge = (a: number, b: number,level?:RegionalLink["level"]): void => {
    if (a === b) return;
    const key=edgeKey(a,b),old=grades.get(key);
    if(level&&(!old||rank[level]>rank[old]))grades.set(key,level);
    const aa = net.adj.get(a) ?? [];
    if (aa.some(([id]) => id === b)) return;
    const distance = between(points[a], points[b]);
    const bb = net.adj.get(b) ?? [];
    aa.push([b, distance]); bb.push([a, distance]);
    net.adj.set(a, aa); net.adj.set(b, bb);
    parent[root(b)] = root(a);
  };
  const privateBridgeNodes = new Set<number>();
  for (const w of ways) {
    const a = node(frame.toLocal(...w.from),w.bridgeInteriorFrom?(w.bridgeId??"legacy"):undefined),
      b = node(frame.toLocal(...w.to),w.bridgeInteriorTo?(w.bridgeId??"legacy"):undefined);
    if (a === b) continue;
    if (w.bridge) {
      bridges.add(edgeKey(a, b));
      if(w.bridgeInteriorFrom)privateBridgeNodes.add(a);
      if(w.bridgeInteriorTo)privateBridgeNodes.add(b);
    } else if (!(net.adj.get(a) ?? []).some(([id]) => id === b)) ground.push([a, b]);
    edge(a,b,w.level);
  }
  const grid = new Map<string, Set<number>>();
  const cell = (p: Point) => `${Math.floor(p[0] / GRID)}:${Math.floor(p[1] / GRID)}`;
  for (const [id, [a, b]] of ground.entries()) {
    const p = points[a], q = points[b], count = Math.max(1, Math.ceil(between(p, q) / (GRID / 2)));
    for (let i = 0; i <= count; i++) {
      const key = cell([p[0] + (q[0] - p[0]) * i / count, p[1] + (q[1] - p[1]) * i / count]);
      const edges = grid.get(key) ?? new Set();
      edges.add(id);
      grid.set(key, edges);
    }
  }
  const nearby = (at: Point, limit: number) => {
    const found = new Set<number>();
    for (let x = Math.floor((at[0] - limit) / GRID) - 1; x <= Math.floor((at[0] + limit) / GRID) + 1; x++)
      for (let y = Math.floor((at[1] - limit) / GRID) - 1; y <= Math.floor((at[1] + limit) / GRID) + 1; y++)
        for (const g of grid.get(`${x}:${y}`) ?? []) found.add(g);
    return [...found].flatMap((i) => {
      const [a, b] = ground[i], p = points[a], q = points[b];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const t = Math.max(0, Math.min(1, ((at[0] - p[0]) * dx + (at[1] - p[1]) * dy) / (dx * dx + dy * dy)));
      const foot: Point = t === 0 ? p : t === 1 ? q : [p[0] + t * dx, p[1] + t * dy], d = between(at, foot);
      return d <= limit ? [{ i, a, b, t, foot, d }] : [];
    }).sort((a, b) => a.d - b.d);
  };
  // Multiple projections on the same road must be traversable in their real order.
  // Connecting each one only to the original endpoints forces a backtracking detour.
  const cuts = new Map<number, { t: number; id: number }[]>();
  const detach = (a: number, b: number) => {
    net.adj.set(a, net.adj.get(a)!.filter(([id]) => id !== b));
    net.adj.set(b, net.adj.get(b)!.filter(([id]) => id !== a));
  };
  type Projection = ReturnType<typeof nearby>[number];
  const project = (on: Projection, pin?:number):number => {
    if(on.t===0)return on.a;
    if(on.t===1)return on.b;
    const row = cuts.get(on.i) ?? [{t: 0, id: on.a}, {t: 1, id: on.b}];
    const existing=row.find(c=>between(points[c.id],on.foot)<=EXACT_M);
    if(existing)return existing.id;
    const to=pin??node(on.foot,undefined,on.i);
    const index=row.findIndex(c=>c.t>on.t);
    const before=row[index-1].id,after=row[index].id;
    const level=grades.get(edgeKey(before,after));
    detach(before,after);
    edge(before,to,level);edge(to,after,level);
    row.splice(index,0,{t:on.t,id:to});
    cuts.set(on.i,row);
    return to;
  };
  // Only an exact source T (or exact shared vertex) is an existing road junction.
  // Near but separate road ends are NOT repaired into a 'mapped' route, even on dry land.
  // No projection onto the interior of a bridge is possible; only its genuine bank vertices join.
  const originalNodes=points.length;
  for(let i=0;i<originalNodes;i++){
    if(privateBridgeNodes.has(i)||net.adj.get(i)?.length!==1)continue;
    const on=nearby(points[i],EXACT_M).find(p=>root(p.a)!==root(i));
    if(on)edge(i,project(on,i));
  }

  type Terminal={n:Neighbor;at:Point;node:number;d:number;component:number};
  const groups=new Map<number,Terminal[]>();
  for(const n of neighbors){
    const at=frame.toLocal(n.lng,n.lat),accesses=new Map<number,Projection>();
    // Independent founded communities can lie in a field, rather than at an OSM label.
    // The precise longer gate spur is still separately certified for dry ground and grade.
    for(const on of nearby(at,n.id.startsWith("community.")?1200:ROAD_GATE_M)){
      const component=root(on.a);
      if(accesses.has(component)||on.d>EXACT_M&&!dry(at,on.foot))continue;
      accesses.set(component,on);
    }
    for(const on of accesses.values()){
      const node=project(on),component=root(node),group=groups.get(component)??[];
      group.push({n,at,node,d:on.d,component});groups.set(component,group);
    }
  }
  // An entrance is only a final spur, never an intermediate route edge. Assign each settlement
  // to a single mapped component; favor components serving the most as-yet unassigned places.
  const chosen=new Map<string,Terminal>();
  const components=[...groups.entries()];
  while(components.length){
    const ranked=components.map(([id,list],i)=>({id,i,places:list.filter(t=>!chosen.has(t.n.id))}))
      .filter(c=>c.places.length>=2)
      .sort((a,b)=>b.places.length-a.places.length||
        a.places.reduce((d,t)=>d+t.d,0)-b.places.reduce((d,t)=>d+t.d,0)||a.id-b.id);
    const best=ranked[0];
    if(!best)break;
    components.splice(best.i,1);
    for(const t of best.places)chosen.set(t.n.id,t);
  }
  const terminals=neighbors.flatMap(n=>chosen.has(n.id)?[chosen.get(n.id)!]:[]);
  const out: MappedCandidate[] = [];
  const roots: typeof terminals = [];
  for (const target of terminals) {
    // Connect to the nearest already surveyed road settlement; leave disconnected components separate.
    const tree = treeFrom(net, [[target.node, 0]], 2 * REGION_RADIUS_M);
    const closest = roots.filter(r=>r.component===target.component&&tree.dist.has(r.node))
      .sort((a,b)=>tree.dist.get(a.node)!+a.d-tree.dist.get(b.node)!-b.d)[0];
    if (closest) {
      const path = nodePath(tree, closest.node);
      if (path && (path.length>1||target.d>EXACT_M||closest.d>EXACT_M)) {
        const runs: { bridge: boolean; xy: Point[] }[] = [];
        const pendingGround: [Point,Point][] = [];
        const append=(a:Point,b:Point,bridge=false)=>{
          if(between(a,b)<=EXACT_M)return;
          const last=runs.at(-1);
          if(!last||last.bridge!==bridge||last.xy.length>=POINTS_PER_SECTION)runs.push({bridge,xy:[a,b]});
          else last.xy.push(b);
        };
        if(target.d>EXACT_M){
          pendingGround.push([target.at,points[target.node]]);append(target.at,points[target.node]);
        }
        const lengths={path:0,dirt:0,stone:0};
        for(let i=1;i<path.length;i++){
          const a=path[i-1],b=path[i],key=edgeKey(a,b),grade=grades.get(key);
          if(grade)lengths[grade]+=between(points[a],points[b]);
          append(points[a],points[b],bridges.has(key));
        }
        const measured=lengths.path+lengths.dirt+lengths.stone;
        const level=measured>0?(lengths.stone>=measured/2?"stone":lengths.stone+lengths.dirt>=measured/2?"dirt":"path"):regionalLevel(target.n.population,closest.n.population);
        if(closest.d>EXACT_M){
          pendingGround.push([points[closest.node],closest.at]);append(points[closest.node],closest.at);
        }
        // Coarse major river decks can be longer than the conservative
        // 180m legacy limit only after independent fine water/bank proof.
        const pendingDecks:Point[][]=[];
        for(let i=0;i<runs.length;i++)if(runs[i].bridge){
          const line=[...runs[i].xy];while(runs[i+1]?.bridge)line.push(...runs[++i].xy.slice(1));
          const span=line.slice(1).reduce((a,p,j)=>a+between(p,line[j]),0);
          if(span>180)pendingDecks.push(line);
        }
        const geo = (p: Point): Point => {
          const [lng, lat] = frame.toLngLat(...p);
          return [normalLon(lng), lat];
        };
        out.push({
          from: target.n.id, to: closest.n.id, level,
          // OSM vertices and bridge banks are authoritative. Only generated roads are rounded.
          sections: runs.map(({ bridge, xy }) => ({ bridge, points: xy.map(geo) })),
          ...(pendingGround.length && {pendingGround}),
          ...(pendingDecks.length && {pendingDecks}),
        });
      }
    }
    roots.push(target);
  }
  return out;
}

// Candidate entrance is the actual OSM point, not the settlement label reached by its new spur.
export const sameMappedEntrance=(a:Point,b:Point)=>between(a,b)<1e-5;
export function mappedEntrance(frame:ReturnType<typeof makeFrame>,l:MappedCandidate,from:boolean):Point{
  const gate=frame.toLocal(...(from?l.sections[0].points[0]:l.sections.at(-1)!.points.at(-1)!));
  for(const [a,b] of l.pendingGround??[]){
    if(sameMappedEntrance(a,gate))return b;
    if(sameMappedEntrance(b,gate))return a;
  }
  return gate;
}

function routeComponents(links:readonly MappedCandidate[]){
  const groups:{ids:Set<string>;links:MappedCandidate[]}[]=[];
  for(const l of links){
    const same=groups.filter(g=>g.ids.has(l.from)||g.ids.has(l.to));
    const ids=new Set([l.from,l.to]),joined=[l];
    for(const g of same){
      for(const id of g.ids)ids.add(id);
      joined.push(...g.links);
      groups.splice(groups.indexOf(g),1);
    }
    groups.push({ids,links:joined});
  }
  return groups;
}

// Independent zoom levels may only share a terminal when the actual mapped entrance
// is identical. If they disagree, select a whole richer component rather than making the
// label (and its two new spurs) a fictional junction.
export function chooseMappedAlternatives(origin:RegionOrigin,coarse:MappedCandidate[],fine:MappedCandidate[]):MappedCandidate[]{
  const frame=makeFrame(origin.lat,origin.lng),out=[...coarse];
  const accesses=(links:readonly MappedCandidate[])=>{
    const a=new Map<string,Point>();
    for(const l of links){a.set(l.from,mappedEntrance(frame,l,true));a.set(l.to,mappedEntrance(frame,l,false));}
    return a;
  };
  for(const detail of routeComponents(fine)){
    const knownAccess=accesses(out),detailAccess=accesses(detail.links);
    const conflict=new Set([...detail.ids].filter(id=>{
      const a=knownAccess.get(id),b=detailAccess.get(id);
      return !!a&&!!b&&!sameMappedEntrance(a,b);
    }));
    let add=detail.links;
    if(conflict.size){
      const replace=routeComponents(out).filter(g=>[...g.ids].some(id=>conflict.has(id)));
      const size=replace.reduce((n,g)=>n+g.ids.size,0);
      if(detail.ids.size>size && detail.links.every(l=>!l.pendingGround&&!l.pendingDecks)){
        const remove=new Set(replace.flatMap(g=>g.links));
        for(let i=out.length-1;i>=0;i--)if(remove.has(out[i]))out.splice(i,1);
      }else add=add.filter(l=>!conflict.has(l.from)&&!conflict.has(l.to));
    }
    // No duplicate connections and no unnecessary cycles in the candidate forest.
    for(const l of add)if(!routeComponents(out).some(g=>g.ids.has(l.from)&&g.ids.has(l.to)))out.push(l);
  }
  return out;
}

type RoadSurvey={
  ways:MapRoad[];dry:(a:Point,b:Point)=>boolean;complete:boolean;
  refineRoads?:(pairs:readonly [Point,Point][])=>Promise<MapRoad[]>;
};

// Target different coarse components even if z12 returned zero transport features or
// all settlements have an existing road in disconnected groups. The high-zoom corridor method itself caps tiles and fetching.
export async function surveyMappedCandidates(origin:RegionOrigin,neighbors:readonly Neighbor[],map:RoadSurvey){
  const frame=makeFrame(origin.lat,origin.lng),coarse=buildRegionLinks(origin,neighbors,map.ways,map.dry);
  const started=Date.now(),component=new Map<string,number>();
  routeComponents(coarse).forEach((g,i)=>{for(const id of g.ids)component.set(id,i);});
  const sites=neighbors.map(n=>({id:n.id,at:frame.toLocal(n.lng,n.lat)}));
  const pairs=sites.flatMap((a,i)=>sites.slice(i+1).flatMap(b=>{
    if(component.has(a.id)&&component.get(a.id)===component.get(b.id))return [];
    return [{pair:[a.at,b.at] as [Point,Point],d:between(a.at,b.at)}];
  })).filter(p=>p.d<=24000).sort((a,b)=>a.d-b.d).slice(0,6).map(p=>p.pair);
  const ways=map.complete&&pairs.length&&map.refineRoads?await map.refineRoads(pairs).catch(()=>[]):[];
  const detailed=ways.length&&ways.length<=120000&&Date.now()-started<4500?buildRegionLinks(origin,neighbors,ways,map.dry):[];
  const mapped=detailed.length?chooseMappedAlternatives(origin,coarse,detailed):coarse;
  const retry=(allow:(a:Point,b:Point)=>boolean)=>{
    const dry=(a:Point,b:Point)=>allow(a,b)&&map.dry(a,b);
    const first=buildRegionLinks(origin,neighbors,map.ways,dry);
    return detailed.length?chooseMappedAlternatives(origin,first,buildRegionLinks(origin,neighbors,ways,dry)):first;
  };
  return {mapped,retry,budgetMs:6000-(Date.now()-started)};
}
