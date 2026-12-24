export const ERA_IDS = [1, 2, 3, 4, 5] as const;
export type EraId = typeof ERA_IDS[number];
export const isEraId = (v: unknown): v is EraId => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 5;
