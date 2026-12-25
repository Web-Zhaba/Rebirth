import { BASE_SPAN } from "../sim/roads";
import { mappedRegionalBridgeKind,MAPPED_BRIDGE_MAX_M } from "../roadStandards";
import type { Region } from "../sim/region";
import { distToSegment } from "../world/landcover";
import type { Frame } from "../world/frame";

type Pt = [number, number];
type Direction = { id: string; name: [string, string]; dx: number; dy: number };
export type Waypost = { key: string; at: Pt; shoulders: Pt[]; arrows: Direction[]; junction: boolean; detail?: "bench" | "cairn" };
type Vertex = { p: Pt; adj: Map<Vertex, Arm>; town?: boolean };
type Arm = { to: Vertex; bridge: boolean; id: string; metres: number };
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pointKey = ([x,y]: Pt) => Math.round(x*1000) + ":" + Math.round(y*1000);
const cell = ([x,y]: Pt) => Math.floor(x/100) + ":" + Math.floor(y/100);

// Consume only complete named links. A crossing without a shared survey vertex is not a junction.
export type RoadPiece = { key: string; kind: "path"|"dirt"|"stone"|"footbridge"|"bridge"|"stonebridge"; line: Pt[]; bridge: boolean };
const rank = {path:0,dirt:1,stone:2,footbridge:0,bridge:1,stonebridge:2};
export function planRoadside(region: Region, frame: Frame, homeName?:string) {
  const tiles = new Map<string, Set<RoadPiece>>(), unique = new Map<string,RoadPiece>();
  function addRoad(kind:RoadPiece["kind"],line:Pt[],bridge=false) {
    const ids=line.map(pointKey), seq=ids.join(";"), rev=ids.reverse().join(";"), key=(seq<rev?seq:rev)+(bridge?"b":"");
    const has=unique.get(key);
    if(has){ if(rank[kind]>rank[has.kind])has.kind=kind; return; }
    const p={key,line,kind,bridge};unique.set(key,p);
    const insert=(pt:Pt)=>{const k=cell(pt);let set=tiles.get(k);if(!set)tiles.set(k,set=new Set());set.add(p);};
    insert(line[0]);for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i],n=Math.max(1,Math.ceil(dist(a,b)/64));
      for(let j=1;j<=n;j++)insert(j===n?b:[a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n]);
    }
  }
  const towns = new Map<string,{id:string;name:[string,string];lng:number;lat:number}>(region.neighbors.map(n => [n.id, n]));
  // The player is not in the neighbor roster. The surveyed entrance, not the
  // camp centre, is the physical endpoint of pre-existing regional roads.
  const access=region.homeAccess??region.origin;
  if(region.homeTerminal&&!towns.has(region.homeTerminal)&&access&&access.every(Number.isFinite)){
    const [lng,lat]=access;towns.set(region.homeTerminal,{id:region.homeTerminal,lng,lat,name:homeName?[homeName,homeName]:["Ваше поселение","Your settlement"]});
  }
  const vertices = new Map<string, Vertex>();
  const index = new Map<string, [Pt,Pt][]>();
  const node = (p: Pt, deck?:string) => {
    const key = deck?deck+":"+pointKey(p):pointKey(p);
    let v = vertices.get(key);
    if (!v) { v = {p, adj: new Map()}; vertices.set(key,v); }
    return v;
  };
  function register(a: Vertex, b: Vertex, bridge: boolean, id: string, metres: number) {
    const arm = a.adj.get(b);
    if (!arm) a.adj.set(b,{to:b, bridge, id, metres});
    else {
      arm.bridge ||= bridge;
      if (metres < arm.metres || metres === arm.metres && id < arm.id) Object.assign(arm,{id,metres});
    }
  }
  for(const link of region.links ?? []) {
    const from = towns.get(link.from), to = towns.get(link.to);
    if (!from || !to || from.id===to.id) continue;
    const points: Pt[] = [], wet: boolean[] = [], along: number[] = [0];
    let valid = true;
    for (const section of link.sections) {
      const ps = section.points.map(p=>frame.toLocal(...p));
      if (ps.length<2 || ps.some(([x,y])=>!Number.isFinite(x+y)) ||
          points.length && dist(points.at(-1)!,ps[0])>.1) { valid=false; break; }
      if (!points.length) points.push(ps[0]);
      for (const p of ps.slice(1)) {
        const d=dist(points.at(-1)!,p);
        if(d<.002) continue;
        points.push(p); wet.push(section.bridge); along.push(along.at(-1)!+d);
      }
    }
    if (!valid || points.length<2) continue;
    const start=points[0], end=points.at(-1)!, f=frame.toLocal(from.lng,from.lat), t=frame.toLocal(to.lng,to.lat);
    const forward=dist(start,f)<=4 && dist(end,t)<=4;
    if (!forward && !(dist(start,t)<=4 && dist(end,f)<=4)) continue;
    node(start).town=node(end).town=true;
    // Keep an entire verified river span as one model; never add a ramp at an interior vertex.
    const generated=link.source==="generated";
    // V5 worker geometry stores only certified complete regional runs; unlike
    // old legacy map hints, a positively observed existing river deck may be
    // rendered as a whole. Never use a mapped deck as new build permission.
    if(generated||region.worldScenes)for(let i=0;i<link.sections.length;i++){
      const s=link.sections[i];if(!s.bridge)continue;
      const ps=s.points.map(p=>frame.toLocal(...p));
      while(link.sections[i+1]?.bridge)ps.push(...link.sections[++i].points.slice(1).map(p=>frame.toLocal(...p)));
      const len=ps.slice(1).reduce((sum,p,j)=>sum+dist(p,ps[j]),0);
      const kind=generated?(link.level==="path"?"footbridge":link.level==="stone"?"stonebridge":"bridge"):mappedRegionalBridgeKind(link.level,len);
      if(len>=4-1e-6&&len<=(generated?(BASE_SPAN[kind]??0)+20.10:MAPPED_BRIDGE_MAX_M)+1e-6)addRoad(kind,ps,true);
    }
    const length=along.at(-1)!;
    // Shared dry vertices form junctions; an intermediate point on a bridge
    // is private to that complete deck, even if a ground route crosses below.
    const deckAt=new Map<number,string>();
    for(let i=0;i<wet.length;i++)if(wet[i]){
      const first=i;while(wet[i+1])i++;
      const seq=points.slice(first,i+2).map(pointKey),forward=seq.join(";"),reverse=[...seq].reverse().join(";");
      const key="deck:"+(forward<reverse?forward:reverse);
      for(let j=first+1;j<=i;j++)deckAt.set(j,key);
    }
    for(let i=1;i<points.length;i++){
      const a=node(points[i-1],deckAt.get(i-1)), b=node(points[i],deckAt.get(i)); if(a===b) continue;
      if(!wet[i-1]){
        // Canonical orientation means both directions split even a 10km edge at identical stations.
        const [p,q]=pointKey(a.p)<pointKey(b.p)?[a.p,b.p]:[b.p,a.p];
        const n=Math.max(1,Math.ceil(dist(p,q)/64));
        let prev=p;
        for(let k=1;k<=n;k++){const next:Pt=k===n?q:[p[0]+(q[0]-p[0])*k/n,p[1]+(q[1]-p[1])*k/n];addRoad(link.level,[prev,next]);prev=next;}
      }
      if(!a.adj.has(b)){
        let prev=""; const n=Math.max(1,Math.ceil(dist(a.p,b.p)/60));
        for(let k=0;k<=n;k++){
          const key=cell([a.p[0]+(b.p[0]-a.p[0])*k/n,a.p[1]+(b.p[1]-a.p[1])*k/n]);
          if(key===prev)continue; prev=key;
          let parts=index.get(key); if(!parts)index.set(key,parts=[]); parts.push([a.p,b.p]);
        }
      }
      register(a,b,wet[i-1],forward?to.id:from.id,length-along[i-1]);
      register(b,a,wet[i-1],forward?from.id:to.id,along[i]);
    }
  }
  const arms = (a:Vertex,b:Vertex) => {
    const r=a.adj.get(b)!, d=dist(a.p,b.p);
    return {id:r.id, name:towns.get(r.id)!.name, dx:(b.p[0]-a.p[0])/d, dy:(b.p[1]-a.p[1])/d};
  };
  const out: Waypost[]=[];
  const place=(at:Pt, dirs:Direction[], junction:boolean, detail:Waypost["detail"])=>{
    const ids=new Set<string>();
    const arrows=dirs.filter(a=>!ids.has(a.id) && ids.add(a.id)).slice(0,4);
    if(arrows.length<2)return false;
    const angle=Math.atan2(arrows[0].dy,arrows[0].dx)+Math.PI/2;
    const nearby:[Pt,Pt][]=[];
    for(const x of [-100,0,100])for(const y of [-100,0,100])
      nearby.push(...index.get(cell([at[0]+x,at[1]+y]))??[]);
    const shoulders:{p:Pt;clear:number}[]=[];
    for(let i=0;i<(junction?12:2);i++){
      const q=angle+i*Math.PI*2/(junction?12:2), r=junction?10:7;
      const p:Pt=[at[0]+r*Math.cos(q),at[1]+r*Math.sin(q)];
      const clear=nearby.reduce((m,[a,b])=>Math.min(m,distToSegment(...p,...a,...b)),r);
      // Entire 2.4m board and nearby rest remain clear of even the broad dirt track.
      if(clear>=6.3) shoulders.push({p,clear});
    }
    if(!shoulders.length)return false;
    out.push({key:pointKey(at),at,arrows,junction,detail,shoulders:shoulders.sort((a,b)=>Math.round((b.clear-a.clear)*1000)).map(s=>s.p)});return true;
  };
  const split=(v:Vertex)=>v.town || v.adj.size!==2;
  const ends=[...vertices.values()].filter(split).sort((a,b)=>a.p[0]-b.p[0] || a.p[1]-b.p[1]);
  // Once per physical corridor, not once for every settlement pair sharing its road.
  const used=new Set<Arm>();
  for(const start of ends) {
    const exits=[...start.adj.values()].sort((a,b)=>a.id.localeCompare(b.id) || a.to.p[0]-b.to.p[0]);
    if(exits.length>=3 && !exits.some(a=>a.bridge))
      place(start.p, exits.map(a=>arms(start,a.to)),true,"bench");
    for(const first of exits) {
      if(used.has(first))continue;
      let a=start, e=first, walked=0;
      const corridor:{a:Vertex;b:Vertex;end:number;length:number;bridge:boolean}[]=[];
      while(!used.has(e)){
        const b=e.to, back=b.adj.get(a)!, length=dist(a.p,b.p);
        used.add(e);used.add(back);walked+=length;
        corridor.push({a,b,end:walked,length,bridge:e.bridge||back.bridge});
        if(split(b))break; a=b;e=[...b.adj.values()].find(c=>c!==back)!;
      }
      let i=0;
      for(let next=1750,seq=0;next<walked-40;next+=1750,seq++){
        while(i<corridor.length-1 && corridor[i].end<next-120)i++;
        // Landfalls, not the bridge deck: moving a station at most 120m keeps successive intervals 1.51–1.99 km.
        for(const offset of [0,20,-20,40,-40,60,-60,80,-80,100,-100,120,-120]){
          const target=next+offset;if(target>=walked-40)continue;
          let j=i;while(j<corridor.length-1 && corridor[j].end<target)j++;
          const leg=corridor[j];if(leg.bridge ||
              corridor[j-1]?.bridge && target-(leg.end-leg.length)<8 ||
              corridor[j+1]?.bridge && leg.end-target<8)continue;
          const {a,b,length}=leg, t=1-(leg.end-target)/length;
          if(place([a.p[0]+(b.p[0]-a.p[0])*t,a.p[1]+(b.p[1]-a.p[1])*t],[arms(a,b),arms(b,a)],false,seq%3===0?"cairn":seq%3===2?"bench":undefined))break;
        }
      }
    }
  }

  return {posts:out, nearbyRoads(x:number,y:number,r:number) {
    const selected=new Set<RoadPiece>();
    // Every verified span, including long inherited river decks, is indexed along its full length.
    const extra=r+180;
    for(let i=Math.floor((x-extra)/100);i<=Math.floor((x+extra)/100);i++)
      for(let j=Math.floor((y-extra)/100);j<=Math.floor((y+extra)/100);j++)
        for(const p of tiles.get(i+":"+j)??[])selected.add(p);
    return [...selected].map(p=>({p,d:Math.min(...p.line.slice(1).map((b,i)=>distToSegment(x,y,...p.line[i],...b)))}))
      .filter(s=>s.d<=r).sort((a,b)=>a.d-b.d).slice(0,200).map(s=>s.p);
  }};
}

