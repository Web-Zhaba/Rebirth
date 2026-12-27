import { BUILDINGS } from "../../sim/buildings";
import { ROAD_KINDS } from "../../sim/roads";
import type { WorldSceneMarker } from "../../sim/region";
import { aggregateHousing } from "../../buildings/neighborStrategy";
import { cultureRole } from "../../buildings/cultureRole";
import { cultureSummary, geoCultureFor, resolveStyle, type StyleSite } from "../../sim/cultureCatalog";
import { isEraId } from "../../sim/epochDefs";
import type { XY } from "../../map/modelGeometry";
import type { ModelItem } from "../../map/modelItems";
import type { Light } from "../../map/life";
import { DAY_MIN, START_MINUTE_OF_DAY } from "../../sim/time";
import type { RoadKind } from "../../sim/types";
import { pointInPolygon,segmentsDistance } from "../../sim/zones";
import { mappedTownStreets,organicTownStreets,UrbanStreetIndex,urbanRoadItems,townDistance as d,townHash as hash,townPoint as point,type AggregateMap,type UrbanStreet } from "./aggregateStreetPlan";

export const AGGREGATE_MAX_HOMES=1600, AGGREGATE_MAX_RADIUS=1800;
type Ground=(x:number,y:number)=>number|null; // null for unavailable or wet ground
export interface AggregateSite {
 id:string;kind:string;center:XY;door:XY;roadAt:XY;ring:XY[];isHome:boolean;lamp?:Light["kind"];itemIndex:number;
}
export interface AggregateLayout {
 items:ModelItem[];homes:number;residentsRepresented:number;roadSegments:number;radius:number;
 mappedHomes?:number;mappedRoadMetres?:number;roadMetres?:number;
 streets?:readonly UrbanStreet[];sites?:readonly AggregateSite[];
}
export interface ActiveAggregateBuild {
 site:AggregateSite;progress:number;
}
export interface AggregateConstructionView {
 items:ModelItem[];active:ActiveAggregateBuild[];phaseKey:string;sitesKey:string;
}
/** The simulation retains one aggregate ledger and a real population. This is
 * its deterministic visible built environment, not a local roster or a trade
 * route. Existing OSM streets and building positions lead the plan; terrain
 * certified, irregular district growth fills missing streets/observations. */
