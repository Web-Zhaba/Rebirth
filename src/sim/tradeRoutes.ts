import { makeFrame } from "../world/frame";
import { BUILDINGS, MIN_DURABILITY } from "./buildings";
import { makeIdentityCache } from "./memo";
import { lotFront } from "./people";
import type { SimState } from "./types";
import { regionalHaul, type Reach } from "./regionalHaul";
import type { Region } from "./region";
import { buildNet, nodePath, snapToRoad, spotTree, walkMetres, walkTo } from "./walkNet";

export interface LandTradeRoute {
  mode: "land";
  market: number;
  metres: number;
  haulMetres?: number; // grade-adjusted effort; metres stays the physical distance
}

const MARKET_REACH = 12;
const GATE_REACH = 4;
const netOf = makeIdentityCache(buildNet);
// Reuse surveyed geometry when only stocks or staff change.
const haulCache = new WeakMap<NonNullable<Region["links"]>, WeakMap<ReturnType<typeof buildNet>, { key: string; plan: ReturnType<typeof regionalHaul> }>>();
function haul(region: Region, frame: ReturnType<typeof makeFrame>, net: ReturnType<typeof buildNet>) {
  if (!region.links?.length) return null;
  let cache = haulCache.get(region.links);
  if (!cache) { cache = new WeakMap(); haulCache.set(region.links,cache); }
  const key = region.homeTerminal + ":" + region.homeAccess + ":" + region.origin + ":" + region.neighbors.map(n=>[n.id,n.lng,n.lat].join(",")).join(";");
  const cached = cache.get(net);
  if (cached?.key === key) return cached.plan;
  const plan = regionalHaul(region.links,region.neighbors,frame,net,region.homeTerminal,region.homeAccess);
  cache.set(net,{key,plan});return plan;
}

const activeMarkets = (s: Pick<SimState, "buildings">) => Object.values(s.buildings).filter((b) =>
  b.state === "active" && (b.durability ?? 100) >= MIN_DURABILITY && BUILDINGS[b.template]?.trades);

// Both ends of a village exchange must connect a specific functioning market to its surveyed town gate.
export function marketGateRoutes(s: Pick<SimState, "roads" | "buildings">): LandTradeRoute[] {
  const net = netOf(s.roads), gate = snapToRoad(net, 0, 0);
  if (!gate || gate.off > GATE_REACH) return [];
  const tree = spotTree(net, gate, Infinity);
  return activeMarkets(s).flatMap(b => {
    const door = snapToRoad(net, ...lotFront(b));
    if (!door || door.off > MARKET_REACH) return [];
    const metres = walkMetres(tree, gate, door);
    return Number.isFinite(metres) ? [{mode: "land" as const, market: b.id, metres}] : [];
  }).sort((a,b) => a.metres-b.metres || a.market-b.market);
}

const emptyNet:ReturnType<typeof buildNet> = {adj:new Map(),edges:[]};
const noLocalRoads = {dist:new Map<number,number>(),prev:new Map<number,number>()};
const zeroReach = {metres:0, haulMetres:0};

// Seed only the surveyed origin terminal. The shared router validates geometry, bridge seams and road grade.
export function neighborReach(region:Region,roads?:SimState["roads"]): (from:string) => ReadonlyMap<string,Reach> {
  const frame = region.origin && makeFrame(region.origin[1],region.origin[0]);
  const plan = frame && haul(region,frame,roads?netOf(roads):emptyNet);
  return from => plan?.(noLocalRoads,0,new Map([[from,zeroReach]])) ?? new Map();
}

export function landTradeRoutes(s: Pick<SimState, "region" | "roads" | "buildings">): ReadonlyMap<string, LandTradeRoute[]> {
  const out = new Map<string, LandTradeRoute[]>();
  if (!s.region?.origin || !s.region.neighbors.length) return out;
  const markets = activeMarkets(s);
  if (!markets.length) return out;
  const net = netOf(s.roads);
  if (!net.edges.length) return out;
  const [lng, lat] = s.region.origin;
  const frame = makeFrame(lat, lng);
  const gates = s.region.neighbors.flatMap((n) => {
    const spot = snapToRoad(net, ...frame.toLocal(n.lng, n.lat));
    return spot && spot.off <= GATE_REACH ? [{ id: n.id, spot }] : [];
  });
  const network = haul(s.region, frame, net);
  if (!gates.length && !network) return out;
  for (const b of markets) {
    const start = snapToRoad(net, ...lotFront(b));
    if (!start || start.off > MARKET_REACH) continue;
    const tree = spotTree(net, start, Infinity);
    const direct = new Map<string,Reach>();
    for (const { id, spot } of gates) {
      const metres = walkMetres(tree, start, spot);
      if (!Number.isFinite(metres)) continue;
      direct.set(id,{metres,haulMetres:metres});
    }
    for(const [id, reach] of network?.(tree,start.off,direct) ?? direct){
      if(id===s.region.homeTerminal)continue;
      const routes = out.get(id) ?? [];
      routes.push({ mode: "land", market: b.id, ...reach });
      out.set(id, routes);
    }
  }
  for (const routes of out.values()) routes.sort((a, b) => (a.haulMetres ?? a.metres) - (b.haulMetres ?? b.metres) || a.market - b.market);
  return out;
}

