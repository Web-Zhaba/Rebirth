import { BASE_TICK } from "../../sim/clock";

export interface TickPose { id: number; x: number; y: number; heading: number }
const NONE: readonly TickPose[] = [];

// Render one simulation tick behind; positions stay continuous without predicting
// prey turning or taking a path that the worker has not tested.
export class WildlifeMotion {
  private before = new Map<number, TickPose>();
  private latest = NONE;
  private minute: number | undefined;
  private amount = 1;

  update(list: readonly TickPose[] | undefined, minute: number | undefined, now: number): void {
    if (minute !== this.minute || !list) {
      this.before.clear();
      if (list && minute !== undefined && this.minute !== undefined && minute - this.minute === BASE_TICK) {
        for (const p of this.latest) this.before.set(p.id, p);
      }
    }
    this.latest = list ?? NONE;
    this.minute = minute;
    this.amount = minute === undefined ? 1 : Math.max(0, Math.min(1, (now - minute) / BASE_TICK));
  }

  at<T extends TickPose>(p: T): T {
    const prev = this.before.get(p.id);
    const t = this.amount;
    if (!prev || t === 1 || (prev.x === p.x && prev.y === p.y && prev.heading === p.heading)) return p;
    const turn = Math.atan2(Math.sin(p.heading - prev.heading), Math.cos(p.heading - prev.heading));
    return { ...p, x: prev.x + (p.x - prev.x) * t, y: prev.y + (p.y - prev.y) * t, heading: prev.heading + turn * t };
  }

  moving(p: TickPose): boolean {
    const prev = this.before.get(p.id);
    return !!prev && this.amount < 1 && (p.x !== prev.x || p.y !== prev.y);
  }
}
