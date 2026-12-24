import { describe, expect, it, vi } from "vitest";
import { frontPreview, previewChannels, showFront } from "./frontPreview";

describe("local weather preview", () => {
  it("separates precipitation, dust and the dry strike and restores live weather after replay", () => {
    vi.useFakeTimers();
    try {
      showFront("storm");
      const storm = frontPreview.peek()!;
      expect(previewChannels(storm, storm.start + 5000)).toMatchObject({ dust: 0, thunder: 1, flash: 1, precip: 2.5 });
      expect(previewChannels({ ...storm, kind: "strike" }, storm.start + 5000)).toMatchObject({ precip: 0, thunder: 1 });
      vi.advanceTimersByTime(12000);
      showFront("dust");
      const dust = frontPreview.peek()!;
      expect(previewChannels(dust, dust.start + 2500)).toMatchObject({ dust: 0.5, thunder: 0, precip: 0 });
      vi.advanceTimersByTime(8000);
      expect(frontPreview.peek()).toBe(dust);
      vi.advanceTimersByTime(12000);
      expect(frontPreview.peek()).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
