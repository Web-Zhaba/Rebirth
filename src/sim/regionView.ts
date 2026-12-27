import { availablePartnerMarkets } from "./trade";
import { computeLife, lifeLayoutChanged } from "./life";
import { lifeResidentsChanged } from "./lifeResidents";
import { fieldWorkSig } from "./fieldWork";
import { shelterSitesChanged, temporaryShelters } from "./shelters";
import { dayOf } from "./time";
import type { NeighborSceneLife, Region } from "./region";
import type { SimState, TemporaryShelter } from "./types";

interface LifeCache {
  day: number;
  fieldWorkSig: string;
  sim: SimState;
  incoming: SimState["incoming"];
  residents: SimState["residents"];
  households: SimState["households"];
  strada: boolean;
  toloka: SimState["levers"]["toloka"];
  shelters: (TemporaryShelter & { id: number })[];
  life: NeighborSceneLife;
}
interface Cache { hour:number; links:Region["links"]; ids:string; value:Region; life:Map<string,LifeCache> }
const cache=new WeakMap<object,Cache>();

function neighborLifeFor(id:string,local:SimState,store:Map<string,LifeCache>):{life:NeighborSceneLife;shelters:(TemporaryShelter & { id: number })[]}{
  const day=dayOf(local.gameMinutes),fw=fieldWorkSig(local),prev=store.get(id);
  if(prev && prev.day===day && prev.fieldWorkSig===fw && prev.incoming===local.incoming &&
     prev.strada===local.levers.strada && prev.toloka===local.levers.toloka &&
     !lifeResidentsChanged(prev.residents,local.residents,local.fp) && !shelterSitesChanged(prev.households,local.households) &&
     !lifeLayoutChanged(prev.sim,local)){
    return {life:prev.life,shelters:prev.shelters};
  }
  const computed=computeLife(local,day);
  const life:NeighborSceneLife={day:computed.day,trips:computed.trips,rests:computed.rests,lights:computed.lights};
  const shelters=prev && prev.households===local.households ? prev.shelters : temporaryShelters(local.households);
  store.set(id,{day,fieldWorkSig:fw,sim:local,incoming:local.incoming,residents:local.residents,households:local.households,strada:local.levers.strada,toloka:local.levers.toloka,shelters,life});
  return {life,shelters};
}

// The full simulation stays in the worker. Between reports the client shares
// the previous view, so a resident's every ten-minute tick is not a map delta.
export function regionView(region:Region,minutes:number):Region {
  if(!region.neighbors.some(n=>n.local)){
    return region.neighbors.some(n=>n.ordinalInventory)
      ? {...region,neighbors:region.neighbors.map(({ordinalInventory:_inv,...n})=>n)}
      : region;
  }
  const hour=Math.floor(minutes/60), key=region.origin??region;
  const ids=region.neighbors.map(n=>n.id+(n.local?"+":"-")).join("/");
  const previous=cache.get(key);
  if(previous && previous.hour===hour && previous.links===region.links && previous.ids===ids&&previous.value.worldScenes===region.worldScenes){
    if(previous.value.caravans!==region.caravans||previous.value.caravanLog!==region.caravanLog||previous.value.resourceCaravans!==region.resourceCaravans) previous.value={...previous.value,caravans:region.caravans,caravanLog:region.caravanLog,resourceCaravans:region.resourceCaravans};
    return previous.value;
  }
  const lifeStore=previous?.life??new Map<string,LifeCache>();
  const neighbors=region.neighbors.map(({local,ordinalInventory:_inv,expansion:_plan,surveyedTerrain:_terr,...n})=>{
    if(!local)return n;
    const {life,shelters}=neighborLifeFor(n.id,local,lifeStore);
    return {...n,scene:{
      marketApproach:availablePartnerMarkets(local)[0]?.metres??null,
      buildings:local.buildings,
      roads:local.roads,
      techs:local.progress.techs,
      activeTech:local.progress.research.active?.techId??null,
      ...(shelters.length?{shelters}:{}),
      life,
    }};
  });
  const value={...region,neighbors};cache.set(key,{hour,links:region.links,ids,value,life:lifeStore});return value;
}
