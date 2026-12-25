import { CANON_NODES, INDEPENDENT_NODES } from "../../sim/worldCanon";
import { RESOURCE_V5_ENABLED } from "../../sim/saveNamespace";
import { RESOURCE_V5_PRIVATE_QA } from "../../sim/resourceProtocol";
import type { WorldSceneMarker, Region } from "../../sim/region";
const enabled=RESOURCE_V5_ENABLED||RESOURCE_V5_PRIVATE_QA;
const initial:WorldSceneMarker[]=[...CANON_NODES,...INDEPENDENT_NODES].map(n=>({
 id:n.id,name:[...n.name],lng:n.lngLat[0],lat:n.lngLat[1],population:n.population,cultureId:n.cultureId,eraId:n.eraId,mode:"aggregate"
}));
export function sceneMarkers(region:Region|undefined):readonly WorldSceneMarker[]{
 return region?.worldScenes??(!region&&enabled?initial:[]);
}