type XY=[number,number];
// Trace only the selected shipment. Prices continue to request distances only, with no route arrays per pair.
export function shipmentPath(region:Region, from:string,to:string, home:Pick<SimState,"roads"|"buildings">|undefined,
    fromMarket:number,toMarket:number,oldPath?:XY[],permit?:(a:XY,b:XY,full?:boolean)=>boolean):XY[]|undefined {
  if(!region.origin)return;
  const frame=makeFrame(region.origin[1],region.origin[0]), town=(id:string)=>region.neighbors.find(n=>n.id===id);
  const tracedNet=(roads:SimState["roads"],project:(p:XY)=>XY)=>{
    if(!permit)return netOf(roads);
    const edges:typeof roads.edges={};
    for(const e of Object.values(roads.edges)){
      const a=roads.nodes[e.a],b=roads.nodes[e.b];
      if(e.done>=e.labor&&permit(project([a.x,a.y]),project([b.x,b.y])))edges[e.id]=e;
    }
    return buildNet({...roads,edges});
  };
  const target=town(to); if(!target)return;
  const feeder=(n:NonNullable<typeof target>,market:number)=>{
    const gate=frame.toLocal(n.lng,n.lat);
    if(!n.local) return market===0?[gate]:undefined;
    const b=n.local.buildings[market],f=makeFrame(n.lat,n.lng);
    const end=oldPath && (n.id===from?oldPath[0]:oldPath.at(-1)!);
    const door=b?lotFront(b):end?f.toLocal(...frame.toLngLat(...end)):undefined; if(!door)return;
    const net=tracedNet(n.local.roads,p=>frame.toLocal(...f.toLngLat(...p))), a=snapToRoad(net,...door),z=snapToRoad(net,0,0);
    if(!a||!z||a.off>MARKET_REACH||z.off>GATE_REACH)return;
    const walk=walkTo(spotTree(net,a,Infinity),a,z,Infinity);if(!walk)return;
    const nodes=n.local.roads.nodes;
    return [door,a.at,...walk.nodes.map(id=>[nodes[id].x,nodes[id].y] as XY),z.at,[0,0] as XY].map(p=>frame.toLocal(...f.toLngLat(...p)));
  };
  const last=feeder(target,toMarket); if(!last)return;
  let points:XY[]|undefined;
  if(from==="$home" && home){
    const b=home.buildings[fromMarket],door=b?lotFront(b):oldPath?.[0];if(!door)return;
    const net=tracedNet(home.roads,p=>p),a=snapToRoad(net,...door);
    if(!a||a.off>MARKET_REACH)return;
    const tree=spotTree(net,a,Infinity),nodeXY=(i:number):XY=>[home.roads.nodes[i].x,home.roads.nodes[i].y];
    const direct=new Map<string,Reach>();
    for(const n of region.neighbors){
      const xy=frame.toLocal(n.lng,n.lat), q=snapToRoad(net,...xy);if(!q||q.off>GATE_REACH)continue;
      const w=walkTo(tree,a,q,Infinity);if(w)direct.set(n.id,{metres:w.metres,haulMetres:w.metres,path:[door,a.at,...w.nodes.map(nodeXY),q.at,xy]});
    }
    const result=haul(region,frame,net)?.(tree,a.off,direct,{target:to,permit,prefix:id=>[door,a.at,...(nodePath(tree,id)??[]).map(nodeXY)]})??direct;
    points=result.get(to)?.path;
  } else {
    const source=town(from);if(!source)return;
    const first=feeder(source,fromMarket);if(!first)return;
    const through=home?tracedNet(home.roads,p=>p):emptyNet;
    const route=haul(region,frame,through)?.(noLocalRoads,0,new Map([[from,zeroReach]]),{target:to,permit,prefix:()=>[]}).get(to)?.path;
    if(route)points=[...first,...route];
  }
  if(!points)return;
  const out:XY[]=[];
  for(const p of [...points,...last.reverse()]){
    const prev=out.at(-1);if(!prev||Math.hypot(p[0]-prev[0],p[1]-prev[1])>1e-5)out.push(p);
  }
  return out.length>=2 && out.length<=16384 ? out : undefined;
}
