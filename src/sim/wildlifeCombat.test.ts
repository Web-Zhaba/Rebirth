import { describe, expect, it } from "vitest";
import { animalHealth, combatStep, type CombatTarget } from "./wildlifeCombat";
import { ANIMALS, type AnimalKind } from "../world/wildlifeCatalog";
import type { WildAnimal } from "./wildlife";
import { makeWildland, WILD_SIDE } from "./wildland";

const plain = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(2), true);
const ground = { wildland: plain, buildings: {} };
const wolf: WildAnimal = { id: 1, kind: "wolf", x: 0, y: 0, heading: 0, homeX: 0, homeY: 0, state: "idle" };
const deer: WildAnimal = { ...wolf, id: 2, kind: "deer" };
const target = (id: number, x: number, y = 0, opts: Partial<CombatTarget> = {}): CombatTarget => ({
  id, x, y, hunter: false, ...opts,
});

describe("wildlife combat", () => {
  it("chases and bites a nearby player without auto-attacking for them", () => {
    const player = target(1, 13, 0, { player: true, respond: false });
    const first = combatStep(ground, [wolf], [player], {}, 5);
    expect(first.animals[0].x).toBeGreaterThan(0);
    expect(first.encounters[wolf.id].phase).toBe("charge");
    expect(first.attacks).toEqual([]);
    const contact = combatStep(ground, first.animals, [player], first.encounters, 10);
    expect(contact.encounters[wolf.id].phase).toBe("attack");
    expect(contact.attacks).toEqual([{ animalId: 1, residentId: 1, damage: 17, kind: "animal" }]);
    expect(combatStep(ground, contact.animals, [player], contact.encounters, 10).attacks).toEqual([]);
  });

  it("does not allow a killed resident to counter, but two living residents defend together", () => {
    const r = combatStep(ground, [wolf], [
      target(1, 1, 0, { hp: 12 }), target(2, 2), target(3, -3, 0, { hunter: true }),
    ], {}, 10);
    expect(r.attacks).toEqual([
      { animalId: 1, residentId: 1, damage: 17, kind: "animal" },
      { animalId: 1, residentId: 3, damage: 19, kind: "defense" },
      { animalId: 1, residentId: 2, damage: 6, kind: "defense" },
    ]);
    expect(r.encounters[wolf.id].hp).toBe(41);
  });

  it("does not cross a flooded strip even with an established target", () => {
    const cells = new Uint8Array(WILD_SIDE ** 2).fill(2);
    for (let j = 0; j < WILD_SIDE; j++) cells[j * WILD_SIDE + (WILD_SIDE >> 1) + 1] = 0;
    const divided = { ...ground, wildland: makeWildland(cells, true) };
    const h = target(1, 16, 0, { player: true });
    const r = combatStep(divided, [wolf], [h], {
      [wolf.id]: { hp: animalHealth(wolf.kind), target: h.id, phase: "charge", cooldown: 0 },
    }, 20);
    expect(r.animals[0].x).toBeLessThan(4);
    expect(r.attacks).toEqual([]);
  });

  it("damages a selected peaceful prey over multiple shots, and reports a single kill without retaliation", () => {
    const hunter = target(1, 5, 0, { hunter: true, prey: deer.id });
    const first = combatStep(ground, [deer], [hunter], {}, 10);
    expect(first.encounters[deer.id].hp).toBe(animalHealth(deer.kind) - 32);
    expect(first.attacks.every(a => a.kind === "defense")).toBe(true);
    const second = combatStep(ground, first.animals, [hunter], first.encounters, 10);
    expect(second.defeated).toEqual([]);
    const third = combatStep(ground, second.animals, [hunter], second.encounters, 10);
    expect(third.animals).toEqual([]);
    expect(third.defeated).toEqual([deer.id]);
    expect(combatStep(ground, [], [hunter], third.encounters, 10).defeated).toEqual([]);
  });

  it("lets a hunter finish a fleeing target and returns its real drop location", () => {
    const displaced = { ...wolf, x: 7, y: 3 };
    const h = target(1, 10, 4, { hunter: true, prey: wolf.id });
    const got = combatStep(ground, [displaced], [h], {
      [wolf.id]: { hp: 12, phase: "flee", cooldown: 35, target: h.id },
    }, 10);
    expect(got.fallen).toEqual([displaced]);
    expect(got.animals).toEqual([]);
    expect(got.attacks.map(a => a.kind)).toEqual(["defense"]);
  });

  it("turns a wounded wolf away and finishes its recovery instead of re-entering permanent flee", () => {
    const player = target(1, 4, 0, { player: true });
    const r = combatStep(ground, [wolf], [player], {
      [wolf.id]: { hp: 10, phase: "charge", target: player.id, cooldown: 0 },
    }, 10);
    expect(r.animals[0].x).toBeLessThan(0);
    expect(r.encounters[wolf.id].phase).toBe("flee");
    const after = combatStep(ground, [wolf], [player], {
      [wolf.id]: { hp: 10, phase: "cooldown", cooldown: 5 },
    }, 10);
    expect(after.encounters[wolf.id].hp).toBe(animalHealth(wolf.kind));
  });

  it("keeps peaceful species non-aggressive and each catalog predator capable of a real attack", () => {
    for (const kind of Object.keys(ANIMALS) as AnimalKind[]) {
      const a = { ...wolf, kind };
      const player = target(9, .8, 0, { player:true, respond:false });
      const r = combatStep(ground,[a],[player],{},10);
      if (ANIMALS[kind].hostile) {
        expect(r.attacks.some(h => h.kind === "animal"),kind).toBe(true);
        expect(r.encounters[a.id]?.phase,kind).toBe("attack");
        expect(combatStep(ground,r.animals,[player],r.encounters,1).attacks,kind).toEqual([]);
      } else {
        expect(r.attacks,kind).toEqual([]);
        expect(r.encounters[a.id],kind).toBeUndefined();
      }
    }
  });

  it("disengages a predator immediately after the target disappears or dies", () => {
    const charging = { ...wolf, state:"charge" as const };
    const old = { [wolf.id]:{ hp:66, target:9, phase:"attack" as const, cooldown:0 } };
    const gone = combatStep(ground,[charging],[],old,10);
    expect(gone.animals[0].state).toBe("idle");
    expect(gone.encounters[wolf.id]).toBeUndefined();
    const killed = combatStep(ground,[charging],[target(9,1,0,{hp:10})],old,10);
    expect(killed.animals[0].state).toBe("idle");
    expect(killed.encounters[wolf.id]).toMatchObject({phase:"cooldown"});
    expect(killed.encounters[wolf.id].target).toBeUndefined();
  });
});
