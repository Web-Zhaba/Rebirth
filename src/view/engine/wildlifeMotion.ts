import { BASE_TICK } from "../../sim/clock";

export interface TickPose { id: number; x: number; y: number; heading: number; state?: string; kind?: string }
const NONE: readonly TickPose[] = [];
type Travel = { start: number; span: number; fromStrength: number; strength: number };
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => { const t=clamp(x); return t*t*(3-2*t); };
const running = (p: TickPose) => p.state === "flee" || p.state === "charge";
const strengthOf = (p: TickPose) => running(p) ? 1 : .84;
const small = new Set(["hare", "fox", "arcticFox", "capybara"]);
const paceSpan = (p: TickPose, m: number) => m / (running(p) && small.has(p.kind ?? "") ? 1.8 : 1);
export interface GaitPose { phase: number; strength: number }
const IDLE: GaitPose = {phase:0,strength:0};

// Render one simulation tick behind; positions stay continuous without predicting
// prey turning or taking a path that the worker has not tested. Gait is driven by
// distance on this same verified path, so pause freezes it and idle animals stop.
export class WildlifeMotion {
  private before = new Map<number, TickPose>();
  private latest = NONE;
  private minute: number | undefined;
  private amount = 1;
  private travel = new Map<number, Travel>();

  update(list: readonly TickPose[] | undefined, minute: number | undefined, now: number,
    pace?: { gameMinPerSec: number; stride: (p: TickPose) => number }): void {
    if (minute !== this.minute || !list) {
      this.before.clear();
      const next = new Map<number, Travel>();
      if (list && minute !== undefined && this.minute !== undefined && minute - this.minute === BASE_TICK) {
        for (const p of this.latest) this.before.set(p.id, p);
        for (const p of list) {
          const prev = this.before.get(p.id);
          if (!prev || prev.kind !== p.kind) { this.before.delete(p.id); continue; }
          const old = this.travel.get(p.id);
          const distance=paceSpan(p, Math.hypot(p.x-prev.x,p.y-prev.y));
          // At extreme game speeds the world necessarily races faster than legs
          // can read on screen. Cap cadence at six complete cycles/sec, not the
          // actual interpolation of the animal's verified position.
          const limit=pace && pace.gameMinPerSec>0 ? 6*pace.stride(p)*BASE_TICK/pace.gameMinPerSec : Infinity;
          const span=Math.min(distance,limit);
          const start = old?.span ? old.start+old.span : 0;
          next.set(p.id, { start, span, fromStrength: old?.span ? old.strength : 0, strength: span ? strengthOf(p) : 0 });
        }
      }
      this.travel = next;
    }
    this.latest = list ?? NONE;
    this.minute = minute;
    this.amount = minute === undefined ? 1 : clamp((now - minute) / BASE_TICK);
  }

  at<T extends TickPose>(p: T): T {
    const prev = this.before.get(p.id);
    const t = this.amount;
    if (!prev || t === 1 || (prev.x === p.x && prev.y === p.y && prev.heading === p.heading)) return p;
    const turn = Math.atan2(Math.sin(p.heading - prev.heading), Math.cos(p.heading - prev.heading));
    return { ...p, x: prev.x + (p.x - prev.x) * t, y: prev.y + (p.y - prev.y) * t, heading: prev.heading + turn * t };
  }

  // Unlike moving(), this remains true at the segment endpoint.
  hasTravel(id: number): boolean { return (this.travel.get(id)?.span ?? 0) > 0; }

  moving(p: TickPose): boolean {
    const prev = this.before.get(p.id);
    return !!prev && this.amount < 1 && (p.x !== prev.x || p.y !== prev.y);
  }

  travelled(id: number): number {
    const path = this.travel.get(id);
    return path ? path.start + path.span * this.amount : 0;
  }

  gait(p: TickPose, stride: number): GaitPose {
    const path = this.travel.get(p.id);
    if (!path || !(stride > 0)) return IDLE;
    const fade = smooth(this.amount / .16);
    const strength = path.fromStrength + (path.strength-path.fromStrength)*fade;
    if (!strength) return IDLE;
    const distance = this.travelled(p.id);
    return { phase: (distance/stride)%1*4, strength };
  }
}

// The worker's attack phase includes waiting through cooldown; only a newly
// reset cooldown means a hit occurred. Keep the visual reaction short and on
// the game clock (never replay a loaded attack or invent one while paused).
type Encounter = { phase: string; cooldown: number };
export class WildlifeAttackMotion {
  private before: Readonly<Record<number,Encounter>> | undefined;
  private minute: number | undefined;
  private active = new Map<number,{start:number;duration:number}>();

  update(encounters: Readonly<Record<number,Encounter>> | undefined, minute: number | undefined, clock: number, rate: number,
    hasTravel?: (id: number) => boolean): void {
    if(minute===undefined || this.minute===undefined || minute < this.minute || minute-this.minute>BASE_TICK){
      this.active.clear();
    } else if(encounters!==this.before){
      for(const [idText,current] of Object.entries(encounters??{})){
        const id=Number(idText), old=this.before?.[id];
        if(current.phase==="attack" && current.cooldown>0 && current.cooldown>(old?.cooldown??0)){
          // Game minutes corresponding to a short visual action at the current
          // pace; changing pace or pausing advances only the same game clock.
          const duration=Math.max(.35,Math.min(3,rate*.42));
          // A hit and the last part of the charge can arrive in one snapshot.
          // Centre the reaction on the rendered arrival, not on the distant
          // start of that segment. Stationary attacks react immediately.
          const start=hasTravel?.(id)?Math.max(clock,minute+BASE_TICK-duration*.5):clock;
          this.active.set(id,{start,duration});
        }
      }
      for(const id of this.active.keys()) if(encounters?.[id]?.phase!=="attack")this.active.delete(id);
    }
    this.before=encounters;
    this.minute=minute;
    for(const [id,p] of this.active)if(clock-p.start>=p.duration)this.active.delete(id);
  }

  lunge(id:number,clock:number): number {
    const p=this.active.get(id);
    if(!p)return 0;
    return Math.max(0,Math.sin(Math.PI*clamp((clock-p.start)/p.duration)))*.16;
  }
}
