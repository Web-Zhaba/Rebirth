import {it} from 'vitest';
import {mkdirSync,writeFileSync} from 'node:fs';
import {createResourceGame,initialResourceWorld,packResourceGame,resourceGameView,syncLocalWorld,resourceSavePolicy} from '../src/sim/resourceRuntime';
import {factionForNumber} from '../src/sim/worldCanon';
import {foundingPreview} from '../src/sim/worldSeed';
import {RESOURCE_KNOWLEDGE} from '../src/sim/resourceProgress';
import {parseSaveV5} from '../src/sim/saveV5';
import {CANON_VERSION} from '../src/sim/worldTypes';
it.skipIf(!process.env.SCIENCE_QA)('seed a disposable town for the science UI browser check',()=>{
 mkdirSync('.capture',{recursive:true});
 const lngLat=[6.7,51.15] as const;
 const factionId=Array.from({length:19},(_,i)=>factionForNumber(i+1)!).find(id=>foundingPreview(initialResourceWorld(),id,lngLat).allowed)!;
 const v=createResourceGame({canonVersion:CANON_VERSION,name:'Липки',lngLat,factionId,clientNonce:'qa.science'},Date.now(),{lngLat,dry:true,buildable:true});
 if(!v.ok) throw Error(v.reason);
 const w=v.runtime;writeFileSync('.capture/v5.json',JSON.stringify(packResourceGame(w)));writeFileSync('.capture/v4.json',JSON.stringify(resourceGameView(w)));
 // Second disposable fixture: late research one tick from completion, without changing production rules.
 const progress={...w.home.progress,era:3,techs:RESOURCE_KNOWLEDGE.filter(k=>k.era<=2).map(k=>k.id),
   research:{active:{techId:"engineering",done:29.96},queue:[]}};
 const late=packResourceGame(syncLocalWorld({...w,home:{...w.home,progress}}));
 if(!parseSaveV5(late,resourceSavePolicy))throw Error("Invalid late-era QA fixture");
 writeFileSync(".capture/v5-late.json",JSON.stringify(late));
});
