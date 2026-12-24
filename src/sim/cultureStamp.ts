import type { WorldSettlement } from "./worldTypes";
import { bindStyleMaterial,resolveStyle,styleFromId,type StyleRole,type StyleSite,type StyleVariant } from "./cultureCatalog";

export interface BuildingStyleStamp { styleId:string; materialProfileId:string }
/** A worker may plan with surveyed availability, but must freeze the material it actually paid for. */
export function planLocalStyle(settlement:Pick<WorldSettlement,"cultureId"|"eraId"|"lngLat">,role:StyleRole,site:StyleSite):StyleVariant|null{
  return resolveStyle({...settlement,role,site});
}
export function stampPaidStyle(plan:StyleVariant,paidItem:string|null):BuildingStyleStamp|null {
  const visual=bindStyleMaterial(plan,paidItem);
  return visual?{styleId:visual.id,materialProfileId:visual.materialProfileId}:null;
}
export function isStyleStamp(s:unknown):s is BuildingStyleStamp{
  if(!s||typeof s!=="object"||!("styleId" in s)||!("materialProfileId" in s))return false;
  const visual=styleFromId(s.styleId);
  return visual!==null&&visual.materialProfileId===s.materialProfileId;
}
