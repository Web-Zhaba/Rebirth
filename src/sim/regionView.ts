import { availablePartnerMarkets } from "./trade";
import type { Region } from "./region";
interface Cache { hour:number; links:Region["links"]; ids:string; value:Region }
const cache=new WeakMap<object,Cache>();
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
  const neighbors=region.neighbors.map(({local,ordinalInventory:_inv,expansion:_plan,...n})=>local ? {...n,scene:{marketApproach:availablePartnerMarkets(local)[0]?.metres??null,buildings:local.buildings,roads:local.roads,techs:local.progress.techs,activeTech:local.progress.research.active?.techId??null}} : n);
  const value={...region,neighbors};cache.set(key,{hour,links:region.links,ids,value});return value;
}
