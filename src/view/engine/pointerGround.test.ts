import { expect, it, vi } from "vitest";
import type { Engine } from "../../engine/engine";
import type { CameraControl } from "../../engine/camera/cameraControl";
import { createEngineView } from "./view";

it("picks terrain once per native move, including sky, without changing which listeners receive it", () => {
  const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 10, top: 20 }) });
  const pick = vi.fn<Engine["pick"]>().mockReturnValue({ lat: 5, lng: 7, h: 2 });
  vi.stubGlobal("document", { createElement: () => ({ style: {} }) });
  try {
    const view = createEngineView({ canvas, pick, state: {}, onAfterDraw() {} } as unknown as Engine, {} as CameraControl, { append() {} } as unknown as HTMLElement);
    const a = vi.fn(), b = vi.fn();
    const off = view.on("pointermove", a);
    view.on("pointermove", b);
    const move = () => Object.assign(new Event("pointermove"), { clientX: 40, clientY: 60, pointerId: 3, pointerType: "pen", isPrimary: true });
    const first = move();
    canvas.dispatchEvent(first);
    expect(pick.mock.calls).toEqual([[30, 40]]);
    for (const listener of [a, b]) expect(listener).toHaveBeenCalledWith({ lngLat: [7, 5], point: [30, 40], original: first, pointerId: 3, pointerType: "pen", isPrimary: true });

    pick.mockReturnValue(null);
    canvas.dispatchEvent(move());
    expect(pick).toHaveBeenCalledTimes(2);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    off();
    pick.mockReturnValue({ lat: 6, lng: 8, h: 3 });
    canvas.dispatchEvent(move());
    expect(pick).toHaveBeenCalledTimes(3);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b.mock.lastCall?.[0].lngLat).toEqual([8, 6]);
  } finally {
    vi.unstubAllGlobals();
  }
});
