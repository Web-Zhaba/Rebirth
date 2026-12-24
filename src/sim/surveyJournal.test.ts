import {it,expect} from "vitest";
import {queueSurveyClock,pollTimes,recoverSurveyJournal,type SurveyInput} from "./surveyJournal";
it("replays 250001 polls without crossing a command or dropping a sleep, including legacy journals",()=>{
 const inputs:SurveyInput[]=[],old:SurveyInput[]=[];let wall=10;
 for(let i=0;i<250001;i++){
   wall+=i===400?80000:i%5===0?251:250;
   if(i===550){const e={t:"speed" as const,speed:4 as const,now:wall};inputs.push(e);old.push(e);}
   queueSurveyClock(inputs,wall);old.push({t:"clock",now:wall});
 }
 expect(inputs.length).toBeLessThan(2000);
 for(const source of [inputs,old]){
   const j=recoverSurveyJournal({regionJournal:{anchor:10,inputs:source}},wall)!;
   expect(j.inputs.length).toBeLessThan(2005);
   let i=0;
   for(const e of j.inputs.slice(0,-2)){
     if(e.t==="clocks"){for(const time of pollTimes(e)){const x=old[i++];if(x.t!=="clock"||time!==x.now)throw Error("lost poll "+i);}}
     else expect(e).toEqual(old[i++]);
   }
   expect(i).toBe(old.length);
 }
});
it("does not mutate the last flushed block when the next timer arrives",()=>{
 const q:SurveyInput[]=[];queueSurveyClock(q,100);const stored=q.slice();queueSurveyClock(q,350);
 expect(stored[0].t==="clocks"&&[...pollTimes(stored[0])]).toEqual([100]);expect(q[0].t==="clocks"&&[...pollTimes(q[0])]).toEqual([100,350]);
});
