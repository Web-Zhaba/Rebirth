import type {View,LngLat} from "./view";

// Only political names at atlas scale. Purely visual: text never steals a land or drag event.
export function attachRealmNames(view:View,realms:readonly {name:string;at:LngLat}[]){
 const layer=document.createElement("div");layer.className="realm-names";layer.setAttribute("aria-hidden","true");view.container.append(layer);
 const labels=realms.map(r=>{const el=document.createElement("span");el.textContent=r.name;layer.append(el);return {...r,el}});
 function draw(){
   const [w,h]=view.size(),wide=view.metersPerPixel()>700;
   layer.hidden=!wide;view.container.classList.toggle("realm-overview",wide);if(!wide)return;
   const projected=labels.map(l=>{const [x,y]=(view.projectSurface??view.project)(l.at);return {...l,x,y,d:Math.hypot((x-w/2)/w,(y-h/2)/h)}});
   const occupied:{x:number;y:number}[]=[];
   for(const l of projected.sort((a,b)=>a.d-b.d)){
     const show=Number.isFinite(l.x)&&l.x>76&&l.y>28&&l.x<w-76&&l.y<h-28&&!occupied.some(p=>Math.abs(p.x-l.x)<145&&Math.abs(p.y-l.y)<47);
     l.el.hidden=!show;if(!show)continue;
     occupied.push(l);l.el.style.left=l.x+"px";l.el.style.top=l.y+"px";
   }
 }
 const off=view.on("move",draw),ro=new ResizeObserver(draw);ro.observe(view.canvas);draw();
 return ()=>{off();ro.disconnect();layer.remove();view.container.classList.remove("realm-overview")};
}
