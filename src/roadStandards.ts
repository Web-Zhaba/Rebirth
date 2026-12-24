// Shared construction standards. Regional towns have no research bonus.
export const BRIDGE_SPANS = { footbridge: 25, bridge: 30, stonebridge: 60 } as const;
const REGIONAL_BRIDGES = { path: "footbridge", dirt: "bridge", stone: "stonebridge" } as const;
export type RegionalRoadLevel = keyof typeof REGIONAL_BRIDGES;
export type BridgeKind = keyof typeof BRIDGE_SPANS;
export const regionalBridgeKind = (level: RegionalRoadLevel): BridgeKind => REGIONAL_BRIDGES[level];
