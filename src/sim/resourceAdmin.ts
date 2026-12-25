import {finishAll} from "./admin";
import {batchOf,creditAvailable} from "./resourceEvents";
import {siteAccess,townPhysicalPorts} from "./resourceLocal";
import type {ResourceTown} from "./resourceTown";
import type {SimState} from "./types";

// The caller owns a detached V5 draft. Only the player's construction bill is waived;
// wood and stone recovered from actual sites use the same physical capacity rules as the clock.
export function finishResourceConstruction(town:SimState,resources:ResourceTown):SimState {
  const wood=townPhysicalPorts(resources,town).creditWood;
  const stone=(at:[number,number],t:number)=>{creditAvailable(siteAccess(resources,town,at),batchOf("raw.stone",Math.round(t*1000)));};
  let next=finishAll(town,wood,stone);
  // A finished excavation may immediately lay its ordered replacement building.
  if(next!==town)next=finishAll(next,wood,stone);
  return next;
}
