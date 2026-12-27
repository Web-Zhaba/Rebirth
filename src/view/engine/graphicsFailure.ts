import { L } from "../../i18n";

// Recovery is intentionally a complete document reload. Mounting the same game twice in
// one document would duplicate the sim's save ownership, input handlers and subscriptions.
export function showGraphicsFailure(reason: "unsupported" | "startup" | "lost"): void {
  if (document.querySelector(".engine-recovery")) return;
  const box = document.createElement("dialog");
  box.className = "engine-unsupported engine-recovery";
  box.setAttribute("aria-labelledby", "graphics-failure-title");
  const title = document.createElement("h1");
  title.id = "graphics-failure-title";
  const message = document.createElement("p");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "engine-retry";
  retry.textContent = L("Перезагрузить игру", "Reload game");
  if (reason === "unsupported") {
    title.textContent = L("Браузер не поддерживает WebGPU", "This browser does not support WebGPU");
    message.textContent = L("Карта игры рисуется через WebGPU. Откройте игру в свежем Chrome, Edge или Safari.", "The game map is drawn with WebGPU. Open the game in an up-to-date Chrome, Edge or Safari.");
  } else if (reason === "startup") {
    title.textContent = L("Не удалось запустить карту", "Could not start the map");
    message.textContent = L("Видеокарта не смогла запустить карту игры. Попробуйте перезагрузить игру. Если проблема повторится, обновите браузер или видеодрайвер.", "The graphics card could not start the game map. Try reloading the game. If the problem persists, update the browser or graphics driver.");
  } else {
    title.textContent = L("Связь с видеокартой прервана", "Graphics device lost");
    message.textContent = L("Отрисовка остановлена. Перезагрузите игру, чтобы продолжить с сохранения. Если проблема повторится, обновите браузер или видеодрайвер.", "Rendering has stopped. Reload the game to continue from a save. If the problem persists, update the browser or graphics driver.");
  }
  retry.addEventListener("click", () => {
    retry.disabled = true;
    location.reload();
  }, { once: true });
  // Escape cannot dismiss the only usable screen. A modal dialog keeps pointer/focus
  // away from all game controls; block document-wide gameplay shortcuts as well.
  box.addEventListener("cancel", (e) => e.preventDefault());
  const block = (e: KeyboardEvent) => {
    e.stopImmediatePropagation();
    if (e.key !== "Tab" && !((e.key === "Enter" || e.key === " ") && e.target === retry)) e.preventDefault();
  };
  window.addEventListener("keydown", block, true);
  window.addEventListener("keyup", block, true);
  box.append(title, message, retry);
  document.body.append(box);
  if (document.pointerLockElement) document.exitPointerLock();
  box.showModal();
  retry.focus();
}
