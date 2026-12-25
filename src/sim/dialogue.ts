import {navigationRoads} from "./navigationRoads";
import { L, plural } from "../i18n";
import { BUILDINGS, isFarm, recipeOf } from "./buildings";
import { isCleared } from "./clearing";
import { isDig } from "./excavation";
import { fieldCentroid, idleWorkplaces } from "./fields";
import { MAX_ACTIVE_FAVORS, type PlayerFavor } from "./firstPerson";
import { FIELD_WORK_PROFILES, fieldWorkProfileOf, fieldWorkStats, isFieldWorkBuilding } from "./fieldWork";
import { siteTitle } from "./heritage";
import { MOOD_NEUTRAL, needProblems, needsOf } from "./needs";
import {
  ageOf,
  constructionWork,
  familyGenitive,
  foodPerDay,
  fullName,
  roleOf,
} from "./people";
import { GOOD } from "./production";
import { Ledger } from "./storage";
import { techOf } from "./tech";
import { calendar, dayOf } from "./time";
import type { Building, Household, Needs, Resident, SimState } from "./types";

export type DialogueTopicId = "life" | "work" | "news" | "favor" | "turnin" | "cheer";

export interface DialogueTopic {
  id: DialogueTopicId;
  label: string;
  response: string;
  effect?: string;
  favorOffer?: PlayerFavor;
  disabledReason?: string;
}

export interface DialogueQuery {
  kind: "dialogue";
  id: number;
  name: string;
  age: number;
  sex: "m" | "f";
  role: string;
  family: string;
  relation: "family" | "friend" | "neighbor" | "stranger";
  familiarity: number; // 0..100
  mood: number;
  needs?: Needs;
  problems: string[];
  greeting: string;
  topics: DialogueTopic[];
  alreadyTalkedToday: boolean;
  alreadyCheeredToday: boolean;
}

const clamp100 = (v: number): number => Math.max(0, Math.min(100, v));

function relationOf(
  sim: SimState,
  player: Resident | undefined,
  target: Resident,
  familiarity: number,
): DialogueQuery["relation"] {
  if (player) {
    if (
      player.household === target.household ||
      player.spouse === target.id ||
      player.mother === target.id ||
      player.father === target.id ||
      target.mother === player.id ||
      target.father === player.id
    ) {
      return "family";
    }
  }
  if (familiarity >= 60) return "friend";
  if (familiarity >= 20) return "neighbor";
  return "stranger";
}

function timeGreeting(hour: number): string {
  if (hour >= 5 && hour < 11) return L("Доброе утро", "Good morning");
  if (hour >= 11 && hour < 18) return L("Добрый день", "Good day");
  if (hour >= 18 && hour < 22) return L("Добрый вечер", "Good evening");
  return L("Поздний час на дворе", "It is late out");
}

