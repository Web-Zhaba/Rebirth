import type { ToWorker } from "./protocol";
export type SurveyInput=Extract<ToWorker,{t:"cmd"|"speed"|"visibility"}>|{t:"clock";now:number};
// The checkpoint is an ordinary v4 save. Only uncommitted inputs accompany it; offline
// time is never replayed. Restore only gameplay inputs, never a worker control message.
export function recoverSurveyJournal(raw:unknown,now:number) {
  const data=(raw as {regionJournal?:{anchor?:number;inputs?:unknown[]}}|null)?.regionJournal;
  if(!data || !Number.isFinite(data.anchor) || !Array.isArray(data.inputs) || data.inputs.length>250000)return;
  const inputs:SurveyInput[]=[];let end=data.anchor!;
  for(const entry of data.inputs) {
    if(!entry||typeof entry!=="object")return;
    const v=entry as SurveyInput;
    if(v.t==="cmd"){ if(!v.cmd||typeof v.cmd.type!=="string"||!Number.isInteger(v.id)||v.cmd.type==="admin"||v.cmd.type.startsWith("fp"))return; }
    else if(v.t==="clock"||v.t==="speed"||v.t==="visibility"){
      if(!Number.isFinite(v.now)||v.now<data.anchor!-60_000 || (v.t==="speed"&&![0,1,2,4].includes(v.speed)) || (v.t==="visibility"&&typeof v.hidden!=="boolean"))return;
      end=Math.max(end,v.now);
    }else return;
    inputs.push(v);
  }
  const shift=now-end;
  return {anchor:data.anchor!+shift,inputs:[...inputs.map(v=>v.t==="cmd"?{...v,id:-1}:{...v,now:v.now+shift}),
    {t:"visibility" as const,hidden:false,now},{t:"speed" as const,speed:1 as const,now}]};
}
