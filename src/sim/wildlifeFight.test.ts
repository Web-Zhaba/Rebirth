import { describe, expect, it } from "vitest";
import { step } from "./clock";
import { applyCmd } from "./commands";
import { enterFirstPerson } from "./firstPerson";
import { emptyGrowth } from "./growth";
import { toSnapshot } from "./handler";
import { emptyRoads } from "./roads";
import { parseSave } from "./save";
import { withStock } from "./storage";
import type { SimState } from "./types";
import { ANIMALS } from "../world/wildlifeCatalog";
import { makeWildland, WILD_SIDE } from "./wildland";
import type { WildAnimal } from "./wildlife";
import { wildlifeFightStep, wildlifeOutdoorTargets } from "./wildlifeFight";
import { emptyZones } from "./zones";

const NOW = 1800000000000;
const wolf: WildAnimal = { id: 1, kind: "wolf", x: 122, y: 120, homeX: 122, homeY: 120, heading: Math.PI, state: "idle" };
const wildland = makeWildland(new Uint8Array(WILD_SIDE ** 2).fill(2), true);
const city = { name: "Wildlife combat", lat: 50, lng: 30, foundedAt: NOW };
function game(a: WildAnimal = wolf): SimState {
  return { ...emptyGrowth(198,180), realTime: NOW, gameMinutes: 180, roads: emptyRoads(), zones: emptyZones(), wildland, wildlife: [a] };
}
function player(s: SimState, x: number, y: number): SimState {
  const entered = enterFirstPerson(s);
  if (!entered.ok) throw new Error(entered.reason);
  const withFp = entered.sim;
  return { ...withFp, fp: { ...withFp.fp!, x, y, heading:90 } };
}

