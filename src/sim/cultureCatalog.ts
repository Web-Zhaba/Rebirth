// Pure v1 compact style identities. Never derive old buildings from a current owner or stock.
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
type Motif = "porch"|"rack"|"carving"|"brace"|"screen"|"courses"|"terrace"|"piers"|"bay"|"vault"|"slats"|"arcade"|"felt";
type Crown = "gable"|"hip"|"halfhip"|"gambrel";
const token=(name: Pair, motif: Motif, crown: Crown, wall:string,roof:string,accent:string,bays:2|3|4) =>
  ({name,motif,crown,wall,roof,accent,bays} as const);
// Imagined civil building grammars; none maps to the ethnicity of a resident or a political doctrine.
const forms = {
  lakes:token(["Озёрная веранда","Lakeside porch"],"porch","gable","#a18d6a","#595b53","#536f79",3),
  north:token(["Портовая галерея","Wharf gallery"],"rack","gable","#a56a4c","#474c49","#d9bf92",3),
  veche:token(["Резной наличник","Carved lintel"],"carving","halfhip","#997456","#685948","#729080",2),
  masonry:token(["Рядовой дом","Street-front house"],"brace","gambrel","#c4ac87","#775548","#544c46",3),
  jade:token(["Осевой двор","Axial court"],"screen","hip","#aeaa92","#4d5a58","#815344",4),
  nile:token(["Тенистый двор","Shaded court"],"courses","hip","#d0b38b","#b79771","#618b91",3),
  hills:token(["Каменный пояс","Stone belt"],"courses","halfhip","#ac8c75","#736856","#9b5b4e",2),
  niger:token(["Рельефные устои","Relief piers"],"piers","gable","#c5916f","#98745a","#805741",4),
  solstice:token(["Террасный цоколь","Terraced base"],"terrace","gable","#ab927d","#856454","#be905f",3),
  straits:token(["Выступающий эркер","Projecting bay"],"bay","hip","#b6a387","#7e594f","#685848",3),
  gardens:token(["Сводчатая ниша","Vaulted recess"],"vault","halfhip","#b99a79","#9a806f","#5c8586",2),
  mekong:token(["Речная галерея","River gallery"],"slats","hip","#af8c61","#796f50","#648579",4),
  two_coasts:token(["Двор-площадка","Platform court"],"terrace","halfhip","#c0a184","#8f6656","#a25f4d",2),
  atlas:token(["Тенистый проход","Shaded passage"],"arcade","hip","#c6aa89","#827963","#718b89",3),
  monsoon:token(["Дождевая веранда","Rain veranda"],"porch","hip","#b59379","#92684f","#7a6759",4),
  steppe:token(["Тканая полоса","Woven band"],"felt","halfhip","#bead8b","#9a886a","#845d54",3),
  east_ports:token(["Модульная решётка","Modular screen"],"screen","halfhip","#bcae93","#4f5859","#685648",3),
  pacific:token(["Открытая лоджия","Open loggia"],"slats","gable","#ac946d","#766c50","#557f80",2),
  swahili:token(["Каменный портик","Stone portico"],"vault","hip","#bfbaa1","#847e66","#627b6b",3),
} as const;
type Key = keyof typeof forms;
export type CultureToken = ReturnType<typeof token>;
export const CULTURE_IDS = Object.keys(forms).map(k=>"culture."+k);
const variants: Partial<Record<Key,Record<string,Partial<CultureToken>>>> = {
  solstice:{andes:{},forest:{name:["Лесная галерея","Forest gallery"],motif:"slats",crown:"hip",accent:"#728b68"},pampas:{name:["Веранда пампы","Pampas veranda"],motif:"porch",crown:"halfhip",accent:"#925f57"}},
  east_ports:{archipelago:{},peninsula:{name:["Полуостровной двор","Peninsula courtyard"],motif:"bay",crown:"hip",accent:"#855c54"}},
  pacific:{archipelago:{},islands:{name:["Островной навес","Island canopy"],motif:"porch",crown:"hip",bays:3},south:{name:["Прибрежный каркас","Coastal frame"],motif:"brace",crown:"gable",accent:"#986e58"}},
  swahili:{harbour:{},highland:{name:["Двор нагорья","Highland court"],motif:"terrace",crown:"halfhip"},interior:{name:["Речная рама","River frame"],motif:"slats",crown:"hip"}},
  two_coasts:{interior:{},caribbean:{name:["Береговая веранда","Shore veranda"],motif:"porch",crown:"hip",accent:"#6f9290"}},
  steppe:{oasis:{motif:"arcade"},upland:{motif:"terrace"},plain:{}},
  monsoon:{delta:{},dry:{motif:"arcade"},coast:{motif:"slats"}},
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
