// Political cartography follows exact integer tile IDs plus continuous local claims.
struct RegionStyle { colors:array<vec4f,32>, settings:vec4u }
@group(1) @binding(10) var regions:texture_2d<u32>;
@group(1) @binding(11) var<uniform> regionStyle:RegionStyle;
@group(1) @binding(12) var regionIndex:texture_2d<u32>;
@group(1) @binding(13) var<storage,read> regionClaims:array<vec4f>;

fn regionXY(p:vec2i)->vec2u {
 return vec2u(u32((p.x%36000+36000)%36000),u32(clamp(p.y,0,17999)));
}
fn regionRaw(p:vec2i)->u32 {
 let xy=regionXY(p);
 let index=textureLoad(regionIndex,vec2i(xy/vec2u(100u)),0).r;
 if(index==0u){return 0u;}
 let i=index-1u;
 return textureLoad(regions,vec2i(vec2u(i%32u,i/32u)*100u+xy%vec2u(100u)),0).r;
}
fn regionLand(p:vec2f)->bool {return (regionRaw(vec2i(floor(p)))&128u)!=0u;}
fn smoothPoliticalCode(p:vec2f)->u32{
 let a=p-vec2f(0.5);
 let corner=vec2i(floor(a));let f=fract(a);
 let codes=vec4u(regionRaw(corner),regionRaw(corner+vec2i(1,0)),regionRaw(corner+vec2i(0,1)),regionRaw(corner+vec2i(1,1)));
 let ids=codes&vec4u(31u);
 let weights=vec4f((1.0-f.x)*(1.0-f.y),f.x*(1.0-f.y),(1.0-f.x)*f.y,f.x*f.y);
 var best=0u;var score=0.0;
 for(var i=0u;i<4u;i++){
   let id=ids[i];
   let s=dot(weights,select(vec4f(0.0),vec4f(1.0),ids==vec4u(id)));
   if(s>score || (s==score && id<best)){best=id;score=s;}
 }
 if(score<0.5){return 0u;}
 let near=regionRaw(vec2i(floor(p)));
 return best|select(0u,near&32u,(near&31u)==best);
}
fn resolveRegionClaims(base:u32,p:vec2f,entry:vec4u,player:bool)->u32 {
 var answer=base;var best=1e9;
 let lat=90.0-p.y*0.01;let lng=p.x*0.01-180.0;
 for(var i=0u;i<entry.b;i++){
   let c=regionClaims[entry.g+i];
   let flags=u32(c.w+0.5);let id=flags&31u;
   if(((flags&256u)!=0u)!=player){continue;}
   let dx=fract((lng-c.x+180.0)/360.0)*360.0-180.0;
   let dy=lat-c.y;
   let dlat=radians(dy)*0.5;let dlon=radians(dx)*0.5;
   let hav=sin(dlat)*sin(dlat)+cos(radians(lat))*cos(radians(c.y))*sin(dlon)*sin(dlon);
   let dist=12742.0*asin(sqrt(clamp(hav,0.0,1.0)));
   if(dist>c.z||dist>=best){continue;}
   let sponsor=select(id,(flags>>9u)&31u,player);
   let mayCross=(!player&&((flags&128u)!=0u||dist<0.25))||(player&&(flags&16384u)!=0u&&dist<0.25);
   if(!mayCross&&(((base&31u)!=0u&&(base&31u)!=sponsor)||(base&32u)!=0u)){continue;}
   let origin=vec2f((c.x+180.0)*100.0,(90.0-c.y)*100.0);let delta=vec2f(dx,-dy)*100.0;
   if(!regionLand(origin+delta*0.25)||!regionLand(origin+delta*0.5)||!regionLand(origin+delta*0.75)){continue;}
   best=dist;answer=select(id|64u,0u,id==0u);
 }
 return answer;
}
fn regionCode(p:vec2f)->u32 {
 let xy=regionXY(vec2i(floor(p)));
 let entry=textureLoad(regionIndex,vec2i(xy/vec2u(100u)),0);
 if(entry.r==0u||!regionLand(p)){return 0u;}
 let base=smoothPoliticalCode(p);
 if(entry.b==0u){return base;}
 let existing=resolveRegionClaims(base,p,entry,false);
 if((existing&64u)!=0u){return existing;}
 return resolveRegionClaims(existing,p,entry,true);
}
fn regionPaint(base:vec3f,up:vec3f,foot:f32,water:f32,screen:vec2f)->vec3f {
 if(regionStyle.settings.x==0u || water>0.98){return base;}
 let cosLat=length(up.xy);
 let p=vec2f(180.0+degrees(atan2(up.y,up.x)),90.0-degrees(atan2(up.z,cosLat)))*100.0;
 let code=regionCode(p);let id=code&31u;
 if(id==0u){return base;}
 let width=clamp(foot/1113.2*0.64,0.0002,24.0);
 let dx=vec2f(width/max(cosLat,0.05),0.0);let dy=vec2f(0.0,width);
 let neighbors=vec4u(regionCode(p+dx),regionCode(p-dx),regionCode(p+dy),regionCode(p-dy));
 let edges=select(vec4f(0.0),vec4f(0.82),(neighbors&vec4u(31u))!=vec4u(id));
 let edge=max(max(edges.x,edges.y),max(edges.z,edges.w));
 // A subtle dashed inner line shows jurisdiction even if the town was built inside its own existing realm.
 let inner=any((neighbors&vec4u(64u))!=vec4u(code&64u));
 let dash=select(0.0,0.48,inner&&fract((screen.x+screen.y)*0.1)<0.55);
 let far=smoothstep(20.0,800.0,foot);let selected=id==regionStyle.settings.y;
 var strength=mix(0.10,0.76,far)+select(0.0,0.05+0.07*far,selected)+select(0.0,0.11,(code&64u)!=0u);
 if((code&32u)!=0u){strength*=0.7+0.3*smoothstep(-0.2,0.2,sin((screen.x+screen.y)*0.63));}
 let fill=mix(base,regionStyle.colors[id].rgb,strength);
 let stroke=select(vec3f(0.94,0.86,0.65),vec3f(1.0,0.94,0.72),selected);
 return mix(base,mix(fill,stroke,max(edge,dash)),1.0-water);
}
