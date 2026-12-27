import { expect, it } from "vitest";
import { FrameCompletion, type FrameSample } from "./frameCompletion";

it("includes labels, markers and camera notification work regardless of subscriber registration order", () => {
  let ms = 102;
  const samples: FrameSample[] = [], f = new FrameCompletion(() => ms);
  const off = f.onFrame(s => { samples.push(s); ms += 23; }); // telemetry is explicitly outside frame CPU
  const stop = f.onAfterDraw(() => { ms += 7; });
  f.onAfterDraw(() => { ms += 3; });
  f.skipBusyFrame(); f.skipBusyFrame();
  f.finish(100, 88, 16);
  stop(); f.finish(135, 117, 29);
  off(); f.finish(160, 144, 27);
  expect(samples).toEqual([{ now: 88, interval: 16, cpu: 12, postDrawCpu: 10, skippedForGpu: 2 }, { now: 117, interval: 29, cpu: 3, postDrawCpu: 3, skippedForGpu: 0 }]);
});

it("retires both game work and timing callbacks when a device is lost", () => {
  const f = new FrameCompletion(() => 5), calls: number[] = [];
  f.onAfterDraw(() => calls.push(1)); f.onFrame(() => calls.push(2));
  f.clear(); f.finish(0, 5, 0); expect(calls).toEqual([]);
});
