import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispose, requestCube, requestNoise } from "./cloudData";
import type { FromCloudWorker, ToCloudWorker } from "./cloudWorker";

class FakeCloudWorker {
  static instances: FakeCloudWorker[] = [];
  static throwOnCreate = false;
  static throwOnSend = false;
  onmessage: ((e: MessageEvent<FromCloudWorker>) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  sent: ToCloudWorker[] = [];
  stopped = false;
  constructor() {
    if (FakeCloudWorker.throwOnCreate) throw Error("load rejected");
    FakeCloudWorker.instances.push(this);
  }
  postMessage(m: ToCloudWorker) {
    if (FakeCloudWorker.throwOnSend) throw Error("post failed");
    this.sent.push(m);
  }
  terminate() { this.stopped = true; }
  reply(msg: ToCloudWorker) {
    const data: FromCloudWorker = msg.t === "noise"
      ? {id:msg.id,t:"noise",base:new ArrayBuffer(16),detail:new ArrayBuffer(4)}
      : {id:msg.id,t:"cube",t0:msg.t0,faces:[new ArrayBuffer(16)],storms:{counts:[],cells:new Float32Array()}};
    this.onmessage?.(new MessageEvent("message",{data}));
  }
}
const cube = () => requestCube(0, 1, 0, 16);

describe("cloud client worker recovery", () => {
  beforeEach(() => {
    dispose();
    vi.useFakeTimers({ toFake: ["setTimeout","clearTimeout","performance"] });
    FakeCloudWorker.instances=[];
    FakeCloudWorker.throwOnCreate=false;
    FakeCloudWorker.throwOnSend=false;
    vi.stubGlobal("Worker",FakeCloudWorker);
  });
  afterEach(() => { dispose(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("rejects all jobs on worker death, recreates one generation after backoff, dedupes retries and ignores stale replies", async () => {
    const a=cube(), b=requestNoise();
    expect(cube()).toBe(a);
    expect(requestNoise()).toBe(b);
    const old=FakeCloudWorker.instances[0], late=old.onmessage!, first=old.sent[0];
    const failures=Promise.allSettled([a,b]);
    old.onerror?.({message:"worker crashed"});
    expect((await failures).map(x=>x.status)).toEqual(["rejected","rejected"]);
    expect(old.stopped).toBe(true);
    const c=cube(), d=requestNoise();
    expect(cube()).toBe(c);
    expect(requestNoise()).toBe(d);
    expect(FakeCloudWorker.instances).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(FakeCloudWorker.instances).toHaveLength(2);
    const fresh=FakeCloudWorker.instances[1];
    expect(fresh.sent).toHaveLength(2);
    late(new MessageEvent("message",{data:{id:first.id,t:"error",message:"stale"}}));
    fresh.sent.forEach(m=>fresh.reply(m));
    await expect(c).resolves.toMatchObject({t:"cube"});
    await expect(d).resolves.toMatchObject({base:new ArrayBuffer(16)});
  });

  it("bounds a silent worker and handles message decoding errors without hanging", async () => {
    const a=cube(), p=expect(a).rejects.toThrow("timed out");
    vi.advanceTimersByTime(120_000);
    await p;
    const b=cube(), q=expect(b).rejects.toThrow("decoded");
    vi.advanceTimersByTime(1000);
    FakeCloudWorker.instances.at(-1)!.onmessageerror?.();
    await q;
    const c=cube();
    vi.advanceTimersByTime(2000);
    const w=FakeCloudWorker.instances.at(-1)!;
    w.reply(w.sent[0]);
    await expect(c).resolves.toMatchObject({t:"cube"});
  });

  it("handles constructor and send failures, and old disposal cannot clear replacement jobs", async () => {
    FakeCloudWorker.throwOnCreate=true;
    await expect(cube()).rejects.toThrow("load rejected");
    FakeCloudWorker.throwOnCreate=false;
    FakeCloudWorker.throwOnSend=true;
    const b=requestNoise(), failure=expect(b).rejects.toThrow("post failed");
    vi.advanceTimersByTime(1000);
    await failure;
    FakeCloudWorker.throwOnSend=false;
    const c=cube(), d=requestNoise(), pending=Promise.allSettled([c,d]);
    dispose();
    const e=cube(), f=requestNoise();
    await pending; // old promise callbacks must not evict these replacements
    expect(cube()).toBe(e);
    expect(requestNoise()).toBe(f);
    const w=FakeCloudWorker.instances.at(-1)!;
    expect(w.sent).toHaveLength(2);
    w.sent.forEach(m=>w.reply(m));
    await Promise.all([e,f]);
  });
});
