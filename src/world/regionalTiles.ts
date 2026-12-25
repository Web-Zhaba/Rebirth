import type { VectorTile, VectorTileLayer } from "@mapbox/vector-tile";
import { makeFrame } from "./frame";
import { regionalSurveyCrossings } from "./regionalSurveyCrossings";
import { isBridgeableRiver } from "./regionalCrossing";
import { MAPPED_BRIDGE_MAX_M } from "../roadStandards";
export type { CrossProbe } from "./regionalCrossing";
import { lngLatToTile, metersPerPixel, locate, tileToLngLat } from "./mercator";
import { landAt, pointInRings } from "./landcover";
import { NATURE_MAXZOOM, WATERWAY_ZOOM, isNatureWater, localizedMapName } from "./nature";
import { getLandTile, loadVector } from "./tiles";

export type Point = [number, number];
export type PlaceClass = "city" | "town" | "village" | "hamlet";
export interface MapSettlement {
  name: [string, string];
  at: Point;
  kind: PlaceClass;
}
export interface MapRoad {
  from: Point;
  to: Point;
  bridge: boolean;
  level?:import("../roadStandards").RegionalRoadLevel; // observed inherited road class, translated to game tier
  // Bridge deck vertices are not ground-level junctions.
  bridgeInteriorFrom?: true;
  bridgeInteriorTo?: true;
  bridgeId?: string; // identity of one positively surveyed complete deck, not a save field
}
type Coord = Pick<Tile, "x" | "y">;
interface Tile { x: number; y: number; data: VectorTile }
type Origin = { lng: number; lat: number };

const PLACE_ZOOM = 10;
const ROAD_ZOOM = 12;
export const REGION_RADIUS_M = 65_000;
const PLACE_TILES = 25;
const ROAD_TILES = 128;
const CAP_TIME = 6_000;

// Visit nearest tiles first. At very high latitudes the tile budget, not the absolute radius, limits coverage.
function area(origin: Origin, z: number, limit: number): Coord[] {
  const center = lngLatToTile(origin.lng, origin.lat, z);
  const n = 2 ** z;
  const ring = Math.min(8, Math.ceil(REGION_RADIUS_M / (metersPerPixel(origin.lat, z) * 256)));
  const out: (Coord & { d: number })[] = [];
  for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
    const x = Math.floor(center.x) + dx, y = Math.floor(center.y) + dy;
    if (y < 0 || y >= n) continue;
    const d = Math.hypot(x + 0.5 - center.x, y + 0.5 - center.y);
    out.push({ x: ((x % n) + n) % n, y, d });
  }
  return out.sort((a, b) => a.d - b.d || a.x - b.x || a.y - b.y).slice(0, limit);
}

// A failed/absent tile is always unknown, not ocean and not dry. The survey runs after the game opens.
async function fetchTiles(z:number,pts:readonly Coord[],timeout=CAP_TIME):Promise<{tiles:Tile[];complete:boolean}>{
  let queue = 0, expired = false, fetched = 0;
  const data = new Array<Tile | undefined>(pts.length);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cutoff = new Promise<void>((resolve) => {
    timer = setTimeout(() => { expired = true; resolve(); }, timeout);
  });
  const lane = async () => {
    while (!expired && queue < pts.length) {
      const k = queue++;
      const p = pts[k];
      try {
        const vt = await loadVector(z, p.x, p.y);
        if (!expired) {
          if (vt && Object.keys(vt.layers).length) data[k] = { ...p, data: vt };
          fetched++;
        }
      } catch { /* no proof in this tile */ }
    }
  };
  try { await Promise.race([Promise.all(Array.from({ length: 8 }, lane)), cutoff]); }
  finally { clearTimeout(timer); }
  return { tiles: data.filter((t): t is Tile => !!t), complete: fetched === pts.length && data.some(Boolean) };
}

