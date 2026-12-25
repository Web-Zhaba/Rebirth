import {signal} from "@preact/signals";
import {useEffect,useRef,useState} from "preact/hooks";
import {attachRealmNames} from "../view/realmNames";
import {L} from "../i18n";
import {sampleTerritory,territoryRaster} from "../sim/territoryRaster";
import type {View,LngLat} from "../view/view";
import type {ResourcePort} from "./resourcePort";

const key="rebirth.map.stateBorders";
function read(){try{return localStorage.getItem(key)==="1"}catch{return false}}
export const bordersShown=signal(read());
export function setBordersShown(on:boolean){bordersShown.value=on;try{localStorage.setItem(key,on?"1":"0")}catch{/* session only */}}

// The GPU paint and hit test use the SAME immutable administrative snapshot. Camera moves do not request data.
export function useTerritoryMap(port:ResourcePort|null,view:View,visible:boolean,selected="",choose?:(id:string,at:LngLat)=>void){
 const chooseRef=useRef(choose);chooseRef.current=choose;
 const rev=port?.atlasRevision?.value??0;
 const [result,set]=useState<{port:ResourcePort;rev:number;pixels:ReturnType<typeof territoryRaster>}|null>(null);
 const [failed,fail]=useState(false),[retry,tick]=useState(0);
 useEffect(()=>{
   if(!port||!visible||result?.port===port&&result.rev===rev)return;
   let live=true;fail(false);
   void (port.territories?.()??Promise.resolve({legacy:false,claims:[],capitals:[]})).then(cells=>{
     if(live)set({port,rev,pixels:territoryRaster(cells)});
   }).catch(()=>{if(live)fail(true)});
   return ()=>{live=false};
 },[port,rev,visible,retry]);
 const pixels=visible&&port&&result?.port===port&&result.rev===rev?result.pixels:null;
 useEffect(()=>{
   if(!port||!visible||!pixels)return;
   return attachRealmNames(view,port.roster.map(r=>({id:r.id,name:L(...r.name),color:r.color,at:[...(pixels.capitals.find(c=>c.id===r.id)?.at??r.nodes[0].lngLat)]})),choose?(id,at)=>chooseRef.current?.(id,at):undefined);
 },[view,port,visible,pixels,!!choose]);
 const last=useRef<ReturnType<typeof territoryRaster>|null>(null);
 useEffect(()=>{
   const colors:string[]=[];for(const r of port?.roster??[])colors[r.number]=r.color;
   view.setRegions?.(pixels,colors,port?.roster.find(r=>r.id===selected)?.number??0);
   last.current=pixels;
 },[view,pixels,port,selected]);
 useEffect(()=>()=>{if(last.current)view.setRegions?.(null,[],0)},[view]);
 return {failed,retry:()=>tick(n=>n+1),ready:!!pixels,at:(p:LngLat)=>{const n=pixels?sampleTerritory(pixels,p)&31:0;return n?port?.roster.find(r=>r.number===n):undefined}};
}
export function WorldBorders({port,view}:{port:ResourcePort;view:View}){
 useTerritoryMap(port,view,bordersShown.value);
 return null;
}
