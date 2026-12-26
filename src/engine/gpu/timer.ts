// GPU time of a render or compute pass from timestamp queries. A frame's timestamps are resolved into a buffer and copied to one
// of a ring of mappable buffers; the result arrives a few frames later through mapAsync. When every ring slot is still
// waiting, the frame simply goes untimed rather than stalling. Browsers may quantise timestamps (Chrome: 100 us).

const RING = 8;

export class GpuTimer {
  private querySet: GPUQuerySet;
  private resolve: GPUBuffer;
  private ring: { buf: GPUBuffer; busy: boolean }[] = [];
  private current = -1;
  private withExtra = false;
  sampled = 0;
  skippedBusy = 0;
  lastExtra = 0; // separately submitted overlay in the most recently received sample (ms)
  last = 0; // ms, latest result
  onSample: ((ms: number) => void) | null = null;

  constructor(device: GPUDevice, private readonly acceptsExtra = false) {
    const count = acceptsExtra ? 4 : 2;
    this.querySet = device.createQuerySet({ type: "timestamp", count });
    this.resolve = device.createBuffer({ size: count * 8, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    for (let i = 0; i < RING; i++)
      this.ring.push({ buf: device.createBuffer({ size: count * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), busy: false });
  }

  // Timestamp writes for this frame's pass, or undefined when no ring slot is free.
  passWrites(): GPURenderPassTimestampWrites & GPUComputePassTimestampWrites | undefined {
    this.withExtra = false;
    this.current = this.ring.findIndex((r) => !r.busy);
    if (this.current < 0) { this.skippedBusy++; return undefined; }
    return { querySet: this.querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 };
  }

  // The overlay is submitted separately before the main frame. Two timestamps for its
  // own range avoid charging CPU time or queue gaps between submissions to the GPU.
  extraPassWrites(): GPURenderPassTimestampWrites | undefined {
    if (this.current < 0 || !this.acceptsExtra) return undefined;
    this.withExtra = true;
    return { querySet: this.querySet, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 };
  }

  // Record the resolve + copy after the main pass, in queue order after the optional overlay.
  resolveInto(encoder: GPUCommandEncoder): void {
    if (this.current < 0) return;
    const count = this.withExtra ? 4 : 2;
    encoder.resolveQuerySet(this.querySet, 0, count, this.resolve, 0);
    encoder.copyBufferToBuffer(this.resolve, 0, this.ring[this.current].buf, 0, count * 8);
  }

  // After submit: start reading the slot back.
  afterSubmit(): void {
    if (this.current < 0) return;
    const slot = this.ring[this.current];
    const extra = this.withExtra; // readback can complete several frames later
    slot.busy = true;
    this.current = -1;
    slot.buf
      .mapAsync(GPUMapMode.READ)
      .then(() => {
        const t = new BigInt64Array(slot.buf.getMappedRange());
        const main = t[1] - t[0], overlay = extra ? t[3] - t[2] : 0n;
        const ms = Number(main + overlay) / 1e6;
        slot.buf.unmap();
        slot.busy = false;
        if (main >= 0n && overlay >= 0n && Number.isFinite(ms)) {
          this.lastExtra = Number(overlay) / 1e6;
          this.sampled++;
          this.last = ms;
          this.onSample?.(ms);
        }
      })
      .catch(() => {
        slot.busy = false;
      });
  }
}