const tiles=(origin:Origin,z:number,limit:number)=>fetchTiles(z,area(origin,z,limit));
const DETAIL_ROAD_BUDGET=64, DETAIL_ROAD_TIME=3000;
export function detailedRoadTileCoords(frame:ReturnType<typeof makeFrame>,pairs:readonly [Point,Point][],budget=DETAIL_ROAD_BUDGET):Coord[]{
  const n=2**WATERWAY_ZOOM,all=new Map<string,Coord>();
  for(const [a,b] of pairs){
    if(Math.hypot(a[0]-b[0],a[1]-b[1])>24000)continue;
    const p=lngLatToTile(...frame.toLngLat(...a),WATERWAY_ZOOM),q=lngLatToTile(...frame.toLngLat(...b),WATERWAY_ZOOM);
    const count=Math.max(1,Math.ceil(Math.max(Math.abs(q.x-p.x),Math.abs(q.y-p.y))*2));
    if(count>budget*2)continue;
    const core:Coord[]=[],seen=new Set<string>();
    for(let i=0;i<=count;i++){
      const x=Math.floor(p.x+(q.x-p.x)*i/count),y=Math.floor(p.y+(q.y-p.y)*i/count),key=x+":"+y;
      if(!seen.has(key)){seen.add(key);core.push({x,y});}
    }
    const add=new Map<string,Coord>();
    for(const {x,y} of core)for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      const xx=((x+dx)%n+n)%n,yy=y+dy,key=xx+":"+yy;
      if(yy>=0&&yy<n&&!all.has(key))add.set(key,{x:xx,y:yy});
    }
    // Never spend the whole budget on a partial pair. Its missing corridor is not evidence.
    if(all.size+add.size>budget)continue;
    for(const [key,c] of add)all.set(key,c);
    if(all.size>=budget)break;
  }
  return [...all.values()];
}

const ROAD_CLASSES = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "minor", "service", "track", "path"]);
const PLACE_CLASSES = new Set(["city", "town", "village", "hamlet"]);
const core = ([x, y]: Point, size: number) => x >= 0 && x <= size && y >= 0 && y <= size;
const toGeo = (z: number, t: Tile, size: number, p: Point): Point => tileToLngLat(z, t.x + p[0] / size, t.y + p[1] / size);

// One feature may be present in adjacent tile buffers. Only take labels in the tile's own core.
function places(t: Tile): MapSettlement[] {
  const layer = t.data.layers.place;
  if (!layer) return [];
  const out: MapSettlement[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const kind = f.properties.class;
    if (f.type !== 1 || typeof kind !== "string" || !PLACE_CLASSES.has(kind)) continue;
    const ru = localizedMapName(f.properties, "ru")?.slice(0, 64);
    const en = localizedMapName(f.properties, "en")?.slice(0, 64);
    if (!ru || !en) continue;
    const pt = f.loadGeometry()[0]?.[0];
    const p: Point | undefined = pt && [pt.x, pt.y];
    if (!p || !core(p, layer.extent)) continue;
    out.push({ name: [ru, en], at: toGeo(PLACE_ZOOM, t, layer.extent, p), kind: kind as PlaceClass });
  }
  return out;
}

type Line = Point[];
interface Water { kind: string; rings: Line[]; flat: number[][]; box: [number, number, number, number] }
type RiverPart = [Point, Point];
interface Hydro { areas: Water[]; rivers: RiverPart[]; barriers?: RiverPart[] }
type Hit = { along: number; across: number; parallel?: true };

function crossing(a: Point, b: Point, c: Point, d: Point): Hit | null {
  if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
    Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) return null;
  const ax = b[0] - a[0], ay = b[1] - a[1], bx = d[0] - c[0], by = d[1] - c[1];
  const div = ax * by - ay * bx;
  const dx = c[0] - a[0], dy = c[1] - a[1];
  if (Math.abs(div) < 1e-9) {
    const len = ax * ax + ay * ay;
    if (len < 1e-9 || Math.abs(dx * ay - dy * ax) > 1e-9) return null;
    const v = (dx * ax + dy * ay) / len;
    const w = v + (bx * ax + by * ay) / len;
    const lo = Math.max(0, Math.min(v, w)), hi = Math.min(1, Math.max(v, w));
    return hi >= lo ? { along: (lo + hi) / 2, across: 0, parallel: true } : null;
  }
  const along = (dx * by - dy * bx) / div;
  const across = (dx * ay - dy * ax) / div;
  return along >= 0 && along <= 1 && across >= 0 && across <= 1 ? { along, across } : null;
}

