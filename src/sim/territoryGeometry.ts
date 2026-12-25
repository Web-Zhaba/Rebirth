import {distanceKm,isCanonLand,isEligibleLand,normalizedLng} from "./canon/earth";
import {politicalAddress,politicalXY,politicalCode} from "./canon/politicalTiles";
import {CANON_FACTIONS,usesLegacyCityPads} from "./worldCanon";
import type {LngLat,WorldState} from "./worldTypes";

const numbers=new Map(CANON_FACTIONS.map(r=>[r.id,r.number]));
export const PLAYER_CLAIM_KM=8;
export const TOWN_CLAIM_KM=4;
export interface PoliticalClaim {id:string;at:LngLat;radius:number;code:number;override:boolean;player?:boolean;sponsorCode?:number;legacyCore?:boolean}
export interface TerritoryGeometry {legacy:boolean;claims:readonly PoliticalClaim[];capitals:readonly {id:string;at:LngLat}[]}
const cache=new WeakMap<object,TerritoryGeometry>();
export function forgetGeometry(world:WorldState){cache.delete(world.territory)}
export function territoryGeometry(world:WorldState):TerritoryGeometry{
 let view=cache.get(world.territory);
 if(view)return view;
 const legacy=usesLegacyCityPads(world);
 const claims:PoliticalClaim[]=[];
 for(const n of Object.values(world.settlements).sort((a,b)=>a.id.localeCompare(b.id,"en"))){
   const canonical=CANON_FACTIONS.find(f=>f.nodes.some(node=>node.id===n.id));
   const player=n.id===world.playerSettlementId;
   if(!n.ownerId&&!canonical&&!player)continue;
   const code=n.ownerId?(numbers.get(n.ownerId)??0):0;
   // A transferred or seceding existing city is explicit treaty evidence, not an automatic foreign annexation.
   const override=canonical?n.ownerId!==canonical.id:player?n.ownerId!=="faction."+n.cultureId.slice("culture.".length):!!n.ownerId;
   claims.push({id:n.id,at:n.lngLat,radius:player?PLAYER_CLAIM_KM:TOWN_CLAIM_KM,code,override,
     ...(player&&{player:true,sponsorCode:numbers.get("faction."+n.cultureId.slice("culture.".length))??code,legacyCore:legacy})});
 }
 const capitals=CANON_FACTIONS.map(r=>({id:r.id,at:world.settlements[r.capitalId]?.lngLat??r.nodes[0].lngLat}));
 view={legacy,claims,capitals};cache.set(world.territory,view);return view;
}
export function claimTiles(c:PoliticalClaim):number[]{
 const [lng,lat]=c.at,dy=c.radius/110.5+.002,dx=Math.min(180,dy/Math.max(.05,Math.cos((Math.abs(lat)+dy)*Math.PI/180)));
 const keys=new Set<number>();
 for(let y=Math.max(0,Math.floor(90-lat-dy));y<Math.min(180,Math.floor(90-lat+dy)+1);y++)
   for(let x=Math.floor(lng+180-dx);x<=Math.floor(lng+180+dx);x++)keys.add(y*360+(x%360+360)%360);
 return [...keys];
}
export function claimLists(geometry:TerritoryGeometry){
 const byTile=new Map<number,PoliticalClaim[]>();
 for(const c of geometry.claims)for(const key of claimTiles(c)){
   let list=byTile.get(key);if(!list)byTile.set(key,list=[]);list.push(c);
 }
 return byTile;
}
export function eligible(p:LngLat){return isCanonLand(p)&&isEligibleLand(p)}
export function baseCodeAt(p:LngLat,legacy=false){return eligible(p)?politicalCode(p,legacy):0}
// Resolve the pre-existing cities first, then the player's new charter. The player cannot replace
// any existing legal controller merely by being nearer, even when the baked base is neutral.
function resolveClaims(base:number,p:LngLat,claims:readonly PoliticalClaim[],land:(p:LngLat)=>boolean,player:boolean){
 const baseOwner=base&31;let best=Infinity,answer=base;
 for(const c of claims){
   if(!!c.player!==player)continue;
   const distance=distanceKm(c.at,p);
   if(distance>c.radius||distance>=best)continue;
   // An accession/transfer changes the owner's identity, not the footprint that was granted to
   // the original player charter. Only existing legacy anchors can keep a tiny historical core
   // against a rebaked sphere, and never against a resolved prior legal controller.
   const sponsor=player?c.sponsorCode??c.code:c.code;
   const mayCross=player?!!c.legacyCore&&distance<.25:c.override||distance<.25;
   if(!mayCross&&((baseOwner!==0&&baseOwner!==sponsor)||(base&32)))continue;
   const dx=normalizedLng(p[0]-c.at[0]),dy=p[1]-c.at[1];
   if(![.25,.5,.75].every(t=>land([normalizedLng(c.at[0]+dx*t),c.at[1]+dy*t])))continue;
   best=distance;answer=c.code?c.code|64:0;
 }
 return answer;
}
export function claimCode(base:number,p:LngLat,claims:readonly PoliticalClaim[],land:(p:LngLat)=>boolean=eligible){
 if(!land(p))return 0;
 const existing=resolveClaims(base,p,claims,land,false);
 return existing&64?existing:resolveClaims(existing,p,claims,land,true);
}
const lists=new WeakMap<TerritoryGeometry,Map<number,PoliticalClaim[]>>();
export function pointCode(p:LngLat,g:TerritoryGeometry){
 let byTile=lists.get(g);if(!byTile){byTile=claimLists(g);lists.set(g,byTile)}
 const [tile]=politicalAddress(...politicalXY(p));
 return claimCode(baseCodeAt(p,g.legacy),p,byTile.get(tile)??[]);
}
