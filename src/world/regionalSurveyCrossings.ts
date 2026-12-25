import type { VectorTile } from "@mapbox/vector-tile";
import type { Frame } from "./frame";
import { lngLatToTile, tileToLngLat } from "./mercator";
import { WATERWAY_HALF_M, WATERWAY_ZOOM } from "./nature";
import { BANK_CLEARANCE_M, classifySurveyedLeg, isBridgeableRiver, wetShape, type CrossProbe, type WetShape, type XY } from "./regionalCrossing";
import { loadVector } from "./tiles";

type Tile = { x:number; y:number; data:VectorTile };
type Load = (z:number,x:number,y:number)=>Promise<VectorTile|null|undefined>;
const KEY=(x:number,y:number)=>x+":"+y;
const CLEAR=BANK_CLEARANCE_M+WATERWAY_HALF_M+0.1;
export const FINE_TILE_BUDGET=96, FINE_TIME_MS=6_000;
const LIMIT_M=150_000;
type Layer={ z:number; tiles:Map<string,Tile>; shapes:Map<string, WetShape[]|null> };

function readTile(tile:Tile,z:number,frame:Frame):WetShape[]|null {
  if(!Object.keys(tile.data.layers).length)return null; // absent/undecodable is not a land certificate
  const out:WetShape[]=[];
  for(const [name,polygon] of [["water",true],["waterway",false]] as const) {
    const layer=tile.data.layers[name];if(!layer)continue;
    if(!(layer.extent>0 && Number.isFinite(layer.extent)))return null;
    for(let i=0;i<layer.length;i++){
      const f=layer.feature(i),p=f.properties;
      if(p.brunnel==="tunnel" || p.tunnel==="yes")continue;
      if(f.type!==(polygon?3:2))return null;
      const rings=f.loadGeometry().map(r=>r.map(q=>frame.toLocal(...tileToLngLat(z,tile.x+q.x/layer.extent,tile.y+q.y/layer.extent))));
      const shape=wetShape(rings,polygon,isBridgeableRiver(p,polygon));
      if(!shape)return null;
      out.push(shape);
    }
  }
  return out;
}

// Enumerate cores intersecting the swept road, including its dry verge; vector buffers alone are never evidence.
function covered(frame:Frame,z:number,a:XY,b:XY,pad:number,visit:(x:number,y:number)=>boolean):boolean {
  if(![...a,...b].every(v=>Number.isFinite(v)&&Math.abs(v)<LIMIT_M))return false;
  const [west,south]=frame.toLngLat(Math.min(a[0],b[0])-pad,Math.min(a[1],b[1])-pad);
  const [east,north]=frame.toLngLat(Math.max(a[0],b[0])+pad,Math.max(a[1],b[1])+pad);
  if(south < -85.051 || north > 85.051) return false;
  const p=lngLatToTile(west,north,z),q=lngLatToTile(east,south,z),n=2**z;
  if((q.x-p.x+2)*(q.y-p.y+2)>65536)return false;
  const ax=b[0]-a[0],ay=b[1]-a[1];
  for(let x=Math.floor(p.x);x<=Math.floor(q.x);x++)for(let y=Math.floor(p.y);y<=Math.floor(q.y);y++) {
    const [left,top]=frame.toLocal(...tileToLngLat(z,x,y));
    const [right,bottom]=frame.toLocal(...tileToLngLat(z,x+1,y+1));
    let lo=0,hi=1;
    const slab=(at:number,d:number,min:number,max:number)=>{
      if(!d){if(at<min||at>max)hi=-1;return;}
      const t=(min-at)/d,s=(max-at)/d;lo=Math.max(lo,Math.min(t,s));hi=Math.min(hi,Math.max(t,s));
    };
    slab(a[0],ax,left-pad,right+pad);slab(a[1],ay,bottom-pad,top+pad);
    if(lo<=hi&&!visit(((x%n)+n)%n,y))return false;
  }
  return true;
}

