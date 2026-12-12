import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "./i18n";

afterEach(() => vi.unstubAllGlobals());

describe("changing the game language", () => {
  const cameraHash = "#17/48.8584/2.2945/0/0";

  function browser(href: string) {
    const reload = vi.fn();
    const replace = vi.fn();
    const setItem = vi.fn();
    vi.stubGlobal("location", { href, reload, replace });
    vi.stubGlobal("localStorage", { setItem });
    return { reload, replace, setItem };
  }

  it("reloads when the current URL has only the camera hash", () => {
    const { reload, replace, setItem } = browser(`https://rebirth.test/${cameraHash}`);
    setLang("en");
    expect(setItem).toHaveBeenCalledWith("rebirth.lang", "en");
    expect(reload).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
  });

  it("removes the old language query and keeps the camera hash", () => {
    const { reload, replace } = browser(`https://rebirth.test/?lang=ru${cameraHash}`);
    setLang("en");
    expect(replace).toHaveBeenCalledWith(`https://rebirth.test/${cameraHash}`);
    expect(reload).not.toHaveBeenCalled();
  });
});
