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
