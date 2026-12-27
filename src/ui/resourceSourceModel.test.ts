import { describe, expect, it } from "vitest";
import { ITEM_REGISTRY } from "../sim/goods";
import type { WorkRead } from "../sim/resourceRead";
import { harvestChoices } from "./harvestModel";
import { itemSources, producerSite } from "./resourceSourceModel";

describe("stock book production links", () => {
  const sites = (item: string, era = 1) => itemSources(item, era).map(s => s.template).sort();

  it("uses the current era and combines mixed and specialised recipes", () => {
    expect(sites("raw.fibre")).toEqual(["forager", "garden", "gumno"]);
    expect(sites("raw.hides")).toEqual(["hunter"]);
    expect(sites("raw.hides", 3)).toEqual(["gumno", "hunter"]);
    expect(sites("mat.leather")).toEqual([]);
    expect(sites("mat.leather", 3)).toEqual(["weaver"]);
    expect(sites("gear.clothing.warm")).toEqual(["weaver"]);
    expect(sites("gear.armor.light.basic")).toEqual(["townhall"]);
    for (const d of Object.values(ITEM_REGISTRY)) expect(sites(d.id, d.era), d.id).not.toEqual([]);
  });

  it("opens a working producer before a construction site and avoids duplicates", () => {
    const plan = { id: 1, template: "weaver", state: "planned" as const, lot: { cx: 0, cy: 0, angle: 0, w: 1, d: 1 } };
    const active = { ...plan, id: 2, state: "active" as const };
    expect(producerSite("weaver", [plan, active])).toBe(active);
    expect(producerSite("weaver", [plan])).toBe(plan);
    expect(producerSite("hunter", [active])).toBeUndefined();
  });
});

it("keeps the active work mode when changing crops and offers hand harvest for other farm work", () => {
  const choices = ["hand", "manufacture"].flatMap(mode => ["forage", "forageMixed", "fibre"].map(id => ({
    id, mode, name: [id, id] as const, inputs: [], hours: 2,
    outputs: [
      ...id === "fibre" ? [] : [{ itemId: "food.produce", q: id === "forage" ? 1000 : 800 }],
      ...id === "forage" ? [] : [{ itemId: "raw.fibre", q: id === "fibre" ? 1000 : 200 }],
    ],
  })));
  const work: WorkRead = { id: 1, current: "forageMixed", currentMode: "manufacture", choices };
  expect(harvestChoices(work)).toEqual(choices.slice(3));
  expect(harvestChoices({ ...work, current: "dry", choices: choices.slice(0, 3) })).toEqual(choices.slice(0, 3));
  expect(harvestChoices({ ...work, choices: [] })).toEqual([]);
});
