// Shared construction standards. Regional towns have no research bonus.
export const BRIDGE_SPANS = { footbridge: 25, bridge: 30, stonebridge: 60 } as const;
const REGIONAL_BRIDGES = { path: "footbridge", dirt: "bridge", stone: "stonebridge" } as const;
export type RegionalRoadLevel = keyof typeof REGIONAL_BRIDGES;
export type BridgeKind = keyof typeof BRIDGE_SPANS;
export const regionalBridgeKind = (level: RegionalRoadLevel): BridgeKind => REGIONAL_BRIDGES[level];

// A pre-existing, positively surveyed mapped deck is not a new bridge
// project. Its full original span can exceed primitive construction limits;
// depict the inheritance with a stronger low-poly model, not a rope span.
export const MAPPED_BRIDGE_MAX_M=1200;
export function mappedRegionalBridgeKind(level:RegionalRoadLevel,length:number):BridgeKind {
 return length>BRIDGE_SPANS.bridge?"stonebridge":length>BRIDGE_SPANS.footbridge&&level==="path"?"bridge":regionalBridgeKind(level);
}
