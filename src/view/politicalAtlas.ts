import type {View,ViewMarker} from "./view";
type Point=readonly [number,number];
type Bounds=readonly [number,number,number,number];
export type PoliticalMark={id:string;name:string;color:string;number:number;factionId:string|null;at:Point;selected:boolean;capital:boolean};
type Cell={center:Point;ownerId:string|null;sphereId:string|null;contested:boolean;kind:string;bounds:Bounds};
export function atlasWindow(center:Point,mpp:number,size:readonly [number,number]):{bounds:Bounds;lod:number}{
 const lat=Math.max(-90,Math.min(90,center[1])),spanY=Math.max(.15,size[1]*mpp/111000),spanX=Math.max(.15,size[0]*mpp/(111000*Math.max(.1,Math.cos(lat*Math.PI/180))));
 const wrap=(v:number)=>((v+180)%360+360)%360-180;
 return {bounds:[spanX>=180?-180:wrap(center[0]-spanX),Math.max(-90,lat-spanY),spanX>=180?180:wrap(center[0]+spanX),Math.min(90,lat+spanY)],lod:mpp>5000?0:mpp>1500?1:mpp>300?3:mpp>100?4:5}
}
// Separate map surface. A political dot is a land sample, not the footprint of a town or an unclipped coastal polygon.
export function attachPoliticalAtlas(view:View,marks:readonly PoliticalMark[],selected:string,read:((bounds:Bounds,lod:number)=>Promise<readonly Cell[]>)|undefined,pick:(id:string)=>void){
 const canvas=document.createElement("canvas");canvas.className="political-drape";canvas.setAttribute("aria-hidden","true");view.container.append(canvas);
 const colors=new Map(marks.map(m=>[m.factionId,m.color]));
 const project=(at:[number,number])=>view.projectSurface?view.projectSurface(at):view.project(at);
 const ctx=canvas.getContext("2d");const pins=new Map<string,ViewMarker>();let cells:readonly Cell[]=[],dead=false,sequence=0,frame=0;
 function draw(){frame=0;if(!ctx||dead)return;const [w,h]=view.size(),dpr=Math.min(devicePixelRatio||1,2);
 if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);const atScale=view.metersPerPixel();
 for(const c of cells){const [x,y]=project([...c.center]);if(!Number.isFinite(x)||x<0||y<0||x>w||y>h)continue;
 const own=!!c.ownerId,sphere=c.sphereId===selected;ctx.fillStyle=colors.get(c.ownerId??c.sphereId)??"#69756c";const radius=own?4:sphere?2.3:1.6;
 ctx.globalAlpha=own?.95:sphere?.76:.36;ctx.beginPath();if(own){ctx.rect(x-radius,y-radius,2*radius,2*radius);ctx.strokeStyle="#f2e7ca";ctx.stroke()}else ctx.arc(x,y,radius,0,Math.PI*2);
 if(c.contested){ctx.setLineDash([2,2]);ctx.strokeStyle="#464039";ctx.stroke();ctx.setLineDash([])}else ctx.fill()}
 ctx.globalAlpha=1;
 const visible=marks.filter(m=>{if(!m.capital&&!m.selected&&atScale>500)return false;const [x,y]=project([...m.at]);return Number.isFinite(x)&&x>=0&&x<=w&&y>=0&&y<=h}).sort((a,b)=>Number(b.selected)-Number(a.selected)||Number(b.capital)-Number(a.capital)||a.id.localeCompare(b.id)).slice(0,atScale>1000?9:18);
 const live=new Set(visible.map(m=>m.id));for(const [id,p] of pins)if(!live.has(id)){p.remove();pins.delete(id)}
 for(const m of visible){if(pins.has(m.id))continue;const b=document.createElement("button");b.type="button";b.className="polity-marker"+(m.selected?" selected":"");b.style.setProperty("--realm",m.color);b.textContent=m.selected?m.name:String(m.number||"·");b.title=m.name;b.setAttribute("aria-label",m.name);
 for(const type of ["pointerdown","pointerup","dblclick"])b.addEventListener(type,e=>e.stopPropagation());b.onclick=e=>{e.stopPropagation();pick(m.id)};pins.set(m.id,view.addMarker({element:b},[...m.at]))}
 }
 const schedule=()=>{if(!frame&&!dead)frame=requestAnimationFrame(draw)};
 const load=()=>{const token=++sequence;schedule();if(!read)return;const {bounds,lod}=atlasWindow(view.camera().center,view.metersPerPixel(),view.size());
 void read(bounds,lod).then(result=>{if(dead||token!==sequence)return;const step=Math.max(1,Math.ceil(result.length/1600));cells=result.filter((c,i)=>c.ownerId||c.contested&&c.sphereId===selected||i%step===0).slice(0,2600);schedule()},()=>{if(token===sequence&&!dead){cells=[];schedule()}})};
 const off=view.on("move",schedule),settled=view.on("moveend",load);const ro=new ResizeObserver(load);ro.observe(view.canvas);load();
 return ()=>{dead=true;sequence++;cancelAnimationFrame(frame);off();settled();ro.disconnect();for(const p of pins.values())p.remove();canvas.remove()}
}
