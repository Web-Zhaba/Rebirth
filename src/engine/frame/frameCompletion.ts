export interface FrameSample {
  now: number; // animation-frame timestamp
  cpu: number; // main-thread work inside Engine.frame, including post-draw controller, markers and labels
  postDrawCpu: number; // subset of cpu; excludes independent timing observers / browser style and presentation
  skippedForGpu: number; // RAF ticks skipped for backpressure since the last submitted frame; not compositor drops
  interval: number; // between submitted frames (a backed-up queue can skip animation callbacks)
}

export class FrameCompletion {
  private skipped = 0;
  skipBusyFrame(): void { this.skipped++; }
  private work = new Set<() => void>();
  private observers = new Set<(s: FrameSample) => void>();
  constructor(private readonly clock: () => number = () => performance.now()) {}
  clear(): void { this.work.clear(); this.observers.clear(); this.skipped = 0; }
  onAfterDraw(f: () => void): () => void {
    this.work.add(f);
    return () => this.work.delete(f);
  }
  onFrame(f: (s: FrameSample) => void): () => void {
    this.observers.add(f);
    return () => this.observers.delete(f);
  }
  finish(start: number, now: number, interval: number): void {
    const afterStart = this.clock();
    for (const f of [...this.work]) f();
    const end = this.clock();
    const sample = { now, cpu: end - start, postDrawCpu: end - afterStart, interval, skippedForGpu: this.skipped };
    this.skipped = 0;
    for (const f of [...this.observers]) f(sample);
  }
}
