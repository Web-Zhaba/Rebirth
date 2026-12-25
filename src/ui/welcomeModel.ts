import type { IconName } from "./icons";
import { storedChoice } from "./preferenceModel";
import { L } from "../i18n";

export const WELCOME_SEEN_VALUES = ["0", "1"] as const;

export function parseWelcomeSeen(raw: string | null): boolean {
  return storedChoice(raw, WELCOME_SEEN_VALUES, "0") === "1";
}

export interface WelcomeVisibilityInput {
  loaded: boolean;
  hasCity: boolean;
  hasLoadFailure: boolean;
  seen: boolean;
  manualOpen: boolean;
}

export function shouldShowWelcome(input: WelcomeVisibilityInput): boolean {
  if (input.manualOpen) return true;
  return input.loaded && !input.hasLoadFailure && !input.hasCity && !input.seen;
}

export interface WelcomeCard {
  id: "goal" | "world" | "heritage" | "growth";
  icon: IconName;
  title: string;
  body: string;
  imageAlt: string;
}

export const WELCOME_CARDS: readonly WelcomeCard[] = [
  {
    id: "goal",
    icon: "town",
    title: L("Выжить и вырасти", "Survive and grow"),
    body: L(
      "Дойдите до 100 жителей и 12 технологий, чтобы открыть Эпоху II («Деревня»).",
      "Reach 100 residents and 12 technologies to unlock Era II (“Village”).",
    ),
    imageAlt: L(
      "Поселение с домами, полем, рынком и храмом у реки",
      "A settlement with houses, a field, a market and a temple by a river",
    ),
  },
  {
    id: "world",
    icon: "dirt",
    title: L("Реальная карта и дороги", "Real map and roads"),
    body: L(
      "Климат и рельеф настоящие. Службы и работа доходят только по дорогам; время идёт лишь пока открыта игра.",
      "Real terrain and climate. Jobs and services reach only along roads; time runs only while the game is open.",
    ),
    imageAlt: L(
      "Зимние дороги и лесорубы за работой в заснеженном лесу",
      "Winter roads and woodcutters working in a snowy forest",
    ),
  },
  {
    id: "heritage",
    icon: "museum",
    title: L("Раскопы и музеи", "Digs and museums"),
    body: L(
      "Раскопы открывают старый город. Восстановление зданий и выставки находок в музее (на старом фундаменте) ускоряют науку.",
      "Digs uncover the old city. Restoring buildings and exhibiting finds in a museum (on an old foundation) speed up research.",
    ),
    imageAlt: L(
      "Восстановленное историческое здание у каменной дороги",
      "A restored historic building beside a stone road",
    ),
  },
  {
    id: "growth",
    icon: "townhall",
    title: L("Ратуша и дневник", "Town Hall and journal"),
    body: L(
      "После 150 жителей нужна Ратуша — там выбирают республику или монархию. Летопись и статьи о месте хранятся в Дневнике.",
      "Past 150 residents, build a Town Hall to choose a republic or monarchy. Chronicle and local articles live in the Journal.",
    ),
    imageAlt: L(
      "Большой осенний город с кварталами домов у леса",
      "A large autumn town with districts of houses by the forest",
    ),
  },
];

export interface WelcomeCopy {
  title: string;
  lead: string;
  footNote: string;
  actionLabel: string;
}

export function welcomeCopy(hasCity: boolean,realmCampaign=false): WelcomeCopy {
  return {
    title: hasCity ? L("Как устроена игра", "How the game works") : L("Добро пожаловать в Rebirth", "Welcome to Rebirth"),
    lead: realmCampaign&&!hasCity?L("Выберите державу на глобусе, затем найдите место для своего поселения.","Choose a realm on the globe, then find a site for your settlement."):L(
      "Цивилизация ушла. Координаты остались. Постройте поселение в любой точке Земли.",
      "Civilization is gone. The coordinates survived. Build a settlement anywhere on Earth.",
    ),
    footNote: L("Эту памятку всегда можно открыть снова через меню.", "You can reopen this guide anytime from the menu."),
    actionLabel: hasCity ? L("Понятно", "Got it") : realmCampaign?L("К выбору державы","Choose a realm"):L("Выбрать место", "Choose a site"),
  };
}
