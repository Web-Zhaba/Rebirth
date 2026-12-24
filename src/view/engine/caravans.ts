import type {Engine} from "../../engine/engine";
import {FIGURE_VERTEX_FLOATS,type TownMesh} from "../../engine/scene/townMesh";
import {buildCartRig,CART_PULLER_Z,writeCart,type CartRig} from "../../map/cartModel";
import type {CartCargo} from "../../map/life";
import {buildRig,orient,poseOf,villagerLook,writeVillager,type Rig} from "../../map/villagerModel";
import {city,frame,gameNow,state} from "../../simClient";
import {roadItems} from "../layers/roads";
import type {TradeGood} from "../../sim/trade";
import {CaravanMotion} from "./caravanMotion";
import {CaravanSurface} from "./caravanSurface";

const cargoOf=(k:TradeGood):CartCargo=>k==="logs"||k==="planks"||k==="food"||k==="stone"?k:"goods";
export function attachCaravans(engine:Engine,town:TownMesh){
  const motion=new CaravanMotion(),surface=new CaravanSurface();
  const carts=new Map<CartCargo,CartRig>(),pullers=new Map<number,Rig>();
  let buffer=new Float32Array(0),last="",origin="",next=0;
  const clear=()=>{if(last){town.setCaravanFigures(buffer,0);last="";}};
  engine.onBeforeFrame(ms=>{
    if(ms<next)return;next=ms+50;
    const s=state.peek(),r=s?.region,f=frame.peek(),jobs=r?.caravans;
    if(!jobs?.length||!r||!f){clear();motion.clear();return;}
    if(engine.metersPerPixel()>.48){clear();return;}
    const key=city.peek()?.foundedAt+":"+f.toLngLat(0,0);
    if(key!==origin){motion.clear();clear();origin=key;}
    const minute=gameNow(),eye=f.toLocal(engine.state.lng,engine.state.lat);
    const nearby=motion.nearby(jobs,minute,eye);
    if(!nearby.length){clear();return;}
    const ground=(p:[number,number])=>{const [lng,lat]=f.toLngLat(...p);return engine.groundAt(lat,lng);};
    const items=roadItems.peek(),height=(p:[number,number])=>surface.height(p,f,r,items,ground);
    const scenes=nearby.flatMap(p=>{
      const {at:[x,y],dir:[dx,dy],c,side}=p;
      // Keep to the right of the centre line so that the two loads can pass.
      const offset=.4,mid:[number,number]=[x+dy*offset,y-dx*offset],lead:[number,number]=[mid[0]+dx*CART_PULLER_Z,mid[1]+dy*CART_PULLER_Z];
      const h=height(mid),lh=height(lead);if(h===null||lh===null)return [];
      const [lng,lat]=f.toLngLat(...mid),[flng,flat]=f.toLngLat(...lead),screen=engine.project(lat,lng,h+1);
      if(!screen||screen[0]<-24||screen[0]>engine.width+24||screen[1]<-24||screen[1]>engine.height+24)return [];
      const pos=town.geoPoint(lat,lng,h),front=town.geoPoint(flat,flng,lh);if(!pos||!front)return [];
      const k=cargoOf(side?c.get:c.give),sk=c.id.split("").reduce<number>((a,ch)=>(Math.imul(a,31)+ch.charCodeAt(0))>>>0,side)%8;
      let cart=carts.get(k);if(!cart)carts.set(k,cart=buildCartRig(k,0));
      let person=pullers.get(sk);if(!person)pullers.set(sk,person=buildRig(villagerLook(171+sk*157,28+sk*2,sk%2?"f":"m"),0));
      const d=Math.hypot(front[0]-pos[0],front[1]-pos[1]),dir:[number,number]=d>0?[(front[0]-pos[0])/d,(front[1]-pos[1])/d]:[dx,dy];
      return [{p,pos,front,dir,cart,person,pitch:Math.atan2(lh-h,CART_PULLER_Z)}];
    });
    if(!scenes.length){clear();return;}
    const sig=scenes.map(i=>[i.p.c.id,i.p.side,i.p.c.status,i.pos,i.front,i.p.walked].join("/")).join("|");
    if(sig===last)return;
    const need=scenes.reduce((n,i)=>n+i.cart.vertices+i.person.vertices,0)*FIGURE_VERTEX_FLOATS;
    if(buffer.length<need)buffer=new Float32Array(need);
    let at=0;
    for(const {p,pos,front,dir,cart,person,pitch} of scenes){
      const moving=p.c.status==="outbound"||p.c.status==="returning";
      at=writeCart(cart,dir,pos,p.walked,pitch,buffer,at);
      at=writeVillager(person,orient(poseOf(person,moving?"pull":"idle",moving?p.walked/(1.4*person.look.scale*.9):0),...dir),front,buffer,at);
    }
    town.setCaravanFigures(buffer,at/FIGURE_VERTEX_FLOATS);last=sig;
  });
}