import { afterAll, expect, it, vi } from "vitest";
import { neighborMapAt } from "./neighborMap";
import { loadOldWorld } from "./oldworld";

vi.hoisted(() => vi.resetModules());
vi.mock("./oldworld", async original => ({
  ...await original<typeof import("./oldworld")>(),
  loadOldWorld: vi.fn(),
}));

it("shares measured roads and rings per footprint and retries a missing historical layer", async () => {
  const geo = { foundations: [{id:"f", area:25, ring:[[0,0],[5,0],[5,5],[0,5]]}], streets: [{id:"s",cls:"minor",pts:[[0,0],[60,0]]}],
    pois:[], spots:[], features:[], traces:[], addressStreets:[] } satisfies Awaited<ReturnType<typeof loadOldWorld>>;
  const mock = vi.mocked(loadOldWorld).mockRejectedValueOnce(Error("offline")).mockResolvedValue(geo);
  expect(await neighborMapAt(52.84, 6.65, 28)).toBeUndefined();
  const [a,b] = await Promise.all([neighborMapAt(52.84, 6.65, 28),neighborMapAt(52.84, 6.65, 28)]);
  expect(a).toBe(b);
  expect(a).toEqual({streets:geo.streets,foundations:geo.foundations});
  expect(mock).toHaveBeenCalledTimes(2);
  expect(mock.mock.lastCall?.[1][0].r).toBe(340);
  await neighborMapAt(52.84, 6.65, 28, 700);
  expect(mock.mock.lastCall?.[1][0].r).toBe(1024);
  await neighborMapAt(84, 0, 28, 1800);
  expect(mock.mock.lastCall![1][0].r).toBeLessThan(600);
});

// Release fixture-only modules before reusing this worker for unrelated tests.
afterAll(() => {
  vi.doUnmock("./oldworld");
  vi.resetModules();
});
