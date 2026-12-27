import { afterEach, expect, it, vi } from "vitest";
import { fitCanvas } from "./device";

afterEach(() => vi.unstubAllGlobals());

it("scales the drawing buffer without changing the CSS viewport", () => {
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  const canvas = { width: 300, height: 150, clientWidth: 800, clientHeight: 600 } as HTMLCanvasElement;

  expect(fitCanvas(canvas)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([1600, 1200]);
  expect(fitCanvas(canvas, 800, 600, 0.75)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([1200, 900]);
  expect([canvas.clientWidth, canvas.clientHeight]).toEqual([800, 600]);
  expect(fitCanvas(canvas, 800, 600, 0.75)).toBe(false);
  expect(fitCanvas(canvas, 800, 600)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([1600, 1200]);
});

it("rounds fractional pixel sizes and keeps at least one pixel", () => {
  vi.stubGlobal("window", { devicePixelRatio: 1.25 });
  const canvas = { width: 300, height: 150 } as HTMLCanvasElement;

  expect(fitCanvas(canvas, 110, 0, 0.75)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([103, 1]);
});

it("caps the whole canvas uniformly at the actual device texture limit", () => {
  vi.stubGlobal("window", { devicePixelRatio: 3 });
  const canvas = { width: 300, height: 150, clientWidth: 3000, clientHeight: 1500 } as HTMLCanvasElement;
  expect(fitCanvas(canvas, 3000, 1500, 1, 8192)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([8192, 4096]);
  expect(fitCanvas(canvas, 3000, 1500, 1, 8192)).toBe(false);
  expect(fitCanvas(canvas, 1500, 3000, 1, 4096)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([2048, 4096]);
  expect(fitCanvas(canvas, 1500, 3000, 0.75, 8192)).toBe(true);
  expect([canvas.width, canvas.height]).toEqual([3375, 6750]);
});