function pickFavorOffer(sim: SimState, target: Resident, role: string): PlayerFavor | null {
  const existing = sim.fp?.favors ?? [];
  if (existing.length >= MAX_ACTIVE_FAVORS) return null;
  if (existing.some((f) => f.fromId === target.id)) return null;
  const hasTask = (kind: PlayerFavor["kind"], targetId?: number) =>
    existing.some((f) => f.kind === kind && (targetId === undefined || f.targetId === targetId));
  const fromName = fullName(target);
  const site = Object.values(sim.buildings).find((b) => b.state !== "active" && !b.awaitsRoad && !hasTask("build", b.id));
  if (site) {
    const bName = BUILDINGS[site.template]?.name ?? site.template;
    const what = L(`Помочь на стройке: ${bName.toLowerCase()}`, `Help build: ${bName.toLowerCase()}`);
    return {
      id: 0,
      fromId: target.id,
      fromName,
      fromRole: role,
      kind: "build",
      targetId: site.id,
      targetPos: [site.lot.cx, site.lot.cy],
      goal: 1,
      progress: 0,
      status: "active",
      text: what,
      what,
      where: L(`Стройка «${bName}»`, `Site: ${bName}`),
    };
  }
  const perDay = foodPerDay(sim.residents, sim.gameMinutes, sim.levers, sim.weather);
  const foodDays = perDay > 0 ? sim.stock.food / perDay : 999;
  if (foodDays < 15 && !hasTask("food")) {
    const foodB = Object.values(sim.buildings).find(
      (b) => b.state === "active" && (isFarm(b.template) || recipeOf(b.template)?.good === "food"),
    );
    const fbName = foodB ? (BUILDINGS[foodB.template]?.name ?? foodB.template) : null;
    const what = L("Добыть провизию (1 смена)", "Gather food (1 shift)");
    return {
      id: 0,
      fromId: target.id,
      fromName,
      fromRole: role,
      kind: "food",
      ...(foodB ? { targetPos: [foodB.lot.cx, foodB.lot.cy] as [number, number] } : {}),
      goal: 1,
      progress: 0,
      status: "active",
      text: L("Добыть провизию для общего стола", "Gather food for the town stores"),
      what,
      where: fbName
        ? L(`«${fbName}» или дикоросы в окрестностях`, `${fbName} or forage outdoors`)
        : L("Сбор дикоросов в окрестностях лагеря", "Foraging wild food outdoors"),
    };
  }
  const coldHousehold = Object.values(sim.households).some((h) => h.cold);
  if ((coldHousehold || sim.stock.logs < 12) && !hasTask("wood")) {
    const woodB = Object.values(sim.buildings).find((b) => {
      if (b.state !== "active") return false;
      const g = recipeOf(b.template)?.good;
      return g === "logs" || g === "planks";
    });
    const clearing = !woodB ? sim.clearings.find((c) => !isCleared(c)) : undefined;
    const wbName = woodB ? (BUILDINGS[woodB.template]?.name ?? woodB.template) : null;
    const targetPos: [number, number] | undefined = woodB
      ? [woodB.lot.cx, woodB.lot.cy]
      : clearing
        ? fieldCentroid({ pts: clearing.pts })
        : undefined;
    const what = L("Заготовить дрова или брёвна (1 смена)", "Chop timber or gather firewood (1 shift)");
    return {
      id: 0,
      fromId: target.id,
      fromName,
      fromRole: role,
      kind: "wood",
      ...(targetPos ? { targetPos } : {}),
      goal: 1,
      progress: 0,
      status: "active",
      text: L("Заготовить дров или брёвен на склад", "Chop timber or gather firewood"),
      what,
      where: wbName
        ? L(`«${wbName}» или хворост в лесу`, `${wbName} or brushwood outdoors`)
        : clearing
          ? L("Лесная вырубка или хворост в окрестностях", "Forest clearing or brushwood outdoors")
          : L("Сбор хвороста в окрестностях", "Gather brushwood outdoors"),
    };
  }
  if (target.job !== null) {
    const b = sim.buildings[target.job];
    if (isFieldWorkBuilding(b) && !hasTask("tend", b.id)) {
      const profile = fieldWorkProfileOf(b)!;
      const fs = fieldWorkStats(sim, b);
      if (fs.depleted > 0) {
        const patch = sim.fieldPatches.find((p) => p.buildingId === b.id && p.phase === "depleted");
        const bName = BUILDINGS[b.template]?.name ?? b.template;
        const what = profile.fp.favorText;
        return {
          id: 0,
          fromId: target.id,
          fromName,
          fromRole: role,
          kind: "tend",
          targetId: b.id,
          targetPos: patch ? [patch.x, patch.y] : [b.lot.cx, b.lot.cy],
          goal: 1,
          progress: 0,
          status: "active",
          text: what,
          what,
          where: L(`${profile.fp.waypointLabel} у «${bName}»`, `${profile.fp.waypointLabel} at ${bName}`),
        };
      }
    }
  }
  if (target.job !== null && sim.buildings[target.job]?.state === "active" && !hasTask("work", target.job)) {
    const b = sim.buildings[target.job];
    const bName = BUILDINGS[b.template]?.name ?? b.template;
    const what = L(`Подсобить на работе: ${bName.toLowerCase()}`, `Help with a shift: ${bName.toLowerCase()}`);
    return {
      id: 0,
      fromId: target.id,
      fromName,
      fromRole: role,
      kind: "work",
      targetId: b.id,
      targetPos: [b.lot.cx, b.lot.cy],
      goal: 1,
      progress: 0,
      status: "active",
      text: what,
      what,
      where: L(`«${bName}»`, `${bName}`),
    };
  }
  return null;
}

