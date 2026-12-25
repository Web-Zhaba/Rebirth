import type {Frame} from "../../world/frame";
import {makeFrame} from "../../world/frame";
import {regionalBridgeKind,mappedRegionalBridgeKind,MAPPED_BRIDGE_MAX_M,type BridgeKind} from "../../roadStandards";
import type {Region} from "../../sim/region";
import type {RoadGraph} from "../../sim/types";
import {ROAD_LIFT} from "../../map/groundSeat";
import type {ModelItem} from "../../map/modelItems";
type P=[number,number];
interface Deck {line:P[];kind:BridgeKind|null;x0:number;y0:number;x1:number;y1:number;len:number}
const bridge=(k:string):k is BridgeKind=>k==="footbridge"||k==="bridge"||k==="stonebridge";
function deck(line:P[],kind:Deck["kind"]):Deck{
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,len=0;
  for(let i=0;i<line.length;i++){const [x,y]=line[i];x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);if(i)len+=Math.hypot(x-line[i-1][0],y-line[i-1][1]);}
  return {line,kind,x0,y0,x1,y1,len};
}
// Height on the same ramp/sag profiles as map/roadModels, seated between the dry banks.
export function deckLift(kind:BridgeKind,s:number,len:number){
  const u=Math.max(0,Math.min(1,Math.min(s,len-s)/(kind==="footbridge"?1.5:Math.min(kind==="bridge"?6:8,len*.3))));
  return u*u*(3-2*u)*(kind==="footbridge"?1.1-.55*Math.sin(Math.PI*s/len):kind==="bridge"?1.8:3.2);
}
export class CaravanSurface {
  private networks=new WeakMap<NonNullable<Region["links"]>,Deck[]>();
  private homes=new WeakMap<readonly ModelItem[],Deck[]>();
  private towns=new WeakMap<RoadGraph,Deck[]>();
  height(p:P,f:Frame,region:Region,local:readonly ModelItem[],terrain:(p:P)=>number|null){
    let h: number|null|undefined;
    const find=(decks:Deck[])=>{
      for(const d of decks){
        if(p[0]<d.x0-1.6||p[0]>d.x1+1.6||p[1]<d.y0-1.6||p[1]>d.y1+1.6)continue;
        let s=0,best=1.61,along=0;
        for(let i=1;i<d.line.length;i++){
          const a=d.line[i-1],b=d.line[i],dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy);if(!l)continue;
          const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(l*l))),gap=Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
          if(gap<best){best=gap;along=s+t*l;}s+=l;
        }
        if(best>=1.61||!d.len)continue;
        if(!d.kind){h=null;return;} // a mapped-only crossing has no physical deck in this scene.
        const a=terrain(d.line[0]),b=terrain(d.line[d.line.length-1]);
        h=a===null||b===null?null:a+(b-a)*along/d.len+deckLift(d.kind,along,d.len)+ROAD_LIFT;return;
      }
    };
    let home=this.homes.get(local);
    if(!home){home=local.flatMap(it=>it.style==="road"&&bridge(it.kind)?[deck(it.ring,it.kind)]:[]);this.homes.set(local,home);}
    find(home);
    if(h===undefined)for(const n of region.neighbors){
      const graph=n.scene?.roads;if(!graph)continue;
      const center=f.toLocal(n.lng,n.lat);if(Math.hypot(center[0]-p[0],center[1]-p[1])>2500)continue;
      let spans=this.towns.get(graph);
      if(!spans){const nf=makeFrame(n.lat,n.lng);spans=[];
        for(const e of Object.values(graph.edges)){const a=graph.nodes[e.a],b=graph.nodes[e.b];
          if(a&&b&&e.done>=e.labor&&bridge(e.kind))spans.push(deck([a,b].map(q=>f.toLocal(...nf.toLngLat(q.x,q.y))),e.kind));
        }this.towns.set(graph,spans);}
      find(spans);if(h!==undefined)break;
    }
    const links=region.links;
    if(h===undefined&&links){
      let spans=this.networks.get(links);
      if(!spans){
       spans=[];
       for(const l of links)for(let i=0;i<l.sections.length;i++){
         const s=l.sections[i];if(!s.bridge||s.points.length<2)continue;
         const line=s.points.map(q=>f.toLocal(...q));
         while(l.sections[i+1]?.bridge)line.push(...l.sections[++i].points.slice(1).map(q=>f.toLocal(...q)));
         const span=deck(line,l.source==="generated"?regionalBridgeKind(l.level):null);
         if(l.source!=="generated"&&region.worldScenes&&span.len>=4-1e-6&&span.len<=MAPPED_BRIDGE_MAX_M+1e-6)span.kind=mappedRegionalBridgeKind(l.level,span.len);
         spans.push(span);
       }
       this.networks.set(links,spans);
      }
      find(spans);
    }
    if(h!==undefined)return h;
    const g=terrain(p);return g===null?null:g+ROAD_LIFT;
  }
}