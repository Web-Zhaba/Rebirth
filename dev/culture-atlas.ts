// Dev-only contact sheets: real game meshes and facade WGSL, neutral exhibition lighting.
import {buildTownModel} from "../src/map/townModels";
import {BUILDINGS} from "../src/sim/buildings";
import {cultureRole} from "../src/buildings/cultureRole";
import {CULTURE_IDS,resolveStyle} from "../src/sim/cultureCatalog";
import type {EraId} from "../src/sim/epochDefs";
import type {BiomeKey} from "../src/world/biomeCatalog";
import type {Model,XY} from "../src/map/modelGeometry";
import town from "../src/engine/scene/townMesh.wgsl?raw";
import weather from "../src/engine/sky/weather.wgsl?raw";
const section=(s:string,a:string,b:string)=>{const start=s.indexOf(a),end=s.indexOf(b,start);if(start<0||end<=start)throw Error(a);return s.slice(start,end)};
const program=`
struct VsOut{@builtin(position) pos:vec4f,@location(0)n:vec3f,@location(1)c:vec3f,@location(2)f:vec4f,@location(3)xy:vec2f,@location(4)z:f32,@location(5)rel:vec3f,@location(6)lamp:f32};
struct Preview{params:vec4f,lamp:vec4f}; const model=Preview(vec4f(1,0,0,0),vec4f(0));
fn toEcef(n:vec3f)->vec3f{return n;}
@vertex fn vs(@location(0)clip:vec3f,@location(1)p:vec3f,@location(2)n:vec3f,@location(3)c:vec3f,@location(4)f:vec4f)->VsOut{
return VsOut(vec4f(clip,1),n,c,f,p.xy,p.z,vec3f(-.43,.78,-.454),0);}
`+section(weather,"fn hash2(","fn snowGrad(")+section(town,"fn windows(","// The packed road bed sheds snow")+`
let light=.68+.33*max(dot(normalize(v.n),normalize(vec3f(-.5,-.7,.8))),0.);
return vec4f(col*light,1.);}
`;
const params=new URLSearchParams(location.search);
const ALL=params.has("all"),name=(id:string)=>id.replace("culture.","");
type Card={k:string,b:BiomeKey,t:string,e:EraId,label:string,sub:string};
const card=(k:string,b:BiomeKey,t:string,e:EraId,label:string,sub:string):Card=>({k,b,t,e,label,sub});
// Preview captions are supplied by the token that drew the model.
const items:Card[][]=ALL?[CULTURE_IDS.map((x,i)=>card(name(x),"broadleaf","townhall",3,"",String(i+1).padStart(2,"0")+" / общественный дом"))]:
[[card("","taiga","izba",1,"Прежний дом","Без культурного стиля"),card("north","taiga","izba",1,"Северный Пакт","Галерея · крутой скат"),card("veche","taiga","izba",1,"Речное Вече","Наличник · рубленые углы"),card("veche","desert","izba",1,"Речное Вече","Та же культура · сухая жара")],
 [card("nile","desert","izba",1,"Нильская Хартия","Затенённый порог · парапет"),card("mekong","rainforest","izba",1,"Хартия Меконга","Поднятый пол · глубокий карниз"),card("north","mountainMeadow","izba",1,"Северный Пакт","Каменное основание · горы"),card("east_ports","broadleaf","izba",1,"Восточные порты","Модульная решётка · умеренный лес")],
 [card("nile","desert","townhall",2,"II · сельский двор","Земляные стены"),card("nile","desert","townhall",3,"III · городской дом","Кирпич · надстройка"),card("nile","desert","townhall",4,"IV · промышленный","Поднятый ряд верхнего света"),card("nile","desert","townhall",5,"V · электрификация","Парные фонари у входа")]];
