import { describe, expect, it } from "vitest";
import { ReleasedResidents } from "./releasedResident";
import type { MotionParams } from "./lifeMotion";

describe("released resident", () => {
  const person = { residentId: 7, sex: "f" as const, age: 30, x: -8, y: 7, heading: 90 };
  const params: MotionParams = { mode: "map", mpp: 0.1, gameMinPerSec: 4 };
  const work = () => ({ goal: [20, 7] as [number, number] });
  it("starts at the last controlled position, respects pause and can be taken over again where it is walking", () => {
    const sim = new ReleasedResidents();
    sim.add(person);
    expect(sim.position(7)?.at).toEqual([-8, 7]);
    sim.step(0.1, { ...params, gameMinPerSec: 0 }, null, work);
    expect(sim.active.get(7)?.at).toEqual([-8, 7]);
    sim.step(0.1, params, null, work);
    const next = sim.active.get(7);
    expect(next?.at[0]).toBeCloseTo(-7.74);
    expect(next?.at[1]).toBe(7);
    expect(sim.position(7)?.at).toEqual(next?.at);
    sim.remove(7);
    sim.step(0.1, params, null, work);
    expect(sim.position(7)).toBeNull();
    expect(sim.active.size).toBe(0);
  });

  it("changes destination from the current route position, and hands back to the schedule on arrival", () => {
    const sim = new ReleasedResidents();
    sim.add(person);
    sim.step(0.25, params, null, work);
    expect(sim.position(7)?.at).toEqual([person.x, person.y]);
    sim.step(0.25, params, null, work);
    const [x, y] = sim.position(7)!.at;
    const home = () => ({ goal: [x, y - 2] as [number, number] });
    sim.step(0.25, params, null, home);
    expect(sim.position(7)?.at[0]).toBe(x);
    expect(sim.position(7)?.at[1]).toBeCloseTo(y - 0.65);
    for (let i = 0; i < 4; i++) sim.step(0.25, params, null, home);
    expect(sim.position(7)).toBeNull();
  });
  it("holds the returning brigade at the station until it is free to resume its routine", () => {
    const sim=new ReleasedResidents();
    sim.add(person);
    const station=()=>({goal:[0,7] as [number,number],musterSpeed:10,hold:true});
    sim.step(.5,params,null,station);
    sim.step(1,params,null,station);
    sim.step(.5,params,null,station);
    expect(sim.position(7)?.at).toEqual([0,7]);
    expect(sim.active.get(7)?.speedMps).toBe(0);
    sim.step(.5,params,null,work);
    expect(sim.position(7)?.at[0]).toBeCloseTo(1.3);
  });
});