describe("wildlife combat in the town simulation", () => {
  it("can injure and kill the controlled resident, ends first-person play and records where they died", () => {
    let s = player(game(),120,120);
    const id = s.fp!.residentId;
    const household = s.residents[id].household;
    expect(toSnapshot(s).hp).toBe(100);
    s = step(s);
    expect(toSnapshot(s).hp).toBe(83);
    s = { ...s, wildlifeHealth: { [id]: 12 }, combatAnimals: { 1: { hp: 66, target: id, phase: "attack", cooldown: 0 } } };
    s = step(s);
    expect(s.residents[id]).toBeUndefined();
    expect(s.households[household]?.members).not.toContain(id);
    expect(toSnapshot(s).fpView).toBeNull();
    expect(s.events.at(-1)).toMatchObject({ kind: "death", pos: [120,120] });
  });

  it("calls nearby residents into defense regardless of job and only drops each animal once", () => {
    const nearCamp = { ...wolf, x: 1.5, y: 0, homeX: 1.5, homeY: 0 };
    let s = player(game(nearCamp),0,0);
    const playerId = s.fp!.residentId;
    s = { ...s, combatAnimals: { 1: { hp: 18, target: playerId, phase: "charge", cooldown: 0 } } };
    const after = wildlifeFightStep(s,10);
    expect(Object.values(after.wildlifeDefense ?? {}).filter(d => d.phase === "fight").length).toBeGreaterThanOrEqual(2);
    expect(after.wildlife).toEqual([]);
    expect(after.wildlifeLoot?.[wolf.id]).toMatchObject({ kg: ANIMALS.wolf.kg });
    expect(after.stock.food).toBe(s.stock.food);
    expect(wildlifeFightStep(after,10).wildlifeLoot).toEqual(after.wildlifeLoot);
  });

  it("rejects strikes from behind, makes injury persistent, and allows one collection on a successful strike", () => {
    const raw = game();
    const s = player(withStock(raw, { ...raw.stock, food: 900 }),120,120);
    const id = s.fp!.residentId;
    const wrong = applyCmd({ ...s, fp: { ...s.fp!, heading:270 } },{type:"fpWildlife", animalId:1, action:"attack"},undefined, true);
    expect(wrong.ok).toBe(false);
    const strike = applyCmd(s,{type:"fpWildlife", animalId:1, action:"attack"},undefined, true);
    if (!strike.ok) throw new Error(strike.reason);
    expect(strike.sim.combatAnimals?.[1].hp).toBe(52);
    expect(applyCmd(strike.sim,{type:"fpWildlife", animalId:1, action:"attack"},undefined, true).ok).toBe(false);
    const save = parseSave({ version:4, city, sim:{ ...strike.sim, wildlifeHealth: { [id]:48 } } },NOW);
    expect(save?.sim.wildlifeHealth?.[id]).toBe(48);
    expect(save?.sim.combatAnimals?.[1].hp).toBe(52);
    const last = applyCmd({ ...s, combatAnimals:{1:{ hp: 10, phase:"attack", cooldown: 0 }} },{type:"fpWildlife", animalId:1, action:"attack"},undefined, true);
    if (!last.ok) throw new Error(last.reason);
    expect(last.sim.stock.food).toBe(s.stock.food);
    const savedLoot = parseSave({ version:4, city, sim:last.sim },NOW);
    expect(savedLoot?.sim.wildlifeLoot?.[1]).toEqual(last.sim.wildlifeLoot?.[1]);
    const got = applyCmd(last.sim,{type:"fpWildlife", animalId:1, action:"collect"},undefined, true);
    if (!got.ok) throw new Error(got.reason);
    expect(got.sim.stock.food).toBe(s.stock.food+ANIMALS.wolf.kg);
    expect(applyCmd(got.sim,{type:"fpWildlife", animalId:1, action:"collect"},undefined, true).ok).toBe(false);
  });

  it("uses outdoor resident positions, omits sheltered residents at night and never duplicates an indoor player", () => {
    const initial = game();
    const daytime = wildlifeOutdoorTargets(initial);
    expect(daytime.length).toBeGreaterThan(0);
    const hh = Object.values(initial.households)[0];
    const sheltered = { ...initial, gameMinutes:18*60, households:{ ...initial.households,
      [hh.id]:{ ...hh,shelter:{ x:25,y:25,angle:0,kind:"tent" as const } } } };
    const atNight = wildlifeOutdoorTargets(sheltered);
    expect(atNight.some(t=>hh.members.includes(t.id))).toBe(false);
    const outside = player(initial,120,120), id=outside.fp!.residentId;
    expect(wildlifeOutdoorTargets(outside).filter(t=>t.id===id)).toEqual([
      expect.objectContaining({id,x:120,y:120,player:true,respond:false})
    ]);
    const indoor = { ...outside,fp:{...outside.fp!,interior:{id:99,outside:[120,120] as [number,number],outward:90}} };
    expect(wildlifeOutdoorTargets(indoor).some(t=>t.id===id)).toBe(false);
    expect(wildlifeFightStep(indoor,10).wildlifeHealth?.[id]).toBeUndefined();
  });

  it("keeps daily outdoor plans independent across alternating local towns and save/load",()=>{
    const far={...wolf,x:620,y:620,homeX:620,homeY:620};
    const a=game(far),fresh=game(far),b:SimState={...fresh,...emptyGrowth(711,180),wildland:fresh.wildland,wildlife:[far]};
    const one=(s:SimState)=>{
      let cur=s;
      const poses=[];
      for(let i=0;i<4;i++){poses.push(wildlifeOutdoorTargets(cur));cur=step(cur);}
      return {poses,cur};
    };
    const separateA=one(structuredClone(a)),separateB=one(structuredClone(b));
    let x=a,y=b;
    for(let i=0;i<4;i++){
      expect(wildlifeOutdoorTargets(x)).toEqual(separateA.poses[i]);
      expect(wildlifeOutdoorTargets(y)).toEqual(separateB.poses[i]);
      x=step(x);y=step(y);
    }
    expect(x).toEqual(separateA.cur);expect(y).toEqual(separateB.cur);
    const restored=parseSave({version:4,city,sim:y},NOW)!;
    expect(wildlifeOutdoorTargets(restored.sim)).toEqual(wildlifeOutdoorTargets(y));
    expect(wildlifeOutdoorTargets(x)).toEqual(wildlifeOutdoorTargets(separateA.cur));
  });

  it("attacks an outdoor villager without requiring first-person mode", () => {
    const initial=game();
    const target=wildlifeOutdoorTargets(initial).find(t=>initial.residents[t.id]);
    if (!target) throw new Error("camp should have residents in daytime");
    const animal={ ...wolf,x:target.x+.7,y:target.y,homeX:target.x+.7,homeY:target.y };
    const fought=wildlifeFightStep({...initial,wildlife:[animal]},10);
    expect(Object.values(fought.wildlifeHealth ?? {}).some(hp=>hp<100)).toBe(true);
  });
});
