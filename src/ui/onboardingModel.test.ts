import { describe, expect, it } from "vitest";
import { DIG } from "../sim/excavation";
import { emptyRoads } from "../sim/roads";
import { initialProgress } from "../sim/tech";
import type { Building, RoadEdge, ZoneType } from "../sim/types";
import {
  evaluateOnboarding,
  parseOnboardingStatus,
  shouldAutoCompleteOnLoad,
  shouldShowFoundingOnboarding,
  shouldShowTownOnboarding,
  type OnboardingInput,
} from "./onboardingModel";

function emptyTown(): OnboardingInput {
  return {
    roads: emptyRoads(),
    buildings: {},
    zones: { cells: [], fields: [], terrain: {}, rev: 0 },
    progress: initialProgress(),
    digs: [],
  };
}

function makeBuilding(id: number, template: string, zone: ZoneType | "placed" = "placed"): Building {
  return {
    id,
    template,
    zone,
    lot: { cx: 10, cy: 10, angle: 0, w: 1, d: 1 },
    side: 1,
    footprint: [[6, 6], [14, 6], [14, 14], [6, 14]],
    height: 4,
    state: "active",
    labor: 30,
    done: 30,
    created: 0,
    paid: true,
    level: 1,
    streak: 0,
  };
}

function addRoadEdge(s: OnboardingInput, opts: { id: number; ax: number; ay: number; bx: number; by: number; done: number; labor: number }): void {
  const na = s.roads.nextId++;
  const nb = s.roads.nextId++;
  s.roads.nodes[na] = { id: na, x: opts.ax, y: opts.ay };
  s.roads.nodes[nb] = { id: nb, x: opts.bx, y: opts.by };
  const edge: RoadEdge = {
    id: opts.id,
    a: na,
    b: nb,
    kind: "path",
    length: Math.hypot(opts.bx - opts.ax, opts.by - opts.ay),
    labor: opts.labor,
    done: opts.done,
  };
  s.roads.edges[opts.id] = edge;
}

describe("parseOnboardingStatus", () => {
  it("parses valid statuses and falls back to active", () => {
    expect(parseOnboardingStatus(null)).toBe("active");
    expect(parseOnboardingStatus("unknown")).toBe("active");
    expect(parseOnboardingStatus("active")).toBe("active");
    expect(parseOnboardingStatus("skipped")).toBe("skipped");
    expect(parseOnboardingStatus("done")).toBe("done");
  });
});

