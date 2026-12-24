// Contract fixtures only: production definitions are provided by the goods and canon registries.
import type {ItemDef, ItemRegistry} from "./itemTypes";
import {CANON_VERSION,WORLD_CURRENCY,type SaveV5} from "./worldTypes";
import {emptyItemLedger} from "./itemLedger";
import {emptyInventoryV2} from "./inventoryV2";
const base:ItemDef={id:"food.grain", names:{ru:"Зерно",en:"Grain"},family:"grain",category:"food",era:1,unit:"kg",quantaPerUnit:1000,massTonnesPerUnit:0.001,capacityGroup:"food",capacityPerUnit:1,cartLoadUnits:100,basePriceMinor:10};
export const CORE_TEST_REGISTRY:ItemRegistry=Object.freeze({
  [base.id]:base,"gear.tool.field.iron":{...base,id:"gear.tool.field.iron",family:"field",era:2,category:"gear",unit:"piece",quantaPerUnit:1,capacityGroup:"goods",qualities:["normal","sturdy","masterwork"],slot:"tool"},
});
export const TEST_PLAYER="settlement.test.01", TEST_OWNER=TEST_PLAYER+"/store/0";
export const CORE_TEST_POLICY:import("./saveV5").SaveV5Policy={items:CORE_TEST_REGISTRY,canon:(kind,id)=>id===({faction:"faction.test",culture:"culture.test",leader:"leader.test.01"})[kind],
 roster:(f,t,seed)=>f.length===1&&t.includes(TEST_PLAYER)&&seed===1,localRef:(r,id)=>r===id,owner:id=>id===TEST_OWNER,resident:id=>id<10};
export function coreFixtureV5():SaveV5 {
  const f="faction.test",c="culture.test",a="account.test";
  return {version:5,city:{name:"Test",lng:25,lat:50,foundedAt:1}, sim:{settlementId:TEST_PLAYER,ledger:emptyItemLedger(),inventory:emptyInventoryV2(),gameMinutes:0},
    world:{canonVersion:CANON_VERSION,seed:1,day:0,playerSettlementId:TEST_PLAYER,
    factions:{[f]:{id:f,canonId:f,leaderId:"leader.test.01",capitalId:TEST_PLAYER,treasuryAccountId:a,doctrine:{},institutions:[]}},
    settlements:{[TEST_PLAYER]:{id:TEST_PLAYER,ownerId:f,cultureId:c,lngLat:[25,50],eraId:1,population:5,mode:"localRef",localRef:TEST_PLAYER,revision:0}},
    territory:{},money:{currency:WORLD_CURRENCY,balances:{[a]:10000},escrow:{}},shipments:{}}};
}