function lifeResponse(sim: SimState, r: Resident, hh: Household | undefined, problems: string[]): string {
  const parts: string[] = [];
  const home = hh && hh.home !== null ? sim.buildings[hh.home] : undefined;
  if (home) {
    const hName = BUILDINGS[home.template]?.name.toLowerCase() ?? L("дом", "house");
    parts.push(
      L(
        `Живём семьёй в постройке «${hName}» (уровень ${home.level}).`,
        `Our household lives in a ${hName} (level ${home.level}).`,
      ),
    );
  } else {
    parts.push(L("Пока ютимся в палатке у лагеря — ждём свою избу.", "We are still in a camp tent, waiting for a house of our own."));
  }
  if (r.spouse !== null && sim.residents[r.spouse]) {
    const sp = sim.residents[r.spouse];
    const kids = hh ? hh.members.filter((m) => m !== r.id && m !== sp.id).length : 0;
    parts.push(
      kids > 0
        ? L(
            `Вместе с ${sp.first} растим ${kids} ${plural(kids, "ребёнка", "детей", "детей", "child")}.`,
            `With ${sp.first} we are raising ${kids} ${plural(kids, "ребёнка", "детей", "детей", "child")}.`,
          )
        : L(`Хозяйство ведём вдвоём с ${sp.first}.`, `Keeping house together with ${sp.first}.`),
    );
  }
  const mood = Math.round(hh?.mood ?? MOOD_NEUTRAL);
  if (problems.length > 0) {
    parts.push(L(`Сейчас тяжело: ${problems.join(", ")}.`, `Tough going right now: ${problems.join(", ")}.`));
  } else if (mood >= 70) {
    parts.push(L("Настроение в семье хорошее — грех жаловаться.", "Spirits at home are high — can’t complain."));
  } else {
    parts.push(L("Держимся помаленьку, день за днём.", "Getting by steadily, day by day."));
  }
  return parts.join(" ");
}

function workResponse(sim: SimState, r: Resident, role: string, idle: ReadonlySet<number>): string {
  if (r.inClass) {
    return L(
      `Сейчас учусь грамоте (${Math.round(r.school)} %). Будет польза и в мастерской.`,
      `Studying literacy right now (${Math.round(r.school)}%). It will help at the workshop too.`,
    );
  }
  if (r.job !== null) {
    const b: Building | undefined = sim.buildings[r.job];
    const t = b && BUILDINGS[b.template];
    if (b && t) {
      if (idle.has(b.id)) {
        return L(
          `На месте «${t.name}» работы сейчас нет — помогаю артели на стройках.`,
          `There is no work at ${t.name} right now, so I help the builders.`,
        );
      }
      const made = sim.prod.yesterday[b.id];
      const good = GOOD[b.template];
      const commute = r.commute !== null ? Math.round(r.commute) : null;
      const madeStr =
        made && made > 0 && good
          ? L(` Вчера сделали ${Math.round(made * 10) / 10}.`, ` Yesterday we turned out ${Math.round(made * 10) / 10}.`)
          : "";
      const comStr = commute !== null ? L(` Дорога занимает около ${commute} мин.`, ` The walk takes about ${commute} min.`) : "";
      const recipe = recipeOf(b.template);
      const missing = recipe?.input && sim.stock[recipe.input.good] <= 1e-6 ? L(` Не хватает сырья (${recipe.input.missing}).`, ` Short of ${recipe.input.missing}.`) : "";
      let fieldNote = "";
      if (t.fieldWork && b.state === "active") {
        const fs = fieldWorkStats(sim, b);
        if (fs.depleted > 0 || fs.recovering > 0) {
          fieldNote = FIELD_WORK_PROFILES[t.fieldWork].fp.dialogueNote(fs.depleted, fs.recovering);
        }
      }
      return L(`Моё дело: ${role}.${madeStr}${comStr}${missing}${fieldNote}`, `My job: ${role}.${madeStr}${comStr}${missing}${fieldNote}`);
    }
  }
  const hasBuild = constructionWork(sim.buildings, navigationRoads(sim), sim.clearings, sim.stock);
  if (hasBuild) {
    const activeClear = sim.clearings.some((c) => !isCleared(c));
    return activeClear
      ? L("Хожу с артелью на стройки и на вырубку леса.", "Working with the artel on construction sites and clearing forest.")
      : L("Работаю в строительной артели — дел хватает на каждом участке.", "Working with the building crew — plenty to do at every site.");
  }
  return L("Свободных мест пока нет — собираю припасы и хворост вокруг лагеря.", "No open regular job yet — foraging food and firewood near the camp.");
}

