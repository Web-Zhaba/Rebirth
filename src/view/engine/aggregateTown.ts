import { BUILDINGS } from "../../sim/buildings";
import { ROAD_KINDS } from "../../sim/roads";
import type { WorldSceneMarker } from "../../sim/region";
import { aggregateHousing } from "../../buildings/neighborStrategy";
import { cultureRole } from "../../buildings/cultureRole";
import { resolveStyle, type StyleSite } from "../../sim/cultureCatalog";
import type { XY } from "../../map/modelGeometry";
import type { ModelItem } from "../../map/modelItems";
import type { RoadKind } from "../../sim/types";

export const AGGREGATE_MAX_HOMES=1600, AGGREGATE_MAX_RADIUS=1800;
const STEP=76;
type Ground=(x:number,y:number)=>number|null; // null for unavailable or wet ground
const hash=(id:string)=>[...id].reduce((h,c)=>Math.imul(h^c.charCodeAt(0),16777619)>>>0,2166136261);
const key=(p:XY)=>p.join(":");
const directions:XY[]=[[1,0],[0,1],[-1,0],[0,-1]];
const d=(a:XY,b:XY)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const point=(a:XY,b:XY,t:number):XY=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
export interface AggregateLayout {items:ModelItem[];homes:number;residentsRepresented:number;roadSegments:number;radius:number}
/** The simulation retains one aggregate ledger and a real population. This is
 * its deterministic visual morphology, not a local roster or a trade route.
 * Every visible road is attached to one centre and surveyed against the same
 * terrain/water currently drawn. Every house occupies one street frontage.
 * Missing terrain/steep ground leaves a hole, not a fictional bridge. */
