// The order is the on-disk format of biomes.png: ids start at 1, new biomes append.
// A specific RESOLVE ECO_ID wins over its BIOME_NUM. The baker and game use these same rows.
export type Warmth = "polar" | "cold" | "cool" | "mild" | "warm" | "hot";
export type Moisture = "arid" | "dry" | "seasonal" | "moist" | "wet" | "flooded";

export interface Biome {
  key: string;
  name: readonly [ru: string, en: string];
  warmth: Warmth;
  moisture: Moisture;
  rainSeason?: "winter"; // seasonal climates peak in the local summer unless specified
  far: string; // canopy or ground from orbit
  alt: string; // far colour in patches
  open: string; // exposed ground close up
  cold?: string; // poleward transition within this biome
  resolveBiome?: number;
  resolveRegions?: readonly number[];
}

export const BIOMES = [
  { key: "rainforest", name: ["Влажный тропический лес", "Tropical rainforest"], warmth: "hot", moisture: "wet",
    far: "#1f3a1c", alt: "#284520", open: "#4a6a35", resolveBiome: 1 },
  { key: "dryForest", name: ["Сухой тропический лес", "Tropical dry forest"], warmth: "hot", moisture: "seasonal",
    far: "#3d4a26", alt: "#4f5530", open: "#6a6a3c", resolveBiome: 2 },
  { key: "savanna", name: ["Саванна", "Savanna"], warmth: "hot", moisture: "seasonal",
    far: "#7a7140", alt: "#6b6a3a", open: "#857a48", resolveBiome: 7 },
  { key: "broadleaf", name: ["Широколиственный и смешанный лес", "Broadleaf and mixed forest"], warmth: "mild", moisture: "moist",
    far: "#33482a", alt: "#3c5030", open: "#55663f", resolveBiome: 4 },
  { key: "conifer", name: ["Хвойный лес", "Temperate conifer forest"], warmth: "cool", moisture: "moist",
    far: "#26362a", alt: "#2f3f2c", open: "#4e5a42", resolveBiome: 5 },
  { key: "taiga", name: ["Тайга", "Taiga"], warmth: "cold", moisture: "moist",
    far: "#263224", alt: "#343d2c", open: "#56604a", resolveBiome: 6 },
  { key: "steppe", name: ["Степь", "Temperate grassland"], warmth: "mild", moisture: "dry",
    far: "#77754a", alt: "#6c6d45", open: "#7d7a4e", resolveBiome: 8 },
  { key: "swamp", name: ["Затопляемые луга", "Flooded grassland"], warmth: "warm", moisture: "flooded",
    far: "#3f5236", alt: "#4a5a3c", open: "#4a5a3c", resolveBiome: 9 },
  { key: "mountainMeadow", name: ["Горные луга", "Montane grassland"], warmth: "cool", moisture: "seasonal",
    far: "#6b6a4d", alt: "#5f604a", open: "#6e6c50", resolveBiome: 10 },
  { key: "tundra", name: ["Тундра", "Tundra"], warmth: "polar", moisture: "dry",
    far: "#6a6a55", alt: "#5d6050", open: "#6e6d58", resolveBiome: 11 },
  { key: "mediterranean", name: ["Средиземноморское редколесье", "Mediterranean woodland"], warmth: "warm", moisture: "seasonal", rainSeason: "winter",
    far: "#5d6040", alt: "#6b6847", open: "#6c6a45", resolveBiome: 12 },
  { key: "desert", name: ["Пустыня", "Desert"], warmth: "hot", moisture: "arid",
    far: "#a08a5c", alt: "#8c7a58", open: "#a08a5c", cold: "#8a806a", resolveBiome: 13 },
  { key: "mangrove", name: ["Мангровый лес", "Mangrove"], warmth: "hot", moisture: "flooded",
    far: "#2b4028", alt: "#2f4529", open: "#3f5236", resolveBiome: 14 },
  { key: "ice", name: ["Скалы и льды", "Rock and ice"], warmth: "polar", moisture: "arid",
    far: "#dfe8e6", alt: "#d2dcdc", open: "#dfe8e6", resolveRegions: [0] },
  { key: "tropicalConifer", name: ["Тропический хвойный лес", "Tropical conifer forest"], warmth: "warm", moisture: "seasonal",
    far: "#34472e", alt: "#455635", open: "#62734b", resolveBiome: 3 },
  { key: "temperateRainforest", name: ["Умеренный дождевой лес", "Temperate rainforest"], warmth: "cool", moisture: "wet",
    far: "#203e33", alt: "#2a4b3a", open: "#4b6854", resolveRegions: [179, 351, 359, 365, 563] },
  { key: "coldDesert", name: ["Холодная пустыня", "Cold desert"], warmth: "cold", moisture: "arid",
    far: "#8a806d", alt: "#7b735f", open: "#948974", resolveRegions: [808, 817, 824, 825, 826, 827, 843] },
  { key: "floodedForest", name: ["Затопляемый тропический лес", "Tropical flooded forest"], warmth: "hot", moisture: "flooded",
    far: "#2d4736", alt: "#3b5340", open: "#51624b",
    resolveRegions: [10, 22, 29, 154, 221, 224, 234, 264, 266, 273, 277, 280, 282, 285, 286, 463, 467, 469, 480, 482, 488, 496] },
  { key: "miombo", name: ["Редколесье миомбо", "Miombo woodland"], warmth: "warm", moisture: "seasonal",
    far: "#60633a", alt: "#786a45", open: "#817346", resolveRegions: [36, 39, 42] },
  { key: "fynbos", name: ["Финбош", "Fynbos shrubland"], warmth: "mild", moisture: "seasonal", rainSeason: "winter",
    far: "#696448", alt: "#756451", open: "#827856", resolveRegions: [89] },
] as const satisfies readonly Biome[];

export type BiomeKey = typeof BIOMES[number]["key"];
export const biomeByKey = new Map(BIOMES.map((biome) => [biome.key, biome]));
export const biomeId = (key: BiomeKey): number => BIOMES.findIndex((b) => b.key === key) + 1;
