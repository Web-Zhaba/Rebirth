import {styleFromId,CLIMATE_NAMES} from "../sim/cultureCatalog";
import type {Pair} from "../sim/resourceRead";
const materials:Record<string,Pair>={earth:["Местная земля","Local earth"],timber:["Дерево","Timber"],stone:["Камень","Stone"],brick:["Кирпич","Brick"]};
/** A caption is derived only from the frozen paid stamp, never from the current polity or inventory. */
export function culturalBuilding(b:{styleId?:string;materialProfileId?:string}){
 const s=styleFromId(b.styleId);
 return s&&s.materialProfileId===b.materialProfileId?{form:s.token.name,climate:CLIMATE_NAMES[s.climate],material:materials[s.materialProfileId]}:null;
}