describe("evaluateOnboarding", () => {
  it("starts at step 1 (road) on an empty town", () => {
    const p = evaluateOnboarding(emptyTown(), 1);
    expect(p.doneCount).toBe(0);
    expect(p.total).toBe(5);
    expect(p.allDone).toBe(false);
    expect(p.activeIndex).toBe(0);
    expect(p.activeStep?.id).toBe("road");
    expect(p.activeStep?.note).toBeNull();
    expect(p.activeStep?.action).toMatchObject({ kind: "tool", tool: "path" });
  });

  it("warns when an unfinished road is cut off from the camp", () => {
    const s = emptyTown();
    addRoadEdge(s, { id: 1, ax: 120, ay: 0, bx: 150, by: 0, done: 0, labor: 5 });
    const p = evaluateOnboarding(s, 1);
    expect(p.activeStep?.id).toBe("road");
    expect(p.activeStep?.note?.tone).toBe("warn");
    expect(p.activeStep?.note?.text).toContain("лагеря");
  });

  it("warns when a reachable road is queued while paused and shows info when running", () => {
    const s = emptyTown();
    addRoadEdge(s, { id: 1, ax: 0, ay: 0, bx: 30, by: 0, done: 0, labor: 5 });

    const paused = evaluateOnboarding(s, 0);
    expect(paused.activeStep?.note?.tone).toBe("warn");
    expect(paused.activeStep?.note?.text).toContain("паузе");

    const running = evaluateOnboarding(s, 1);
    expect(running.activeStep?.note?.tone).toBe("info");
    expect(running.activeStep?.note?.text).toContain("намечена");
  });

  it("advances linearly from road -> homes -> research -> food -> past -> done", () => {
    const s = emptyTown();
    addRoadEdge(s, { id: 1, ax: 0, ay: 0, bx: 30, by: 0, done: 5, labor: 5 });

    let p = evaluateOnboarding(s);
    expect(p.doneCount).toBe(1);
    expect(p.activeStep?.id).toBe("homes");
    expect(p.activeStep?.action).toMatchObject({ kind: "tool", tool: "house" });

    s.buildings[1] = makeBuilding(1, "izba", "res");
    p = evaluateOnboarding(s);
    expect(p.doneCount).toBe(2);
    expect(p.activeStep?.id).toBe("research");
    expect(p.activeStep?.action).toMatchObject({ kind: "panel", panel: "tech" });

    s.progress = { ...s.progress, research: { active: { techId: "carpentry", done: 0 }, queue: [] } };
    p = evaluateOnboarding(s);
    expect(p.doneCount).toBe(3);
    expect(p.activeStep?.id).toBe("food");
    expect(p.activeStep?.action).toMatchObject({ kind: "tool", tool: "field" });

    // Researched tech with idle queue also satisfies research.
    s.progress = { ...initialProgress(), techs: ["carpentry"] };
    p = evaluateOnboarding(s);
    expect(p.steps.find((st) => st.id === "research")?.done).toBe(true);

    // Completing food with field + farm.
    s.zones = { ...s.zones, fields: [{ id: 1, pts: [[0, 0], [50, 0], [50, 50], [0, 50]], area: 2500 }] };
    s.buildings[2] = makeBuilding(2, "gumno");
    p = evaluateOnboarding(s);
    expect(p.doneCount).toBe(4);
    expect(p.activeStep?.id).toBe("past");
    expect(p.activeStep?.action).toMatchObject({ kind: "tool", tool: DIG.template });

    s.buildings[3] = makeBuilding(3, DIG.template);
    p = evaluateOnboarding(s);
    expect(p.doneCount).toBe(5);
    expect(p.allDone).toBe(true);
    expect(p.activeStep).toBeNull();
    expect(p.activeIndex).toBe(5);
  });

  it("provides contextual food prompts for field-only and farm-only states", () => {
    const base = emptyTown();
    addRoadEdge(base, { id: 1, ax: 0, ay: 0, bx: 30, by: 0, done: 5, labor: 5 });
    base.buildings[1] = makeBuilding(1, "izba", "res");
    base.progress = { ...base.progress, techs: ["carpentry"] };

    const fieldOnly: OnboardingInput = {
      ...base,
      zones: { ...base.zones, fields: [{ id: 1, pts: [[0, 0], [40, 0], [40, 40], [0, 40]], area: 1600 }] },
    };
    const pField = evaluateOnboarding(fieldOnly);
    expect(pField.activeStep?.id).toBe("food");
    expect(pField.activeStep?.done).toBe(false);
    expect(pField.activeStep?.note?.tone).toBe("info");
    expect(pField.activeStep?.action).toMatchObject({ kind: "tool", tool: "gumno" });

    const farmOnly = {
      ...base,
      buildings: { ...base.buildings, 2: makeBuilding(2, "gumno") },
    };
    const pFarm = evaluateOnboarding(farmOnly);
    expect(pFarm.activeStep?.id).toBe("food");
    expect(pFarm.activeStep?.done).toBe(false);
    expect(pFarm.activeStep?.note?.tone).toBe("info");
    expect(pFarm.activeStep?.action).toMatchObject({ kind: "tool", tool: "field" });
  });

  it("completes food with a food-producing building and past via finished dig infos", () => {
    const s = emptyTown();
    addRoadEdge(s, { id: 1, ax: 0, ay: 0, bx: 30, by: 0, done: 5, labor: 5 });
    s.buildings[1] = makeBuilding(1, "izba", "res");
    s.progress = { ...s.progress, techs: ["foraging"] };
    s.buildings[2] = makeBuilding(2, "hunter");
    s.digs = [{ id: 1, x: 10, y: 10, r: 80, foundations: 2, pois: 1, streets: 1 }];

    const p = evaluateOnboarding(s);
    expect(p.allDone).toBe(true);
    expect(p.doneCount).toBe(5);
  });

  it("supports non-linear step completion", () => {
    const s = emptyTown();
    s.progress = { ...s.progress, research: { active: { techId: "carpentry", done: 0 }, queue: [] } };
    s.buildings[1] = makeBuilding(1, DIG.template);

    const p = evaluateOnboarding(s);
    expect(p.doneCount).toBe(2);
    expect(p.activeStep?.id).toBe("road");
    expect(p.steps.map((x) => x.done)).toEqual([false, false, true, false, true]);
  });
});

describe("visibility and auto-complete predicates", () => {
  it("silently completes on load only when active, all done, and not reopened", () => {
    expect(shouldAutoCompleteOnLoad("active", true, false)).toBe(true);
    expect(shouldAutoCompleteOnLoad("active", true, true)).toBe(false);
    expect(shouldAutoCompleteOnLoad("active", false, false)).toBe(false);
    expect(shouldAutoCompleteOnLoad("skipped", true, false)).toBe(false);
    expect(shouldAutoCompleteOnLoad("done", true, false)).toBe(false);
  });

  it("shows founding slip only when active and no point is picked", () => {
    expect(shouldShowFoundingOnboarding("active", false)).toBe(true);
    expect(shouldShowFoundingOnboarding("active", true)).toBe(false);
    expect(shouldShowFoundingOnboarding("skipped", false)).toBe(false);
    expect(shouldShowFoundingOnboarding("done", false)).toBe(false);
  });

  it("shows town guide when active and either incomplete, saw incomplete in session, or reopened", () => {
    expect(shouldShowTownOnboarding("active", false, false, false)).toBe(true);
    expect(shouldShowTownOnboarding("active", true, false, false)).toBe(false);
    expect(shouldShowTownOnboarding("active", true, true, false)).toBe(true);
    expect(shouldShowTownOnboarding("active", true, false, true)).toBe(true);
    expect(shouldShowTownOnboarding("skipped", false, true, true)).toBe(false);
    expect(shouldShowTownOnboarding("done", false, true, true)).toBe(false);
  });
});