function newsResponse(sim: SimState): string {
  const bits: string[] = [];
  const lastEvent = sim.events[sim.events.length - 1];
  if (lastEvent) bits.push(lastEvent.text + ".");
  const activeTech = sim.progress.research.active?.techId;
  const tech = activeTech ? techOf(activeTech) : null;
  if (tech) {
    bits.push(L(`В поселении изучают «${tech.name}».`, `The town is researching "${tech.name}".`));
  }
  const restored = sim.finds.foundations.filter((f) => f.state === "restored").slice(-1)[0];
  if (restored) {
    bits.push(L(`Недавно восстановили старую постройку: ${siteTitle(restored)}.`, `We recently restored an old building: ${siteTitle(restored)}.`));
  } else {
    const digActive = Object.values(sim.buildings).some((b) => isDig(b) && b.state === "active");
    if (digActive) {
      bits.push(L("На раскопе раскрывают фундаменты прежнего города.", "Excavators are uncovering foundations of the old town."));
    }
  }
  const perDay = foodPerDay(sim.residents, sim.gameMinutes, sim.levers, sim.weather);
  if (perDay > 0) {
    const days = Math.floor(sim.stock.food / perDay);
    if (days < 15) {
      bits.push(L(`Запасов еды осталось примерно на ${days} дн. — надо пополнять.`, `Food stores will last about ${days} days — we need more.`));
    }
  }
  if (bits.length === 0) {
    bits.push(L("Всё идёт своим чередом: люди обживают новое место.", "Everything moves along steadily as people settle into the place."));
  }
  return bits.slice(0, 2).join(" ");
}

export function buildDialogue(sim: SimState, targetId: number): DialogueQuery | null {
  const target = sim.residents[targetId];
  if (!target) return null;
  const hh = sim.households[target.household];
  const age = ageOf(target.born, sim.gameMinutes);
  const work = constructionWork(sim.buildings, navigationRoads(sim), sim.clearings, sim.stock);
  const idle = idleWorkplaces(sim);
  const role = roleOf(sim, target, age, work, idle);
  const needs = needsOf(target);
  const problems = needProblems(needs);
  const mood = Math.round(hh?.mood ?? MOOD_NEUTRAL);
  const familiarity = Math.round(sim.fp?.relations[targetId] ?? 0);
  const player = sim.fp ? sim.residents[sim.fp.residentId] : undefined;
  const relation = relationOf(sim, player, target, familiarity);
  const cal = calendar(sim.gameMinutes);
  const today = dayOf(sim.gameMinutes);
  const talkedToday = sim.fp?.talkedToday[targetId] === today;
  const cheeredToday = sim.fp?.cheeredToday?.[targetId] === today;

  const weatherNote =
    sim.weather.now.temp <= -5
      ? L("Мороз щиплет, береги тепло.", "Biting frost today — keep warm.")
      : sim.weather.now.precip > 1
        ? L("Сыро на улице, дождь не унимается.", "Wet weather out here, rain keeps falling.")
        : "";
  const relGreeting =
    relation === "family"
      ? L("Своим всегда рад.", "Always glad to see family.")
      : relation === "friend"
        ? L("Рад тебя встретить!", "Good to run into you!")
        : relation === "neighbor"
          ? L("Как идут дела?", "How are things going?")
          : L("Поговорим минутку?", "Got a moment to talk?");
  const problemNote =
    problems.length > 0
      ? L(` Сам едва держусь — ${problems[0]}.`, ` Feeling rough myself — ${problems[0]}.`)
      : "";
  const greeting = `${timeGreeting(cal.hour)}${player ? `, ${player.first}` : ""}! ${relGreeting}${weatherNote ? " " + weatherNote : ""}${problemNote}`;

  const topics: DialogueTopic[] = [];
  const readyFavors = (sim.fp?.favors ?? []).filter((f) => f.fromId === target.id && f.status === "ready");
  if (readyFavors.length > 0) {
    topics.push({
      id: "turnin",
      label: L(`Сдать поручение: ${readyFavors[0].what}`, `Turn in errand: ${readyFavors[0].what}`),
      response: L(
        "Вот спасибо, выручил! Дело сделано на совесть — в долгу не останусь.",
        "Many thanks, that was a real help! Well done — I won’t forget it.",
      ),
      effect: L("+20 знакомство, +настроение", "+20 friendship, +mood"),
    });
  }
  topics.push(
    {
      id: "life",
      label: L("Как жизнь и семья?", "How are life and family?"),
      response: lifeResponse(sim, target, hh, problems),
    },
    {
      id: "work",
      label: L("Как дела с работой?", "How is work going?"),
      response: workResponse(sim, target, role, idle),
    },
    {
      id: "news",
      label: L("Какие новости в поселении?", "What’s the news in town?"),
      response: newsResponse(sim),
    },
  );

  const favorOffer = pickFavorOffer(sim, target, role);
  if (favorOffer) {
    topics.push({
      id: "favor",
      label: L("Нужна ли помощь?", "Do you need a hand with anything?"),
      response: L(
        `Очень бы пригодилась твоя рука: ${favorOffer.what.toLowerCase()}. Поможешь?`,
        `An extra pair of hands would help a lot: ${favorOffer.what.toLowerCase()}. Will you help?`,
      ),
      favorOffer,
    });
  }

  const canShareFood = needs.food < 40 && sim.stock.food >= 0.35;
  topics.push({
    id: "cheer",
    label: canShareFood ? L("Поделиться едой со склада", "Share food from store") : L("Подбодрить и пожелать удачи", "Offer kind words"),
    response: canShareFood
      ? L("Спасибо за хлеб! Сил сразу прибавилось.", "Thank you for the food! I feel stronger already.")
      : L("Доброе слово и в стужу греет. Спасибо!", "A kind word warms even in cold weather. Thank you!"),
    effect: canShareFood ? L("+еда жителю, +знакомство", "+food to resident, +friendship") : L("+настроение семьи, +общение", "+household mood, +company"),
    ...(cheeredToday ? { disabledReason: L("Уже подбодрили сегодня", "Already cheered today") } : {}),
  });

  return {
    kind: "dialogue",
    id: target.id,
    name: fullName(target),
    age: Math.floor(age),
    sex: target.sex,
    role,
    family: hh ? L(`Семья ${familyGenitive(hh.last)}`, `The ${hh.last} family`) : "",
    relation,
    familiarity,
    mood,
    needs,
    problems,
    greeting,
    topics,
    alreadyTalkedToday: talkedToday,
    alreadyCheeredToday: cheeredToday,
  };
}

