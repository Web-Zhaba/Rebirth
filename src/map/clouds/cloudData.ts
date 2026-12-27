import { WorkerRequests } from "../../world/workerRequests";
import type { FromCloudWorker, ToCloudWorker } from "./cloudWorker";

// Main-thread client of the cloud worker: weather cubes and noise volumes as plain buffers (no three.js).

export type CubeResult = Extract<FromCloudWorker, { t: "cube" }>;
export type NoiseResult = { base: ArrayBuffer; detail: ArrayBuffer };

let requests: WorkerRequests<ToCloudWorker, FromCloudWorker> | null = null;
let nextId = 1;
const cubeJobs = new Map<string, Promise<CubeResult>>();
let noise: Promise<NoiseResult> | null = null;

function call<T>(msg: ToCloudWorker): Promise<T> {
  // Cube/noise jobs are serial compute, not network requests. Allow ample time
  // on slower CPUs and browser resume, while still recovering a silent worker.
  requests ??= new WorkerRequests(() => new Worker(new URL("./cloudWorker.ts", import.meta.url), { type: "module" }), 120_000);
  return new Promise<T>((resolve, reject) => {
    requests!.send(msg, m => {
      if (m.t === "error") reject(new Error(m.message));
      else if (m.t !== msg.t) reject(new Error("unexpected cloud worker reply"));
      else if (m.t === "noise") resolve({ base: m.base, detail: m.detail } as T);
      else resolve(m as T);
    }, reject);
  });
}

// Duplicate requests for the same (t0, seed, phase, size) share one job and one result.
export function requestCube(t0: number, seed: number, phase: number, size: number): Promise<CubeResult> {
  const key = `${t0}|${seed}|${phase}|${size}`;
  let job = cubeJobs.get(key);
  if (!job) {
    job = call<CubeResult>({ t: "cube", id: nextId++, t0, seed, phase, size });
    cubeJobs.set(key, job);
    const done = () => { if (cubeJobs.get(key) === job) cubeJobs.delete(key); };
    job.then(done, done);
  }
  return job;
}

// Built once per session; a failed attempt is retried by the next call.
export function requestNoise(): Promise<NoiseResult> {
  if (!noise) {
    noise = call<NoiseResult>({ t: "noise", id: nextId++ });
    const job = noise;
    job.catch(() => { if (noise === job) noise = null; });
  }
  return noise;
}

export function dispose(): void {
  requests?.dispose();
  requests = null;
  cubeJobs.clear();
  noise = null;
}
