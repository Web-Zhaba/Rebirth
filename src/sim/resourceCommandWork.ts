import { entryGate, nextGate, eraNames, campaignNames } from "./resourceEraText";
import { ITEM_REGISTRY } from "./goods";
import { ERA_IDS,type EraId } from "./epochDefs";
import type { QualityId } from "./itemTypes";
import { RECIPE_BY_ID,RECIPE_CATALOG,recipeLaborHours,type WorkMode } from "./resourceRecipes";
import type {ResourceTown} from "./resourceTown";
import {installMachine,wireMachine,serviceMachine,workplaceAllows,workplaceRecipe,setupWork} from "./resourceTown";
import {batchOf} from "./resourceEvents";
import {RESOURCE_KNOWLEDGE} from "./resourceProgress";
import {startResourceResearch} from "./resourceCampaign";
import type {SimState,Building} from "./types";
import type {Pair,TechRead,WorkRead} from "./resourceRead";
import {BUILDINGS} from "./buildings";
import {jobsOf} from "./fields";
import {siteAccess} from "./resourceLocal";
import {freeQ} from "./resourceNeeds";
const later:Pair=["Нужна более поздняя эпоха","A later era is required"],study:Pair=["Не изучена технология","Knowledge not yet researched"],maint:Pair=["Требуется исправная машина","A serviced machine is needed"],wiring:Pair=["Требуется проводка","Wiring is required"];
const modes:Record<WorkMode,{era:number;label:Pair}>={hand:{era:1,label:["Вручную","By hand"]},manufacture:{era:3,label:["Мануфактура","Manufacture"]},mechanical:{era:4,label:["Машина","Mechanical"]},electric:{era:5,label:["Электропривод","Electric"]}};
const grades:Record<QualityId,Pair>={normal:["обычное","normal"],sturdy:["прочное","sturdy"],masterwork:["мастерское","masterwork"]};
const hardware:Record<string,{era:number;item:string;name:Pair}>={"@install":{era:4,item:"goods.factoryEquipment",name:["Установить машину","Install machine"]},"@service":{era:4,item:"mat.machineParts",name:["Обслужить машину","Service machine"]},"@wire":{era:5,item:"mat.electricalGoods",name:["Подключить к сети","Connect to grid"]}};
function inspect(t:ResourceTown,s:SimState,b:Building,id:string,q:QualityId,mode:string):Pair|undefined {
  const era=s.progress.era,machine=t.economy.machineHours[b.id],wired=t.ledger.owners[t.settlementId+"/installed/"+b.id]?.some(x=>x.itemId==="mat.electricalGoods");
  if(b.state!=="active"||!BUILDINGS[b.template]?.resourceRecipes?.length)return ["Недействующая мастерская","Inactive workplace"];
  if(jobsOf(b,s)<=0)return ["Нет рабочих мест: сначала закрепите поле","No workplaces: assign a field first"];
  if(Object.hasOwn(hardware,id)){const h=hardware[id];if(era<h.era)return later;
    if(id==="@install"&&machine!==undefined||id==="@wire"&&wired||id==="@service"&&machine===100)return ["Уже выполнено","Already complete"];
    if(id!=="@install"&&machine===undefined)return maint;
    const a=siteAccess(t,s);if(!a.stores.some(p=>a.state.owners[p.owner]?.some(x=>x.itemId===h.item&&freeQ(t.ledger,p.owner,x)>0)))return ["Не хватает: "+ITEM_REGISTRY[h.item].names.ru,"Missing: "+ITEM_REGISTRY[h.item].names.en];
    return;
  }
  const base=RECIPE_BY_ID.get(id);if(!base||!workplaceAllows(b,id)||!Object.hasOwn(modes,mode)||!Object.hasOwn(grades,q))return ["Неизвестный режим","Unknown work order"];
  const r=workplaceRecipe(b,base);
  if(r.site==="harvest"&&mode!=="hand")return ["Полевые работы выполняются вручную","Field crops are harvested by hand"];
  if(r.era>era||modes[mode as WorkMode].era>era)return later;
  if(r.unlock&&!s.progress.techs.includes(r.unlock))return study;
  if(q!=="normal"&&(era<(q==="sturdy"?2:3)||!r.outputs.some(o=>ITEM_REGISTRY[o.itemId].qualities?.includes(q))))return ["Недоступный ранг","Unavailable quality"];
  if(r.site==="generator"&&mode!=="hand")return ["Генератор сам подаёт мощность","Generator supplies power itself"];
  if((mode==="mechanical"||mode==="electric"||r.site==="generator")&&!(machine!>0))return maint;
  if(mode==="electric"&&!wired)return wiring;
}
export function setResourceWork(t:ResourceTown,s:SimState,id:number,recipe:string,q:QualityId="normal",mode:string="hand"){
  const b=s.buildings[id];if(!b||inspect(t,s,b,recipe,q,mode))return false;
  return recipe==="@install"?installMachine(t,s,b,s.progress.era as EraId):recipe==="@service"?serviceMachine(t,s,b):recipe==="@wire"?wireMachine(t,s,b,s.progress.era as EraId):setupWork(t.economy,b,recipe,q,mode as WorkMode);
}
export function resourceWorkRead(t:ResourceTown,s:SimState,id:number):WorkRead|null {
  const b=s.buildings[id];if(!b||b.state!=="active"||!BUILDINGS[b.template]?.resourceRecipes?.length)return null;
  const station=t.economy.work[b.id],machine=t.economy.machineHours[b.id],pw=t.economy.power,flow=pw.interval===Math.floor(s.gameMinutes/60)?pw.remaining:0;
  const choices:WorkRead["choices"][number][]=[];
  const a=siteAccess(t,s),supply=(id:string)=>a.stores.reduce((n,x)=>n+(t.ledger.owners[x.owner]??[]).reduce((v,b)=>v+(b.itemId===id?freeQ(t.ledger,x.owner,b):0),0),0);
  for(const [k,h] of Object.entries(hardware))if(h.era<=s.progress.era)choices.push({id:k,name:h.name,inputs:[batchOf(h.item,1)],outputs:[],hours:0,reason:inspect(t,s,b,k,"normal","hand")});
  for(const base of RECIPE_CATALOG){if(!workplaceAllows(b,base.id)||base.era>s.progress.era)continue;
    const r=workplaceRecipe(b,base);
    const n=r.outputs.some(o=>o.byproduct)?{ru:"Смешанное хозяйство",en:"Mixed production"}:r.outputs[0]?ITEM_REGISTRY[r.outputs[0].itemId].names:r.id==="coalPower"?{ru:"Угольная генерация",en:"Coal generation"}:{ru:"Жидкотопливная генерация",en:"Liquid fuel generation"};
    const qualities=r.outputs.some(o=>!!ITEM_REGISTRY[o.itemId].qualities)?Object.keys(grades) as QualityId[]:["normal" as const];
    for(const quality of qualities)for(const mode of Object.keys(modes) as WorkMode[]){if(r.site==="harvest"&&mode!=="hand"||modes[mode].era>s.progress.era||quality==="masterwork"&&s.progress.era<3||quality==="sturdy"&&s.progress.era<2||r.site==="generator"&&mode!=="hand")continue;
      choices.push({id:r.id,name:[n.ru+" · "+modes[mode].label[0]+(quality==="normal"?"":" · "+grades[quality][0]),n.en+" · "+modes[mode].label[1]+(quality==="normal"?"":" · "+grades[quality][1])],mode,quality,
        inputs:r.inputs.map(i=>batchOf(i.ids.find(x=>supply(x)>=i.q)??i.ids[0],i.q)),outputs:r.outputs.map(o=>batchOf(o.itemId,o.q,quality)),hours:recipeLaborHours(r,quality,mode),reason:inspect(t,s,b,r.id,quality,mode)});}
  }
  const isPowered=station?.mode==="electric"||station?.mode==="mechanical";
  const mixed=BUILDINGS[b.template].resourceRecipes?.[0];
  return {id,current:station?.recipe??(mixed?.endsWith("Mixed")?mixed:null),currentMode:station?.mode??"hand",currentQuality:station?.quality??"normal",machine:machine===undefined?["Машина не установлена","No installed machine"]:[`Ресурс машины: ${machine}`,`Machine service: ${machine}`],
    energy:[`Мощность в этом часу: ${flow}`,`Power this hour: ${flow}`],...(isPowered&&(!machine||station.mode==="electric"&&!flow||station.mode==="mechanical"&&supply("raw.coal")<1)?{fallback:["Без снабжения используется ручной труд","Unpowered work falls back to hand labor"] as Pair}:{}),choices};
}
const names:Record<string,Pair>={
carpentry:["Плотницкое дело","Carpentry"],
storage:["Хранение запасов","Storing supplies"],
foraging:["Лесной промысел","Forest craft"],
stonework:["Работа с камнем","Stonework"],
crafts:["Ремёсла","Crafts"],
fishing:["Рыболовство","Fishing"],
gardening:["Огородничество","Gardening"],
trade:["Торговля","Trade"],
orchards:["Садоводство","Orcharding"],
faith:["Общие обряды","Shared rites"],
threefield:["Трёхполье","Three-field rotation"],
healing:["Врачевание","Healing"],
housing:["Просторное жильё","Spacious Housing"],
guildwork:["Цеховое дело","Guild work"],
joinery:["Столярное дело","Joinery"],
stockkeeping:["Учёт запасов","Stock keeping"],
fairs:["Ярмарки","Fairs"],
governance:["Управление","Governance"],
paving:["Мощение","Paving"],
stonebridge:["Каменные мосты","Stone bridges"],
trusses:["Стропильные фермы","Roof trusses"],
cellars:["Погреба","Cellars"],
beekeeping:["Пчеловодство","Beekeeping"],
traderoutes:["Торговые пути","Trade routes"],
districts:["Районное управление","District offices"],
fireBrigade:["Пожарное дело","Fire brigades"],
letters:["Грамота","Literacy"],
...campaignNames};
export function resourceTechRead(t:ResourceTown,s:SimState):TechRead {
  const p=s.progress;return {current:p.era,eras:ERA_IDS.map(id=>({id,name:eraNames[id-1],...(id>1?{entryGate:entryGate(id)}:{}),...(id===p.era&&id<5?{gate:nextGate(id,t.economy.eraStreak.days)}:{}),knowledge:RESOURCE_KNOWLEDGE.filter(k=>k.era===id).map(k=>{
    const active=p.research.active?.techId===k.id,queued=p.research.queue.includes(k.id),known=p.techs.includes(k.id),canStart=!!startResourceResearch(s,k.id);
    return {id:k.id,name:names[k.id]??[k.id,k.id],status:known?["Изучено","Researched"]:active?["Исследуется","In progress"]:queued?["В очереди","Queued"]:canStart?["Доступно","Available"]:["Предпосылки не выполнены","Prerequisites not met"],canStart};})}))};
}
