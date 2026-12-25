// Optional cartographic surface, in geodetic coordinates. Palette and pixels are supplied by the view.
struct RegionStyle { colors:array<vec4f,32>, settings:vec4u }
@group(1) @binding(10) var regions:texture_2d<u32>;
@group(1) @binding(11) var<uniform> regionStyle:RegionStyle;
@group(1) @binding(12) var regionIndex:texture_2d<u32>;

fn regionCode(p:vec2f)->u32 {
 let f=vec2i(floor(p));
 let xy=vec2u(u32((f.x%36000+36000)%36000),u32(clamp(f.y,0,17999)));
 let index=textureLoad(regionIndex,vec2i(xy/vec2u(100u)),0).r;
 if(index==0u){return 0u;}
 let i=index-1u;
 return textureLoad(regions,vec2i(vec2u(i%32u,i/32u)*100u+xy%vec2u(100u)),0).r;
}
fn regionPaint(base:vec3f,up:vec3f,foot:f32,water:f32,screen:vec2f)->vec3f {
 if(regionStyle.settings.x==0u || water>0.98){return base;}
 let cosLat=length(up.xy);
 let p=vec2f(180.0+degrees(atan2(up.y,up.x)),90.0-degrees(atan2(up.z,cosLat)))*100.0;
 let code=regionCode(p);
 let id=code&31u;
 if(id==0u){return base;}
 let width=clamp(foot/1113.2*0.64,0.0002,24.0);
 let dx=vec2f(width/max(cosLat,0.05),0.0);
 let dy=vec2f(0.0,width);
 let key=id; // one exterior border, even when an administrative cell belongs to the same realm
 let neighbors=vec4u(regionCode(p+dx),regionCode(p-dx),regionCode(p+dy),regionCode(p-dy));
 let edges=select(vec4f(0.0),vec4f(0.78),(neighbors&vec4u(31u))!=vec4u(key));
 let edge=max(max(edges.x,edges.y),max(edges.z,edges.w));
 let far=smoothstep(20.0,800.0,foot);
 let selected=id==regionStyle.settings.y;
 var strength=mix(0.10,0.76,far)+select(0.0,0.05+0.07*far,selected)+select(0.0,0.08,(code&64u)!=0u);
 if((code&32u)!=0u){strength*=0.7+0.3*smoothstep(-0.2,0.2,sin((screen.x+screen.y)*0.63));}
 let fill=mix(base,regionStyle.colors[id].rgb,strength);
 let stroke=select(vec3f(0.94,0.86,0.65),vec3f(1.0,0.94,0.72),selected);
 return mix(base,mix(fill,stroke,edge),1.0-water);
}