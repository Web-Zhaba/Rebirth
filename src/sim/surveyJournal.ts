import type { ToWorker } from "./protocol";
type Poll={t:"clock";now:number};
// Up to 128 consecutive polls, losslessly encoded as [wall-time delta, repetitions] pairs.
type Polls={t:"clocks";now:number;last:number;count:number;runs:number[]};
export type SurveyInput=Extract<ToWorker,{t:"cmd"|"speed"|"visibility"}>|Poll|Polls;
const LIMIT=128;
export function queueSurveyClock(inputs:SurveyInput[],now:number){
  const a=inputs.at(-1);
  if(a?.t==="clocks" && a.count<LIMIT && Number.isSafeInteger(now) && Number.isSafeInteger(a.last) && now>=a.last){
    const delta=now-a.last,runs=a.runs.slice();
    if(runs.length && runs[runs.length-2]===delta)runs[runs.length-1]++;
    else runs.push(delta,1);
    // Keep an earlier persistence snapshot immutable while the live journal grows.
    inputs[inputs.length-1]={...a,last:now,count:a.count+1,runs};
  }else inputs.push({t:"clocks",now,last:now,count:1,runs:[]});
}
export function* pollTimes(p:Polls):Generator<number>{
  let now=p.now;yield now;
  for(let i=0;i<p.runs.length;i+=2)for(let k=0;k<p.runs[i+1];k++){now+=p.runs[i];yield now;}
}
function validRun(p:Polls){
 if(!Number.isSafeInteger(p.now)||!Number.isSafeInteger(p.last)||!Number.isInteger(p.count)||p.count<1||p.count>LIMIT||
    !Array.isArray(p.runs)||p.runs.length%2!==0||p.runs.length>2*(LIMIT-1))return false;
 let count=1,last=p.now;
 for(let i=0;i<p.runs.length;i+=2){const [delta,n]=[p.runs[i],p.runs[i+1]];if(!Number.isSafeInteger(delta)||delta<0||!Number.isInteger(n)||n<1||n>=LIMIT)return false;count+=n;last+=n*delta;}
 return count===p.count && last===p.last;
}
// The checkpoint is an ordinary v4 save. Only uncommitted inputs accompany it; offline
// time is never replayed. Restore only gameplay inputs, never a worker control message.
export function recoverSurveyJournal(raw:unknown,now:number) {
  const data=(raw as {regionJournal?:{anchor?:number;inputs?:unknown[]}}|null)?.regionJournal;
  if(!data || !Number.isFinite(data.anchor) || !Array.isArray(data.inputs))return;
  const inputs:SurveyInput[]=[];let end=data.anchor!;
  for(const entry of data.inputs) {
    if(!entry||typeof entry!=="object")return;
    const v=entry as SurveyInput;
    if(v.t==="cmd"){ if(!v.cmd||typeof v.cmd.type!=="string"||!Number.isInteger(v.id)||v.cmd.type==="admin"||v.cmd.type.startsWith("fp"))return; }
    else if(v.t==="clock"||v.t==="speed"||v.t==="visibility"||v.t==="clocks"){
      if(!Number.isFinite(v.now)||v.now<data.anchor!-60_000 || (v.t==="speed"&&![0,1,2,4].includes(v.speed)) || (v.t==="visibility"&&typeof v.hidden!=="boolean")||(v.t==="clocks"&&!validRun(v)))return;
      end=Math.max(end,v.t==="clocks"?v.last:v.now);
    }else return;
    if(v.t==="clock")queueSurveyClock(inputs,v.now);else inputs.push(v);
    if(inputs.length>250000)return; // cap blocks / gameplay actions, not individual polls
  }
  const shift=now-end;
  return {anchor:data.anchor!+shift,inputs:[...inputs.map(v=>v.t==="cmd"?{...v,id:-1}:v.t==="clocks"?{...v,now:v.now+shift,last:v.last+shift}:{...v,now:v.now+shift}),
    {t:"visibility" as const,hidden:false,now},{t:"speed" as const,speed:1 as const,now}]};
}
