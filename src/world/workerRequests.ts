// A worker generation owns all replies until its failure or disposal. A dead worker
// must never hold a request slot forever. Keep request IDs at the caller; never replay
// an old ID or let a late response from a retired worker complete a new request.
export type WorkerPort = Pick<Worker, "onmessage" | "onerror" | "postMessage" | "terminate"> &
  Partial<Pick<Worker, "onmessageerror">>;
type Identified = { id: number };
interface Job<Q, R> {
  message: Q;
  resolve: (value: R) => void;
  reject: (error: Error) => void;
  sentAt?: number;
}

export class WorkerRequests<Q extends Identified, R extends Identified> {
  private worker: WorkerPort | null = null;
  private pending = new Map<number, Job<Q, R>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retryAt = 0;
  private failures = 0;
  private disposed = false;

  constructor(
    private readonly makeWorker: () => WorkerPort,
    private readonly timeoutMs: number,
  ) {}

  send(message: Q, resolve: (value: R) => void, reject: (error: Error) => void): void {
    if (this.disposed) { reject(new Error("worker disposed")); return; }
    this.pending.set(message.id, { message, resolve, reject });
    this.flush();
  }

  cancel(id: number, message: Q): void {
    const job = this.pending.get(id);
    if (!job) return;
    this.pending.delete(id);
    try {
      if (job.sentAt !== undefined) this.worker?.postMessage(message);
    } catch (e) { this.fail(Error(String(e))); }
    this.schedule();
  }

  private flush(): void {
    if (!this.pending.size || this.disposed) return;
    const now = performance.now();
    if (now < this.retryAt) { this.schedule(); return; }
    try {
      if (!this.worker) {
        const w = this.makeWorker();
        this.worker = w;
        w.onmessage = (e: MessageEvent<R>) => {
          if (w !== this.worker) return;
          const job = this.pending.get(e.data?.id);
          if (!job || job.sentAt === undefined) return;
          this.pending.delete(e.data.id);
          this.failures = 0;
          this.retryAt = 0;
          this.schedule();
          job.resolve(e.data);
        };
        w.onerror = (e) => {
          if (w !== this.worker) return;
          e.preventDefault?.();
          this.fail(new Error(e.message || "worker error"));
        };
        w.onmessageerror = () => {
          if (w === this.worker) this.fail(new Error("worker message could not be decoded"));
        };
      }
      const w = this.worker;
      for (const job of this.pending.values()) {
        if (w !== this.worker) break;
        if (job.sentAt !== undefined) continue;
        job.sentAt = performance.now();
        w.postMessage(job.message);
      }
    } catch (e) { this.fail(Error(String(e))); }
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.pending.size || this.disposed) return;
    let deadline = Infinity;
    for (const job of this.pending.values()) {
      deadline = Math.min(deadline, job.sentAt === undefined ? this.retryAt : job.sentAt + this.timeoutMs);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const now = performance.now();
      if ([...this.pending.values()].some(j => j.sentAt !== undefined && now >= j.sentAt + this.timeoutMs)) {
        this.fail(new Error("worker response timed out"));
      } else this.flush();
    }, Math.max(0, deadline - performance.now()));
  }

  private retire(): void {
    const w = this.worker;
    this.worker = null; // invalidate even events already queued before terminate()
    if (w) {
      w.onmessage = w.onerror = w.onmessageerror = null;
      w.terminate();
    }
  }

  private fail(error: Error): void {
    this.retire();
    const jobs = [...this.pending.values()];
    this.pending.clear();
    this.retryAt = performance.now() + Math.min(30_000, 1000 * 2 ** Math.min(this.failures++, 5));
    this.schedule();
    for (const job of jobs) job.reject(error);
  }

  dispose(): void {
    this.disposed = true;
    this.retire();
    const jobs = [...this.pending.values()];
    this.pending.clear();
    this.schedule();
    for (const job of jobs) job.reject(new Error("worker disposed"));
  }
}
