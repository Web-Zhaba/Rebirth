// Pure v1 compact style identities. Never derive old buildings from a current owner or stock.
import factionData from "./canon/factions.v1.json";
import { biomeByKey, type BiomeKey } from "../world/biomeCatalog";
import { isEraId, type EraId } from "./epochDefs";
import type { MaterialRequest } from "./itemTypes";
import type { CultureId, LngLat } from "./worldTypes";

export type Climate = MaterialRequest["climate"];
const climates: readonly Climate[] = ["cold","temperate","dry-hot","humid-hot","mountain-coast"];
export const STYLE_ROLES = ["shelter","dwelling","granary","work","exchange","civic","industry","yard"] as const;
export type StyleRole = typeof STYLE_ROLES[number];
type Pair = readonly [string,string];
export const CLIMATE_NAMES: Record<Climate,Pair> = {
  cold:["Холодный","Cold"],temperate:["Умеренный","Temperate"],"dry-hot":["Жаркий сухой","Hot and dry"],
  "humid-hot":["Жаркий влажный","Hot and humid"],"mountain-coast":["Горы или открытый берег","Mountain or exposed coast"],
};
export const ROLE_NAMES: Record<StyleRole,Pair> = {
  shelter:["Временное укрытие","Temporary shelter"],dwelling:["Дом","Dwelling"],granary:["Склад","Storehouse"],
  work:["Мастерская","Workshop"],exchange:["Торговые ряды","Market stalls"],civic:["Общественный дом","Civic hall"],
  industry:["Производственный корпус","Industrial hall"],yard:["Рабочий двор","Work yard"],
};
export const ARCH_STYLES = ["russian","nordic","timberframe","pagoda","stilt","courtyard","sahel","rondavel","terrace"] as const;
export type ArchStyle = typeof ARCH_STYLES[number];
export const ARCH_STYLE_IDS: readonly CultureId[] = [
  "culture.veche","culture.north","culture.masonry","culture.east_ports","culture.mekong",
  "culture.nile","culture.niger","culture.hills","culture.solstice",
];
export const ARCH_STYLE_META: Record<ArchStyle,{name:Pair;summary:Pair;climate:Climate}> = {
  russian:{name:["Русское зодчество","Russian timber & stone"],summary:["Сруб, повал, тёс и белокаменные палаты","Log srub, flared eaves, plank roofs & white stone"],climate:"cold"},
  nordic:{name:["Северный сруб","Northern timber"],summary:["Крутая крыша, крыльцо, дымоход","Steep gable, porch, chimney"],climate:"cold"},
  timberframe:{name:["Городской фахверк","Half-timber town"],summary:["Нависающий этаж, черепица, мезонин","Jettied floor, tiles, dormer"],climate:"temperate"},
  pagoda:{name:["Восточная пагода","Curved-eave pavilion"],summary:["Изогнутые карнизы, круговая веранда","Upturned eaves, engawa deck"],climate:"temperate"},
  stilt:{name:["Свайный дом","Tropical stilt house"],summary:["Высокие сваи, навес из пальмы","Tall stilts, open veranda, thatch"],climate:"humid-hot"},
  courtyard:{name:["Пустынный двор","Arched courtyard"],summary:["Плоская терраса, арки, башня ветра","Flat roof, arches, windcatcher"],climate:"dry-hot"},
  sahel:{name:["Башни Сахеля","Sahel pier house"],summary:["Глиняные пики и торчащие балки","Clay pinnacles and timber torons"],climate:"dry-hot"},
  rondavel:{name:["Круглый дом","Round thatch compound"],summary:["Цилиндр, конусная крыша, обход","Cylinder drum, cone thatch, ring porch"],climate:"humid-hot"},
  terrace:{name:["Горная терраса","Highland terrace"],summary:["Ступенчатый цоколь и лоджия","Stepped stone plinth and loggia"],climate:"mountain-coast"},
};
type Motif = "porch"|"rack"|"carving"|"brace"|"screen"|"courses"|"terrace"|"piers"|"bay"|"vault"|"slats"|"arcade"|"felt";
type Crown = "gable"|"hip"|"halfhip"|"gambrel";
const token=(name: Pair, arch: ArchStyle, motif: Motif, crown: Crown, wall:string,roof:string,accent:string,bays:2|3|4) =>
  ({name,arch,motif,crown,wall,roof,accent,bays} as const);
