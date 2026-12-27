import { describe, expect, it } from "vitest";
import { BUILDINGS } from "./buildings";
import { emptyGrowth } from "./growth";
import { produceStep } from "./production";
import { resourceWorkRead, stageResourceCommand } from "./resourceCommands";
import { applyResourceEvent, batchOf } from "./resourceEvents";
import { actualWork, siteAccess } from "./resourceLocal";
import { foundResourceEconomy } from "./resourceTown";
import { emptyRoads } from "./roads";
import type { Building, SimState } from "./types";
import { emptyZones } from "./zones";

function station(id: number, template: string): Building {
  const d = BUILDINGS[template];
  return {
    id, template, zone: d.zone, lot: { cx: id * 20, cy: 12, angle: 0, w: d.w, d: d.d },
    side: 1, footprint: [], height: d.height, state: "active", labor: d.labor, done: d.labor,
    created: 0, paid: true, level: 1, streak: 0,
  };
}

function settlement() {
  const s: SimState = {
    ...emptyGrowth(198, 180), realTime: 1000, gameMinutes: 180, roads: emptyRoads(), zones: emptyZones(),
    buildings: { 1: station(1, "hunter"), 2: station(2, "weaver") },
  };
  s.progress = { ...s.progress, techs: ["foraging", "carpentry", "crafts"] };
  let t = foundResourceEconomy("s", s);
  const q = (id: string) => t.ledger.owners["s/store/0"].reduce((n, b) => n + (b.itemId === id ? b.q : 0), 0);
  const work = (recipeId: string, hours: number) => {
    const order = stageResourceCommand(t, s, { type: "resourceWork", id: 2, recipeId });
    if (!order.handled || !order.ok) throw Error(recipeId);
    t = order.resources;
    expect(resourceWorkRead(t, s, 2)?.current).toBe(recipeId);
    return actualWork(t, s, s.buildings[2], recipeId, hours, 1, 1, 1, true);
  };
  return { s, q, work, town: () => t };
}

describe("local textile supply", () => {
  it("credits each hunter's delivery once, then spends hides, fibre, leather and cloth on a coat", () => {
    const { s, q, work, town } = settlement();
    expect(applyResourceEvent(siteAccess(town(), s), [
      { kind: "debit", ids: ["food.grain"], q: 12000 },
      { kind: "credit", batch: batchOf("raw.fibre", 1200) },
    ]).ok).toBe(true);
    const hunter = Object.values(s.residents)[0].id;
    s.residents[hunter] = { ...s.residents[hunter], job: 1 };
    for (const prey of [1, 2]) {
      s.hunting = { 1: { effort: 0, outing: {
        hunter, prey, kind: "tapir", phase: "carry", x: 2, y: 0, heading: Math.PI,
        cargo: 6, drop: [0, 0], until: s.gameMinutes + 120,
      } } };
      const delivered = produceStep(s, 1 / 6, 1, town());
      expect(delivered.hunting?.[1].outing).toBeUndefined();
      produceStep({ ...delivered, gameMinutes: delivered.gameMinutes + 10 }, 1 / 6, 1, town());
      expect(q("food.meat")).toBe(prey * 6000);
      expect(q("raw.hides")).toBe(prey * 600);
    }
    expect(work("weave", 9)?.cycles).toBe(1);
    expect(q("raw.fibre")).toBe(0);
    expect(q("mat.cloth")).toBe(1000);
    expect(resourceWorkRead(town(), s, 2)?.choices.some(c => c.id === "leather")).toBe(false);
    s.progress = { ...s.progress, era: 3, techs: [...s.progress.techs, "townCraft"] };
    expect(work("leather", 4)?.cycles).toBe(1);
    expect(q("raw.hides")).toBe(0);
    expect(q("mat.leather")).toBe(1000);
    expect(work("make.gear.clothing.warm", 51)?.cycles).toBe(1);
    expect(q("mat.cloth")).toBe(0);
    expect(q("mat.leather")).toBe(350);
    expect(q("gear.clothing.warm")).toBe(1);
  });

  it("allows a woven coat without game in era I and preserves cloth on a failed order", () => {
    const { s, q, work, town } = settlement();
    expect(applyResourceEvent(siteAccess(town(), s), [
      { kind: "credit", batch: batchOf("raw.fibre", 3600) },
    ]).ok).toBe(true);
    expect(work("weave", 25)?.cycles).toBe(3);
    expect(work("make.gear.clothing.warm", 51)?.missing?.code).toBe("input");
    expect(q("mat.cloth")).toBe(3000);
    expect(work("warmWoven", 66)?.cycles).toBe(1);
    expect(q("mat.cloth")).toBe(800);
    expect(q("gear.clothing.warm")).toBe(1);
  });
});
