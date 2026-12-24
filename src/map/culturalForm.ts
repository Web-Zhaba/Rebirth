// Original relief built on the existing footprint. No textures, external assets or per-person meshes.
import { DOOR, PATTERN, clamp, cylinder, pointInRing, prism, rgb, shade, square, type P3, type RGB, type Roof, type XY } from "./modelGeometry";
import { edgeFrame } from "../buildings/facade";
import type { Body,Ctx } from "./townKit";
import type { StyleIdentity } from "../sim/cultureCatalog";

export function cultureBody(c:Ctx,b:Body,s:StyleIdentity):Body{
  const {climate,materialProfileId:m,token:t}=s;
  const dry=climate==="dry-hot",wet=climate==="humid-hot",cold=climate==="cold";
  const tint=(a:RGB,d:RGB,f:number):RGB=>[a[0]*(1-f)+d[0]*f,a[1]*(1-f)+d[1]*f,a[2]*(1-f)+d[2]*f];
  const base=rgb(m==="brick"?"#a56d55":m==="stone"?"#a19a88":m==="earth"?"#c3a47e":"#977a59");
  const pat=m==="timber"&&t.motif==="carving"&&!dry&&!wet?PATTERN.cabin:
    s.role==="industry"&&s.eraBand>=4?PATTERN.wide:
    s.role==="civic"&&s.eraBand>=3||t.motif==="vault"||t.motif==="screen"?PATTERN.hall:PATTERN.house;
  const roof=dry?"flat":cold&&t.crown==="hip"?"halfhip":t.crown;
  const k=cold?.60:wet?.43:climate==="mountain-coast"?.51:.34;
  return {...b,roof,rise:dry?0:clamp(c.hw*k*2,.55,4.2),overhang:dry?.13:wet?.73:cold?.32:.44,
    wall:tint(base,rgb(t.wall),dry?.45:.60),roofC:dry?tint(base,rgb(t.roof),.32):rgb(t.roof),
    pat,doorPat:pat+(b.doorPat-b.pat),plinth:!wet&&m!=="earth"&&(m==="stone"||climate==="mountain-coast"||b.plinth),
    noStep:wet&&b.doorPat-b.pat===DOOR?true:b.noStep};
}
export function cultureRelief(c:Ctx,b:Body,roof:Roof,s:StyleIdentity):void{
  const t=s.token,e=edgeFrame(c.uv,c.door<0?0:c.door);
  const a=e.len/2-.16;if(a<.68||b.eaves<1.6)return;
  const point=(u:number,v:number):XY=>[e.m[0]+u*e.t[0]+v*e.n[0],e.m[1]+u*e.t[1]+v*e.n[1]];
  const at=(u:number,v:number,z:number):P3=>[...point(u,v),z];
  const col=c.tint??rgb(t.accent),wall=c.tint??b.wall,shadow=shade(wall,.66);
  const slab=(lo:number,hi:number,inset:number,out:number,z0:number,z1:number,color:RGB)=>{
    if(hi>lo&&z1>z0)prism(c.mesh,[point(lo,out),point(hi,out),point(hi,inset),point(lo,inset)],z0,z1,color,shade(color,1.08));
  };
  const top=b.eaves-.26,near=c.opts.lod!=="far",dry=s.climate==="dry-hot",wet=s.climate==="humid-hot";
  if(dry){
    for(let i=0;i<c.uv.length;i++){
      const p=c.uv[i],q=c.uv[(i+1)%c.uv.length],f=edgeFrame(c.uv,i),w=.115;
      prism(c.mesh,[p,q,[q[0]-f.n[0]*w,q[1]-f.n[1]*w],[p[0]-f.n[0]*w,p[1]-f.n[1]*w]],b.eaves+.015,b.eaves+.32,wall,shade(wall,1.1));
    }
  }
  slab(-a,a,.012,wet?.48:dry?.36:.17,top-.12,top,col);
  // A gallery / shaded threshold fits under the silhouette of the lot. Keep it to the outer
  // third of the facade: the player's door, centre gate, and workshop circulation stay clear.
  if((s.role==="dwelling"||s.role==="civic")&&a>2){
    const outs=t.motif==="rack"?.60:t.motif==="slats"?.67:t.motif==="porch"?.55:dry?.44:0;
    if(outs){
      const x0=-a,x1=-Math.max(1.09,a*.18),height=Math.min(top-.25,2.52);
      slab(x0,x1,.012,outs,height,height+.13,col);
      for(const x of [x0+.12,x1-.12]){
        const p=point(x,outs-.08);prism(c.mesh,square(...p,.12),.03,height,col,col);
      }
      if(wet||t.motif==="rack"){
        slab(x0,x1,.015,outs,.08,.2,shadow);
        slab(x0,x1,outs-.08,outs,.73,.83,col);
      }
    }
  }
  if(near){
    const span=a*2/t.bays,cw=Math.min(.38,span*.24);
    for(let i=0;i<t.bays;i++){
      const u=-a+span*(i+.5);
      switch(t.motif){
        case "brace": case "carving": case "felt":{
          const y=top-.45;
          c.mesh.flat(at(u-cw,.033,top-.14),at(u+cw,.033,top-.14),at(u,.033,y),col,undefined,[...e.n,0]);
          if(t.motif==="brace")cylinder(c.mesh,at(u-cw,.05,y-.55),at(u+cw,.05,top-.14),.054,col,col,4);
          if(t.motif==="felt")slab(u-cw,u+cw,.016,.047,y-.14,y-.06,shadow);
          break;
        }
        case "vault":case "arcade":{
          const z=top-.55,p=[[-1,0],[-.72,.60],[-.28,.92],[0,1],[.28,.92],[.72,.60],[1,0]];
          for(let j=1;j<p.length;j++)cylinder(c.mesh,at(u+cw*p[j-1][0],.065,z+.36*p[j-1][1]),at(u+cw*p[j][0],.065,z+.36*p[j][1]),.058,col,col,4);
          break;
        }
        case "screen":case "slats":case "rack":{
          const z=top-.53;
          if(t.motif==="screen")slab(u-cw,u+cw,.01,.04,z,top-.14,shadow);
          for(let j=-1;j<=1;j++){
            if(t.motif==="slats")slab(u-cw,u+cw,.025,.13,z+(j+1)*.13,z+.06+(j+1)*.13,col);
            else slab(u+j*cw-.035,u+j*cw+.035,.045,.12,z,top-.14,col);
          }
          break;
        }
        case "piers":case "bay":case "porch":{
          const x=u+cw*.6;
          // A suspended bracket instead of a post above the door or gate.
          const stop=Math.abs(x)<1.55||t.motif==="bay"?top-.63:.12;
          slab(x-.075,x+.075,.012,t.motif==="bay"?.36:.22,stop,top-.12,col);
          if(t.motif==="bay")slab(u-cw,u+cw,.02,.4,top-.65,top-.54,col);
          break;
        }
        case "courses":case "terrace":{
          slab(u-cw,u+cw,.012,.09,top-.42,top-.27,col);
          if(t.motif==="terrace")slab(u-cw*.6,u+cw*.6,.01,.08,top-.56,top-.42,shadow);
          break;
        }
      }
    }
  }
  if((s.role==="civic"||s.role==="industry"||s.role==="work")&&s.eraBand>=3&&Math.min(c.hw,c.hl)>1.65){
    const w=clamp(c.hw*.25,.45,.95),l=clamp(c.hl*.34,.7,1.7);
    const pts:XY[]=[[c.cu-l,c.cv-w],[c.cu+l,c.cv-w],[c.cu+l,c.cv+w],[c.cu-l,c.cv+w]];
    if(pts.every(p=>pointInRing(...p,c.uv))){
      const z=b.eaves+roof.rise(c.cu,c.cv);
      if(s.eraBand===3){
        prism(c.mesh,pts,z-.55,z+.44,shadow,col);prism(c.mesh,pts,z+.44,z+.55,col,col);
      }else{
        prism(c.mesh,pts,z-.6,z+.71,shadow,shadow);
        const H=(p:XY):P3=>[...p,z+.73+(p[1]-c.cv+w)*.22];
        c.mesh.flat(H(pts[0]),H(pts[1]),H(pts[2]),col);c.mesh.flat(H(pts[0]),H(pts[2]),H(pts[3]),col);
        for(let j=0;j<4;j++){const k=(j+1)%4;const u=H(pts[j]),v=H(pts[k]);
          c.mesh.flat([...pts[j],z+.70],[...pts[k],z+.70],v,shadow);
          c.mesh.flat([...pts[j],z+.70],v,u,shadow);}
      }
    }
  }
  if(s.eraBand===5&&near&&a>1.3)for(const u of [-1.12,1.12]){
    const p=point(u,.19);
    prism(c.mesh,square(...p,.17),top-.59,top-.37,rgb("#e8cb91"),col);
    slab(u-.06,u+.06,.01,.27,top-.36,top-.29,shadow);
  }
}
