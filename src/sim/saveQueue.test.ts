import { expect, it, vi } from "vitest";
import { emptyGrowth } from "./growth";
import { emptyRoads } from "./roads";
import { SaveQueue } from "./saveQueue";
import type { SaveV4 } from "./types";
import { emptyZones } from "./zones";

const save = (realTime: number): SaveV4 => ({
  version: 4,
  city: { name: "Test", lat: 51, lng: 55, foundedAt: 1 },
  sim: { realTime, gameMinutes: 0, roads: emptyRoads(), zones: emptyZones(), ...emptyGrowth(1) },
});

it("keeps the active save intact and acknowledges merged writes only after the latest attempt", async () => {
  const started: number[] = [];
  let release!: () => void;
  const queue = new SaveQueue((s) => new Promise<void>((resolve) => {
    started.push(s.sim.realTime);
    release = resolve;
  }), vi.fn());
  const first = queue.write(save(1));
  await Promise.resolve();
  const drained = vi.fn();
  const idle = queue.idle().then(drained);
  const ack = vi.fn();
  const second = queue.write(save(2)).then(ack);
  const third = queue.write(save(3)).then(ack);
  expect(started).toEqual([1]);
  release();
  await first;
  expect(started).toEqual([1, 3]);
  expect(ack).not.toHaveBeenCalled();
  expect(drained).not.toHaveBeenCalled();
  release();
  await Promise.all([idle, second, third]);
  expect(ack).toHaveBeenCalledTimes(2);
  expect(drained).toHaveBeenCalledOnce();
});

it("preserves every barrier and never merges pending writes across one", async () => {
  const writes: number[] = [];
  const queue = new SaveQueue(async (s) => { writes.push(s.sim.realTime); }, vi.fn());
  for (let i = 1; i <= 8; i++) void queue.write(save(i), i === 3 || i === 4 || i === 7);
  await queue.idle();
  expect(writes).toEqual([2, 3, 4, 6, 7, 8]);
});

it("reports failure and recovery once per transition and continues after failed writes", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const status = vi.fn();
  const queue = new SaveQueue(async (s) => {
    if (s.sim.realTime < 4) throw new Error("quota");
  }, status);
  try {
    await Promise.all([queue.write(save(1)), queue.write(save(2))]);
    await queue.write(save(3));
    await queue.write(save(4));
    await queue.write(save(5));
    expect(log).toHaveBeenCalledTimes(2);
    expect(status.mock.calls).toEqual([[true], [false]]);
  } finally {
    log.mockRestore();
  }
});
