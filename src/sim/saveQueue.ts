import type { SaveV4 } from "./types";

// Each save contains all preceding changes. A queued write can therefore cover later
// callers too, until it starts or an explicit flush or session boundary seals it.
export class SaveQueue {
  private tail = Promise.resolve();
  private pending?: { save: SaveV4 };
  private failed = false;

  constructor(
    private put: (save: SaveV4) => Promise<void>,
    private status: (failed: boolean) => void,
  ) {}

  get hasFailed(): boolean {
    return this.failed;
  }

  write(save: SaveV4, barrier = false): Promise<void> {
    if (!barrier && this.pending) {
      this.pending.save = save;
      return this.tail;
    }

    const batch = { save };
    this.pending = barrier ? undefined : batch;
    this.tail = this.tail.then(async () => {
      if (this.pending === batch) this.pending = undefined;
      let failed = false;
      try {
        await this.put(batch.save);
      } catch (e) {
        failed = true;
        console.error("save:", e);
      }
      if (failed !== this.failed) {
        this.failed = failed;
        this.status(failed);
      }
    });
    return this.tail;
  }

  async idle(): Promise<void> {
    for (;;) {
      const last = this.tail;
      await last;
      if (last === this.tail) return;
    }
  }
}