export function regionalSurveyCrossings(frame:Frame,baseZoom:number,tiles:Tile[],load:Load=loadVector) {
  const coarse:Layer={z:baseZoom,tiles:new Map(tiles.map(t=>[KEY(t.x,t.y),t])),shapes:new Map()};
  const fine:Layer={z:WATERWAY_ZOOM,tiles:new Map(),shapes:new Map()};
  function shapesFor(layer:Layer,a:XY,b:XY):WetShape[]|null{
    const shapes:WetShape[]=[];
    const known=covered(frame,layer.z,a,b,CLEAR,(x,y)=>{
      const key=KEY(x,y),tile=layer.tiles.get(key);
      if(!tile)return false;
      if(!layer.shapes.has(key)){
        try {layer.shapes.set(key,readTile(tile,layer.z,frame));}
        catch {layer.shapes.set(key,null);}
      }
      const found=layer.shapes.get(key);if(!found)return false;
      for(const shape of found)shapes.push(shape);
      return true;
    });
    return known?shapes:null;
  }
  const probe=(layers:Layer[]):CrossProbe=>(a,b,level)=>{
    const shapes:WetShape[]=[];
    for(const layer of layers){
      const found=shapesFor(layer,a,b);
      if(!found)return {kind:"blocked"};
      shapes.push(...found);
    }
    return classifySurveyedLeg(a,b,level,shapes);
  };
  const crossing=probe([coarse]),strict=probe([coarse,fine]);
  // One shared budget per survey, not per neighbor. Fetch ONLY along proposed new routes.
  // The halo allows the fine planner to shift a coarse route; unloaded alternatives fail closed.
  const tried=new Set<string>();
  let deadline:number|undefined;
  const refineCrossing=async(lines:readonly (readonly XY[])[]):Promise<CrossProbe>=>{
    deadline ??= Date.now()+FINE_TIME_MS;
    const remain=deadline-Date.now();if(remain<=0||tried.size>=FINE_TILE_BUDGET)return strict;
    const pending=new Map<string,[number,number]>();
    const gather=(pad:number)=>{
      for(const line of lines)for(let i=1;i<line.length;i++)covered(frame,fine.z,line[i-1],line[i],pad,(x,y)=>{
        const k=KEY(x,y);if(!fine.tiles.has(k)&&!tried.has(k)&&pending.size+tried.size<FINE_TILE_BUDGET)pending.set(k,[x,y]);
        return pending.size+tried.size<FINE_TILE_BUDGET;
      });
    };
    gather(CLEAR);gather(250);
    const queue=[...pending];let i=0,open=true,timer:ReturnType<typeof setTimeout>|undefined;
    const lane=async()=>{
      while(open&&i<queue.length && Date.now()<deadline!){
        const [key,[x,y]]=queue[i++];tried.add(key);
        try{const data=await load(fine.z,x,y);if(data && open)fine.tiles.set(key,{x,y,data});}
        catch{/* Failed tiles and the absence of a tile are unknown. */}
      }
    };
    try {await Promise.race([Promise.all(Array.from({length:6},lane)),new Promise<void>(r=>{timer=setTimeout(r,remain);})]);}
    finally{open=false;clearTimeout(timer);}
    return strict;
  };
  // Detailed transport corridors have already obtained these exact high-zoom tiles.
  // Reuse them without spending the separate generated-road fetch budget a second time.
  const includeFineTiles=(tiles:readonly Tile[])=>{for(const t of tiles)fine.tiles.set(KEY(t.x,t.y),t);};
  // Secondary independent fine hydro proof for the complete original major
  // bridge line. Do not apply a new-build span limit to an inherited deck.
  const fineDeckShapes=async(lines:readonly (readonly XY[])[]):Promise<(WetShape[]|null)[]>=>{
    await refineCrossing(lines);
    return lines.map(line=>{
      const all=new Set<WetShape>();
      for(let i=1;i<line.length;i++){
        const found=shapesFor(fine,line[i-1],line[i]);if(!found)return null;
        for(const s of found)all.add(s);
      }
      return line.length>=2?[...all]:null;
    });
  };
  return {crossing, refineCrossing,includeFineTiles,fineDeckShapes};
}