function intersects(a: Point, b: Point, poly: Water): boolean {
  const [x0, y0, x1, y1] = poly.box;
  if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1) return false;
  if (pointInRings(...a, poly.flat) || pointInRings(...b, poly.flat)) return true;
  return poly.rings.some((r) => r.some((p, i) => crossing(a, b, p, r[(i + 1) % r.length])));
}

export function drySegment(a: Point, b: Point, hydro: Hydro): boolean {
  return !hydro.areas.some((poly) => intersects(a, b, poly)) && !hydro.rivers.some(([c, d]) => crossing(a, b, c, d)) && !(hydro.barriers??[]).some(([c,d])=>crossing(a,b,c,d));
}

// An OSM bridge is necessary but not sufficient. The full crossing has to end on both dry banks,
// cross a river in its interior, and not touch a lake/ocean/reservoir. Unknown patches stay disconnected.
export function riverBridge(line: Line, hydro: Hydro, metresPerUnit: number, maxLength=180): boolean {
  const start = line[0], end = line.at(-1)!;
  let length = 0, river = false;
  if (line.length < 2 || hydro.areas.some((p) => pointInRings(...start, p.flat) || pointInRings(...end, p.flat))) return false;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]) * metresPerUnit;
    if(hydro.barriers?.some(([c,d])=>crossing(a,b,c,d)))return false;
    for (const p of hydro.areas) {
      if (!intersects(a, b, p)) continue;
      if (p.kind !== "river") return false;
      const marks = [0, 1, ...p.rings.flatMap((r) => r.flatMap((q, j) => {
        const hit = crossing(a, b, q, r[(j + 1) % r.length]);
        return hit ? [hit.along] : [];
      }))].sort((x, y) => x - y);
      if (marks.some((x, j) => {
        if (!j || x <= marks[j - 1]) return false;
        const f = (x + marks[j - 1]) / 2;
        return pointInRings(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, p.flat);
      })) river = true;
    }
    for (const [c, d] of hydro.rivers) {
      const hit = crossing(a, b, c, d);
      if (hit && !hit.parallel && (i > 1 || hit.along > 0) && (i < line.length - 1 || hit.along < 1)) river = true;
    }
  }
  return river && length <= maxLength && length >= 4;
}

function geometry(layer: VectorTileLayer, i: number, extent: number): Line[] {
  const scale = extent / layer.extent;
  return layer.feature(i).loadGeometry().map((l) => l.map((p): Point => [p.x * scale, p.y * scale]));
}

function riverData(tile: Tile, extent: number): Hydro {
  const areas: Water[] = [], rivers: RiverPart[] = [], barriers: RiverPart[] = [];
  const water = tile.data.layers.water;
  if (water) for (let i = 0; i < water.length; i++) {
    const f = water.feature(i);
    if (f.type !== 3 || !isNatureWater(f.properties)) continue;
    const rings = geometry(water, i, extent);
    const box: Water["box"] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings) for (const [x, y] of ring) {
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    }
    areas.push({ kind: isBridgeableRiver(f.properties,true)?"river":"barrier", rings, flat: rings.map((p) => p.flat()), box });
  }
  const waterways = tile.data.layers.waterway;
  if (waterways) for (let i = 0; i < waterways.length; i++) {
    const f = waterways.feature(i);
    if(f.type!==2 || f.properties.brunnel==="tunnel" || f.properties.tunnel==="yes")continue;
    // Canals, ditches and watercourses of uncertain semantics are still barriers;
    // only positively identified rivers/streams can authorize a river bridge.
    const dest=isBridgeableRiver(f.properties,false)?rivers:barriers;
    for(const line of geometry(waterways,i,extent))for(let j=1;j<line.length;j++)dest.push([line[j-1],line[j]]);
  }
  return {areas,rivers,barriers};
}

// A tile's feature buffer cannot pass for a loaded neighboring tile.
function clip(a: Point, b: Point, size: number): [Point, Point] | undefined {
  let lo = 0, hi = 1;
  for (const k of [0, 1]) {
    const delta = b[k] - a[k];
    if (!delta) { if (a[k] < 0 || a[k] > size) return; continue; }
    const p = -a[k] / delta, q = (size - a[k]) / delta;
    lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q));
  }
  if (hi <= lo) return;
  const at = (t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return [at(lo), at(hi)];
}

