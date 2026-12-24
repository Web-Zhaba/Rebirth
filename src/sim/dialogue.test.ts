import { describe, expect, it } from "vitest";
import { applyFpTalk, buildDialogue } from "./dialogue";
import { enterFirstPerson, performFpWork } from "./firstPerson";
import { emptyGrowth, seedOf } from "./growth";
import { emptyRoads } from "./roads";
import { emptyZones } from "./zones";
import type { Building, City, SimState } from "./types";

const NOW = 1_800_000_000_000;
const city: City = { name: "Тест", lat: 55.75, lng: 37.62, foundedAt: NOW };

function makeSim(): SimState {
  return {
    realTime: NOW,
    gameMinutes: 0,
    roads: emptyRoads(),
    zones: emptyZones(),
    ...emptyGrowth(seedOf(city.foundedAt), 0),
  };
}

describe("first-person villager dialogue", () => {
  it("builds contextual dialogue with real resident info, topics, and favors", () => {
    let sim = makeSim();
    const bId = sim.nextBuildingId;
    const site: Building = {
      id: bId,
      template: "izba",
      zone: "res",
      lot: { cx: 12, cy: 0, angle: 0, w: 1, d: 1 },
      side: 1,
      footprint: [
        [8, -4],
        [16, -4],
        [16, 4],
        [8, 4],
      ],
      height: 4,
      state: "building",
      labor: 20,
      done: 0,
      created: 0,
      paid: true,
      level: 1,
      streak: 0,
    };
    sim = { ...sim, nextBuildingId: bId + 1, buildings: { [bId]: site } };

    const entered = enterFirstPerson(sim);
    if (!entered.ok) throw new Error("enter failed");
    sim = entered.sim;

    const playerId = sim.fp!.residentId;
    const other = Object.values(sim.residents).find((r) => r.id !== playerId)!;
    // Lower player social so talking gives visible boost
    sim = {
      ...sim,
      residents: {
        ...sim.residents,
        [playerId]: { ...sim.residents[playerId], needs: { food: 90, rest: 90, social: 40, warmth: 90 } },
      },
    };

    const dlg = buildDialogue(sim, other.id);
    expect(dlg).not.toBeNull();
    expect(dlg!.topics.map((t) => t.id)).toContain("life");
    expect(dlg!.topics.map((t) => t.id)).toContain("work");
    expect(dlg!.topics.map((t) => t.id)).toContain("news");
    const favorTopic = dlg!.topics.find((t) => t.id === "favor");
    expect(favorTopic?.favorOffer?.kind).toBe("build");
    expect(favorTopic?.favorOffer?.targetId).toBe(bId);
    expect(favorTopic?.favorOffer?.what).toBeTruthy();
    expect(favorTopic?.favorOffer?.where).toBeTruthy();
    expect(favorTopic?.favorOffer?.fromRole).toBeTruthy();

    // First talk restores +18 social and +12 familiarity
    const talked = applyFpTalk(sim, other.id, "life");
    expect(talked.ok).toBe(true);
    if (!talked.ok) return;
    expect(talked.sim.residents[playerId].needs!.social).toBe(58);
    expect(talked.sim.fp!.relations[other.id]).toBe(12);

    // Second talk same day gives zero extra social/familiarity, while still accepting favor
    const accepted = applyFpTalk(talked.sim, other.id, "favor", true);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.sim.residents[playerId].needs!.social).toBe(58);
    expect(accepted.sim.fp!.relations[other.id]).toBe(12);
    expect(accepted.sim.fp!.favors).toHaveLength(1);
    expect(accepted.sim.fp!.favors[0].kind).toBe("build");
    expect(accepted.sim.fp!.favors[0].targetId).toBe(bId);
    expect(accepted.sim.fp!.favors[0].status).toBe("active");

    // Can also accept a second favor from another villager simultaneously
    const third = Object.values(accepted.sim.residents).find((r) => r.id !== playerId && r.id !== other.id)!;
    const secondDlg = buildDialogue(accepted.sim, third.id);
    if (secondDlg?.topics.some((t) => t.id === "favor")) {
      const accepted2 = applyFpTalk(accepted.sim, third.id, "favor", true);
      expect(accepted2.ok).toBe(true);
      if (accepted2.ok) {
        expect(accepted2.sim.fp!.favors.length).toBeGreaterThanOrEqual(2);
      }
    }

    // Completing the construction work marks the favor ready for turn-in (not auto-completed)
    const worked = performFpWork(accepted.sim, { kind: "building", id: bId }, 1.0);
    expect(worked.ok).toBe(true);
    if (!worked.ok) return;
    expect(worked.sim.fp!.favors).toHaveLength(1);
    expect(worked.sim.fp!.favors[0].status).toBe("ready");
    expect(worked.sim.fp!.favorsDone).toBe(0);

    // Dialogue with giver now offers turnin topic; completing turn-in grants familiarity & mood
    const relBeforeTurnIn = worked.sim.fp!.relations[other.id];
    const turnInDlg = buildDialogue(worked.sim, other.id);
    expect(turnInDlg!.topics[0].id).toBe("turnin");
    const turnedIn = applyFpTalk(worked.sim, other.id, "turnin");
    expect(turnedIn.ok).toBe(true);
    if (!turnedIn.ok) return;
    expect(turnedIn.sim.fp!.favors).toHaveLength(0);
    expect(turnedIn.sim.fp!.favorsDone).toBe(1);
    expect(turnedIn.sim.fp!.relations[other.id]).toBeGreaterThan(relBeforeTurnIn);
  });

  it("shares food when cheering a hungry villager", () => {
    const base = makeSim();
    const entered = enterFirstPerson(base);
    if (!entered.ok) throw new Error("enter failed");
    const sim = entered.sim;
    const playerId = sim.fp!.residentId;
    const other = Object.values(sim.residents).find((r) => r.id !== playerId)!;
    const hungry = {
      ...sim,
      residents: {
        ...sim.residents,
        [other.id]: { ...other, needs: { food: 15, rest: 80, social: 40, warmth: 80 } },
      },
    };
    const foodBefore = hungry.stock.food;
    const moodBefore = hungry.households[other.household].mood;
    const cheered = applyFpTalk(hungry, other.id, "cheer");
    expect(cheered.ok).toBe(true);
    if (!cheered.ok) return;
    expect(cheered.sim.stock.food).toBeCloseTo(foodBefore - 0.35, 2);
    expect(cheered.sim.residents[other.id].needs!.food).toBe(45);
    expect(cheered.sim.households[other.household].mood).toBe(Math.min(100, moodBefore + 2));

    // Repeating cheer on the same villager the same day is blocked and drains no food
    const dlgAfter = buildDialogue(cheered.sim, other.id);
    expect(dlgAfter!.alreadyCheeredToday).toBe(true);
    expect(dlgAfter!.topics.find((t) => t.id === "cheer")?.disabledReason).toBeTruthy();

    const repeatCheer = applyFpTalk(cheered.sim, other.id, "cheer");
    expect(repeatCheer.ok).toBe(false);
    expect(cheered.sim.stock.food).toBeCloseTo(foodBefore - 0.35, 2);
  });

  it("blocks repeat social/familiarity spamming on the same day, resets next day, and rejects empty turnin", () => {
    const base = makeSim();
    const entered = enterFirstPerson(base);
    if (!entered.ok) throw new Error("enter failed");
    let sim = entered.sim;
    const playerId = sim.fp!.residentId;
    const [other, third] = Object.values(sim.residents).filter((r) => r.id !== playerId);
    sim = {
      ...sim,
      residents: {
        ...sim.residents,
        [playerId]: { ...sim.residents[playerId], needs: { food: 90, rest: 90, social: 20, warmth: 90 } },
      },
    };

    // Turnin without a ready favor fails cleanly
    expect(applyFpTalk(sim, other.id, "turnin").ok).toBe(false);

    // First talk grants +18 social and +12 familiarity
    const first = applyFpTalk(sim, other.id, "life");
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.sim.residents[playerId].needs!.social).toBe(38);
    expect(first.sim.fp!.relations[other.id]).toBe(12);

    // Spamming work/news/life same day yields 0 extra social and 0 familiarity
    const r1 = applyFpTalk(first.sim, other.id, "work");
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const r2 = applyFpTalk(r1.sim, other.id, "news");
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.sim.residents[playerId].needs!.social).toBe(38);
    expect(r2.sim.fp!.relations[other.id]).toBe(12);
    expect(buildDialogue(r2.sim, other.id)!.alreadyTalkedToday).toBe(true);

    // Talking to a different villager on the same day still grants the daily bonus
    const otherTalk = applyFpTalk(r2.sim, third.id, "life");
    expect(otherTalk.ok).toBe(true);
    if (!otherTalk.ok) return;
    expect(otherTalk.sim.residents[playerId].needs!.social).toBe(56);
    expect(otherTalk.sim.fp!.relations[third.id]).toBe(12);

    // Cheering with kind words also cannot be spammed same day
    const cheer1 = applyFpTalk(otherTalk.sim, third.id, "cheer");
    expect(cheer1.ok).toBe(true);
    if (!cheer1.ok) return;
    expect(applyFpTalk(cheer1.sim, third.id, "cheer").ok).toBe(false);

    // Next game day resets talkedToday and cheeredToday
    const nextDaySim = { ...cheer1.sim, gameMinutes: cheer1.sim.gameMinutes + 1440 };
    expect(buildDialogue(nextDaySim, other.id)!.alreadyTalkedToday).toBe(false);
    expect(buildDialogue(nextDaySim, third.id)!.alreadyCheeredToday).toBe(false);
    const nextDayTalk = applyFpTalk(nextDaySim, other.id, "life");
    expect(nextDayTalk.ok).toBe(true);
    if (!nextDayTalk.ok) return;
    expect(nextDayTalk.sim.residents[playerId].needs!.social).toBe(74);
    expect(nextDayTalk.sim.fp!.relations[other.id]).toBe(24);
    expect(applyFpTalk(nextDayTalk.sim, third.id, "cheer").ok).toBe(true);
  });
});
