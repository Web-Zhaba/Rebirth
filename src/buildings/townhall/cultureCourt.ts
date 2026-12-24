// The rear hall remains the administrative building. Its forecourt has room for a different
// public threshold without moving the doorway, flag, notice board or street frontage.
import { cylinder,rgb,shade,type RGB,type P3 } from "../../map/modelGeometry";
import { type Ctx,frameOf,slabIn,up } from "../../map/townKit";
import type { StyleIdentity } from "../../sim/cultureCatalog";
export function publicCourt(c:Ctx,H:ReturnType<typeof frameOf>,depth:number,s:StyleIdentity):void{
  const a=H.L*.45,d=Math.min(depth-.75,2.38);if(a<2.1||d<1.1)return;
  const col=c.tint??rgb(s.token.accent),wall=c.tint??rgb(s.token.wall),roof=rgb(s.token.roof);
  const near=c.opts.lod!=="far";
  const P=(u:number,v:number,z:number):P3=>up(H.at(u,v),z);
  const bar=(l:number,r:number,v:number,w:number,z:number,h:number,co:RGB)=>slabIn(c,H,l,r,v,w,z,h,co);
  const post=(u:number,v:number,th:number,h:number,co:RGB)=>bar(u-th,u+th,v-th,v+th,.05,h,co);
  const B=(u:number,v:number,z:number,x:number,y:number,k:number,th:number,co:RGB)=>cylinder(c.mesh,P(u,v,z),P(x,y,k),th,co,co,4);
  const poly=(l:number,r:number,f:number,b:number)=>[H.at(l,f),H.at(r,f),H.at(r,b),H.at(l,b)];
  // A finite ridge and two independently sloped faces. Dry variants lower the crown rather than importing a snowy roof.
  const gable=(l:number,r:number,f:number,b:number,z:number,rise:number,co:RGB)=>{
    const u=(l+r)/2;
    const quad=(p:P3,q:P3,k:P3,v:P3)=>{c.mesh.flat(p,q,k,co);c.mesh.flat(p,k,v,co)};
    quad(P(l,f,z),P(u,f,z+rise),P(u,b,z+rise),P(l,b,z));quad(P(u,f,z+rise),P(r,f,z),P(r,b,z),P(u,b,z+rise));
    c.mesh.flat(P(l,f,z),P(r,f,z),P(u,f,z+rise),shade(wall,.88));
  };
  const courtWings=(cols:boolean)=>{
    for(const side of [-1,1]){
      const mid=side*a*.73,w=a*.26;
      if(cols){
        for(const x of [mid-w*.86,mid+w*.86])for(const v of [-d*.92,-.22])post(x,v,.13,2.8,wall);
      }else bar(mid-w,mid+w,-d+.18,-.04,0,2.44,wall);
      if(s.climate==="dry-hot")bar(mid-w-.13,mid+w+.13,-d,.02,cols?2.8:2.44,cols?3.04:2.7,col);
      else gable(mid-w-.13,mid+w+.13,-d,.03,cols?2.8:2.44,.68,roof);
    }
  };
  if(s.eraBand===5&&d>1.3){
    // Public electric fixtures: new silhouette, no claim of light without the power simulation.
    for(const x of [-a*.45,a*.45]){
      const p=H.at(x,-d-.30),metal=shade(col,.63),glass=rgb("#d1c7a6");
      cylinder(c.mesh,up(p,0),up(p,3.8),.085,metal,metal,6);
      cylinder(c.mesh,up(p,3.64),up(p,3.85),.21,metal,metal,6);
      cylinder(c.mesh,up(p,3.85),up(p,4.22),.18,glass,glass,6);
      cylinder(c.mesh,up(p,4.22),up(p,4.31),.23,metal,metal,6);
    }
  }
  const m=s.token.motif;
  if(m==="porch"||m==="rack"||m==="slats"){
    // A long open gallery along the front; posts bracket the centre aisle, never across it.
    const z=m==="rack"?3.33:2.8;
    for(const x of [-a*.94,-a*.52,a*.52,a*.94])post(x,-d+.15,.11,z,col);
    const q=poly(-a,a,-d,0);
    const zAt=(i:number)=>z+(i<2?0:m==="slats"?.95:.48);
    c.mesh.flat([...q[0],zAt(0)],[...q[1],zAt(1)],[...q[2],zAt(2)],roof);
    c.mesh.flat([...q[0],zAt(0)],[...q[2],zAt(2)],[...q[3],zAt(3)],roof);
    bar(-a,a,-d,-d+.16,z-.15,z,col);
    if(m==="rack")for(const sign of [-1,1])bar(sign<0?-a:a*.4,sign<0?-a*.4:a,-d,-d+.18,z*.4,z*.48,col);
    if(m==="slats"&&near)for(const x of [-a*.83,a*.83])for(let i=0;i<3;i++)bar(x-a*.12,x+a*.12,-d,-d+.15,1.72+i*.19,1.81+i*.19,col);
  }else if(m==="carving"||m==="brace"||m==="felt"||m==="screen"){
    const w=a*(m==="screen"?.78:m==="carving"?.42:.58),z=m==="felt"?2.42:3;
    for(const x of [-w*.86,w*.86])post(x,-d+.12,.14,z,col);
    const rise=s.climate==="dry-hot"?.28:m==="carving"?1.5:m==="screen"?.56:.91;
    gable(-w-.2,w+.2,-d,.12,z,rise,roof);
    B(-w,-d,z,0,-d,z+rise,.095,col);B(0,-d,z+rise,w,-d,z,.095,col);
    if(m==="carving")B(0,-d,z+.1,0,-d,z+rise+.27,.075,col);
    if(m==="screen")bar(-w*.8,w*.8,-d,-d+.13,z-.27,z-.1,col);
    if(m==="brace"&&near)for(const x of [-1,1])B(x*w*.84,-d+.1,1.8,x*w*.52,-d+.1,z,.082,col);
  }else if(m==="piers"||m==="terrace"||m==="bay"){
    courtWings(m==="bay");
    if(m==="terrace")for(let i=0;i<2;i++)for(const sign of [-1,1]){
      const u=sign*a*.73;bar(u-a*.28,u+a*.28,-d-.1+i*.16,-d+.25,0,.18*(i+1),shade(wall,.8+i*.1));
    }
    if(m==="piers")for(const sign of [-1,1]){const x=sign*a*.62;post(x,-d+.05,.22,3.55,col);bar(x-.26,x+.26,-d-.22,-d+.32,3.33,3.58,col);}
  }else{ // Vaults, arcades and coursed earthen courts: a light lintel above open passages.
    const z=m==="courses"?2.98:3.34;const bays=s.token.bays;
    for(let i=0;i<=bays;i++){
      const x=-a+i*2*a/bays;if(Math.abs(x)<1.02)continue;
      post(x,-d+.21,m==="courses"?.20:.13,z,wall);
    }
    bar(-a-.22,a+.22,-d+.02,-.09,z,z+.26,wall);
    if(m==="courses")bar(-a-.22,a+.22,-d+.015,-d+.18,z+.20,z+.31,col);
    else for(let i=0;i<bays;i++){
      const u=-a+2*a*(i+.5)/bays,w=a/bays;
      for(const sign of [-1,1])B(u+sign*w*.97,-d+.2,z-.76,u+sign*w*.64,-d+.2,z-.09,.13,col);
    }
  }
}