export function aggregateTownLayout(n:WorldSceneMarker,site:StyleSite,ground:Ground,map?:AggregateMap):AggregateLayout{
 const items:ModelItem[]=[],sites:AggregateSite[]=[],result:AggregateLayout={items,homes:0,residentsRepresented:0,roadSegments:0,radius:0,mappedHomes:0,mappedRoadMetres:0,roadMetres:0};
 if(n.mode!=="aggregate"||!n.population)return result;
 const cached=new Map<number,number|null>();
 const sample=(p:XY):number|null=>{const k=Math.round(p[0]*100)*1000000+Math.round(p[1]*100);if(!cached.has(k))cached.set(k,ground(...p));return cached.get(k)!;};
 const roadSafe=(a:XY,b:XY,kind:RoadKind)=>{
  const halfRoad=ROAD_KINDS[kind].width/2,length=d(a,b),ux=(b[0]-a[0])/length,uy=(b[1]-a[1])/length,pieces=Math.ceil(length/5);
  if(!length)return false;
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
 const target=Math.min(AGGREGATE_MAX_HOMES,Math.ceil(n.population/(occupancy>=8?7:4)))*32+100;
 const radius=Math.min(AGGREGATE_MAX_RADIUS,Math.max(300,Math.sqrt(target/32)*60));
 const mapped=mappedTownStreets(map,radius,n.eraId,roadSafe,target*1.12);
 const streets=organicTownStreets(n.id,n.eraId,radius,target,mapped,sample,roadSafe);
 const roadIndex=new UrbanStreetIndex();
 for(const s of streets){
  roadIndex.add(s);const len=d(s.a,s.b);result.roadMetres!+=len;
  if(s.mapped)result.mappedRoadMetres!+=len;
  result.radius=Math.max(result.radius,Math.hypot(...s.a)+25,Math.hypot(...s.b)+25);
 }
 result.roadSegments=streets.length;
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
 const cultureId=n.cultureId&&cultureSummary(n.cultureId)?n.cultureId:geoCultureFor([n.lng,n.lat]);
 const eraId=isEraId(n.eraId)?n.eraId:1;
 function style(kind:string,variant:number){
  const key=kind+":"+variant;
  if(!styles.has(key)){
   const role=cultureRole(kind),s=role&&resolveStyle({cultureId,eraId,role,lngLat:[n.lng,n.lat],site:variant?{...site,available:site.available.filter(i=>i!=="mat.brick")}:site});
   styles.set(key,s?s.id:undefined);
  }
  return styles.get(key);
 }
 function build(c:XY,ux:number,uy:number,w:number,deep:number,q:XY,id:string,kind:string){
  const vx=-uy,vy=ux,r=Math.hypot(w,deep)/2;
  if(!free(c,r))return;
  const ring:XY[]=([[-1,-1],[1,-1],[1,1],[-1,1]] as XY[]).map(([x,y])=>[c[0]+x*w/2*ux+y*deep/2*vx,c[1]+x*w/2*uy+y*deep/2*vy]);
  // Reject every street crossing the building. In an existing mapped town
  // houses may be near the road but must still leave its measured carriageway.
  for(const s of roadIndex.near(c,r+5)){
   const hw=ROAD_KINDS[s.kind].width/2+.5;
   if(pointInPolygon(...s.a,ring)||pointInPolygon(...s.b,ring)||ring.some((a,i)=>segmentsDistance(a,ring[(i+1)%4],s.a,s.b)<hw))return;
  }
  const heights=[...ring,c,...ring.map((p,i)=>point(p,ring[(i+1)%4],.5))].map(sample);
  if(heights.some(h=>h===null)||Math.max(...heights as number[])-Math.min(...heights as number[])>Math.min(w,deep)*.18)return;
  const dx=q[0]-c[0],dy=q[1]-c[1],l=Math.hypot(dx,dy);if(l<1||l>55)return;
  const front:XY=[dx/l,dy/l],along=Math.abs(front[0]*ux+front[1]*uy),across=Math.abs(front[0]*vx+front[1]*vy);
  const reach=Math.min(w/2/Math.max(1e-8,along),deep/2/Math.max(1e-8,across)),door:XY=[c[0]+front[0]*reach,c[1]+front[1]*reach];
  for(let i=0;i<=Math.ceil(d(door,q)/4);i++)if(sample(point(door,q,i/Math.max(1,Math.ceil(d(door,q)/4))))===null)return;
  const rule=BUILDINGS[kind],size=rule.size;
  const lamp:Light["kind"]|undefined=rule.zone==="res"?"house":rule.evenings?"tavern":rule.jobs>0||rule.trades||rule.seat?"work":undefined;
  return {building:{id,kind,style:"town",styleId:style(kind,hash(id)%3===0?1:0),ring,height:size.height,progress:1,front,level:1,...(lamp?{lamp}:{}) } satisfies ModelItem,
   access:{id:"a:"+id,kind:"path",style:"approach",ring:[door,q],height:0,progress:1} satisfies ModelItem,
   meta:{id,kind,center:c,door,roadAt:q,ring,lamp}};
 }
 function accept(built:NonNullable<ReturnType<typeof build>>,dwelling:string,mapped=false){
  const itemIndex=items.length,isHome=built.building.kind===dwelling;
  items.push(built.building,built.access);occupy(built.building);
  sites.push({...built.meta,isHome,itemIndex});
  if(isHome){
   result.homes++;result.residentsRepresented=Math.min(n.population,result.residentsRepresented+(dwelling===residence?occupancy:4));
   if(mapped)result.mappedHomes!++;
  }else{serviceCount++;nextService=result.homes+serviceEvery;}
 }
 const nextFacility=()=>result.homes>=nextService?service[serviceCount===0?0:1+(serviceCount-1)%(service.length-1)]:undefined;
 // Existing footprints give real building positions and facing. Use a
 // culturally appropriate template within their surveyed envelope (no modern
 // apartment block or factory replica). Only actual observed anchors count.
 const anchors=(map?.foundations??[]).flatMap(f=>{
  const ring=f.ring;if(ring.length<3||f.area<34||f.area>800)return [];
  const c:XY=[ring.reduce((a,p)=>a+p[0],0)/ring.length,ring.reduce((a,p)=>a+p[1],0)/ring.length];
  if(Math.hypot(...c)>radius)return [];
  return [{f,c}];
 }).sort((a,b)=>Math.hypot(...a.c)-Math.hypot(...b.c)||a.f.id.localeCompare(b.f.id)).slice(0,6000);
 for(const {f,c} of anchors){
  if(complete())break;
  const near=roadIndex.nearest(c,48,true);if(!near)continue;
  const ring=f.ring;
  let ux=1,uy=0,len=0;
  for(let i=0;i<ring.length;i++){const a=ring[i],b=ring[(i+1)%ring.length],l=d(a,b);if(l>len){len=l;ux=(b[0]-a[0])/l;uy=(b[1]-a[1])/l;}}
  const along=ring.map(p=>(p[0]-c[0])*ux+(p[1]-c[1])*uy),across=ring.map(p=>-(p[0]-c[0])*uy+(p[1]-c[1])*ux);
  const w=Math.min(18,Math.max(...along)-Math.min(...along)),deep=Math.min(18,Math.max(...across)-Math.min(...across));
  if(w<5||deep<5)continue;
  const dwelling=w*deep>=94?residence:small,id="osm-house:"+f.id;
  const built=build(c,ux,uy,w,deep,near.at,id,nextFacility()??dwelling)||build(c,ux,uy,w,deep,near.at,id,dwelling);
  if(built)accept(built,dwelling,true);
 }
 // Where footprints are missing, grow along the actual connected streets
 // first, then the irregular surveyed extension. No detached house grid.
 const order=streets.slice().sort((a,b)=>Number(b.mapped)-Number(a.mapped)||Math.hypot(...point(a.a,a.b,.5))-Math.hypot(...point(b.a,b.b,.5))||a.id.localeCompare(b.id));
 for(const s of order){
  if(complete())break;
  const {a,b}=s,len=d(a,b);
  if(len<18)continue;
  const ux=(b[0]-a[0])/len,uy=(b[1]-a[1])/len,count=Math.max(1,Math.floor((len-8)/19));
  for(let i=0;i<count&&!complete();i++)for(const side of [-1,1]){
   if(complete())break;
   const t=(i+1)/(count+1),q=point(a,b,t),id=s.id+":"+i+":"+side;
   if(hash(id+"garden")%19===0)continue;
   const dwelling=hash(id+"house")%5===0?small:residence,facility=nextFacility();
   const lot=(kind:string)=>{
    const size=BUILDINGS[kind].size,vx=-uy*side,vy=ux*side,offset=ROAD_KINDS[s.kind].width/2+2+(hash(id)%5)*.8+size.deep/2;
    return build([q[0]+vx*offset,q[1]+vy*offset],ux,uy,size.along,size.deep,q,id,kind);
   };
   const built=facility&&lot(facility)||lot(dwelling);
   if(built)accept(built,dwelling);
  }
 }
 items.push(...urbanRoadItems(streets));
 result.streets=streets;
 result.sites=sites;
 return result;
}

const WORK_START=7*60, WORK_END=19*60, WORK_HOURS_PER_DAY=(WORK_END-WORK_START)/60;
// Cumulative work hours elapsed since day 0 (07:00-19:00 only; construction pauses overnight).
export function aggregateWorkHours(gameMinutes:number):number{
 const total=Math.max(0,gameMinutes+START_MINUTE_OF_DAY);
 const days=Math.floor(total/DAY_MIN),mod=total-days*DAY_MIN;
 const inDay=Math.max(0,Math.min(WORK_END,mod)-WORK_START)/60;
 return days*WORK_HOURS_PER_DAY+inDay;
}

// Overlay live, work-hour-driven frontier house construction onto an aggregate layout without
// re-sampling terrain or changing the static street geometry. Builders work 07:00-19:00 and
// scaffolding climbs through 24 quantised steps until the house completes.
export function aggregateConstructionState(layout:AggregateLayout,markerId:string,population:number,gameMinutes:number):AggregateConstructionView{
 const sites=layout.sites;
 if(!sites||sites.length<4)return {items:layout.items,active:[],phaseKey:"",sitesKey:""};
 const desired=population>=2500?6:population>=800?4:population>=250?3:population>=80?2:1;
 const slotCount=Math.min(desired,Math.max(1,Math.floor(sites.length*0.15)));
 const homes=sites.filter(s=>s.isHome);
 const candidates=(homes.length>=slotCount?homes:sites)
  .slice()
  .sort((a,b)=>Math.hypot(...b.center)-Math.hypot(...a.center)||a.id.localeCompare(b.id));
 const poolSize=Math.max(slotCount,Math.min(candidates.length,Math.max(slotCount*4,Math.ceil(candidates.length*0.25))));
 const frontier=candidates.slice(0,poolSize);
 const workHours=aggregateWorkHours(gameMinutes);
 const picked=new Set<string>();
 const active:ActiveAggregateBuild[]=[];
 const overrides=new Map<number,number>();
 for(let k=0;k<slotCount;k++){
  const cycleLen=24+(hash(markerId+":buildLen:"+k)%18); // 24..41 work hours (~2..3.4 game days)
  const phase=hash(markerId+":buildPhase:"+k)%cycleLen;
  const elapsed=workHours+phase;
  const cycle=Math.floor(elapsed/cycleLen);
  const frac=(elapsed-cycle*cycleLen)/cycleLen;
  if(frac>=0.88)continue; // brief completed pause before breaking ground on the next frontier house
  const start=hash(markerId+":buildSite:"+k+":"+cycle)%frontier.length;
  let site:AggregateSite|undefined;
  for(let step=0;step<frontier.length;step++){
   const cand=frontier[(start+step)%frontier.length];
   if(!picked.has(cand.id)){site=cand;break;}
  }
  if(!site)continue;
  picked.add(site.id);
  const rawProgress=0.06+(frac/0.88)*0.90;
  const progress=Math.min(0.95,Math.max(0.05,Math.min(23,Math.max(0,Math.floor(rawProgress*24)))/24));
  active.push({site,progress});
  overrides.set(site.itemIndex,progress);
 }
 if(!overrides.size)return {items:layout.items,active:[],phaseKey:"idle",sitesKey:"idle"};
 const items=layout.items.map((it,idx)=>{
  const p=overrides.get(idx);
  if(p===undefined)return it;
  const {lamp:_noLamp,...rest}=it;
  return {...rest,progress:p};
 });
 const phaseKey=active.map(a=>a.site.id+":"+Math.round(a.progress*24)).join(",");
 const sitesKey=active.map(a=>a.site.id).join(",");
 return {items,active,phaseKey,sitesKey};
}