export function applyFpTalk(
  sim: SimState,
  targetId: number,
  topic: DialogueTopicId,
  acceptFavor?: boolean,
  shareFood?: (kg:number,at:[number,number])=>boolean,
): { ok: true; sim: SimState; detail: string } | { ok: false; reason: string } {
  if (!sim.fp?.active) return { ok: false, reason: L("Режим от первого лица не включён", "First-person mode is not active") };
  if (sim.fp.interior) return { ok: false, reason: L("Сначала выйдите из дома.", "Leave the house first.") };
  const player = sim.residents[sim.fp.residentId];
  const target = sim.residents[targetId];
  if (!player || !target) return { ok: false, reason: L("Собеседник не найден", "Villager not found") };
  if (player.id === target.id) return { ok: false, reason: L("Нельзя разговаривать с самим собой", "Cannot talk to yourself") };

  const today = dayOf(sim.gameMinutes);
  const firstToday = sim.fp.talkedToday[targetId] !== today;
  const pn = needsOf(player);
  const tn = needsOf(target);

  if (topic === "turnin" && !(sim.fp.favors ?? []).some((f) => f.fromId === targetId && f.status === "ready")) {
    return { ok: false, reason: L("Нет готового поручения для сдачи", "No completed errand to turn in") };
  }
  if (topic === "cheer" && sim.fp.cheeredToday?.[targetId] === today) {
    return { ok: false, reason: L("Вы уже подбадривали этого жителя сегодня", "You already cheered up this villager today") };
  }

  const playerSocialGain = firstToday ? 18 : 0;
  const targetSocialGain = firstToday ? 12 : 0;
  const relGain = firstToday ? 12 : 0;

  let nextPlayerNeeds: Needs = { ...pn, social: clamp100(pn.social + playerSocialGain) };
  let nextTargetNeeds: Needs = { ...tn, social: clamp100(tn.social + targetSocialGain) };
  let nextRel = clamp100((sim.fp.relations[targetId] ?? 0) + relGain);
  let nextStock = sim.stock;
  let nextStores = sim.stores;
  let nextHouseholds = sim.households;
  let nextFavors = [...(sim.fp.favors ?? [])];
  let nextFavorId = sim.fp.nextFavorId ?? 1;
  let nextFavorsDone = sim.fp.favorsDone;
  let nextCheeredToday = sim.fp.cheeredToday ? { ...sim.fp.cheeredToday } : {};
  let detail = firstToday
    ? L(`Разговор с ${target.first}: +${playerSocialGain} общение`, `Talked with ${target.first}: +${playerSocialGain} company`)
    : L(`Сегодня вы уже пообщались с ${target.first}`, `You already chatted with ${target.first} today`);

  if (topic === "turnin") {
    const ready = nextFavors.filter((f) => f.fromId === targetId && f.status === "ready");
    if (ready.length > 0) {
      nextFavors = nextFavors.filter((f) => !(f.fromId === targetId && f.status === "ready"));
      nextFavorsDone += ready.length;
      nextRel = clamp100(nextRel + 20 * ready.length);
      nextPlayerNeeds = { ...nextPlayerNeeds, social: clamp100(nextPlayerNeeds.social + 10) };
      const th = nextHouseholds[target.household];
      if (th) {
        nextHouseholds = { ...nextHouseholds, [th.id]: { ...th, mood: clamp100(th.mood + 8 * ready.length) } };
      }
      const ph = nextHouseholds[player.household];
      if (ph && ph.id !== target.household) {
        nextHouseholds = { ...nextHouseholds, [ph.id]: { ...ph, mood: clamp100(ph.mood + 3) } };
      }
      detail = L(
        `Поручение сдано: ${fullName(target)} (+20 знакомство, +настроение)`,
        `Turned in errand to ${fullName(target)} (+20 friendship, +mood)`,
      );
    }
  } else if (topic === "cheer") {
    nextCheeredToday = { ...nextCheeredToday, [targetId]: today };
    const th = nextHouseholds[target.household];
    if (th) {
      nextHouseholds = { ...nextHouseholds, [th.id]: { ...th, mood: clamp100(th.mood + 2) } };
    }
    nextTargetNeeds = { ...nextTargetNeeds, social: clamp100(nextTargetNeeds.social + 10) };
    if (tn.food < 40 && (shareFood ? shareFood(.35,[sim.fp.x,sim.fp.y]) : sim.stock.food >= 0.35)) {
      if (!shareFood) {
      const ledger = new Ledger(sim);
      ledger.take("food", 0.35, [sim.fp.x, sim.fp.y]);
      nextStock = { ...ledger.stock };
      nextStores = ledger.stores;
      }
      nextTargetNeeds = { ...nextTargetNeeds, food: clamp100(nextTargetNeeds.food + 30) };
      nextRel = clamp100(nextRel + 10);
      detail = L(`Поделились едой с ${target.first} (+30 сытости жителю, +знакомство)`, `Shared food with ${target.first} (+30 food to villager, +friendship)`);
    } else {
      detail = L(`Подбодрили ${target.first} (+настроение семьи)`, `Cheered up ${target.first} (+household mood)`);
    }
  } else if (topic === "favor" && acceptFavor) {
    const q = buildDialogue(sim, targetId);
    const offer = q?.topics.find((t) => t.id === "favor")?.favorOffer;
    if (offer && nextFavors.length < MAX_ACTIVE_FAVORS && !nextFavors.some((f) => f.fromId === targetId)) {
      const assigned: PlayerFavor = { ...offer, id: nextFavorId++ };
      nextFavors = [...nextFavors, assigned];
      detail = L(`Принято поручение от ${target.first}: ${offer.what}`, `Accepted errand from ${target.first}: ${offer.what}`);
    }
  }

  // Keep player needs untouched if player === target was already blocked above.
  const residents = {
    ...sim.residents,
    [player.id]: { ...player, needs: nextPlayerNeeds },
    [target.id]: { ...target, needs: nextTargetNeeds },
  };
  const nextFp = {
    ...sim.fp,
    relations: { ...sim.fp.relations, [targetId]: nextRel },
    talkedToday: { ...sim.fp.talkedToday, [targetId]: today },
    cheeredToday: nextCheeredToday,
    favors: nextFavors,
    favorsDone: nextFavorsDone,
    nextFavorId,
  };
  return {
    ok: true,
    sim: {
      ...sim,
      stock: nextStock,
      stores: nextStores,
      residents,
      households: nextHouseholds,
      fp: nextFp,
    },
    detail,
  };
}
