import {useEffect,useRef,useState} from "preact/hooks";
import type {Reply} from "./resourcePort";
import {reason,unavailable} from "./resourceText";
// A late quote, survey or inventory can never enable someone else's action.
export function useRead<T>(key:string,read:()=>Promise<T>,revision=0){
 const [saved,set]=useState<{key:string;value?:T;failed?:boolean}|null>(null),[retry,tick]=useState(0);
 const ref=useRef(read);ref.current=read;
 useEffect(()=>{if(!key)return;let active=true;const query=ref.current;Promise.resolve().then(query).then(value=>{if(active)set({key,value})},()=>{if(active)set({key,failed:true})});return ()=>{active=false}},[key,revision,retry]);
 return {value:key&&saved?.key===key?saved.value:undefined,failed:!!key&&saved?.key===key&&!!saved.failed,reload:()=>tick(n=>n+1)}
}
export function useAction(){
 const gate=useRef(false),[busy,setBusy]=useState(false),[message,set]=useState("");
 const run=async(action:()=>Promise<Reply>,done?:()=>void)=>{if(gate.current)return;gate.current=true;setBusy(true);set("");
 try{const r=await action();if(!r.ok)set(reason(r.reason));else done?.()}catch{set(unavailable())}finally{gate.current=false;setBusy(false)}};
 return {busy,message,run};
}