async function main(){
 document.body.classList.toggle("all",ALL);document.getElementById("title")!.textContent=ALL?"19 культур в одном климате":"Один дом, разные условия";
 const rows=document.getElementById("rows")!, draw:{canvas:HTMLCanvasElement;m:Model}[]=[];
 for(const [j,row] of items.entries()){
  const h=document.createElement("h2");h.textContent=ALL?"Общественный дом · III эпоха · умеренный лес": ["01 / Прежняя модель и новая адаптация","02 / Жаркие, горные и умеренные районы","03 / Один общественный дом в четырёх эпохах"][j];rows.append(h);
  const el=document.createElement("div");el.className="row";el.style.setProperty("--n",String(row.length));rows.append(el);
  for(const a of row){
    const t=BUILDINGS[a.t],w=t.along/2,d=t.deep/2,ring:XY[]=[[-w,-d],[w,-d],[w,d],[-w,d]];
    const s=a.k?resolveStyle({cultureId:"culture."+a.k,eraId:a.e,role:cultureRole(a.t)!,site:{biomeKey:a.b,localEarth:true,available:a.e>=3?["mat.brick"]:a.b==="desert"?[]:a.b==="mountainMeadow"?["raw.stone"]:["raw.logs"]}}):null;
    const m=buildTownModel(ring,t.height,t.id,{culture:s,front:[0,-1],seed:29});
    const cell=document.createElement("div");cell.className="cell";const canvas=document.createElement("canvas");
    cell.append(canvas);for(const [tag,str] of [["h3",a.label||s?.token.name[0]||""],["p",a.sub]]){const z=document.createElement(tag);z.textContent=str;cell.append(z);}el.append(cell);draw.push({canvas,m});
  }
 }
 const ad=await navigator.gpu?.requestAdapter();if(!ad)throw Error("WebGPU adapter unavailable");
 const dev=await ad.requestDevice(),format=navigator.gpu.getPreferredCanvasFormat(),module=dev.createShaderModule({code:program});
 const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==="error");if(errors.length)throw Error(errors.map(x=>x.message).join("; "));
 const pipe=await dev.createRenderPipelineAsync({layout:"auto",vertex:{module,entryPoint:"vs",buffers:[{arrayStride:64,attributes:[0,1,2,3,4].map((k)=>({shaderLocation:k,offset:k*12,format:k===4?"float32x4":"float32x3"}))}]},fragment:{module,entryPoint:"fs",targets:[{format}]},primitive:{topology:"triangle-list"},depthStencil:{format:"depth24plus",depthWriteEnabled:true,depthCompare:"less-equal"}});
 for(const {canvas,m} of draw){
   canvas.width=canvas.clientWidth*2;canvas.height=canvas.clientHeight*2;
   const W=canvas.width,H=canvas.height,ctx=canvas.getContext("webgpu")!;ctx.configure({device:dev,format,alphaMode:"premultiplied"});
   const p=m.positions,coords=Array.from({length:p.length/3},(_,i)=>{const [x,y,z]=p.slice(i*3,i*3+3);return [.876*x+.482*y,-.226*x+.414*y+.882*z,.426*x-.773*y+.47*z];});
   const mins=[Infinity,Infinity],maxs=[-Infinity,-Infinity];for(const q of coords)for(let k=0;k<2;k++){mins[k]=Math.min(mins[k],q[k]);maxs[k]=Math.max(maxs[k],q[k]);}
   const sc=Math.min(W*.85/(maxs[0]-mins[0]),H*.86/(maxs[1]-mins[1])),data=new Float32Array(coords.length*16);
   coords.forEach(([x,y,d],i)=>data.set([(x-(mins[0]+maxs[0])/2)*sc*2/W,(y-(mins[1]+maxs[1])/2)*sc*2/H,.5-d*.005,...p.slice(i*3,i*3+3),...m.normals.slice(i*3,i*3+3),...m.colors.slice(i*3,i*3+3),...m.facade.slice(i*4,i*4+4)],i*16));
   const upload=(x:Float32Array|Uint32Array,usage:number)=>{const b=dev.createBuffer({size:x.byteLength,usage:usage|GPUBufferUsage.COPY_DST});dev.queue.writeBuffer(b,0,x);return b};
   const v=upload(data,GPUBufferUsage.VERTEX),idx=upload(new Uint32Array(m.indices),GPUBufferUsage.INDEX);
   const tex=dev.createTexture({size:[W,H],format:"depth24plus",usage:GPUTextureUsage.RENDER_ATTACHMENT});
   const enc=dev.createCommandEncoder(),pass=enc.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),loadOp:"clear",storeOp:"store",clearValue:[0,0,0,0]}],depthStencilAttachment:{view:tex.createView(),depthLoadOp:"clear",depthClearValue:1,depthStoreOp:"discard"}});
   pass.setPipeline(pipe);pass.setVertexBuffer(0,v);pass.setIndexBuffer(idx,"uint32");pass.drawIndexed(m.indices.length);pass.end();dev.queue.submit([enc.finish()]);
   await dev.queue.onSubmittedWorkDone();v.destroy();idx.destroy();tex.destroy();
 }
 document.body.dataset.ready="1";
}
main().catch(e=>{document.getElementById("fail")!.textContent=String(e);document.body.dataset.ready="error"});
