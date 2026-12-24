import type { BiomeKey } from "./biomeCatalog";

type Habitat = "woods" | "open" | "shore" | "any";
interface Species {
  name: readonly [ru: string, en: string];
  hostile: boolean;
  kg: number;
  habitat: Habitat;
  speed: number;
  notice: number;
  behavior: readonly [ru: string, en: string];
}

export const ANIMALS = {
  deer: { name: ["Олень", "Deer"], hostile: false, kg: 5, habitat: "woods", speed: 10, notice: 28, behavior: ["Пасётся у опушек, убегает при приближении.", "Grazes at woodland edges, then flees at an approach."] },
  wolf: { name: ["Волк", "Wolf"], hostile: true, kg: 3, habitat: "woods", speed: 10, notice: 20, behavior: ["Рыскает по лесу, бросается на подошедшего охотника.", "Ranges through woodland and charges an approaching hunter."] },
  moose: { name: ["Лось", "Moose"], hostile: false, kg: 7, habitat: "woods", speed: 8, notice: 19, behavior: ["Держится деревьев, отходит, если подойти близко.", "Stays near trees and retreats when approached closely."] },
  bear: { name: ["Бурый медведь", "Brown bear"], hostile: true, kg: 7, habitat: "woods", speed: 7, notice: 14, behavior: ["Обходит лес, защищается на ближней дистанции.", "Roams woodland and defends itself at close range."] },
  reindeer: { name: ["Северный олень", "Reindeer"], hostile: false, kg: 5, habitat: "open", speed: 9, notice: 25, behavior: ["Переходит с пастбища на пастбище, избегает охотников.", "Moves between grazing spots and avoids hunters."] },
  arcticFox: { name: ["Песец", "Arctic fox"], hostile: true, kg: 1.4, habitat: "open", speed: 8, notice: 9, behavior: ["Обычно бродит в поисках пищи; делает короткий бросок вблизи.", "Forages while roaming; makes a short defensive charge at close range."] },
  hare: { name: ["Заяц", "Hare"], hostile: false, kg: 1.5, habitat: "open", speed: 12, notice: 21, behavior: ["Замирает на открытой местности, затем быстро удирает.", "Pauses in the open, then bolts away quickly."] },
  fox: { name: ["Лисица", "Red fox"], hostile: true, kg: 1.8, habitat: "any", speed: 9, notice: 10, behavior: ["Рыскает по окраинам, делает короткий бросок при тесном контакте.", "Patrols the fringes and makes a short defensive charge at close range."] },
  ibex: { name: ["Горный козёл", "Ibex"], hostile: false, kg: 4, habitat: "open", speed: 8, notice: 23, behavior: ["Пасётся на открытых участках, при опасности отступает.", "Grazes on open ground and retreats from danger."] },
  snowLeopard: { name: ["Снежный барс", "Snow leopard"], hostile: true, kg: 3.5, habitat: "open", speed: 11, notice: 19, behavior: ["Обходит открытые склоны и сближается быстрым рывком.", "Patrols open slopes and closes the distance in a burst."] },
  gazelle: { name: ["Газель", "Gazelle"], hostile: false, kg: 4, habitat: "open", speed: 13, notice: 27, behavior: ["Пасётся на открытом месте и далеко замечает охотника.", "Grazes in the open and spots hunters from far away."] },
  lion: { name: ["Лев", "Lion"], hostile: true, kg: 6, habitat: "open", speed: 11, notice: 23, behavior: ["Бродит по открытой местности, бросается навстречу охотнику.", "Roams open ground and charges toward a hunter."] },
  tapir: { name: ["Тапир", "Tapir"], hostile: false, kg: 6, habitat: "woods", speed: 7, notice: 17, behavior: ["Кормится среди деревьев, уходит при приближении.", "Forages under trees and retreats when approached."] },
  jaguar: { name: ["Ягуар", "Jaguar"], hostile: true, kg: 4, habitat: "woods", speed: 11, notice: 19, behavior: ["Патрулирует лес и атакует из короткого сближения.", "Patrols woodland and charges from short range."] },
  capybara: { name: ["Капибара", "Capybara"], hostile: false, kg: 3, habitat: "shore", speed: 7, notice: 17, behavior: ["Обычно держится берега и отходит от охотника.", "Prefers the shore and shies away from a hunter."] },
  crocodile: { name: ["Крокодил", "Crocodile"], hostile: true, kg: 6, habitat: "shore", speed: 5, notice: 13, behavior: ["Предпочитает берег, выжидает и бросается только вблизи.", "Prefers the shore, lies still and charges only when close."] },
} as const satisfies Record<string, Species>;

export type AnimalKind = keyof typeof ANIMALS;

export const BIOME_ANIMALS = {
  broadleaf: ["deer", "wolf"], conifer: ["deer", "wolf"], taiga: ["moose", "bear"],
  temperateRainforest: ["deer", "bear"], tundra: ["reindeer", "arcticFox"], ice: ["reindeer", "arcticFox"],
  mountainMeadow: ["ibex", "snowLeopard"], coldDesert: ["ibex", "snowLeopard"],
  steppe: ["hare", "fox"], mediterranean: ["hare", "fox"], fynbos: ["gazelle", "lion"],
  desert: ["gazelle", "fox"], dryForest: ["gazelle", "lion"], savanna: ["gazelle", "lion"],
  miombo: ["gazelle", "lion"], tropicalConifer: ["deer", "jaguar"], rainforest: ["tapir", "jaguar"],
  floodedForest: ["capybara", "crocodile"], swamp: ["capybara", "crocodile"], mangrove: ["capybara", "crocodile"],
} as const satisfies Record<BiomeKey, readonly [AnimalKind, AnimalKind]>;
