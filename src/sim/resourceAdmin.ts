import {ADMIN,finishAll} from "./admin";
import {ITEM_REGISTRY} from "./goods";
import {createItemLedger} from "./itemLedger";
import {batchOf,creditAvailable} from "./resourceEvents";
import {siteAccess,townPhysicalPorts} from "./resourceLocal";
import {RESOURCE_KNOWLEDGE} from "./resourceProgress";
import type {EraId} from "./epochDefs";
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

// Dev-only admin grant: credits physical batches to the camp store without capacity limits.
export function grantResourceStock(town:SimState,resources:ResourceTown):boolean {
  const owner=siteAccess(resources,town).stores[0]?.owner;
  if(!owner)return false;
  const ledger=createItemLedger(resources.ledger,ITEM_REGISTRY);
  const fieldTools=Math.floor(ADMIN.grant/2),shopTools=ADMIN.grant-fieldTools;
  const lots:([string,number])[]=[
    ["food.grain",ADMIN.grant*1000],["raw.logs",ADMIN.grant*1000],["mat.planks",ADMIN.grant*1000],["raw.stone",ADMIN.grant*1000],
    ["gear.clothing.shirt",ADMIN.grant],["goods.dishes",ADMIN.grant],["goods.furnishings",ADMIN.grant],
    ["gear.tool.field.simple",fieldTools],["gear.tool.workshop.simple",shopTools],
  ];
  return lots.every(([id,q])=>ledger.putProduction(owner,batchOf(id,q)));
}

// Dev-only admin unlock: raises era to 5 and marks every V5 knowledge item researched.
export function unlockResourceAll(s:SimState):SimState {
  const have=new Set(s.progress.techs);
  const techs=[...s.progress.techs,...RESOURCE_KNOWLEDGE.filter(k=>!have.has(k.id)).map(k=>k.id)];
  return {...s,progress:{...s.progress,era:5 as EraId,techs,research:{active:null,queue:[]},insights:[]}};
}

// Dev-only admin era advance: steps to the next V5 era (capped at 5).
export function nextResourceEra(s:SimState):SimState {
  return s.progress.era<5?{...s,progress:{...s.progress,era:(s.progress.era+1) as EraId}}:s;
}