// Owned roads may be split into many shorter edges. Remove only the collinear overlap; an ordinary
// crossing must not erase the regional route. Ranges are metres along this render piece.
export function uncoveredRoad(a:Pt,b:Pt,local:readonly [Pt,Pt][]):[Pt,Pt][] {
  const d=dist(a,b);if(d<.02)return [];
  const ux=(b[0]-a[0])/d,uy=(b[1]-a[1])/d, intervals:[number,number][]=[];
  for(const [p,q] of local){
    const len=dist(p,q);if(len<.02 || Math.abs((q[0]-p[0])*ux+(q[1]-p[1])*uy)<.99*len)continue;
    const lateral=(p:Pt)=>Math.abs((p[0]-a[0])*uy-(p[1]-a[1])*ux);
    if(Math.max(lateral(p),lateral(q))>1.3)continue;
    const along=(p:Pt)=>(p[0]-a[0])*ux+(p[1]-a[1])*uy;
    const x=along(p),y=along(q),lo=Math.max(0,Math.min(x,y)),hi=Math.min(d,Math.max(x,y));
    if(hi>lo+.02)intervals.push([lo,hi]);
  }
  if(!intervals.length)return [[a,b]];
  const pt=(s:number):Pt=>[a[0]+s*ux,a[1]+s*uy];
  const out:[Pt,Pt][]=[];let end=0;
  for(const [lo,hi] of intervals.sort((p,q)=>p[0]-q[0])){
    if(lo>end+.02)out.push([pt(end),pt(lo)]);
    end=Math.max(end,hi);
  }
  if(end<d-.02)out.push([pt(end),b]);
  return out;
}
