import {makeFrame} from "../world/frame";
import {regionalNetwork} from "./regionalHaul";
import {roadNet} from "./roadNetCache";
import type {RoadGraph,SimState} from "./types";
import {MinHeap,MAX_COMMUTE,WALK_SPEED} from "./walkNet";

type Town=Pick<SimState,"roads"|"region">;
type Cached={links:NonNullable<Town["region"]>["links"];key:string;roads:RoadGraph};
const cache=new WeakMap<RoadGraph,Cached>();
const geometry=new WeakMap<RoadGraph["nodes"],Cached&{stamp:string;owned:RoadGraph}>();
// Derived WALK graph, never a buildable/upgradeable zone or save record. Only foreign
// sections within walking range of a completed owned feeder can be used by residents.
export function navigationRoads(town:Town):RoadGraph{
 const {roads,region}=town;if(!region?.links?.length||!region.origin)return roads;
 const key=[region.origin,region.homeTerminal,region.homeAccess,region.removedLinks?.join(";"),region.neighbors.map(n=>[n.id,n.lng,n.lat].join(":")).join("|")].join("/");
 const old=cache.get(roads);if(old&&old.links===region.links&&old.key===key)return old.roads;
 const stamp=[roads.nextId,...Object.values(roads.edges).map(e=>[e.id,e.a,e.b,e.kind,e.done>=e.labor].join(":"))].join("|");
 const previous=geometry.get(roads.nodes);
 if(previous&&previous.links===region.links&&previous.key===key&&previous.stamp===stamp){
  const value=previous.roads===previous.owned?roads:{...previous.roads,edges:{...previous.roads.edges,...roads.edges}};
  cache.set(roads,{links:region.links,key,roads:value});return value;
 }
 const remember=(value:RoadGraph)=>{
  const entry={links:region.links,key,roads:value};
  cache.set(roads,entry);geometry.set(roads.nodes,{...entry,stamp,owned:roads});return value;
 };
 const net=roadNet(roads);if(!net.edges.length)return remember(roads);
 const f=makeFrame(region.origin[1],region.origin[0]),network=regionalNetwork(region.links,region.neighbors,f,net,region.homeTerminal,region.homeAccess,Object.values(roads.nodes),region.removedLinks);
 const {adjacency,localNodes,positions,physicalEdges,joinedLocal,finishedLocal}=network;
 const seeds=[...joinedLocal].filter(id=>finishedLocal.has(id));
 if(!seeds.length)return remember(roads);
 const limit=MAX_COMMUTE*WALK_SPEED+500,dist=new Float64Array(positions.length).fill(Infinity),heap=new MinHeap();
 for(const id of seeds){const n=localNodes.get(id)!;dist[n]=0;heap.push(0,n);}
 while(heap.size){
  const [m,n]=heap.pop();if(m>dist[n])continue;
  for(const e of adjacency[n]){
   if(e.terminal)continue;const d=m+e.len;if(d<dist[e.to]&&d<=limit){dist[e.to]=d;heap.push(d,e.to);}
  }
 }
 const nodes={...roads.nodes},edges={...roads.edges},ids=new Map([...localNodes].map(([id,n])=>[n,id]));
 let nextId=roads.nextId;
 const idOf=(n:number)=>{
  let id=ids.get(n);if(id===undefined){id=nextId++;ids.set(n,id);const [x,y]=positions[n];nodes[id]={id,x,y};}return id;
 };
 const physical=physicalEdges.filter(e=>e.kind&&!e.terminal&&e.localId===undefined&&(dist[e.u]<=limit||dist[e.v]<=limit));
 // Coincident connector vertices share the actual owned node, not an extra phantom walkway.
 for(const e of physical)if(e.len<1e-6){
   const a=ids.get(e.u),b=ids.get(e.v);
   if(a!==undefined&&b===undefined)ids.set(e.v,a);
   else if(b!==undefined&&a===undefined)ids.set(e.u,b);
 }
 const unique=new Set<string>();
 for(const e of physical){
  const a=idOf(e.u),b=idOf(e.v);if(a===b)continue;
  const k=[Math.min(a,b),Math.max(a,b),e.kind].join(":");if(unique.has(k))continue;unique.add(k);
  const id=nextId++;edges[id]={id,a,b,kind:e.kind!,length:Math.max(1e-8,e.len),labor:0,done:0};
 }
 const value={nodes,edges,nextId};
 return remember(value);
}