const SCALE = 4096;
// Keep an actually measured source segment across its tile seam if the adjacent core
// is loaded and supplies positive land evidence. No line is drawn between unrelated
// endpoints, and an unloaded neighbor cannot be replaced by the feature buffer.
export function surveyedTilePieces(a:Point,b:Point,size:number,accept:(dx:number,dy:number,p:Point,q:Point)=>boolean){
  const out:{dx:number;dy:number;segment:[Point,Point]}[]=[];
  for(let dx=Math.max(-1,Math.floor(Math.min(a[0],b[0])/size));dx<=Math.min(1,Math.floor(Math.max(a[0],b[0])/size));dx++)
    for(let dy=Math.max(-1,Math.floor(Math.min(a[1],b[1])/size));dy<=Math.min(1,Math.floor(Math.max(a[1],b[1])/size));dy++){
      const segment=clip([a[0]-dx*size,a[1]-dy*size],[b[0]-dx*size,b[1]-dy*size],size);
      if(segment&&accept(dx,dy,...segment))out.push({dx,dy,segment});
    }
  return out;
}
// Real mapped routes keep their inherited hierarchy even when every independent village
// starts with a small population. Stone is the game's durable class, not an OSM material claim.
export function mappedRegionalLevel(p:Record<string,unknown>):import("../roadStandards").RegionalRoadLevel{
 const cls=String(p.class),surface=String(p.surface);
 if(["path","track"].includes(cls)||["unpaved","gravel","dirt","ground","earth","sand","grass","fine_gravel"].includes(surface))return "path";
 if(["motorway","trunk","primary","secondary"].includes(cls)||["paved","asphalt","concrete","paving_stones","sett","cobblestone"].includes(surface))return "stone";
 return "dirt";
}
export function mappedTransportUsable(p:Record<string,unknown>):boolean{
  return ROAD_CLASSES.has(String(p.class))&&p.brunnel!=="tunnel"&&p.tunnel!=="yes"&&
    p.subclass!=="ferry"&&p.subclass!=="construction"&&p.subclass!=="proposed"&&p.subclass!=="platform"&&
    !["no","private"].includes(String(p.access));
}
const coordKey=(x:number,y:number,z=ROAD_ZOOM)=>`${((x%2**z)+2**z)%2**z}:${y}`;
function roads(tile:Tile,hydros:ReadonlyMap<string,Hydro>,z=ROAD_ZOOM):MapRoad[]{
  const hydro=hydros.get(coordKey(tile.x,tile.y,z))!;
  const layer = tile.data.layers.transportation;
  if (!layer) return [];
  const out: MapRoad[] = [];
  const [, lat] = toGeo(z, tile, SCALE, [SCALE / 2, SCALE / 2]);
  const unit = metersPerPixel(lat, z) * 256 / SCALE;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if(f.type!==2||!mappedTransportUsable(f.properties))continue;
    const bridge = f.properties.brunnel === "bridge",level=mappedRegionalLevel(f.properties);
    for(const [lineIndex,line] of geometry(layer,i,SCALE).entries()){
      if (bridge && (!line.every((p) => core(p, SCALE)) || !riverBridge(line, hydro, unit, ["motorway","trunk","primary","secondary"].includes(String(f.properties.class))?MAPPED_BRIDGE_MAX_M:180))) continue;
      for(let j=1;j<line.length;j++){
        if(bridge){
          // The full tagged river deck was validated above; preserve its private interior nodes.
          out.push({from:toGeo(z,tile,SCALE,line[j-1]),to:toGeo(z,tile,SCALE,line[j]),bridge:true,level,bridgeId:`${z}:${tile.x}:${tile.y}:${i}:${lineIndex}`,
            ...(j>1&&{bridgeInteriorFrom:true as const}),...(j<line.length-1&&{bridgeInteriorTo:true as const})});
          continue;
        }
        for(const {dx,dy,segment} of surveyedTilePieces(line[j-1],line[j],SCALE,(dx,dy,a,b)=>{
          const h=hydros.get(coordKey(tile.x+dx,tile.y+dy,z));
          return !!h&&drySegment(a,b,h);
        })){
          const t={...tile,x:tile.x+dx,y:tile.y+dy};
          out.push({from:toGeo(z,t,SCALE,segment[0]),to:toGeo(z,t,SCALE,segment[1]),bridge:false,level});
        }
      }
    }
  }
  return out;
}

