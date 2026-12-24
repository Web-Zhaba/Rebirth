import { describe, expect, it } from "vitest";
import { WildlifeAttackMotion, WildlifeMotion } from "./wildlifeMotion";

describe("wildlife movement between worker updates", () => {
  it("uses the last verified position and smoothly rotates through the shortest arc", () => {
    const m = new WildlifeMotion();
    const before = { id: 1, x: 0, y: 1, heading: 3.1 };
    const after = { id: 1, x: 10, y: 3, heading: -3.1 };
    m.update([before], 0, 0);
    m.update([after], 10, 15);
    expect(m.at(after)).toEqual({ id: 1, x: 5, y: 2, heading: Math.PI });
    expect(m.moving(after)).toBe(true);
    m.update([after], 10, 20);
    expect(m.at(after)).toBe(after);
    expect(m.moving(after)).toBe(false);
  });

  it("never interpolates after a gap or an animal disappearing and regenerating", () => {
    const m = new WildlifeMotion();
    const p = { id: 1, x: 2, y: 3, heading: 4 };
    m.update([p], 10, 10);
    const other = { ...p, x: 18 };
    m.update([other], 40, 43);
    expect(m.at(other)).toBe(other);
    m.update([], 50, 50);
    m.update([p], 60, 60);
    expect(m.at(p)).toBe(p);
  });
});

describe("distance-driven wildlife gait", () => {
  const p={id:1,kind:"wolf",state:"roam",x:0,y:0,heading:0};
  it("uses interpolated distance rather than frame time; pause preserves the pose",()=>{
    const motion=new WildlifeMotion();
    const q={...p,x:.5};
    motion.update([p],0,0);
    motion.update([q],10,15);
    const at=motion.gait(q,1);
    expect(at.phase).toBe(1);
    expect(at.strength).toBeCloseTo(.84);
    motion.update([q],10,15);
    expect(motion.gait(q,1)).toEqual(at);
    motion.update([q],10,16);
    expect(motion.gait(q,1).phase).toBeCloseTo(1.2);
  });
  it("continues the same cycle across ticks, then settles to neutral instead of walking in place",()=>{
    const motion=new WildlifeMotion();
    const q={...p,x:.3},r={...p,x:.8},rest={...r,state:"idle"};
    motion.update([p],0,0);
    motion.update([q],10,20);
    const last=motion.gait(q,1);
    motion.update([r],20,20);
    expect(motion.gait(r,1)).toEqual(last);
    motion.update([r],20,30);
    const stop=motion.gait(r,1);
    motion.update([rest],30,30);
    expect(motion.gait(rest,1)).toEqual(stop);
    motion.update([rest],30,33);
    expect(motion.gait(rest,1)).toEqual({phase:0,strength:0});
    motion.update([rest],40,40);
    expect(motion.gait(rest,1).strength).toBe(0);
  });
  it("resets stale and reused animal ids after missing a worker tick or species change",()=>{
    const motion=new WildlifeMotion();
    const q={...p,x:6};
    motion.update([p],0,0);
    motion.update([q],30,35);
    expect(motion.gait(q,1).strength).toBe(0);
    const replacement={...p,kind:"fox",x:4};
    motion.update([replacement],40,45);
    expect(motion.at(replacement)).toBe(replacement);
    expect(motion.gait(replacement,1).strength).toBe(0);
  });
  it("caps high-speed cadence without modifying the verified position",()=>{
    const motion=new WildlifeMotion();
    const q={...p,state:"charge",x:20};
    motion.update([p],0,0);
    motion.update([q],10,15,{gameMinPerSec:100,stride:()=>1});
    expect(motion.at(q).x).toBe(10);
    // 0.6 cycles/tick at 100 game min/sec; midpoint is 0.3 cycles, or 1.2 quarter-phases.
    expect(motion.gait(q,1).phase).toBeCloseTo(1.2);
    expect(motion.gait(q,1).strength).toBe(1);
  });
});

describe("combat hit movement",()=>{
  it("shows a short lunge on a cooldown reset, not on the entire attack phase",()=>{
    const motion=new WildlifeAttackMotion();
    motion.update(undefined,10,10,1);
    const hit={1:{phase:"attack",cooldown:13}};
    motion.update(hit,20,20,1);
    motion.update(hit,20,20.21,1);
    expect(motion.lunge(1,20.21)).toBeCloseTo(.16);
    motion.update(hit,20,20.21,0);
    expect(motion.lunge(1,20.21)).toBeCloseTo(.16);
    motion.update(hit,20,20.6,1);
    expect(motion.lunge(1,20.6)).toBe(0);
    motion.update({1:{phase:"attack",cooldown:3}},30,30,1);
    expect(motion.lunge(1,30.21)).toBe(0);
    motion.update({1:{phase:"attack",cooldown:13}},40,40,1);
    expect(motion.lunge(1,40.21)).toBeCloseTo(.16);
  });
  it("does not replay a loaded or skipped attack",()=>{
    const motion=new WildlifeAttackMotion();
    const hit={1:{phase:"attack",cooldown:13}};
    motion.update(hit,20,20,1);
    expect(motion.lunge(1,20.21)).toBe(0);
    motion.update(hit,50,50,1);
    expect(motion.lunge(1,50.21)).toBe(0);
  });
});

it("waits until a charge arrives before playing the hit, even across a pause",()=>{
  const move=new WildlifeMotion(),attack=new WildlifeAttackMotion();
  const a={id:1,kind:"wolf",state:"charge",x:0,y:0,heading:0}, b={...a,x:10};
  const charge={1:{phase:"charge",cooldown:0}},hit={1:{phase:"attack",cooldown:13}};
  const update=(p:typeof a,enc:typeof hit,tick:number,clock:number,rate:number)=>{
    move.update([p],tick,clock);
    attack.update(enc,tick,clock,rate,id=>move.hasTravel(id));
  };
  update(a,charge,10,10,1);
  update(b,hit,20,20,1);
  expect(move.at(b).x).toBe(0);
  expect(attack.lunge(1,20.21)).toBe(0); // too far away to hit
  update(b,hit,20,29.9,1);
  expect(move.at(b).x).toBeCloseTo(9.9);
  const reaction=attack.lunge(1,29.9);
  expect(reaction).toBeGreaterThan(0);
  update(b,hit,20,29.9,0);
  expect(attack.lunge(1,29.9)).toBe(reaction);
  update(b,hit,20,30,1);
  expect(move.at(b).x).toBe(10);
  expect(attack.lunge(1,30)).toBeCloseTo(.16);
  update(b,{1:{phase:"attack",cooldown:3}},30,30.22,1);
  expect(attack.lunge(1,30.22)).toBe(0);
});