// Eight deeply worked architectural traditions shared across the 19 canonical faction identities.
// None maps to the ethnicity of a resident or a political doctrine; legacy cs1/* IDs stay valid.
const forms = {
  lakes:token(["Озёрный сруб","Lakeside timber"],"nordic","porch","gable","#8e7657","#495860","#cfd6cf",3),
  north:token(["Фьордовый дом","Fjord timber"],"nordic","rack","gable","#9b4533","#343b3e","#e4d8be",3),
  veche:token(["Русское зодчество","Russian timber & stone"],"russian","carving","gable","#8c6d4d","#5c5a52","#c8b99e",2),
  masonry:token(["Городской фахверк","Half-timber town"],"timberframe","brace","gambrel","#e3d5ba","#a44f38","#3f2d21",3),
  jade:token(["Осевой двор","Axial court"],"pagoda","screen","hip","#d8cfb6","#2d4d46","#8e362a",4),
  nile:token(["Тенистый двор","Shaded court"],"courtyard","courses","hip","#e7d4ae","#c9a87a","#38838c",3),
  hills:token(["Круглый дом","Round thatch compound"],"rondavel","courses","halfhip","#d5b88f","#9f8145","#6c392d",2),
  niger:token(["Башни Сахеля","Sahel pier house"],"sahel","piers","gable","#c1774b","#9e5635","#3a261b",4),
  solstice:token(["Горная терраса","Highland terrace"],"terrace","terrace","gable","#cbb293","#9c4b36","#c69440",3),
  straits:token(["Южная аркада","Mediterranean arcade"],"courtyard","bay","hip","#e7e1d4","#b5563b","#3d6d8c",3),
  gardens:token(["Садовый бадгир","Windcatcher house"],"courtyard","vault","halfhip","#dec99f","#b98f64","#2e7f94",2),
  mekong:token(["Свайный дом","Tropical stilt house"],"stilt","slats","hip","#a07447","#a98a4a","#3f7b73",4),
  two_coasts:token(["Каменный двор","Stepped stone court"],"terrace","terrace","halfhip","#d2c3a7","#964e3d","#477667",2),
  atlas:token(["Атласский риад","Atlas riad"],"courtyard","arcade","hip","#e4cbaf","#b86c4d","#2f6d82",3),
  monsoon:token(["Дождевая веранда","Rain veranda"],"stilt","porch","hip","#b28056","#785838","#a36835",4),
  steppe:token(["Степной павильон","Steppe oasis court"],"terrace","felt","halfhip","#dfd0b1","#9a6d43","#813830",3),
  east_ports:token(["Восточная пагода","Curved-eave pavilion"],"pagoda","screen","hip","#ddd3bd","#323e49","#612e24",3),
  pacific:token(["Островной навес","Island stilt pavilion"],"stilt","slats","gable","#aa8e63","#b79a58","#3d7682",2),
  swahili:token(["Коралловый круг","Coral round house"],"rondavel","vault","hip","#e0d9c6","#927c4f","#3f6f64",3),
} as const;
type Key = keyof typeof forms;
export type CultureToken = ReturnType<typeof token>;
export const CULTURE_IDS = Object.keys(forms).map(k=>"culture."+k);
const variants: Partial<Record<Key,Record<string,Partial<CultureToken>>>> = {
  solstice:{andes:{},forest:{name:["Лесная галерея","Forest gallery"],arch:"stilt",motif:"slats",crown:"hip",accent:"#537d59"},pampas:{name:["Веранда пампы","Pampas veranda"],arch:"nordic",motif:"porch",crown:"halfhip",accent:"#925f57"}},
  east_ports:{archipelago:{},peninsula:{name:["Полуостровной двор","Peninsula courtyard"],arch:"pagoda",motif:"bay",crown:"hip",accent:"#7b4238"}},
  pacific:{archipelago:{},islands:{name:["Островной навес","Island canopy"],arch:"stilt",motif:"porch",crown:"hip",bays:3},south:{name:["Прибрежный каркас","Coastal frame"],arch:"nordic",motif:"brace",crown:"gable",accent:"#986e58"}},
  swahili:{harbour:{},highland:{name:["Двор нагорья","Highland court"],arch:"rondavel",motif:"terrace",crown:"halfhip"},interior:{name:["Речная рама","River frame"],arch:"stilt",motif:"slats",crown:"hip"}},
  two_coasts:{interior:{},caribbean:{name:["Береговая веранда","Shore veranda"],arch:"stilt",motif:"porch",crown:"hip",accent:"#4c8a88"}},
  steppe:{oasis:{arch:"courtyard",motif:"arcade"},upland:{arch:"terrace",motif:"terrace"},plain:{arch:"terrace",motif:"felt"}},
  monsoon:{delta:{},dry:{arch:"courtyard",motif:"arcade"},coast:{arch:"stilt",motif:"slats"}},
};
const own=(o:object,k:string)=>Object.hasOwn(o,k);
function region(k:Key,c:Climate,p?:LngLat):string {
  const [x,y]=p??[NaN,NaN];
  switch(k){
    case "solstice":return c==="mountain-coast"&&y>-27&&y<6&&x> -83&&x< -63?"andes":c==="humid-hot"?"forest":y< -25?"pampas":"andes";
    case "east_ports":return x>=124&&x<=131&&y>=33&&y<=43?"peninsula":"archipelago";
    case "pacific":return x>=110&&x<=155&&y< -14?"south":x>155||x< -135?"islands":"archipelago";
    case "swahili":return c==="mountain-coast"&&y<6&&y> -8&&x<38?"highland":x<35?"interior":"harbour";
    case "two_coasts":return c==="humid-hot"&&x> -87?"caribbean":"interior";
    case "steppe":return c==="mountain-coast"?"upland":c==="dry-hot"?"oasis":"plain";
    case "monsoon":return c==="dry-hot"?"dry":y<18?"coast":"delta";
    default:return "local";
  }
}
/** Caption and palette before a survey. No confirmed site means no climate, region or material promise. */
export function cultureSummary(cultureId:CultureId,lngLat?:LngLat,climate?:Climate){
  const k=cultureId.slice(8) as Key;
  if(!cultureId.startsWith("culture.")||!own(forms,k))return null;
  const regionVariantId=climate?region(k,climate,lngLat):null;
  const patch=regionVariantId?variants[k]?.[regionVariantId]:undefined;
  const token:CultureToken=patch?{...forms[k],...patch}:forms[k];
  return {cultureId,regionVariantId,climate:climate??null,token};
}
export interface StyleSite {
  biomeKey:BiomeKey; elevationM?:number; exposedCoast?:boolean;
  /** Confirmed buildable earth on dry ground, not an item. Never infer from absent survey data. */
  localEarth:boolean; available:readonly string[];
}
export function climateAt(site:StyleSite):Climate {
  const b=biomeByKey.get(site.biomeKey);
  if(!b)throw new Error("Unrecognised surveyed biome");
  if(site.biomeKey==="mountainMeadow"||(site.elevationM??0)>=1600)return "mountain-coast";
  if(b.warmth==="polar"||b.warmth==="cold")return "cold";
  if(b.warmth==="hot"||b.warmth==="warm"){
    if(b.moisture==="wet"||b.moisture==="flooded"||site.biomeKey==="dryForest")return "humid-hot";
    if(b.moisture==="arid"||site.biomeKey==="savanna")return "dry-hot";
  }
  return site.exposedCoast?"mountain-coast":"temperate";
}
type Material = "earth"|"stone"|"timber"|"brick";
const material=(id:string):Material=>id==="raw.stone"?"stone":id==="mat.brick"?"brick":"timber";
export interface StyleIdentity {
  id:string;cultureId:CultureId;regionVariantId:string;climate:Climate;eraBand:EraId;role:StyleRole;
  kitId:Climate;materialProfileId:Material;token:CultureToken;
}
export interface StyleVariant extends StyleIdentity {materials:MaterialRequest}
export interface StyleContext {cultureId:CultureId;eraId:EraId;role:StyleRole;lngLat?:LngLat;site:StyleSite}
function identity(k:Key,v:string,c:Climate,e:EraId,r:StyleRole,m:Material):StyleIdentity {
  const patch=variants[k]?.[v];
  return {id:["cs1",k,v,c,e,r,m].join("/"),cultureId:"culture."+k,regionVariantId:v,climate:c,kitId:c,eraBand:e,role:r,materialProfileId:m,token:patch?{...forms[k],...patch}:forms[k]};
}
export function resolveStyle({cultureId,eraId,role,site,lngLat}:StyleContext):StyleVariant|null{
  const k=cultureId.slice(8) as Key;
  if(!cultureId.startsWith("culture.")||!own(forms,k)||!isEraId(eraId)||!STYLE_ROLES.includes(role)||!biomeByKey.has(site.biomeKey))return null;
  const c=climateAt(site), stoneFirst=c==="dry-hot"||c==="mountain-coast";
  const first=stoneFirst?["raw.stone","raw.logs","mat.planks"]:["raw.logs","mat.planks","raw.stone"];
  const options=(eraId>=3?["mat.brick",...first]:first).filter(id=>site.available.includes(id));
  if(!site.localEarth&&!options.length)return null;
  const m=options.length?material(options[0]):"earth";
  return {...identity(k,region(k,c,lngLat),c,eraId,role,m),materials:{climate:c,options,localEarth:site.localEarth}};
}
/** Bind the bill B actually charged (null = paid local earth labour), not the preferred estimate. */
export function bindStyleMaterial(style:StyleVariant, paid:string|null):StyleIdentity|null {
  if(paid===null?!style.materials.localEarth:!style.materials.options.includes(paid))return null;
  return identity(style.cultureId.slice(8) as Key,style.regionVariantId,style.climate,style.eraBand,style.role,paid===null?"earth":material(paid));
}
/** Read a frozen, versioned ID without consulting changing culture, climate or stock. */
export function styleFromId(id:unknown):StyleIdentity|null{
  if(typeof id!=="string"||id.length>100)return null;
  const p=id.split("/");if(p.length!==7||p[0]!=="cs1"||!own(forms,p[1])||!climates.includes(p[3] as Climate)||! /^[1-5]$/.test(p[4])||
    !STYLE_ROLES.includes(p[5] as StyleRole)||!["earth","stone","timber","brick"].includes(p[6])||p[6]==="brick"&&Number(p[4])<3)return null;
  const k=p[1] as Key, v=p[2];
  if(variants[k]?!own(variants[k]!,v):v!=="local")return null;
  return identity(k,v,p[3] as Climate,Number(p[4]) as EraId,p[5] as StyleRole,p[6] as Material);
}
export function frozenStyleId(record:object):string|undefined {
  return "styleId" in record&&typeof record.styleId==="string"?record.styleId:undefined;
}
function pointInRing(x:number,y:number,ring:readonly (readonly number[])[]):boolean{
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const xi=ring[i][0],yi=ring[i][1],xj=ring[j][0],yj=ring[j][1];
    if((yi>y)!==(yj>y)&&x<((xj-xi)*(y-yi))/(yj-yi)+xi)inside=!inside;
  }
  return inside;
}
function anchorDistanceKm(lngLat:LngLat,anchor:readonly number[]):number{
  const r=Math.PI/180,dLat=(anchor[1]-lngLat[1])*r,dLng=(anchor[0]-lngLat[0])*r;
  const h=Math.sin(dLat/2)**2+Math.cos(lngLat[1]*r)*Math.cos(anchor[1]*r)*Math.sin(dLng/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
function nearestFactionNodeKm(lngLat:LngLat,nodes:readonly {anchor:readonly number[]}[]):number{
  let best=Infinity;
  for(const n of nodes){const d=anchorDistanceKm(lngLat,n.anchor);if(d<best)best=d;}
  return best;
}
const ARCH_KEYS=new Set(ARCH_STYLE_IDS.map(id=>id.slice(8)));
/** Map any Earth coordinate to a canonical `culture.<key>` using the regional envelopes in
 * factions.v1.json (resolving border overlaps by nearest canonical anchor). Outside all
 * envelopes, fall back to the nearest canonical faction node (preferring `climate` if given). */
export function geoCultureFor(lngLat:LngLat,climate?:Climate):CultureId{
  const [rawLng,rawLat]=lngLat;
  if(!Number.isFinite(rawLng)||!Number.isFinite(rawLat)){
    return (climate&&ARCH_STYLE_IDS.find(id=>ARCH_STYLE_META[forms[id.slice(8) as Key].arch].climate===climate))??ARCH_STYLE_IDS[0];
  }
  const lng=rawLng>180||rawLng< -180?(((rawLng+180)%360)+360)%360-180:rawLng;
  const lat=Math.max(-90,Math.min(90,rawLat));
  const pt:LngLat=[lng,lat];
  let hitKey:string|null=null,hitKm=Infinity;
  for(const f of factionData){
    if(!f.envelopes.some(poly=>pointInRing(lng,lat,poly)))continue;
    const km=nearestFactionNodeKm(pt,f.nodes);
    if(km<hitKm){hitKm=km;hitKey=f.key;}
  }
  if(hitKey&&own(forms,hitKey))return "culture."+hitKey;
  const validPool=factionData.filter(f=>own(forms,f.key));
  const climatePool=climate?validPool.filter(f=>ARCH_STYLE_META[forms[f.key as Key].arch].climate===climate):[];
  const archClimatePool=climate?climatePool.filter(f=>ARCH_KEYS.has(f.key)):[];
  const pool=archClimatePool.length?archClimatePool:climatePool.length?climatePool:validPool;
  let bestKey=ARCH_STYLE_IDS[0].slice(8),bestKm=Infinity;
  for(const f of pool){
    const km=nearestFactionNodeKm(pt,f.nodes);
    if(km<bestKm){bestKm=km;bestKey=f.key;}
  }
  return "culture."+bestKey;
}
