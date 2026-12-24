import {useLayoutEffect,useRef} from "preact/hooks";
const FOCUSABLE="button,input,select,textarea,a[href],[tabindex]";
const controls=(el:HTMLElement)=>[...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x=>x.tabIndex>=0&&!x.matches(":disabled")&&x.getClientRects().length>0&&getComputedStyle(x).visibility!=="hidden");
/** V5 market only. Its existing full-screen sheet is modal, with keyboard focus kept inside as controls change. */
export function useMarketModal(){
 const ref=useRef<HTMLDialogElement>(null);
 useLayoutEffect(()=>{
   const el=ref.current;if(!el)return;
   const opener=document.activeElement;
   el.showModal();
   const tab=(e:KeyboardEvent)=>{
     if(e.key!=="Tab"||e.defaultPrevented||!el.open)return;
     const nodes=controls(el),first=nodes[0],last=nodes[nodes.length-1],active=document.activeElement;
     if(!first){e.preventDefault();el.focus();return;}
     if(!el.contains(active)||active===el||e.shiftKey&&active===first||!e.shiftKey&&active===last){
       e.preventDefault();(e.shiftKey?last:first).focus();
     }
   };
   document.addEventListener("keydown",tab,true);
   return ()=>{
     document.removeEventListener("keydown",tab,true);el.close();
     if(document.querySelector("dialog[open]"))return;
     // From the town/inspector the originating action may have unmounted. Restore to its stable Town navigation instead.
     const restore=opener instanceof HTMLElement&&opener!==document.body&&opener.isConnected?opener:document.querySelector<HTMLElement>("button[aria-controls='town-panel']");
     restore?.focus({preventScroll:true});
   };
 },[]);
 return ref;
}