export async function knownSettlementLand(lng: number, lat: number): Promise<boolean> {
  const t = locate(lng, lat, NATURE_MAXZOOM);
  if (!(await getLandTile(t.x, t.y)).known) return false;
  const land = await landAt(lng, lat);
  return land !== "water" && land !== "ice";
}

export async function surveyMapRegion(origin: Origin) {
  const [named, transport] = await Promise.all([tiles(origin, PLACE_ZOOM, PLACE_TILES), tiles(origin, ROAD_ZOOM, ROAD_TILES)]);
  const frame = makeFrame(origin.lat, origin.lng);
  const hydros = new Map<string, Hydro>();
  for(const t of transport.tiles)hydros.set(coordKey(t.x,t.y),riverData(t,SCALE));
  const ways=transport.tiles.flatMap(t=>roads(t,hydros));
  const dry = (a: Point, b: Point): boolean => {
    const p = lngLatToTile(...frame.toLngLat(...a), ROAD_ZOOM);
    const q = lngLatToTile(...frame.toLngLat(...b), ROAD_ZOOM);
    const count = 2 ** ROAD_ZOOM;
    let checked = false;
    for (let x = Math.floor(Math.min(p.x, q.x)); x <= Math.floor(Math.max(p.x, q.x)); x++) {
      for (let y = Math.floor(Math.min(p.y, q.y)); y <= Math.floor(Math.max(p.y, q.y)); y++) {
        const leg = clip([(p.x - x) * SCALE, (p.y - y) * SCALE], [(q.x - x) * SCALE, (q.y - y) * SCALE], SCALE);
        if (!leg) continue;
        const h = hydros.get(`${((x % count) + count) % count}:${y}`);
        if (!h || !drySegment(...leg, h)) return false;
        checked = true;
      }
    }
    return checked;
  };
  const hydrology=regionalSurveyCrossings(frame,ROAD_ZOOM,transport.tiles);
  const refineRoads=async(pairs:readonly [Point,Point][]):Promise<MapRoad[]>=>{
    const coords=detailedRoadTileCoords(frame,pairs);
    if(!coords.length)return [];
    const detail=await fetchTiles(WATERWAY_ZOOM,coords,DETAIL_ROAD_TIME),h=new Map<string,Hydro>();
    for(const t of detail.tiles)h.set(coordKey(t.x,t.y,WATERWAY_ZOOM),riverData(t,SCALE));
    hydrology.includeFineTiles(detail.tiles);
    return detail.tiles.flatMap(t=>roads(t,h,WATERWAY_ZOOM));
  };
  const verifyExistingDecks=async(lines:readonly (readonly Point[])[]):Promise<boolean[]>=>{
    const rows=await hydrology.fineDeckShapes(lines);
    return Promise.all(lines.map(async(line,i)=>{
      const observed=rows[i];if(!observed)return false;
      const h:Hydro={areas:[],rivers:[],barriers:[]};
      for(const s of observed)if(s.polygon)h.areas.push({kind:s.river?"river":"barrier",rings:s.rings,flat:s.rings.map(r=>r.flat()),box:s.box});
      else for(const r of s.rings)for(let j=1;j<r.length;j++)(s.river?h.rivers:h.barriers!).push([r[j-1],r[j]]);
      if(!riverBridge([...line],h,1,MAPPED_BRIDGE_MAX_M))return false;
      try{
        const banks=await Promise.all([line[0],line.at(-1)!].map(p=>landAt(...frame.toLngLat(...p),true)));
        return banks.every(l=>l!=="water"&&l!=="ice"&&l!=="wetland");
      }catch{return false;}
    }));
  };
  return { places: named.tiles.flatMap(places), ways, dry, complete: named.complete && transport.complete,refineRoads,verifyExistingDecks,
    ...hydrology };
}
