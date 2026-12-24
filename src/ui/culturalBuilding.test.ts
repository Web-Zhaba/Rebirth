import {describe,it,expect} from "vitest";
import {culturalBuilding} from "./culturalBuilding";
describe("paid cultural building caption",()=>{
 it("describes the paid frozen form, material and climate",()=>{const stamp={styleId:"cs1/nile/local/dry-hot/1/dwelling/earth",materialProfileId:"earth"};expect(culturalBuilding(stamp)).toEqual({form:["Тенистый двор","Shaded court"],climate:["Жаркий сухой","Hot and dry"],material:["Местная земля","Local earth"]})});
 it("never promises a style from an unstamped or contradictory record",()=>{expect(culturalBuilding({})).toBeNull();expect(culturalBuilding({styleId:"cs1/nile/local/dry-hot/1/dwelling/earth",materialProfileId:"timber"})).toBeNull()});
});
