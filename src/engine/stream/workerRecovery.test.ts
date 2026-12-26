import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tileKey } from "../geo/mercator";
import { TileStream, type BakeResponse, type TileWorkerPort } from "./demStream";
import { drapeChannels } from "../terrain/drapeChannels";

class FakeWorker {
  onmessage: Worker["onmessage"] = null;
  onerror: Worker["onerror"] = null;
  onmessageerror: Worker["onmessageerror"] = null;
  stopped = false;
  sent: { type: string; id: number }[] = [];
  postMessage(m: { type: string; id: number }) { this.sent.push(m); }
  terminate() { this.stopped = true; }
  success(id: number) {
    this.onmessage?.call(this as unknown as Worker, new MessageEvent("message", { data: { id, ok: true, ms: 1 } }));
  }
  error() {
    this.onerror?.call(this as unknown as Worker, { message: "dead worker" } as ErrorEvent);
  }
  port() { return this as unknown as TileWorkerPort; }
}

const keys = Array.from({ length: 8 }, (_, i) => tileKey(5, i, 0));
const frames = (s: TileStream<BakeResponse, {key:number}>, n: number, online = true) => {
  for (let i=0;i<n;i++) {
    s.beginFrame(online);
    keys.forEach((key, priority) => s.want(key, priority));
    s.pump();
    vi.advanceTimersByTime(17);
  }
};

describe("tile worker recovery through the streaming entry point", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] }));
  afterEach(() => vi.useRealTimers());

  it("releases eight dead requests, survives 600 frames and offline/online, and ignores stale generation replies", () => {
    const workers: FakeWorker[] = [];
    const make = () => { const w = new FakeWorker(); workers.push(w); return w.port(); };
    const s = new TileStream<BakeResponse, { key: number }>("test", make, key => ({key}));
    frames(s, 1);
    expect(s.running).toBe(8);
    const old = workers[0], late = old.onmessage!, firstId = old.sent[0].id;
    old.error();
    expect(s.running).toBe(0);
    expect(old.stopped).toBe(true);
    frames(s, 600, false);
    expect(workers).toHaveLength(1);
    frames(s, 1);
    expect(workers).toHaveLength(2);
    expect(workers[1].sent).toHaveLength(8);
    late.call(old as unknown as Worker, new MessageEvent("message", { data: { id: firstId, ok: true, ms: 1 } }));
    expect(s.decoded).toBe(0);
    for(const job of workers[1].sent) workers[1].success(job.id);
    expect(s.take(8).map(x=>x.key)).toEqual(keys);
    expect(s.running).toBe(0);
    expect(s.stats.failed).toBe(0);
    s.dispose();
  });

  it("recovers a silent generation after the watchdog, and does not give up healthy tiles after repeated worker failures", () => {
    const workers: FakeWorker[] = [];
    const s = new TileStream<BakeResponse,{key:number}>("test", () => {
      const w = new FakeWorker(); workers.push(w); return w.port();
    }, key => ({key}));
    frames(s, 1);
    vi.advanceTimersByTime(35_000);
    expect(s.running).toBe(0);
    expect(workers[0].stopped).toBe(true);
    // Repeated startup/runtime failures do not spend a tile's HTTP retry budget.
    for(let i=0;i<6;i++) {
      frames(s, 1);
      vi.advanceTimersByTime(30_000);
      expect(workers.at(-1)!.sent).toHaveLength(8);
      workers.at(-1)!.error();
    }
    frames(s, 1);
    vi.advanceTimersByTime(30_000);
    const w=workers.at(-1)!;
    for(const j of w.sent) w.success(j.id);
    expect(s.take(8).map(x=>x.key)).toEqual(keys);
    expect(s.stats.failed).toBe(0);
    s.dispose();
  });

  it("fails both shared drape lanes atomically, restarts just once and preserves lane identity", () => {
    const workers: FakeWorker[] = [];
    const ports = drapeChannels(() => {
      const w = new FakeWorker(); workers.push(w); return w.port();
    });
    const streams = ports.map((port, i) => new TileStream<BakeResponse, {key:number}>(
      String(i), () => port, key=>({key}), 2, true));
    streams.forEach(s=>frames(s,1));
    expect(workers[0].sent.map(m=>m.id).sort()).toEqual([2,3,4,5]);
    workers[0].error();
    expect(streams.map(s=>s.running)).toEqual([0,0]);
    streams.forEach(s=>frames(s,1));
    vi.advanceTimersByTime(1000);
    expect(workers).toHaveLength(2);
    expect(workers[1].sent).toHaveLength(4);
    for(const j of workers[1].sent) workers[1].success(j.id);
    expect(streams.map(s=>s.take(2).map(p=>p.key))).toEqual([keys.slice(0,2),keys.slice(0,2)]);
    streams[0].dispose();
    expect(workers[1].stopped).toBe(false);
    streams[1].dispose();
    expect(workers[1].stopped).toBe(true);
  });
});