export function aggregateTownLayout(n:WorldSceneMarker,site:StyleSite,ground:Ground):AggregateLayout{
 const items:ModelItem[]=[],result:AggregateLayout={items,homes:0,residentsRepresented:0,roadSegments:0,radius:0};
 if(n.mode!=="aggregate"||!n.population)return result;
 const seed=hash(n.id),angle=(seed%360)*Math.PI/180,co=Math.cos(angle),si=Math.sin(angle);
 const rotate=(x:number,y:number):XY=>[x*co-y*si,x*si+y*co];
 // Linked bends, not randomly translated endpoints. A whole district shares
 // one gently warped street grid; lots follow their own segment orientation.
 const at=([u,v]:XY):XY=>rotate(
  u*STEP+10*Math.sin(u*.85)+16*Math.sin(v*.52+seed%9),
  v*STEP+12*Math.sin(v*.67)+12*Math.sin(u*.71));
 const shift=at([0,0]);const loc=(p:XY):XY=>{const a=at(p);return [a[0]-shift[0],a[1]-shift[1]];};
 const streetKind=(a:XY,b:XY):RoadKind=>n.eraId>=3&&(a[0]===0&&b[0]===0||a[1]===0&&b[1]===0||Math.max(Math.hypot(...a),Math.hypot(...b))<2.2)?"stone":n.eraId>=2?"dirt":"path";
 const cached=new Map<string,number|null>();
 const sample=(p:XY):number|null=>{const k=p.map(v=>v.toFixed(2)).join(":");if(!cached.has(k))cached.set(k,ground(...p));return cached.get(k)!;};
 const roadSafe=(a:XY,b:XY,kind:RoadKind)=>{
  const halfRoad=ROAD_KINDS[kind].width/2;
  const length=d(a,b),ux=(b[0]-a[0])/length,uy=(b[1]-a[1])/length,pieces=Math.ceil(length/5);
  let prev:number|null=null;
  for(let i=0;i<=pieces;i++){
   const p=point(a,b,i/pieces),h=sample(p);
   if(h===null||sample([p[0]-uy*halfRoad,p[1]+ux*halfRoad])===null||sample([p[0]+uy*halfRoad,p[1]-ux*halfRoad])===null||
     prev!==null&&Math.abs(h-prev)>length/pieces*ROAD_KINDS[kind].maxGrade)return false;
   prev=h;
  }
  return true;
 };
 const {residence,small,occupancy,services:service,serviceEvery}=aggregateHousing(n.eraId);
 const complete=()=>result.homes>=AGGREGATE_MAX_HOMES||result.residentsRepresented>=n.population;
 const queue:[XY,XY][][]=[],visited=new Set<string>(),tested=new Set<string>();
 const addNode=(p:XY)=>{const k=key(p);if(!visited.has(k)){visited.add(k);queue.push(directions.map(v=>[p,[p[0]+v[0],p[1]+v[1]]] as [XY,XY]));}};
 // Canonical pad is the town anchor. A modest relocation of the *visual*
 // centre inside the immediate neighbourhood accommodates riverbanks, not a
 // change of the settlement's actual geographic identity.
 let centre:XY|undefined;
 for(const p of [[0,0],...directions,[-1,-1],[-1,1],[1,-1],[1,1]] as XY[])if(sample(loc(p))!==null){centre=p;break;}
 if(!centre)return result;addNode(centre);
 let serviceCount=0,nextService=0;
 const styles=new Map<string,string|undefined>();
 const occupied=new Map<string,{c:XY;r:number}[]>();
 const cell=(x:number)=>Math.floor(x/24);
 function free(c:XY,r:number){
  for(let x=cell(c[0])-2;x<=cell(c[0])+2;x++)for(let y=cell(c[1])-2;y<=cell(c[1])+2;y++)
   if(occupied.get(x+":"+y)?.some(o=>d(o.c,c)<o.r+r+1))return false;
  return true;
 }
 function occupy(b:ModelItem){
  const c=point(b.ring[0],b.ring[2],.5),r=d(c,b.ring[0]),k=cell(c[0])+":"+cell(c[1]);
  const bucket=occupied.get(k)??[];bucket.push({c,r});occupied.set(k,bucket);
 }
 function style(kind:string,variant:number){
  const key=kind+":"+variant;
  if(!styles.has(key)){const role=cultureRole(kind),s=role&&resolveStyle({cultureId:n.cultureId,eraId:n.eraId,role,lngLat:[n.lng,n.lat],site:variant?{...site,available:site.available.filter(i=>i!=="mat.brick")}:site});
   styles.set(key,s?s.id:undefined);}
  return styles.get(key);
 }
 function lot(a:XY,b:XY,t:number,side:number,id:string,kind:string,road:RoadKind):{building:ModelItem;access:ModelItem}|undefined{
  const size=BUILDINGS[kind].size,len=d(a,b),ux=(b[0]-a[0])/len,uy=(b[1]-a[1])/len;
  const vx=-uy*side,vy=ux*side,q=point(a,b,t),h=hash(id),offset=ROAD_KINDS[road].width/2+2+(h%5)*.8+size.deep/2;
  const c:XY=[q[0]+vx*offset,q[1]+vy*offset];
  if(!free(c,Math.hypot(size.along,size.deep)/2))return;
  const ring:XY[]=([[-1,-1],[1,-1],[1,1],[-1,1]] as XY[]).map(([x,y])=>[c[0]+x*size.along/2*ux+y*size.deep/2*vx,c[1]+x*size.along/2*uy+y*size.deep/2*vy]);
  const heights=[...ring,c,point(q,c,.3)].map(sample);
  if(heights.some(h=>h===null)||Math.max(...heights as number[])-Math.min(...heights as number[])>Math.min(size.along,size.deep)*.18)return;
  // Access to the road is also dry, not just the building's corners.
  for(let i=1;i<=4;i++)if(sample(point(q,c,i/4))===null)return;
  const door:XY=[c[0]-vx*size.deep/2,c[1]-vy*size.deep/2];
  return {building:{id,kind,style:"town",styleId:style(kind,h%3===0?1:0),ring,height:size.height,progress:1,front:[-vx,-vy],level:1},
    access:{id:"a:"+id,kind:"path",style:"approach",ring:[door,q],height:0,progress:1}};
 }
 // Index head instead of shift: bounded visits, O(n) over accepted district
 // streets. Stop after the target number of habitable buildings fits.
 for(let head=0;head<queue.length&&!complete()&&tested.size<3000;head++){
  for(const [pa,pb] of queue[head]){
   if(complete())break;
   const a=loc(pa),b=loc(pb),edge=[key(pa),key(pb)].sort().join("|");
   if(tested.has(edge)||Math.hypot(...b)>AGGREGATE_MAX_RADIUS)continue;
   tested.add(edge);
   // Every unvisited node has a connected route; redundant peripheral
   // loops can be left as gardens and courtyards, rather than a sterile grid.
   if(visited.has(key(pb))&&Math.hypot(...pb)>2&&hash(edge+seed)%4===0)continue;
   const kind=streetKind(pa,pb);
   if(!roadSafe(a,b,kind))continue;
   addNode(pb);
   result.radius=Math.max(result.radius,Math.hypot(...a)+25,Math.hypot(...b)+25);
   items.push({id:"r:"+edge,kind,style:"road",ring:[a,b],height:0,progress:1});result.roadSegments++;
   for(const t of [.22,.5,.78])for(const side of [-1,1]){
    if(complete())break;
    const id=edge+":"+t+":"+side;
    if(hash(id+"garden")%13===0)continue;
    const facility=result.homes>=nextService?service[serviceCount===0?0:1+(serviceCount-1)%(service.length-1)]:undefined;
    const dwelling=hash(id+"house")%5===0?small:residence;
    const built=facility&&lot(a,b,t,side,id,facility,kind)||lot(a,b,t,side,id,dwelling,kind);
    if(!built)continue;
    items.push(built.building,built.access);occupy(built.building);
    if(built.building.kind===dwelling){result.homes++;result.residentsRepresented=Math.min(n.population,result.residentsRepresented+(dwelling===residence?occupancy:4));}
    else {serviceCount++;nextService=result.homes+serviceEvery;}
   }
  }
 }
 return result;
}
