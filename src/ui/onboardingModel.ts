import { isFarm, recipeOf } from "../sim/buildings";
import type { Speed } from "../sim/clock";
import { DIG, isDig } from "../sim/excavation";
import type { ClientState } from "../sim/types";
import type { Tool } from "../map/tools";
import type { IconName } from "./icons";
import { storedChoice } from "./preferenceModel";
import { roadQueue } from "./topbarModel";
import { L } from "../i18n";

export type OnboardingStepId = "road" | "homes" | "research" | "food" | "past";
export const ONBOARDING_STATUSES = ["active", "skipped", "done"] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];

export type OnboardingAction =
  | { kind: "tool"; tool: Tool; icon: IconName; label: string }
  | { kind: "panel"; panel: "tech"; icon: IconName; label: string };

export interface OnboardingNote {
  tone: "info" | "warn";
  text: string;
}

export interface OnboardingStepView {
  id: OnboardingStepId;
  title: string;
  shortTitle: string;
  body: string;
  done: boolean;
  note: OnboardingNote | null;
  action: OnboardingAction;
}

export interface OnboardingProgress {
  steps: OnboardingStepView[];
  doneCount: number;
  total: number;
  activeStep: OnboardingStepView | null;
  activeIndex: number;
  allDone: boolean;
}

export type OnboardingInput = Pick<ClientState, "roads" | "buildings" | "zones" | "progress" | "digs">;

export const ONBOARDING_FOUNDING = {
  title: L("Начало на живой карте", "Starting on the real map"),
  body: L(
    "Выберите любую точку на суше или найдите место в строке поиска выше — игра оценит землю и климат. Под слоем природы лежат следы прежнего города, которые позже можно раскопать.",
    "Pick any spot on land or search above — the game surveys the ground and climate. Traces of the former city lie beneath the surface, ready to excavate later.",
  ),
  skipLabel: L("Пропустить обучение", "Skip guide"),
} as const;

export const ONBOARDING_DONE = {
  title: L("Поселение на ногах", "Settlement on its feet"),
  body: L(
    "Дальше следите за брёвнами, колодцем и заметками в дневнике — подсказки всегда можно открыть снова через меню.",
    "Keep an eye on logs, a well and notes in the journal — you can reopen this guide anytime from the menu.",
  ),
  doneLabel: L("Готово", "Done"),
} as const;

export function parseOnboardingStatus(raw: string | null): OnboardingStatus {
  return storedChoice(raw, ONBOARDING_STATUSES, "active");
}

function roadNote(roads: OnboardingInput["roads"], done: boolean, speed: Speed): OnboardingNote | null {
  const edges = Object.values(roads.edges);
  if (done || edges.length === 0) return null;
  const { cut, queue } = roadQueue(roads);
  if (queue === 0 && cut.size > 0) {
    return {
      tone: "warn",
      text: L("Дорога отрезана от лагеря — подведите её ближе к палаткам.", "Road is cut off from the camp — bring it closer to the tents."),
    };
  }
  if (speed === 0) {
    return {
      tone: "warn",
      text: L("Время на паузе — нажмите Пробел или 1×, чтобы строители приступили.", "Time is paused — press Space or 1× so builders start working."),
    };
  }
  return {
    tone: "info",
    text: L("Дорога намечена — строители скоро закончат.", "Road laid out — builders will finish it soon."),
  };
}

