import type { StyleRole } from "../sim/cultureCatalog";
import type { TemplateId } from "./rules";
// Role of each existing build tool; visual choices never redefine its capacity.
const ROLES = {
  izba:"dwelling",izba5:"dwelling",smithy:"industry",carpentry:"work",pottery:"work",weaver:"work",
  shop:"exchange",tavern:"exchange",gumno:"granary",woodcutter:"yard",sawpit:"industry",quarry:"yard",
  fisher:"yard",barn:"granary",well:"yard",market:"exchange",chapel:"civic",school:"civic",healer:"civic",fireDepot:"civic",
  garden:"yard",hunter:"work",forager:"work",orchard:"yard",apiary:"yard",cellar:"granary",logyard:"yard",stoneyard:"yard",
  warehouse:"granary",townhall:"civic",office:"civic",dig:"yard",museum:"civic",excavation:"yard",restored:"civic",
} as const satisfies Record<TemplateId,StyleRole>;
export const cultureRole=(template:string):StyleRole|null=>Object.hasOwn(ROLES,template)?ROLES[template as TemplateId]:null;
