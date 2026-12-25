import source from "./canon/factions.v1.json";
import compactPads from "./canon/cityPads.v2.json";
import { PADS, COMMUNITY_PADS, compareId, isCanonLand, isLngLat, distanceKm } from "./canon/earth";
import type { EraId } from "./epochDefs";
import type { LngLat, WorldState } from "./worldTypes";
export { CANON_HASH } from "./canon/earth";
export { CANON_VERSION } from "./worldTypes";
export type TextPair=readonly [ru:string,en:string];
const pair=(n:string[]):TextPair=>[n[0],n[1]];
const point=(p:number[]):LngLat=>[p[0],p[1]];
const newPads:Readonly<Record<string,number[]>>=compactPads;
export interface CanonNode {
  id:string; name:TextPair; ownerId:string|null; cultureId:string; lngLat:LngLat; eraId:EraId; population:number;
  role:"capital"|"supplies"|"workshop"|"independent";
}
export interface CanonFaction {
  id:string; key:string; number:number; name:TextPair; color:string; cultureId:string; leaderId:string; capitalId:string;
  region:TextPair; leader:TextPair; symbol:TextPair; policy:TextPair; nodes:readonly CanonNode[];
}
function freeze<T>(value:T):T{
  if(value!==null && typeof value==="object"&&!Object.isFrozen(value)){
    for(const child of Object.values(value))freeze(child);
    Object.freeze(value);
  }return value;
}
export const CANON_FACTIONS:readonly CanonFaction[]=freeze(source.map((f):CanonFaction=>{
  const id="faction."+f.key, cultureId="culture."+f.key;
  const nodes=f.nodes.map((n,i):CanonNode=>{
    const key=f.key+".0"+(i+1), third=f.capitalEra===3;
    return {id:"settlement."+key,name:pair(n.name),ownerId:id,cultureId,lngLat:point(newPads[key]),
      role:(["capital","supplies","workshop"] as const)[i],eraId:(i===0?f.capitalEra:i===1?2:1) as EraId,
      population:(third?[5200,1800,1200]:[3000,1500,1000])[i]};
  });
  return {id,key:f.key,number:f.number,name:pair(f.name),color:f.color,cultureId,leaderId:"leader."+f.key+".01",
    capitalId:nodes[0].id,region:pair(f.region),leader:pair(f.leader),symbol:pair(f.symbol),policy:pair(f.policy),nodes};
}).sort(compareId));
export const CANON_NODES:readonly CanonNode[]=freeze(CANON_FACTIONS.flatMap(f=>f.nodes).sort(compareId));
// Old campaigns keep their exact starting geography (and all existing road/cargo evidence).
// A world must match one complete roster, never a mixture of the two layouts.
export const LEGACY_CANON_NODES:readonly CanonNode[]=freeze(CANON_NODES.map(n=>({...n,lngLat:point(PADS[n.id.slice("settlement.".length)])})));
const padsMatch=(w:Pick<WorldState,"settlements">,nodes:readonly CanonNode[])=>nodes.every(n=>{
 const p=w.settlements[n.id]?.lngLat;return !!p&&p[0]===n.lngLat[0]&&p[1]===n.lngLat[1];
});
export const usesLegacyCityPads=(w:Pick<WorldState,"settlements">)=>padsMatch(w,LEGACY_CANON_NODES);
export const validCityPads=(w:Pick<WorldState,"settlements">)=>padsMatch(w,CANON_NODES)||usesLegacyCityPads(w);
export const cityNodesFor=(w:Pick<WorldState,"settlements">)=>usesLegacyCityPads(w)?LEGACY_CANON_NODES:CANON_NODES;
export const INDEPENDENT_NODES:readonly CanonNode[]=freeze(CANON_FACTIONS.map((f):CanonNode=>({
  id:"community."+f.key+".01",ownerId:null,cultureId:f.cultureId,lngLat:point(COMMUNITY_PADS[f.key]),
  population:34+f.number,eraId:1,role:"independent",name:[f.nodes[0].name[0]+": Слобода",f.nodes[0].name[1]+": Free Borough"],
})));
const byId=new Map(CANON_FACTIONS.map(f=>[f.id,f]));
export const factionCard=(id:string)=>byId.get(id);
const numbers=new Map(CANON_FACTIONS.map(f=>[f.number,f.id]));
export const factionForNumber=(n:number)=>numbers.get(n)??null;
export interface InitialRelation {a:string;b:string;kind:"trade"|"dispute"}
export const INITIAL_RELATIONS:readonly InitialRelation[]=freeze([[2,4],[3,16],[5,12],[6,14],[8,14],[15,16],[17,18],[4,10],[10,11]].map(([x,y],i):InitialRelation=>{
  const [a,b]=[numbers.get(x)!,numbers.get(y)!].sort();return {a,b,kind:i<7?"trade":"dispute"};
}).sort((x,y)=>x.a<y.a?-1:x.a>y.a?1:x.b<y.b?-1:1));
// Can be used by release/save checks without accepting forged canonical identities or repinning changed owners.
export function validateCanon(factions:readonly CanonFaction[]=CANON_FACTIONS):string[]{
  const faults:string[]=[], ids=new Set<string>(), locations:LngLat[]=[];
  if(factions.length!==19)faults.push("faction-count");
  function unique(s:string){if(ids.has(s))faults.push("duplicate:"+s);ids.add(s);}
  for(const f of factions){
    unique(f.id);unique(f.leaderId);unique(f.cultureId);
    if(f.id!=="faction."+f.key||f.cultureId!=="culture."+f.key||f.leaderId!=="leader."+f.key+".01"||f.nodes.length!==3||f.capitalId!==f.nodes[0]?.id)faults.push("identity:"+f.id);
    for(const [i,n] of f.nodes.entries()){
      unique(n.id);
      if(n.id!=="settlement."+f.key+".0"+(i+1)||n.ownerId!==f.id||n.cultureId!==f.cultureId)faults.push("node:"+n.id);
      if(!isLngLat(n.lngLat)||!isCanonLand(n.lngLat)||locations.some(p=>distanceKm(p,n.lngLat)<3))faults.push("pad:"+n.id);
      locations.push(n.lngLat);
    }
  }return faults;
}