export function evaluateOnboarding(s: OnboardingInput, speed: Speed = 1): OnboardingProgress {
  const edges = Object.values(s.roads.edges);
  const buildingList = Object.values(s.buildings);

  const roadDone = edges.some((e) => e.done >= e.labor);
  const homesDone = buildingList.some((b) => b.zone === "res");
  const researchDone = s.progress.research.active !== null || s.progress.techs.length > 0;

  const hasField = s.zones.fields.length > 0;
  const hasFarm = buildingList.some((b) => isFarm(b.template));
  const hasFoodMaker = buildingList.some((b) => recipeOf(b.template)?.good === "food");
  const foodDone = (hasField && hasFarm) || hasFoodMaker;

  let foodNote: OnboardingNote | null = null;
  let foodAction: OnboardingAction = { kind: "tool", tool: "field", icon: "field", label: L("Выбрать «Поле»", "Pick Field") };
  if (!foodDone && hasField && !hasFarm) {
    foodNote = {
      tone: "info",
      text: L("Поле размечено — теперь поставьте рядом «Ферму» (до 400 м), чтобы жители его засеяли.", "Field outlined — now place a Farm within 400 m so settlers can work it."),
    };
    foodAction = { kind: "tool", tool: "gumno", icon: "gumno", label: L("Выбрать «Ферму»", "Pick Farm") };
  } else if (!foodDone && !hasField && hasFarm) {
    foodNote = {
      tone: "info",
      text: L("Ферма есть — теперь очертите рядом «Поле».", "Farm placed — now outline a Field nearby."),
    };
  }

  const pastDone = s.digs.length > 0 || buildingList.some((b) => isDig(b));

  const steps: OnboardingStepView[] = [
    {
      id: "road",
      title: L("Проложите первую дорогу", "Lay the first road"),
      shortTitle: L("Дорога от лагеря", "Road from camp"),
      body: L(
        "Возьмите «Тропу» на нижней панели и протяните от палаток лагеря. Дома и стройки работают только вдоль дорог.",
        "Pick Path at the bottom bar and drag from the camp tents. Homes and workplaces only run along roads.",
      ),
      done: roadDone,
      note: roadNote(s.roads, roadDone, speed),
      action: { kind: "tool", tool: "path", icon: "path", label: L("Выбрать «Тропу»", "Pick Path") },
    },
    {
      id: "homes",
      title: L("Постройте первые дома", "Build the first homes"),
      shortTitle: L("Первые дома", "First homes"),
      body: L(
        "Семьи сами ставят времянки и могут ходить на работу. Постоянные дома улучшают настроение и дают место для новых семей. Протяните «Дом» вдоль построенной дороги.",
        "Families pitch their own shelters and can walk to work. Real homes improve mood and make room for newcomers. Drag House along a built road.",
      ),
      done: homesDone,
      note: null,
      action: { kind: "tool", tool: "house", icon: "res", label: L("Выбрать «Дом»", "Pick House") },
    },
    {
      id: "research",
      title: L("Начните исследование", "Start research"),
      shortTitle: L("Первая технология", "First technology"),
      body: L(
        "Откройте «Науку» и выберите первую технологию — например, плотницкое дело или хранение запасов. Исследование идёт само по дням.",
        "Open Research and pick a first technology — such as Carpentry or Storing supplies. Research progresses automatically each day.",
      ),
      done: researchDone,
      note: null,
      action: { kind: "panel", panel: "tech", icon: "scroll", label: L("Открыть «Науку»", "Open Research") },
    },
    {
      id: "food",
      title: L("Обеспечьте еду", "Secure food"),
      shortTitle: L("Источник еды", "Food supply"),
      body: L(
        "Запасов лагеря хватит ненадолго. Очертите контур «Поля» и поставьте рядом «Ферму» (до 400 м) — либо откройте промысел в «Науке».",
        "Camp stores will not last long. Outline a Field and place a Farm within 400 m — or unlock foraging or fishing in Research.",
      ),
      done: foodDone,
      note: foodNote,
      action: foodAction,
    },
    {
      id: "past",
      title: L("Загляните в прошлое", "Uncover the past"),
      shortTitle: L("Первый раскоп", "First dig"),
      body: L(
        "Поставьте «Раскоп» у дороги — он проявит под землёй старые улицы, фундаменты и памятники этого места.",
        "Place a Dig by a road — it reveals the old streets, foundations and landmarks beneath this spot.",
      ),
      done: pastDone,
      note: null,
      action: { kind: "tool", tool: DIG.template as Tool, icon: "dig", label: L("Выбрать «Раскоп»", "Pick Dig") },
    },
  ];

  const doneCount = steps.filter((step) => step.done).length;
  const firstIncomplete = steps.findIndex((step) => !step.done);
  const total = steps.length;
  const activeIndex = firstIncomplete < 0 ? total : firstIncomplete;
  const activeStep = firstIncomplete < 0 ? null : steps[firstIncomplete];
  return { steps, doneCount, total, activeStep, activeIndex, allDone: activeStep === null };
}

export function shouldAutoCompleteOnLoad(status: OnboardingStatus, allDone: boolean, reopened: boolean): boolean {
  return status === "active" && allDone && !reopened;
}

export function shouldShowFoundingOnboarding(status: OnboardingStatus, hasPoint: boolean): boolean {
  return status === "active" && !hasPoint;
}

export function shouldShowTownOnboarding(
  status: OnboardingStatus,
  allDone: boolean,
  sawIncomplete: boolean,
  reopened: boolean,
): boolean {
  return status === "active" && (!allDone || sawIncomplete || reopened);
}
